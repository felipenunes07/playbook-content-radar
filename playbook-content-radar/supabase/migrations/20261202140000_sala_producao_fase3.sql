-- Sala de Produção, Fase 3: a decisão do Victor (aprovar, pedir ajuste,
-- reprovar) gravada numa transação só.
-- Plano: OpenBot/Shared/playbook-lab/plano-sala-de-producao.md, Fase 3.
-- Depende da Fase 1 (content_reviews) e da Fase 2.
--
-- NÃO APLICADA. Aplicar só depois da revisão do Felipe, depois da Fase 1 e da 2.
--
-- Sem PIN e sem login (decisão do Felipe, 02/12): quem chama é a Edge Function
-- production-room com a service key; ela confere o revisor contra a lista do
-- time antes de chamar esta função.
-- Pode rodar de novo sem efeito colateral. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- review_content_item: grava a decisão e muda o status do item.
--
-- Regras:
--   - p_version precisa ser a versão atual do item. Se o bot mandou uma versão
--     nova enquanto o Victor olhava a antiga, recusa (errcode PV409) e nada
--     muda: a tela recarrega e o Victor decide sobre o que está valendo;
--   - só item de bot (origin_bot preenchido); item feito à mão: 42501;
--   - só aceita item em 'Aguardando Victor', 'Ajustar' ou 'Aprovado'.
--     Aprovado ainda pode virar Ajustar ou Reprovado antes de Agendado.
--     Agendado, Published, Reprovado e os status antigos: 55000.
--     Aprovar o que já está Aprovado também é 55000 (evita review duplicado
--     num toque duplo);
--   - approve -> 'Aprovado', adjust -> 'Ajustar', reject -> 'Reprovado';
--   - comentário obrigatório em adjust e reject (o CHECK de content_reviews
--     também garante, mas aqui o erro sai claro).
-- Erros: 22023 = dado inválido, P0002 = item não existe, 42501 = item não é de
-- bot, 55000 = status não aceita decisão, PV409 = versão desatualizada.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.review_content_item(
  p_item_id uuid,
  p_version int,
  p_decision text,
  p_comment text,
  p_reviewer text
)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
  v_comment text := nullif(btrim(p_comment), '');
  v_reviewer text := nullif(btrim(p_reviewer), '');
begin
  if p_item_id is null or p_version is null then
    raise exception 'item e versão são obrigatórios' using errcode = '22023';
  end if;
  if p_decision is null or p_decision not in ('approve', 'adjust', 'reject') then
    raise exception 'decisão inválida: % (use approve, adjust ou reject)', coalesce(p_decision, 'vazia')
      using errcode = '22023';
  end if;
  if v_reviewer is null then
    raise exception 'revisor é obrigatório' using errcode = '22023';
  end if;
  if p_decision <> 'approve' and v_comment is null then
    raise exception 'comentário é obrigatório para pedir ajuste ou reprovar' using errcode = '22023';
  end if;

  -- Trava a linha: um envio do bot (inbox_upsert_item) e a decisão do Victor
  -- ao mesmo tempo ficam em fila, nunca misturados.
  select * into v_cur
    from public.content_production_items
   where id = p_item_id
   for update;

  if not found then
    raise exception 'item % não existe', p_item_id using errcode = 'P0002';
  end if;
  if v_cur.origin_bot is null then
    raise exception 'item % não veio de um bot; a decisão é feita no Desenvolvimento', p_item_id
      using errcode = '42501';
  end if;
  if v_cur.version <> p_version then
    raise exception 'versão desatualizada: você viu a versão %, a atual é a %', p_version, v_cur.version
      using errcode = 'PV409';
  end if;
  if v_cur.status not in ('Aguardando Victor', 'Ajustar', 'Aprovado') then
    raise exception 'item está %; não aceita decisão', v_cur.status using errcode = '55000';
  end if;
  if v_cur.status = 'Aprovado' and p_decision = 'approve' then
    raise exception 'item já está Aprovado' using errcode = '55000';
  end if;

  insert into public.content_reviews (item_id, version, decision, comment, reviewer)
  values (v_cur.id, v_cur.version, p_decision, v_comment, v_reviewer);

  update public.content_production_items
     set status = case p_decision
                    when 'approve' then 'Aprovado'
                    when 'adjust' then 'Ajustar'
                    else 'Reprovado'
                  end
   where id = v_cur.id
  returning * into v_new;

  return v_new;
end;
$$;

comment on function public.review_content_item(uuid, int, text, text, text) is
  'Decisão do Victor sobre a versão atual de um item de bot. Chamada só pela Edge Function production-room (service role)';

revoke execute on function public.review_content_item(uuid, int, text, text, text) from public, anon, authenticated;
grant execute on function public.review_content_item(uuid, int, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual). As decisões já gravadas em content_reviews ficam.
-- ─────────────────────────────────────────────────────────────────────────────
-- drop function if exists public.review_content_item(uuid, int, text, text, text);
