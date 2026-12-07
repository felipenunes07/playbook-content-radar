-- Prova da edição de texto pelo Victor (edit_content_text) e da regra nova do
-- inbox_upsert_item. Roda depois das Fases 1, 2 e 3 e de
-- 20261206120000_revisao_editar_texto.sql. Usa códigos próprios (ED*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.edit_content_text(uuid,int,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.edit_content_text(uuid,int,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.edit_content_text(uuid,int,text,text,text)', 'execute'), 'authenticated com execute';
  assert (select prosecdef and proconfig @> array['search_path=public']
            from pg_proc where proname = 'edit_content_text'), 'devia ser security definer com search_path = public';
end $$;

set role service_role;

do $$ begin
  perform public.inbox_upsert_item('Showrunner', '{"code":"ED1","content_kind":"roteiro","title":"ED1","script":"texto do bot","caption":"legenda do bot"}');
  perform public.inbox_upsert_item('Showrunner', '{"code":"ED2","content_kind":"roteiro","title":"ED2","script":"bot"}');
  perform public.inbox_upsert_item('Showrunner', '{"code":"ED3","content_kind":"roteiro","title":"ED3","script":"bot"}');
end $$;

-- 1) editar: versão nova, a anterior vira histórico com quem editou, status igual
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'ED1';
  r := public.edit_content_text(v_id, 1, '  texto do Victor  ', 'legenda do bot', 'Victor');
  assert r.version = 2, 'edição devia virar versão 2';
  assert r.script = 'texto do Victor', 'roteiro devia ser o do Victor, aparado';
  assert r.caption = 'legenda do bot', 'legenda não mudou';
  assert r.status = 'Aguardando Victor', 'editar não pode mudar o status';
  assert r.edited_by = 'Victor', 'edited_by devia ser Victor';
  assert (select snapshot->>'script' = 'texto do bot' and created_by = 'Victor'
            from public.content_item_versions where item_id = v_id and version = 1), 'versão 1 devia ficar no histórico';
  assert not exists (select 1 from public.content_reviews where item_id = v_id), 'editar não grava decisão';
end $$;

-- 2) mesmo texto de novo: não grava nada
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'ED1';
  r := public.edit_content_text(v_id, 2, 'texto do Victor', 'legenda do bot', 'Victor');
  assert r.version = 2, 'sem mudança não pode subir versão';
  assert (select count(*) from public.content_item_versions where item_id = v_id) = 1, 'sem mudança gravou histórico';
end $$;

-- 3) versão desatualizada: recusa e não muda
do $$ declare v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'ED1';
  begin
    perform public.edit_content_text(v_id, 1, 'outro', null, 'Victor');
    assert false, 'versão desatualizada devia ser recusada';
  exception when sqlstate 'PV409' then null; end;
  assert (select script from public.content_production_items where id = v_id) = 'texto do Victor', 'versão velha mudou o texto';
end $$;

-- 4) o bot reenvia depois da edição: a versão do Victor vira histórico, nunca some
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'ED1';
  r := public.inbox_upsert_item('Showrunner', '{"code":"ED1","content_kind":"roteiro","script":"bot de novo"}');
  assert r.version = 3, 'reenvio do bot sobre texto do Victor devia virar versão 3';
  assert r.edited_by is null, 'versão do bot não tem edited_by';
  assert (select snapshot->>'script' = 'texto do Victor' and created_by = 'Showrunner'
            from public.content_item_versions where item_id = v_id and version = 2), 'texto do Victor devia ficar no histórico';
end $$;

-- 5) sem edição, o bot continua atualizando no lugar a versão não revisada
do $$ declare r public.content_production_items; begin
  r := public.inbox_upsert_item('Showrunner', '{"code":"ED2","content_kind":"roteiro","script":"bot v1 corrigido"}');
  assert r.version = 1, 'versão não revisada e não editada devia atualizar no lugar';
end $$;

-- 6) texto vazio apaga o campo
do $$ declare r public.content_production_items; v_id uuid; begin
  select id into v_id from public.content_production_items where code = 'ED2';
  r := public.edit_content_text(v_id, 1, 'novo', '   ', 'Felipe');
  assert r.caption is null and r.script = 'novo' and r.edited_by = 'Felipe', 'vazio devia virar null';
end $$;

-- 7) Agendado não aceita edição; editor vazio, item inexistente e item à mão recusam
do $$ declare v_id uuid; v_hand uuid; begin
  select id into v_id from public.content_production_items where code = 'ED3';
  reset role;
  update public.content_production_items set status = 'Agendado' where id = v_id;
  insert into public.content_production_items (title, platform, template_key, template_name, status, source, assignee)
  values ('à mão', 'Instagram', 'x', 'x', 'Not started', 'manual', 'Victor') returning id into v_hand;
  set role service_role;
  begin
    perform public.edit_content_text(v_id, 1, 'x', null, 'Victor');
    assert false, 'Agendado devia recusar edição';
  exception when sqlstate '55000' then null; end;
  begin
    perform public.edit_content_text(v_id, 1, 'x', null, '  ');
    assert false, 'editor vazio devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.edit_content_text(gen_random_uuid(), 1, 'x', null, 'Victor');
    assert false, 'item inexistente devia ser recusado';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform public.edit_content_text(v_hand, 1, 'x', null, 'Victor');
    assert false, 'item feito à mão devia ser recusado';
  exception when sqlstate '42501' then null; end;
end $$;

reset role;
select 'PROVA OK' as resultado;
