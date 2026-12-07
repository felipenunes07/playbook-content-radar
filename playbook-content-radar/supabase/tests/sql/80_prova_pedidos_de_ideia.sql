-- Prova da migração de pedidos a partir de uma ideia (20261206180000_pedidos_de_ideia.sql).
-- Roda depois da tabela ideas, das Fases 1 a 4 e das capas. Ideias e códigos próprios (PI*).
-- Cada bloco levanta exception se a regra quebrar.

do $$ begin
  assert has_function_privilege('service_role', 'public.request_idea_content(text,text,text,text)', 'execute'), 'service_role sem execute';
  assert not has_function_privilege('anon', 'public.request_idea_content(text,text,text,text)', 'execute'), 'anon com execute';
  assert not has_function_privilege('authenticated', 'public.request_idea_content(text,text,text,text)', 'execute'), 'authenticated com execute';
  assert not has_table_privilege('anon', 'public.content_idea_requests', 'select'), 'anon lê os pedidos';
  assert not has_table_privilege('authenticated', 'public.content_idea_requests', 'insert'), 'authenticated grava pedido';
  assert not has_table_privilege('anon', 'public.v_idea_request_feed', 'select'), 'anon lê o feed de pedidos';
  assert has_table_privilege('service_role', 'public.v_idea_request_feed', 'select'), 'service_role sem o feed';
  assert (select relrowsecurity from pg_class where oid = 'public.content_idea_requests'::regclass), 'RLS desligada';
end $$;

insert into public.ideas (id, title, linkedin_url, summary, playbook_angle, category, source_author, image_url, status, manual_status)
values
  ('PI1', 'Guia de prompts para SDR', 'https://www.linkedin.com/posts/pi1', 'Comente GUIA que eu mando', 'Versão Playbook do guia', 'Vendas', 'Ana Autora', 'https://example.com/pi1.png', 'aprovado', null),
  ('PI2', 'Checklist de outbound', 'https://www.linkedin.com/posts/pi2', null, null, null, null, null, 'aprovado', 'em_producao');

set role service_role;

-- 1) pedir: cria com o bot Lead Magnet e um code LM-XXXXXXXX, sem mexer na ideia
do $$ declare r record; v_before public.ideas; v_after public.ideas; begin
  select * into v_before from public.ideas where id = 'PI1';
  select * into r from public.request_idea_content('PI1', 'lead_magnet', '  foque em SDR B2B  ', 'Victor');
  assert r.created, 'o primeiro pedido devia ser criado';
  assert r.idea_id = 'PI1', 'pedido com a ideia errada';
  assert r.target_bot = 'Lead Magnet', 'lead_magnet devia ir para o bot Lead Magnet';
  assert r.code ~ '^LM-[0-9A-F]{8}$', format('code fora do formato: %s', r.code);
  assert r.comment = 'foque em SDR B2B', 'comentário devia vir sem espaços nas pontas';
  assert r.requested_by = 'Victor', 'quem pediu errado';
  select * into v_after from public.ideas where id = 'PI1';
  assert v_after.status is not distinct from v_before.status
     and v_after.manual_status is not distinct from v_before.manual_status, 'pedir não devia mudar a ideia';
end $$;

-- 2) pedir de novo: devolve o mesmo pedido (mesmo code), sem duplicar nem trocar o comentário
do $$ declare r record; v_code text; begin
  select code into v_code from public.content_idea_requests where idea_id = 'PI1';
  select * into r from public.request_idea_content('PI1', 'lead_magnet', 'outro comentário', 'Felipe');
  assert not r.created, 'o segundo pedido devia devolver o existente';
  assert r.code = v_code and r.comment = 'foque em SDR B2B' and r.requested_by = 'Victor', 'o pedido existente não devia mudar';
  assert (select count(*) from public.content_idea_requests where idea_id = 'PI1') = 1, 'pedido duplicado';
end $$;

-- 3) cada ideia tem o seu code; comentário vazio vira null
do $$ declare r record; begin
  select * into r from public.request_idea_content('PI2', 'lead_magnet', '   ', 'Felipe');
  assert r.created and r.comment is null, 'comentário só com espaço devia virar null';
  assert r.code <> (select code from public.content_idea_requests where idea_id = 'PI1'), 'duas ideias com o mesmo code';
end $$;

-- 4) recusas: tipo fora da lista, ideia que não existe, sem ideia, sem quem pediu
do $$ begin
  begin
    perform public.request_idea_content('PI1', 'carrossel', null, 'Victor');
    assert false, 'tipo fora da lista devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_idea_content('nao-existe', 'lead_magnet', null, 'Victor');
    assert false, 'ideia inexistente devia ser recusada';
  exception when sqlstate 'P0002' then null; end;
  begin
    perform public.request_idea_content('  ', 'lead_magnet', null, 'Victor');
    assert false, 'sem ideia devia ser recusado';
  exception when sqlstate '22023' then null; end;
  begin
    perform public.request_idea_content('PI1', 'lead_magnet', null, '  ');
    assert false, 'sem quem pediu devia ser recusado';
  exception when sqlstate '22023' then null; end;
end $$;

-- 5) feed: uma linha por pedido, com a ideia; entregue quando o bot manda um roteiro com o code do pedido
do $$ declare v_code text; v_item uuid; begin
  select code into v_code from public.content_idea_requests where idea_id = 'PI1';
  assert (select count(*) from public.v_idea_request_feed) = 2, 'o feed devia ter os 2 pedidos';
  assert (select title from public.v_idea_request_feed where code = v_code) = 'Guia de prompts para SDR', 'feed sem o título da ideia';
  assert (select linkedin_url from public.v_idea_request_feed where code = v_code) = 'https://www.linkedin.com/posts/pi1', 'feed sem o link';
  assert (select playbook_angle from public.v_idea_request_feed where code = v_code) = 'Versão Playbook do guia', 'feed sem o ângulo';
  assert not (select delivered from public.v_idea_request_feed where code = v_code), 'ainda não entregue';
  assert (select delivered_item_id from public.v_idea_request_feed where code = v_code) is null, 'item entregue sem entrega';

  perform public.inbox_upsert_item('Lead Magnet', jsonb_build_object(
    'code', v_code, 'content_kind', 'roteiro', 'title', 'Lead magnet: guia de prompts', 'caption', 'Comente GUIA'));
  select id into v_item from public.content_production_items where code = v_code and content_kind = 'roteiro';
  assert (select delivered from public.v_idea_request_feed where code = v_code), 'devia estar entregue';
  assert (select delivered_item_id from public.v_idea_request_feed where code = v_code) = v_item, 'entrega com o item errado';
  assert (select delivered_status from public.v_idea_request_feed where code = v_code) = 'Aguardando Victor', 'entrega devia esperar o Victor';
  assert not (select delivered from public.v_idea_request_feed where idea_id = 'PI2'), 'PI2 não foi entregue';
end $$;

reset role;

-- 6) o banco não aceita bot errado, code fora do formato nem tipo fora da lista, nem pela tabela direto
do $$ begin
  delete from public.content_idea_requests where idea_id = 'PI2';
  begin
    insert into public.content_idea_requests (idea_id, target_kind, target_bot, code, requested_by)
    values ('PI2', 'lead_magnet', 'Carrossel Twitter', 'LM-0000000A', 'Victor');
    assert false, 'bot errado devia ser recusado';
  exception when check_violation then null; end;
  begin
    insert into public.content_idea_requests (idea_id, target_kind, target_bot, code, requested_by)
    values ('PI2', 'lead_magnet', 'Lead Magnet', 'R10', 'Victor');
    assert false, 'code fora do formato devia ser recusado';
  exception when check_violation then null; end;
  begin
    insert into public.content_idea_requests (idea_id, target_kind, target_bot, code, requested_by)
    values ('PI2', 'post_tweet', 'Lead Magnet', 'LM-0000000B', 'Victor');
    assert false, 'tipo fora da lista devia ser recusado';
  exception when check_violation then null; end;
end $$;

-- 7) apagar a ideia apaga o pedido dela
do $$ begin
  delete from public.ideas where id = 'PI1';
  assert (select count(*) from public.content_idea_requests where idea_id = 'PI1') = 0, 'pedido ficou sem ideia';
end $$;

select 'PROVA OK' as resultado;
