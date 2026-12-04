-- Prova da migração de pedidos (20261204120000_sala_producao_pedidos.sql).
-- Roda depois das Fases 1 a 4, das capas e dos pedidos. Códigos próprios (PD*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.request_content_derivative(uuid,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.request_content_derivative(uuid,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.request_content_derivative(uuid,text,text,text)', 'execute'), 'authenticated com execute';
  assert not has_table_privilege('anon', 'public.content_production_requests', 'select'), 'anon lê os pedidos';
  assert not has_table_privilege('authenticated', 'public.content_production_requests', 'insert'), 'authenticated grava pedido';
  assert not has_table_privilege('anon', 'public.v_content_request_feed', 'select'), 'anon lê o feed de pedidos';
  assert has_table_privilege('service_role', 'public.v_content_request_feed', 'select'), 'service_role sem o feed';
  assert (select relrowsecurity from pg_class where oid = 'public.content_production_requests'::regclass), 'RLS desligada';
end $$;

set role service_role;

-- Roteiro PD1 aprovado e um Reel PD1 (não é roteiro).
do $$ declare v_id uuid; begin
  perform public.inbox_upsert_item('Showrunner', '{"code":"PD1","content_kind":"roteiro","title":"PD1","script":"gancho"}');
  perform public.inbox_upsert_item('Reels Editor', '{"code":"PD1","content_kind":"reels_editado","title":"PD1 reels"}');
  select id into v_id from public.content_production_items where code = 'PD1' and content_kind = 'roteiro';
  perform public.review_content_item(v_id, 1, 'approve', null, 'Victor');
end $$;

-- 1) pedir carrossel: cria, com o bot certo, sem mexer no roteiro
do $$ declare r record; v_src public.content_production_items; v_after public.content_production_items; begin
  select * into v_src from public.content_production_items where code = 'PD1' and content_kind = 'roteiro';
  select * into r from public.request_content_derivative(v_src.id, 'carrossel', '  foco no slide 3  ', 'Victor');
  assert r.created, 'o primeiro pedido devia ser criado';
  assert r.target_bot = 'Carrossel Twitter', 'carrossel devia ir para o Carrossel Twitter';
  assert r.comment = 'foco no slide 3', 'comentário devia vir sem espaços nas pontas';
  select * into v_after from public.content_production_items where id = v_src.id;
  assert v_after.status = 'Aprovado' and v_after.version = 1 and v_after.updated_at = v_src.updated_at,
    'pedir não devia mudar o roteiro';
end $$;

-- 2) pedir de novo o mesmo tipo: devolve o mesmo pedido, sem duplicar nem trocar o comentário
do $$ declare r record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PD1' and content_kind = 'roteiro';
  select * into r from public.request_content_derivative(v_src, 'carrossel', 'outro comentário', 'Felipe');
  assert not r.created, 'o segundo pedido devia devolver o existente';
  assert r.comment = 'foco no slide 3' and r.requested_by = 'Victor', 'o pedido existente não devia mudar';
  assert (select count(*) from public.content_production_requests where source_item_id = v_src) = 1, 'pedido duplicado';
end $$;

-- 3) reels_avatar vai para o Reels Avatar; post_tweet para o Carrossel Twitter
do $$ declare r record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PD1' and content_kind = 'roteiro';
  select * into r from public.request_content_derivative(v_src, 'reels_avatar', null, 'Victor');
  assert r.target_bot = 'Reels Avatar' and r.comment is null, 'reels_avatar devia ir para o Reels Avatar';
  select * into r from public.request_content_derivative(v_src, 'post_tweet', '', 'Victor');
  assert r.target_bot = 'Carrossel Twitter' and r.comment is null, 'post_tweet devia ir para o Carrossel Twitter';
end $$;

-- 4) recusas: tipo fora da lista, item que não é roteiro, item que não existe, sem quem pediu
do $$ declare v_src uuid; v_reels uuid; begin
  select id into v_src from public.content_production_items where code = 'PD1' and content_kind = 'roteiro';
  select id into v_reels from public.content_production_items where code = 'PD1' and content_kind = 'reels_editado';
  begin
    perform public.request_content_derivative(v_src, 'video_longo', null, 'Victor');
    assert false, 'tipo fora da lista devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_content_derivative(v_reels, 'carrossel', null, 'Victor');
    assert false, 'pedido a partir de um Reel devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_content_derivative('00000000-0000-4000-8000-000000000000', 'carrossel', null, 'Victor');
    assert false, 'item inexistente devia ser recusado';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform public.request_content_derivative(v_src, 'carrossel', null, '  ');
    assert false, 'sem quem pediu devia ser recusado';
  exception when sqlstate '22023' then null; end;
end $$;

-- 5) feed: uma linha por pedido, com o roteiro; delivered vira true quando o bot entrega
do $$ declare v_n int; begin
  select count(*) into v_n from public.v_content_request_feed where code = 'PD1';
  assert v_n = 3, 'o feed devia ter os 3 pedidos';
  assert (select script from public.v_content_request_feed where code = 'PD1' and target_kind = 'carrossel') = 'gancho', 'feed sem o roteiro';
  assert not (select delivered from public.v_content_request_feed where code = 'PD1' and target_kind = 'carrossel'), 'ainda não entregue';
  perform public.inbox_upsert_item('Carrossel Twitter', '{"code":"PD1","content_kind":"carrossel","title":"PD1 carrossel"}');
  assert (select delivered from public.v_content_request_feed where code = 'PD1' and target_kind = 'carrossel'), 'devia estar entregue';
  assert not (select delivered from public.v_content_request_feed where code = 'PD1' and target_kind = 'reels_avatar'), 'reels_avatar não foi entregue';
  -- a entrega liga ao roteiro pelo code (Fase 2)
  assert (select parent_id from public.content_production_items where code = 'PD1' and content_kind = 'carrossel')
       = (select id from public.content_production_items where code = 'PD1' and content_kind = 'roteiro'), 'entrega sem parent_id';
end $$;

reset role;

-- 6) o banco não aceita bot errado para o tipo, nem pela tabela direto
do $$ declare v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PD1' and content_kind = 'roteiro';
  delete from public.content_production_requests where source_item_id = v_src and target_kind = 'post_tweet';
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by)
    values (v_src, 'post_tweet', 'Reels Avatar', 'Victor');
    assert false, 'bot errado para o tipo devia ser recusado';
  exception when check_violation then null; end;
end $$;

select 'PROVA OK' as resultado;
