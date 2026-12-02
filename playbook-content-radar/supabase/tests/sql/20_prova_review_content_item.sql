-- Prova da Fase 3 (RPC review_content_item).
-- Roda depois de 00_schema_atual.sql e das migrações das Fases 1, 2 e 3.
-- Independente da prova da Fase 2: usa códigos próprios (RV*).
-- Cada bloco levanta exception se a regra quebrar. Roda igual no Docker
-- (psql -v ON_ERROR_STOP=1) e no PGlite (salaProducaoFase3.migration.test.js).

-- Só service_role executa, e a função roda como dono (security definer, search_path fixo).
do $$ begin
  assert has_function_privilege('service_role', 'public.review_content_item(uuid,int,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.review_content_item(uuid,int,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.review_content_item(uuid,int,text,text,text)', 'execute'), 'authenticated com execute';
  assert (select prosecdef and proconfig @> array['search_path=public']
            from pg_proc where proname = 'review_content_item'), 'devia ser security definer com search_path = public';
end $$;

set role service_role;

-- Itens de teste: um roteiro, um reels e um carrossel do bot.
do $$ begin
  perform public.inbox_upsert_item('Showrunner', '{"code":"RV1","content_kind":"roteiro","title":"RV1","script":"v1"}');
  perform public.inbox_upsert_item('Reels Editor', '{"code":"RV1","content_kind":"reels_editado","title":"RV1 reels","caption":"v1"}');
  perform public.inbox_upsert_item('Carrossel Twitter', '{"code":"RV2","content_kind":"carrossel","title":"RV2","caption":"v1"}');
end $$;

-- 1) aprovar a versão atual: grava review e muda para Aprovado
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'roteiro';
  r := public.review_content_item(v_id, 1, 'approve', null, 'Victor');
  assert r.status = 'Aprovado' and r.version = 1, 'aprovar devia levar a Aprovado';
  assert (select count(*) = 1 and bool_and(decision = 'approve' and version = 1 and reviewer = 'Victor' and comment is null)
            from public.content_reviews where item_id = v_id), 'review de aprovação errado';
end $$;

-- 2) aprovar de novo o que já está Aprovado: recusa e não grava
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'roteiro';
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, 'Victor');
    assert false, 'aprovar duas vezes devia ser recusado';
  exception when sqlstate '55000' then null; end;
  assert (select count(*) from public.content_reviews where item_id = v_id) = 1, 'aprovação duplicada gravou review';
end $$;

-- 3) Aprovado ainda pode virar Ajustar (antes de Agendado)
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'roteiro';
  r := public.review_content_item(v_id, 1, 'adjust', '  Gancho mais curto  ', 'Felipe');
  assert r.status = 'Ajustar', 'Aprovado devia poder virar Ajustar';
  assert (select comment = 'Gancho mais curto' and reviewer = 'Felipe'
            from public.content_reviews where item_id = v_id and decision = 'adjust'), 'comentário não foi gravado (aparado)';
end $$;

-- 4) comentário obrigatório em adjust e reject (vazio ou só espaço)
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'reels_editado';
  begin
    perform public.review_content_item(v_id, 1, 'adjust', '   ', 'Victor');
    assert false, 'ajuste sem comentário devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.review_content_item(v_id, 1, 'reject', null, 'Victor');
    assert false, 'reprovação sem comentário devia ser recusada';
  exception when sqlstate '22023' then null; end;
  assert (select status from public.content_production_items where id = v_id) = 'Aguardando Victor', 'status mudou sem review';
  assert not exists (select 1 from public.content_reviews where item_id = v_id), 'review sem comentário foi gravado';
end $$;

-- 5) decisão inválida, revisor vazio, item inexistente
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'reels_editado';
  begin
    perform public.review_content_item(v_id, 1, 'publish', null, 'Victor');
    assert false, 'decisão inválida devia ser recusada';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, '  ');
    assert false, 'revisor vazio devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.review_content_item(gen_random_uuid(), 1, 'approve', null, 'Victor');
    assert false, 'item inexistente devia ser recusado';
  exception when sqlstate 'P0002' then null; end;
end $$;

-- 6) conflito de versão: o Victor pediu ajuste na v1, o bot mandou a v2 e o
--    Victor (com a tela velha) tenta decidir sobre a v1. Recusa e nada muda.
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'reels_editado';
  r := public.review_content_item(v_id, 1, 'adjust', 'Corta os 3 primeiros segundos', 'Victor');
  assert r.status = 'Ajustar', 'ajuste devia levar a Ajustar';
  r := public.inbox_upsert_item('Reels Editor', '{"code":"RV1","content_kind":"reels_editado","caption":"v2"}');
  assert r.version = 2 and r.status = 'Aguardando Victor', 'bot devia abrir a versão 2';
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, 'Victor');
    assert false, 'versão desatualizada devia ser recusada';
  exception when sqlstate 'PV409' then null; end;
  assert (select status = 'Aguardando Victor' and version = 2 from public.content_production_items where id = v_id),
    'conflito de versão mexeu no item';
  assert (select count(*) from public.content_reviews where item_id = v_id) = 1, 'conflito de versão gravou review';
  -- Com a versão certa passa.
  r := public.review_content_item(v_id, 2, 'approve', null, 'Victor');
  assert r.status = 'Aprovado' and r.version = 2, 'aprovar a versão atual devia passar';
  assert (select version from public.content_reviews where item_id = v_id and decision = 'approve') = 2,
    'review gravado na versão errada';
end $$;

-- 7) Reprovar: vai para Reprovado e depois não aceita mais decisão
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'RV2';
  r := public.review_content_item(v_id, 1, 'reject', 'Fora do tema', 'Victor');
  assert r.status = 'Reprovado', 'reprovar devia levar a Reprovado';
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, 'Victor');
    assert false, 'Reprovado não devia aceitar decisão';
  exception when sqlstate '55000' then null; end;
end $$;
reset role;

-- 8) Agendado e Published recusam (e Aprovado -> Reprovado passa antes disso)
do $$ declare v_id uuid; r public.content_production_items; begin
  select id into v_id from public.content_production_items where code = 'RV1' and content_kind = 'reels_editado';
  update public.content_production_items set status = 'Agendado' where id = v_id;
  begin
    perform public.review_content_item(v_id, 2, 'reject', 'tarde demais', 'Victor');
    assert false, 'Agendado devia recusar';
  exception when sqlstate '55000' then null; end;
  update public.content_production_items set status = 'Published' where id = v_id;
  begin
    perform public.review_content_item(v_id, 2, 'adjust', 'tarde demais', 'Victor');
    assert false, 'Published devia recusar';
  exception when sqlstate '55000' then null; end;
  update public.content_production_items set status = 'Aprovado' where id = v_id;
  r := public.review_content_item(v_id, 2, 'reject', 'Mudou a estratégia', 'Victor');
  assert r.status = 'Reprovado', 'Aprovado devia poder virar Reprovado';
end $$;

-- 9) item feito à mão (sem origin_bot) não passa por aqui
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where title = 'Item antigo';
  update public.content_production_items set status = 'Aguardando Victor' where id = v_id;
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, 'Victor');
    assert false, 'item sem bot devia ser recusado';
  exception when insufficient_privilege then null; end;
  update public.content_production_items set status = 'Not started' where id = v_id;
end $$;

-- 10) anon e authenticated não executam a função
set role anon;
do $$ begin
  begin
    perform public.review_content_item(gen_random_uuid(), 1, 'approve', null, 'Victor');
    assert false, 'anon executou';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
set role authenticated;
do $$ begin
  begin
    perform public.review_content_item(gen_random_uuid(), 1, 'approve', null, 'Victor');
    assert false, 'authenticated executou';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

-- 11) a linha antiga continua intacta
do $$ begin
  assert (select status = 'Not started' and code is null and version = 1 and origin_bot is null
            from public.content_production_items where title = 'Item antigo'), 'linha antiga mudou';
end $$;

select 'PROVA OK' as resultado;
