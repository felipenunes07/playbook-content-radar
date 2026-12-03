-- Prova da migração de capas (20261203120000_sala_producao_capas.sql).
-- Roda depois das Fases 1 a 4 e da migração de capas. Códigos próprios (CP*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.review_content_item(uuid,int,text,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.review_content_item(uuid,int,text,text,text,text)', 'execute'), 'anon com execute';
  assert not exists (select 1 from pg_proc where proname = 'review_content_item' and pronargs = 5), 'a assinatura antiga devia sair';
  assert exists (select 1 from information_schema.columns
                  where table_name = 'v_content_review_feed' and column_name = 'cover_path'), 'feed sem cover_path';
end $$;

set role service_role;

-- Carrossel com 2 cards e 3 opções de capa; roteiro sem capa.
do $$ begin
  perform public.inbox_upsert_item('Carrossel Twitter', jsonb_build_object(
    'code', 'CP1', 'content_kind', 'carrossel', 'title', 'CP1',
    'attachments', jsonb_build_array(
      jsonb_build_object('kind','image','provider','storage','path','items/a/v1/card1.png','order',1),
      jsonb_build_object('kind','image','provider','storage','path','items/a/v1/card2.png','order',2),
      jsonb_build_object('kind','image','provider','storage','path','items/a/v1/capaA.png','order',1,'role','cover_option'),
      jsonb_build_object('kind','image','provider','storage','path','items/a/v1/capaB.png','order',2,'role','cover_option'),
      jsonb_build_object('kind','image','provider','storage','path','items/a/v1/capaC.png','order',3,'role','cover_option'))));
  perform public.inbox_upsert_item('Showrunner', '{"code":"CP2","content_kind":"roteiro","title":"CP2","script":"x"}');
end $$;

-- 1) aprovar sem escolher capa: recusa
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'CP1';
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, 'Victor');
    assert false, 'aprovar sem capa devia ser recusado';
  exception when sqlstate '22023' then null; end;
  assert (select status from public.content_production_items where id = v_id) = 'Aguardando Victor', 'status não devia mudar';
end $$;

-- 2) capa que não é opção (um card): recusa
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'CP1';
  begin
    perform public.review_content_item(v_id, 1, 'adjust', 'troca', 'Victor', 'items/a/v1/card1.png');
    assert false, 'capa fora das opções devia ser recusada';
  exception when sqlstate '22023' then null; end;
end $$;

-- 3) pedir ajuste escolhendo a capa B: grava no item e no review
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'CP1';
  r := public.review_content_item(v_id, 1, 'adjust', 'texto do card 2', 'Victor', 'items/a/v1/capaB.png');
  assert r.status = 'Ajustar' and r.cover_path = 'items/a/v1/capaB.png', 'capa devia ficar no item';
  assert (select cover_path from public.v_content_review_feed where item_id = v_id) = 'items/a/v1/capaB.png', 'feed sem a capa';
end $$;

-- 4) aprovar depois sem mandar capa: vale a escolhida antes
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'CP1';
  r := public.review_content_item(v_id, 1, 'approve', null, 'Victor');
  assert r.status = 'Aprovado' and r.cover_path = 'items/a/v1/capaB.png', 'aprovar devia manter a capa B';
  assert (select count(*) from public.content_reviews where item_id = v_id and cover_path = 'items/a/v1/capaB.png') = 2,
    'os dois reviews deviam registrar a capa B';
end $$;

-- 5) item sem opções de capa aprova sem capa; capa mandada é recusada
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'CP2';
  begin
    perform public.review_content_item(v_id, 1, 'approve', null, 'Victor', 'items/a/v1/capaB.png');
    assert false, 'capa num item sem opções devia ser recusada';
  exception when sqlstate '22023' then null; end;
  r := public.review_content_item(v_id, 1, 'approve', null, 'Victor');
  assert r.status = 'Aprovado' and r.cover_path is null, 'roteiro devia aprovar sem capa';
end $$;

reset role;

select 'PROVA OK' as resultado;
