-- Prova da Fase 4 (status_changed_*, inbox_mark_*, funções da limpeza).
-- Roda depois de 00_schema_atual.sql e das migrações das Fases 1, 2 e 4.
-- Cada bloco levanta exception se a regra quebrar. Roda igual no Docker
-- (psql -v ON_ERROR_STOP=1) e no PGlite (salaProducaoFase4.migration.test.js).

-- Só service_role executa as funções novas.
do $$ declare f text; begin
  foreach f in array array[
    'public.inbox_mark_scheduled(text,text,text,timestamptz)',
    'public.inbox_mark_published(text,text,text,text)',
    'public.production_cleanup_candidates(timestamptz,integer)',
    'public.production_mark_media_deleted(uuid,text[],text,timestamptz)'
  ] loop
    assert has_function_privilege('service_role', f, 'execute'), 'service_role sem execute em ' || f;
    assert not has_function_privilege('anon', f, 'execute'), 'anon com execute em ' || f;
    assert not has_function_privilege('authenticated', f, 'execute'), 'authenticated com execute em ' || f;
  end loop;
  assert (select bool_and(prosecdef) from pg_proc where proname in ('inbox_mark_scheduled', 'inbox_mark_published')),
    'mark_* devia ser security definer';
end $$;

-- A linha antiga ganhou status_changed_at sem mexer em updated_at.
do $$ begin
  assert (select status_changed_at is not null and status_changed_by is null and updated_at <= status_changed_at
            from public.content_production_items where title = 'Item antigo'), 'linha antiga sem status_changed_at';
end $$;

-- Prepara: um Reel aprovado e um roteiro ainda Aguardando Victor.
set role service_role;
do $$ begin
  perform public.inbox_upsert_item('Reels Editor', '{"code":"R20","content_kind":"reels_editado","title":"R20 Reel",
    "append_attachments":[{"kind":"video","provider":"storage","path":"items/x/v1/a.mp4","mime":"video/mp4","order":0},
                          {"kind":"image","provider":"storage","path":"items/x/v1/capa.jpg","mime":"image/jpeg","order":1}]}');
  perform public.inbox_upsert_item('Showrunner', '{"code":"R21","content_kind":"roteiro","title":"R21"}');
end $$;
reset role;
update public.content_production_items set status = 'Aprovado' where code = 'R20';

-- 1) mudar o status grava status_changed_at; mudar outra coisa não
do $$ declare antes timestamptz; begin
  update public.content_production_items set status_changed_at = '2020-01-01' where code = 'R20';
  update public.content_production_items set caption = 'x' where code = 'R20';
  assert (select status_changed_at from public.content_production_items where code = 'R20') = '2020-01-01',
    'mudar a legenda mexeu em status_changed_at';
  update public.content_production_items set status = 'Ajustar' where code = 'R20';
  assert (select status_changed_at > '2020-01-01' and status_changed_by is null
            from public.content_production_items where code = 'R20'), 'mudar o status não gravou status_changed_at';
  update public.content_production_items set status = 'Aprovado' where code = 'R20';
end $$;

set role service_role;

-- 2) status errado → 55000; item que não existe → P0002; dado inválido → 22023
do $$ begin
  begin
    perform public.inbox_mark_scheduled('Social Media', 'R21', 'roteiro', '2026-12-10 12:00-03');
    assert false, 'agendar item Aguardando Victor devia recusar';
  exception when object_not_in_prerequisite_state then
    assert sqlerrm like '%está Aguardando Victor%', sqlerrm;
  end;
  begin
    perform public.inbox_mark_published('Social Media', 'R21', 'roteiro', 'https://instagram.com/p/x');
    assert false, 'publicar item Aguardando Victor devia recusar';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.inbox_mark_scheduled('Social Media', 'NAO', 'roteiro', now());
    assert false, 'item inexistente devia recusar';
  exception when no_data_found then null; end;
  begin
    perform public.inbox_mark_scheduled('Social Media', 'R20', 'reels_editado', null);
    assert false, 'scheduled_at nulo devia recusar';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.inbox_mark_published('Social Media', 'R20', 'reels_editado', 'http://instagram.com/p/x');
    assert false, 'http sem s devia recusar';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.inbox_mark_published('Social Media', 'R20', 'reels_editado', 'https:// espaço');
    assert false, 'url quebrada devia recusar';
  exception when invalid_parameter_value then null; end;
  begin
    perform public.inbox_mark_scheduled(' ', 'R20', 'reels_editado', now());
    assert false, 'bot vazio devia recusar';
  exception when invalid_parameter_value then null; end;
  assert (select status from public.content_production_items where code = 'R20') = 'Aprovado', 'recusa mudou o item';
end $$;

-- 3) outro bot agenda (Aprovado → Agendado), reagenda e publica
do $$ declare r public.content_production_items; t0 timestamptz; begin
  r := public.inbox_mark_scheduled('Social Media', 'R20', 'reels_editado', '2026-12-10 12:00-03');
  assert r.status = 'Agendado' and r.scheduled_at = '2026-12-10 15:00Z' and r.status_changed_by = 'Social Media'
     and r.origin_bot = 'Reels Editor', 'agendar errado';
  t0 := r.status_changed_at;
  r := public.inbox_mark_scheduled('Agendador 2', 'R20', 'reels_editado', '2026-12-11 12:00-03');
  assert r.status = 'Agendado' and r.scheduled_at = '2026-12-11 15:00Z' and r.status_changed_by = 'Agendador 2'
     and r.status_changed_at = t0, 'reagendar errado';
  -- bot dono não consegue mexer no item agendado
  begin
    perform public.inbox_upsert_item('Reels Editor', '{"code":"R20","content_kind":"reels_editado","caption":"nova"}');
    assert false, 'agendado devia recusar nova versão';
  exception when object_not_in_prerequisite_state then null; end;
  r := public.inbox_mark_published('Social Media', 'R20', 'reels_editado', 'https://www.instagram.com/reel/ABC/');
  assert r.status = 'Published' and r.published_url = 'https://www.instagram.com/reel/ABC/'
     and r.scheduled_at = '2026-12-11 15:00Z' and r.status_changed_by = 'Social Media', 'publicar errado';
  -- repetir a mesma publicação não é erro; outro link num item publicado é
  r := public.inbox_mark_published('Social Media', 'R20', 'reels_editado', 'https://www.instagram.com/reel/ABC/');
  assert r.status = 'Published', 'repetição devia passar';
  begin
    perform public.inbox_mark_published('Social Media', 'R20', 'reels_editado', 'https://www.instagram.com/reel/OUTRO/');
    assert false, 'publicado devia recusar outro link';
  exception when object_not_in_prerequisite_state then null; end;
  begin
    perform public.inbox_mark_scheduled('Social Media', 'R20', 'reels_editado', now());
    assert false, 'publicado devia recusar agendar';
  exception when object_not_in_prerequisite_state then null; end;
end $$;

-- 4) Aprovado → Published direto (post feito à mão no Instagram)
reset role;
update public.content_production_items set status = 'Aprovado' where code = 'R21';
set role service_role;
do $$ declare r public.content_production_items; begin
  r := public.inbox_mark_published('Social Media', 'R21', 'roteiro', 'https://www.instagram.com/p/R21/');
  assert r.status = 'Published' and r.scheduled_at is null, 'Aprovado → Published errado';
end $$;

-- 5) "app.actor não vaza para a transação seguinte" está no teste do PGlite
--    (salaProducaoFase4.migration.test.js), com uma consulta por transação: no
--    PGlite este arquivo inteiro roda numa transação só.

-- 6) limpeza: só Published/Reprovado antes do corte, com mp4 sem deleted_at
set role service_role;
do $$ declare n int; begin
  assert not exists (select 1 from public.production_cleanup_candidates(now() - interval '30 days')),
    'item recente virou candidato';
  -- 31 dias no futuro, o R20 (com mp4) é candidato; o R21 (sem anexo) não
  assert (select array_agg(code) from public.production_cleanup_candidates(now() + interval '31 days')) = array['R20'],
    'candidatos errados';
  -- status mudou → não marca
  n := public.production_mark_media_deleted(
    (select id from public.content_production_items where code = 'R20'), array['items/x/v1/a.mp4'], 'Reprovado');
  assert n = 0, 'marcou com status diferente';
  n := public.production_mark_media_deleted(
    (select id from public.content_production_items where code = 'R20'), array['items/x/v1/a.mp4'], 'Published',
    '2027-01-15 10:00Z');
  assert n = 1, 'devia marcar 1 anexo';
  assert (select attachments->0->>'deleted_at' is not null and attachments->0->>'path' = 'items/x/v1/a.mp4'
             and attachments->1->>'deleted_at' is null and jsonb_array_length(attachments) = 2
             and published_url = 'https://www.instagram.com/reel/ABC/' and status = 'Published'
            from public.content_production_items where code = 'R20'), 'marcação errada';
  -- já marcado: não marca de novo e deixa de ser candidato
  assert public.production_mark_media_deleted(
    (select id from public.content_production_items where code = 'R20'), array['items/x/v1/a.mp4'], 'Published') = 0,
    'marcou duas vezes';
  assert not exists (select 1 from public.production_cleanup_candidates(now() + interval '31 days')),
    'item limpo continua candidato';
end $$;
reset role;

-- 7) anon e authenticated não executam
set role anon;
do $$ begin
  begin
    perform public.inbox_mark_scheduled('x', 'R20', 'reels_editado', now());
    assert false, 'anon executou';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
do $$ begin
  begin
    perform public.production_cleanup_candidates(now());
    assert false, 'authenticated executou';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

select 'PROVA FASE 4 OK' as resultado;
