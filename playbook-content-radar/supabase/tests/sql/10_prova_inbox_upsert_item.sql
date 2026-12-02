-- Prova da Fase 2 (bucket bot-deliveries + RPC inbox_upsert_item).
-- Roda depois de 00_schema_atual.sql e das migrações da Fase 1 e da Fase 2.
-- Cada bloco levanta exception se a regra quebrar. Roda igual no Docker
-- (psql -v ON_ERROR_STOP=1) e no PGlite (salaProducaoFase2.migration.test.js).

-- Bucket privado com os limites certos e sem política para o navegador.
do $$ begin
  assert (select public = false and file_size_limit = 52428800
            and allowed_mime_types @> array['video/mp4','image/jpeg','image/png','image/webp']
            and cardinality(allowed_mime_types) = 4
            from storage.buckets where id = 'bot-deliveries'), 'bucket errado';
  assert not exists (
    select 1 from pg_policies
     where schemaname = 'storage'
       and (coalesce(qual, '') || coalesce(with_check, '')) ilike '%bot-deliveries%'
  ), 'não devia ter política para o bucket';
end $$;

-- Só service_role executa a função, e ela roda como dono (security definer).
do $$ begin
  assert has_function_privilege('service_role', 'public.inbox_upsert_item(text,jsonb)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.inbox_upsert_item(text,jsonb)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.inbox_upsert_item(text,jsonb)', 'execute'), 'authenticated com execute';
  assert (select prosecdef from pg_proc where proname = 'inbox_upsert_item'), 'devia ser security definer';
end $$;

set role service_role;

-- 1) cria
do $$ declare r public.content_production_items; begin
  r := public.inbox_upsert_item('Showrunner',
    '{"code":"R03","content_kind":"roteiro","title":"R03 - Cursor 3","script":"Gancho v1",
      "source_links":[{"url":"https://cursor.com","label":"Blog"}]}');
  assert r.version = 1 and r.status = 'Aguardando Victor' and r.origin_bot = 'Showrunner'
     and r.template_key = 'bot_roteiro' and r.template_name = 'Roteiro' and r.source = 'bot'
     and r.assignee = 'Victor' and r.platform = 'Instagram' and r.parent_id is null, 'criação errada';
end $$;

-- 2) reenvio idêntico não muda nada
do $$ declare antes public.content_production_items; depois public.content_production_items; begin
  select * into antes from public.content_production_items where code = 'R03' and content_kind = 'roteiro';
  depois := public.inbox_upsert_item('Showrunner',
    '{"code":"R03","content_kind":"roteiro","title":"R03 - Cursor 3","script":"Gancho v1",
      "source_links":[{"url":"https://cursor.com","label":"Blog"}]}');
  assert depois.version = 1, 'reenvio idêntico mudou a versão';
  select * into depois from public.content_production_items where code = 'R03' and content_kind = 'roteiro';
  assert depois.updated_at = antes.updated_at and depois.version = 1, 'reenvio idêntico mexeu no item';
  assert (select count(*) from public.content_item_versions) = 0, 'reenvio idêntico gravou versão';
end $$;

-- 3a) mudança ANTES de o Victor revisar: atualiza a versão 1 no lugar, sem snapshot
do $$ declare r public.content_production_items; begin
  r := public.inbox_upsert_item('Showrunner', '{"code":"R03","content_kind":"roteiro","script":"Gancho v1b"}');
  assert r.version = 1 and r.status = 'Aguardando Victor' and r.script = 'Gancho v1b'
     and r.title = 'R03 - Cursor 3', 'mudança sem review devia ficar na versão 1';
  assert (select count(*) from public.content_item_versions) = 0, 'mudança sem review gravou snapshot';
end $$;

-- 3b) o Victor pede ajuste na versão 1; a mudança seguinte gera versão 2 com
--     snapshot da 1 e volta para Aguardando Victor
reset role;
insert into public.content_reviews (item_id, version, decision, comment, reviewer)
select id, 1, 'adjust', 'Gancho mais curto', 'Victor'
  from public.content_production_items where code = 'R03' and content_kind = 'roteiro';
update public.content_production_items set status = 'Ajustar' where code = 'R03' and content_kind = 'roteiro';
set role service_role;
do $$ declare r public.content_production_items; s jsonb; begin
  r := public.inbox_upsert_item('Showrunner', '{"code":"R03","content_kind":"roteiro","script":"Gancho v2"}');
  assert r.version = 2 and r.status = 'Aguardando Victor' and r.script = 'Gancho v2'
     and r.title = 'R03 - Cursor 3', 'versão 2 errada';
  select snapshot into s from public.content_item_versions where item_id = r.id and version = 1;
  assert s->>'script' = 'Gancho v1b' and s->>'status' = 'Ajustar'
     and s->'source_links'->0->>'url' = 'https://cursor.com', 'snapshot errado';
  assert (select created_by from public.content_item_versions where item_id = r.id) = 'Showrunner', 'created_by errado';
  assert (select count(*) from public.content_item_versions where item_id = r.id) = 1, 'devia ter 1 snapshot';
end $$;

-- 3c) a review da versão 1 não vale para a 2: nova mudança fica na versão 2
do $$ declare r public.content_production_items; begin
  r := public.inbox_upsert_item('Showrunner', '{"code":"R03","content_kind":"roteiro","script":"Gancho v2b"}');
  assert r.version = 2 and r.script = 'Gancho v2b', 'review antiga não devia abrir versão nova';
  assert (select count(*) from public.content_item_versions where item_id = r.id) = 1, 'review antiga gerou snapshot';
end $$;

-- 4) outro bot é recusado e nada muda
do $$ begin
  begin
    perform public.inbox_upsert_item('Reels Editor', '{"code":"R03","content_kind":"roteiro","script":"invasão"}');
    assert false, 'outro bot devia ser recusado';
  exception when insufficient_privilege then
    assert sqlerrm like '%pertence a Showrunner%', sqlerrm;
  end;
  assert (select script from public.content_production_items where code = 'R03' and content_kind = 'roteiro') = 'Gancho v2b',
    'outro bot mudou o item';
end $$;

-- 5) reels com o mesmo code aponta para o roteiro
do $$ declare r public.content_production_items; roteiro uuid; begin
  select id into roteiro from public.content_production_items where code = 'R03' and content_kind = 'roteiro';
  r := public.inbox_upsert_item('Reels Editor', '{"code":"R03","content_kind":"reels_editado","title":"R03 - Reel"}');
  assert r.parent_id = roteiro and r.origin_bot = 'Reels Editor' and r.template_key = 'bot_reels_editado', 'parent_id do reels errado';
end $$;

-- 6) roteiro criado depois liga os filhos que estavam sem pai
do $$ declare c public.content_production_items; r public.content_production_items; begin
  c := public.inbox_upsert_item('Carrossel Twitter', '{"code":"R07","content_kind":"carrossel","title":"R07 carrossel"}');
  assert c.parent_id is null, 'carrossel sem roteiro devia nascer sem pai';
  r := public.inbox_upsert_item('Showrunner', '{"code":"R07","content_kind":"roteiro","title":"R07 roteiro"}');
  assert (select parent_id from public.content_production_items where id = c.id) = r.id, 'roteiro novo não ligou o filho';
end $$;

-- 7) anexos: o Reel criado e depois anexado continua na versão 1 (sem review);
--    a mesma path não repete; depois da review, attachments troca a lista na v2
do $$ declare r public.content_production_items; begin
  r := public.inbox_upsert_item('Reels Editor', '{"code":"R03","content_kind":"reels_editado",
    "append_attachments":[{"kind":"video","provider":"storage","path":"items/x/v1/a.mp4","order":0}]}');
  assert r.version = 1 and jsonb_array_length(r.attachments) = 1, 'append errado';
  r := public.inbox_upsert_item('Reels Editor', '{"code":"R03","content_kind":"reels_editado",
    "append_attachments":[{"kind":"video","provider":"storage","path":"items/x/v1/a.mp4","order":0}]}');
  assert r.version = 1 and jsonb_array_length(r.attachments) = 1, 'append repetido mudou o item';
  assert not exists (select 1 from public.content_item_versions where item_id = r.id), 'anexo sem review gravou snapshot';
end $$;
reset role;
insert into public.content_reviews (item_id, version, decision, comment, reviewer)
select id, 1, 'reject', 'Áudio estourado', 'Victor'
  from public.content_production_items where code = 'R03' and content_kind = 'reels_editado';
set role service_role;
do $$ declare r public.content_production_items; begin
  r := public.inbox_upsert_item('Reels Editor', '{"code":"R03","content_kind":"reels_editado",
    "attachments":[{"kind":"video","provider":"storage","path":"items/x/v1/b.mp4","order":0}]}');
  assert r.version = 2 and r.attachments->0->>'path' = 'items/x/v1/b.mp4'
     and jsonb_array_length(r.attachments) = 1, 'troca da lista errada';
  assert (select snapshot->'attachments'->0->>'path' from public.content_item_versions
           where item_id = r.id and version = 1) = 'items/x/v1/a.mp4', 'snapshot da v1 sem o anexo antigo';
end $$;

-- 8) publicado/agendado não aceita versão nova; erros de entrada com errcode certo
reset role;
update public.content_production_items set status = 'Published' where code = 'R07' and content_kind = 'carrossel';
set role service_role;
do $$ begin
  begin
    perform public.inbox_upsert_item('Carrossel Twitter', '{"code":"R07","content_kind":"carrossel","caption":"nova"}');
    assert false, 'publicado devia recusar';
  exception when object_not_in_prerequisite_state then null; end;
  -- reenvio idêntico de item publicado não é erro
  perform public.inbox_upsert_item('Carrossel Twitter', '{"code":"R07","content_kind":"carrossel","title":"R07 carrossel"}');
  begin
    perform public.inbox_upsert_item('Reels Editor', '{"code":"R99","content_kind":"reels_editado","append_attachments":[]}');
    assert false, 'append sem item devia recusar';
  exception when no_data_found then null; end;
  begin
    perform public.inbox_upsert_item('Reels Editor', '{"code":"R98","content_kind":"reels_editado"}');
    assert false, 'criar sem title devia recusar';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.inbox_upsert_item('Reels Editor', '{"code":"R98","content_kind":"story","title":"x"}');
    assert false, 'kind inválido devia recusar';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.inbox_upsert_item('Reels Editor', '{"code":"R98","content_kind":"reels_editado","title":"x","source_links":"oi"}');
    assert false, 'source_links que não é lista devia recusar';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.inbox_upsert_item('', '{"code":"R98","content_kind":"reels_editado","title":"x"}');
    assert false, 'bot vazio devia recusar';
  exception when invalid_parameter_value then null; end;
end $$;

-- 9) item feito à mão com o mesmo code não é sobrescrito por bot
reset role;
insert into public.content_production_items (title, template_key, template_name, code, content_kind)
values ('Feito à mão', 'post', 'Post', 'H01', 'post_tweet');
set role service_role;
do $$ begin
  begin
    perform public.inbox_upsert_item('Carrossel Twitter', '{"code":"H01","content_kind":"post_tweet","title":"bot"}');
    assert false, 'item humano devia recusar';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 10) anon e authenticated não executam a função
set role anon;
do $$ begin
  begin
    perform public.inbox_upsert_item('Showrunner', '{"code":"Z1","content_kind":"roteiro","title":"x"}');
    assert false, 'anon executou';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
do $$ begin
  begin
    perform public.inbox_upsert_item('Showrunner', '{"code":"Z1","content_kind":"roteiro","title":"x"}');
    assert false, 'authenticated executou';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 11) a linha antiga continua intacta e nada vazou
do $$ begin
  assert (select status = 'Not started' and code is null and version = 1 and origin_bot is null
            from public.content_production_items where title = 'Item antigo'), 'linha antiga mudou';
  assert not exists (select 1 from public.content_production_items where code in ('Z1', 'R98', 'R99')), 'item recusado foi criado';
end $$;

select 'PROVA OK' as resultado;
