-- Prova da migração de andamento e novidades (20261205130000_sala_producao_andamento.sql).
-- Roda depois das Fases 1 a 4, das capas e dos pedidos. Códigos próprios (PA*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.inbox_set_progress(text,text,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.inbox_set_progress(text,text,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.inbox_set_progress(text,text,text,text,text)', 'execute'), 'authenticated com execute';
  assert not has_table_privilege('anon', 'public.content_item_progress', 'select'), 'anon lê o andamento';
  assert not has_table_privilege('authenticated', 'public.content_item_progress', 'insert'), 'authenticated grava andamento';
  assert not has_table_privilege('service_role', 'public.content_item_progress', 'update'), 'andamento devia ser só inserção';
  assert not has_table_privilege('anon', 'public.v_content_news', 'select'), 'anon lê as novidades';
  assert has_table_privilege('service_role', 'public.v_content_news', 'select'), 'service_role sem as novidades';
  assert (select relrowsecurity from pg_class where oid = 'public.content_item_progress'::regclass), 'RLS desligada';
end $$;

set role service_role;

-- Reel PA1 do Reels Editor: v1, ajuste, v2.
do $$ declare v_id uuid; begin
  perform public.inbox_upsert_item('Reels Editor', '{"code":"PA1","content_kind":"reels_editado","title":"PA1","caption":"v1"}');
  select id into v_id from public.content_production_items where code = 'PA1';
  perform public.review_content_item(v_id, 1, 'adjust', 'Corta o começo', 'Victor');
end $$;

-- 1) recebido e em_producao gravam bot, versão atual e mensagem aparada
do $$ declare r public.content_item_progress; begin
  r := public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'recebido', null);
  assert r.status = 'recebido' and r.version = 1 and r.bot = 'Reels Editor' and r.message is null, 'recebido errado';
  r := public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'em_producao', '  cortando o gancho  ');
  assert r.status = 'em_producao' and r.message = 'cortando o gancho', 'em_producao errado';
end $$;

-- 2) andamento não mexe no item
do $$ declare v_before public.content_production_items; v_after public.content_production_items; begin
  select * into v_before from public.content_production_items where code = 'PA1';
  perform public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'em_producao', null);
  select * into v_after from public.content_production_items where code = 'PA1';
  assert v_after.status = v_before.status and v_after.version = v_before.version
     and v_after.updated_at = v_before.updated_at and v_after.status_changed_at = v_before.status_changed_at,
    'set_progress não devia mudar o item';
end $$;

-- 3) recusas
do $$ begin
  begin
    perform public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'bloqueado', '   ');
    assert false, 'bloqueado sem motivo devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'pronto', null);
    assert false, 'status desconhecido devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.inbox_set_progress('  ', 'PA1', 'reels_editado', 'recebido', null);
    assert false, 'sem bot devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'recebido', repeat('x', 281));
    assert false, 'mensagem longa devia ser recusada';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.inbox_set_progress('Reels Editor', 'NAOEXISTE', 'reels_editado', 'recebido', null);
    assert false, 'item inexistente devia ser recusado';
  exception when sqlstate 'P0002' then null; end;
end $$;

-- 4) bloqueado com motivo entra nas novidades
do $$ declare n int; begin
  perform public.inbox_set_progress('Reels Editor', 'PA1', 'reels_editado', 'bloqueado', 'Falta o vídeo bruto');
  select count(*) into n from public.v_content_news
   where code = 'PA1' and kind = 'bloqueado' and detail = 'Falta o vídeo bruto' and version = 1;
  assert n = 1, 'bloqueado devia aparecer nas novidades';
end $$;

-- 5) v2 entregue: novidades têm v1 e v2; aprovar, agendar e publicar aparecem
do $$ declare v_id uuid; n int; begin
  perform public.inbox_upsert_item('Reels Editor', '{"code":"PA1","content_kind":"reels_editado","title":"PA1","caption":"v2"}');
  select id into v_id from public.content_production_items where code = 'PA1';
  select count(*) into n from public.v_content_news where item_id = v_id and kind = 'nova_versao' and version in (1, 2);
  assert n = 2, 'novidades deviam ter v1 e v2';

  perform public.review_content_item(v_id, 2, 'approve', null, 'Victor');
  perform public.inbox_mark_scheduled('Social Media', 'PA1', 'reels_editado', '2026-12-10 12:00-03');
  select count(*) into n from public.v_content_news where item_id = v_id and kind = 'agendado' and detail is not null;
  assert n = 1, 'agendado devia aparecer com a data';

  perform public.inbox_mark_published('Social Media', 'PA1', 'reels_editado', 'https://instagram.com/p/pa1');
  select count(*) into n from public.v_content_news where item_id = v_id and kind = 'publicado' and detail = 'https://instagram.com/p/pa1';
  assert n = 1, 'publicado devia aparecer com o link';
  select count(*) into n from public.v_content_news where item_id = v_id and kind = 'agendado';
  assert n = 0, 'depois de publicado não fica agendado';
end $$;

reset role;

-- 6) andamento só aceita os três status, nem pela tabela direto
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'PA1';
  begin
    insert into public.content_item_progress (item_id, version, bot, status) values (v_id, 1, 'X', 'pronto');
    assert false, 'status fora da lista devia ser recusado';
  exception when check_violation then null; end;
  begin
    insert into public.content_item_progress (item_id, version, bot, status) values (v_id, 1, 'X', 'bloqueado');
    assert false, 'bloqueado sem motivo devia ser recusado pela tabela';
  exception when check_violation then null; end;
end $$;

select 'PROVA OK' as resultado;
