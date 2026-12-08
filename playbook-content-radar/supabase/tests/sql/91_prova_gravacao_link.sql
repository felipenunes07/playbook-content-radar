-- Prova da migração do vídeo por link do Drive (20261208120000_gravacao_link_drive.sql).
-- Roda depois da gravação (90). Códigos próprios (PL*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.request_recording_link(uuid,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.request_recording_link(uuid,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.request_recording_link(uuid,text,text,text)', 'execute'), 'authenticated com execute';
  -- a função do upload que está no ar não muda de assinatura
  assert has_function_privilege('service_role', 'public.request_recording_edit(uuid,text,text,text)', 'execute'), 'request_recording_edit sumiu';
end $$;

set role service_role;

do $$ begin
  perform public.inbox_upsert_item('Showrunner', '{"code":"PL1","content_kind":"roteiro","title":"PL1","script":"gancho"}');
  perform public.inbox_upsert_item('Showrunner', '{"code":"PL2","content_kind":"roteiro","title":"PL2","script":"gancho"}');
end $$;

-- 1) o link do Drive vira pedido de Reels editado para o Reels Editor, sem arquivo
do $$ declare r record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PL1' and content_kind = 'roteiro';
  select * into r from public.request_recording_link(v_src, ' https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view ', 'corta o começo', 'Victor');
  assert r.created, 'o primeiro envio devia criar o pedido';
  assert r.target_kind = 'reels_editado' and r.target_bot = 'Reels Editor', 'devia ir para o Reels Editor';
  assert r.recording_url = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view', 'devia guardar o link sem espaços';
  assert r.recording_path is null, 'link não tem arquivo no Storage';
end $$;

-- 2) mandar de novo (link ou arquivo): devolve o pedido que existe, com o primeiro link
do $$ declare r record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PL1' and content_kind = 'roteiro';
  select * into r from public.request_recording_link(v_src, 'https://drive.google.com/file/d/2ZzZzZzZzZzZzZzZ/view', null, 'Felipe');
  assert not r.created, 'o segundo envio devia devolver o existente';
  assert r.recording_url = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view' and r.requested_by = 'Victor', 'o pedido existente não devia mudar';
  select * into r from public.request_recording_edit(v_src, 'recordings/' || v_src || '/a.mp4', null, 'Felipe');
  assert not r.created and r.recording_path is null, 'subir arquivo depois do link devia devolver o pedido do link';
  assert (select count(*) from public.content_production_requests where source_item_id = v_src) = 1, 'pedido duplicado';
end $$;

-- 3) recusas: link que não é de arquivo do Drive, sem link, sem quem pediu
do $$ declare v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PL2' and content_kind = 'roteiro';
  begin
    perform public.request_recording_link(v_src, 'https://www.youtube.com/watch?v=abc', null, 'Victor');
    assert false, 'link fora do Drive devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_recording_link(v_src, 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOp', null, 'Victor');
    assert false, 'pasta do Drive devia ser recusada';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_recording_link(v_src, '  ', null, 'Victor');
    assert false, 'sem link devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_recording_link(v_src, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view', null, ' ');
    assert false, 'sem quem pediu devia ser recusado';
  exception when sqlstate '22023' then null; end;
end $$;

-- 4) o feed do bot traz o link
do $$ declare v_row record; v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PL1' and content_kind = 'roteiro';
  select * into v_row from public.v_content_request_feed where source_item_id = v_src and target_kind = 'reels_editado';
  assert v_row.recording_url = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view', 'feed sem o link';
  assert v_row.recording_path is null, 'feed com arquivo que não existe';
end $$;

reset role;

-- 5) pela tabela direto: Reels editado com arquivo E link, link fora do Drive, link em outro tipo
do $$ declare v_src uuid; begin
  select id into v_src from public.content_production_items where code = 'PL2' and content_kind = 'roteiro';
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by, recording_path, recording_url)
    values (v_src, 'reels_editado', 'Reels Editor', 'Victor', 'recordings/' || v_src || '/a.mp4', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view');
    assert false, 'arquivo e link juntos deviam ser recusados';
  exception when check_violation then null; end;
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by, recording_url)
    values (v_src, 'reels_editado', 'Reels Editor', 'Victor', 'https://example.com/v.mp4');
    assert false, 'link fora do Drive devia ser recusado pela tabela';
  exception when check_violation then null; end;
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by, recording_url)
    values (v_src, 'post_tweet', 'Carrossel Twitter', 'Victor', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view');
    assert false, 'link em post tweet devia ser recusado';
  exception when check_violation then null; end;
  begin
    insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by)
    values (v_src, 'reels_editado', 'Reels Editor', 'Victor');
    assert false, 'Reels editado sem vídeo nem link devia ser recusado';
  exception when check_violation then null; end;
end $$;

select 'PROVA OK' as resultado;
