-- Prova da migração da gravação do Victor (20261207130000_gravacao_do_victor.sql).
-- Roda depois dos pedidos. Códigos próprios (PG*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.request_recording_edit(uuid,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.request_recording_edit(uuid,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.request_recording_edit(uuid,text,text,text)', 'execute'), 'authenticated com execute';
  -- a função de pedido que está no ar não muda de assinatura
  assert has_function_privilege('service_role', 'public.request_content_derivative(uuid,text,text,text)', 'execute'), 'request_content_derivative sumiu';
  assert (select 'video/quicktime' = any(allowed_mime_types) from storage.buckets where id = 'bot-deliveries'), 'bucket sem .mov';
  assert (select 'video/mp4' = any(allowed_mime_types) from storage.buckets where id = 'bot-deliveries'), 'bucket perdeu o mp4';
end $$;

set role service_role;

do $$ begin
  perform public.inbox_upsert_item('Showrunner', '{"code":"PG1","content_kind":"roteiro","title":"PG1","script":"gancho"}');
  perform public.inbox_upsert_item('Reels Editor', '{"code":"PG2","content_kind":"reels_editado","title":"PG2 reels"}');
end $$;

-- 1) o vídeo do roteiro vira pedido de Reels editado para o Reels Editor, sem mexer no roteiro
do $$ declare r record; v_src public.content_production_items; v_after public.content_production_items; begin
  select * into v_src from public.content_production_items where code = 'PG1' and content_kind = 'roteiro';
  select * into r from public.request_recording_edit(v_src.id, 'recordings/' || v_src.id || '/a.mp4', '  corta o começo  ', 'Victor');
  assert r.created, 'o primeiro envio devia criar o pedido';
  assert r.target_kind = 'reels_editado' and r.target_bot = 'Reels Editor', 'devia ir para o Reels Editor';
  assert r.recording_path = 'recordings/' || v_src.id || '/a.mp4', 'devia guardar o path do vídeo';
  assert r.comment = 'corta o começo', 'comentário devia vir sem espaços nas pontas';
  select * into v_after from public.content_production_items where id = v_src.id;
  assert v_after.status = v_src.status and v_after.version = v_src.version and v_after.updated_at = v_src.updated_at,
    'enviar o vídeo não devia mudar o roteiro';
end $$;

-- 2) mandar de novo: devolve o pedido que existe, com o primeiro vídeo
do $$ declare r record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PG1' and content_kind = 'roteiro';
  select * into r from public.request_recording_edit(v_src, 'recordings/' || v_src || '/b.mp4', null, 'Felipe');
  assert not r.created, 'o segundo envio devia devolver o existente';
  assert r.recording_path = 'recordings/' || v_src || '/a.mp4' and r.requested_by = 'Victor', 'o pedido existente não devia mudar';
  assert (select count(*) from public.content_production_requests where source_item_id = v_src) = 1, 'pedido duplicado';
end $$;

-- 3) recusas: vídeo de outro roteiro, sem vídeo, a partir de um Reel, sem quem pediu
do $$ declare v_src uuid; v_reels uuid; begin
  select id into v_src from public.content_production_items where code = 'PG1' and content_kind = 'roteiro';
  select id into v_reels from public.content_production_items where code = 'PG2' and content_kind = 'reels_editado';
  begin
    perform public.request_recording_edit(v_src, 'recordings/00000000-0000-4000-8000-000000000000/a.mp4', null, 'Victor');
    assert false, 'vídeo de outro roteiro devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_recording_edit(v_src, '  ', null, 'Victor');
    assert false, 'sem vídeo devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_recording_edit(v_reels, 'recordings/' || v_reels || '/a.mp4', null, 'Victor');
    assert false, 'gravação a partir de um Reel devia ser recusada';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_recording_edit(v_src, 'recordings/' || v_src || '/a.mp4', null, ' ');
    assert false, 'sem quem pediu devia ser recusado';
  exception when sqlstate '22023' then null; end;
end $$;

-- 4) o caminho antigo continua recusando reels_editado: sem vídeo não existe Reels editado
do $$ declare v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PG1' and content_kind = 'roteiro';
  begin
    perform public.request_content_derivative(v_src, 'reels_editado', null, 'Victor');
    assert false, 'request_content_derivative não devia aceitar reels_editado';
  exception when sqlstate '22023' then null; end;
end $$;

-- 5) o feed do bot traz o vídeo e marca entregue quando o Reels editado chega
do $$ declare v_row record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PG1' and content_kind = 'roteiro';
  select * into v_row from public.v_content_request_feed where source_item_id = v_src and target_kind = 'reels_editado';
  assert v_row.recording_path = 'recordings/' || v_src || '/a.mp4', 'feed sem o vídeo';
  assert v_row.target_bot = 'Reels Editor' and not v_row.delivered, 'feed devia mostrar o pedido aberto';
  perform public.inbox_upsert_item('Reels Editor', '{"code":"PG1","content_kind":"reels_editado","title":"PG1 reels"}');
  select * into v_row from public.v_content_request_feed where source_item_id = v_src and target_kind = 'reels_editado';
  assert v_row.delivered, 'feed devia marcar entregue';
end $$;

reset role;

-- 6) o banco não aceita Reels editado sem vídeo, vídeo em outro tipo, nem bot errado, nem pela tabela direto
do $$ declare v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PG1' and content_kind = 'roteiro';
  delete from public.content_production_requests where source_item_id = v_src;
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by)
    values (v_src, 'reels_editado', 'Reels Editor', 'Victor');
    assert false, 'Reels editado sem vídeo devia ser recusado';
  exception when check_violation then null; end;
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by, recording_path)
    values (v_src, 'post_tweet', 'Carrossel Twitter', 'Victor', 'recordings/' || v_src || '/a.mp4');
    assert false, 'vídeo em post tweet devia ser recusado';
  exception when check_violation then null; end;
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by, recording_path)
    values (v_src, 'reels_editado', 'Reels Avatar', 'Victor', 'recordings/' || v_src || '/a.mp4');
    assert false, 'bot errado para o Reels editado devia ser recusado';
  exception when check_violation then null; end;
end $$;

select 'PROVA OK' as resultado;
