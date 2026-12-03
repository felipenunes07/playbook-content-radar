-- Sala de Produção: opções de capa para o Victor escolher (pedido do Felipe, 03/12).
-- Depende das Fases 1 a 4.
--
-- O bot manda as opções de capa como anexos com role = 'cover_option' (fora da
-- ordem dos cards). O Victor escolhe uma na tela e a escolha vai junto com a
-- decisão (review_content_item ganha p_cover_path).
--
-- O que muda:
--   1) content_production_items.cover_path: path da capa escolhida (vale só se
--      ainda for uma das opções da versão atual);
--   2) content_reviews.cover_path: capa escolhida naquela decisão (aparece no feed);
--   3) v_content_review_feed ganha a coluna cover_path no fim;
--   4) review_content_item ganha p_cover_path (default null). Aprovar um item
--      que tem opções de capa exige uma capa escolhida.
-- Aditivo: as linhas atuais não mudam. Pode rodar de novo. Rollback no fim.

alter table public.content_production_items add column if not exists cover_path text;
alter table public.content_reviews add column if not exists cover_path text;

comment on column public.content_production_items.cover_path is
  'Capa escolhida pelo Victor: path de um anexo com role = cover_option';
comment on column public.content_reviews.cover_path is
  'Capa escolhida nesta decisão (null = nenhuma)';

create or replace view public.v_content_review_feed
with (security_invoker = true)
as
select
  r.id as review_id,
  r.created_at,
  r.decision,
  r.comment,
  r.reviewer,
  r.version,
  i.id as item_id,
  i.code,
  i.content_kind,
  i.origin_bot,
  i.title,
  i.status,
  r.cover_path
from public.content_reviews r
join public.content_production_items i on i.id = r.item_id;

revoke all on public.v_content_review_feed from public, anon, authenticated;
grant select on public.v_content_review_feed to service_role;

-- A assinatura muda (parâmetro novo): tira a antiga para não ficar sobrecarga.
drop function if exists public.review_content_item(uuid, int, text, text, text);

create or replace function public.review_content_item(
  p_item_id uuid,
  p_version int,
  p_decision text,
  p_comment text,
  p_reviewer text,
  p_cover_path text default null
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
  v_cover text := nullif(btrim(p_cover_path), '');
  v_options text[];
  v_effective text;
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

  select coalesce(array_agg(a.value->>'path'), '{}')
    into v_options
    from jsonb_array_elements(coalesce(v_cur.attachments, '[]'::jsonb)) a
   where a.value->>'role' = 'cover_option' and a.value->>'path' is not null;

  if v_cover is not null and not (v_cover = any (v_options)) then
    raise exception 'a capa escolhida não é uma das opções desta versão' using errcode = '22023';
  end if;
  -- A escolha de agora vale; senão, a anterior, se ainda for uma opção.
  v_effective := coalesce(v_cover, case when v_cur.cover_path = any (v_options) then v_cur.cover_path end);
  if p_decision = 'approve' and cardinality(v_options) > 0 and v_effective is null then
    raise exception 'escolha a capa antes de aprovar' using errcode = '22023';
  end if;

  insert into public.content_reviews (item_id, version, decision, comment, reviewer, cover_path)
  values (v_cur.id, v_cur.version, p_decision, v_comment, v_reviewer, v_effective);

  update public.content_production_items
     set status = case p_decision
                    when 'approve' then 'Aprovado'
                    when 'adjust' then 'Ajustar'
                    else 'Reprovado'
                  end,
         cover_path = coalesce(v_effective, cover_path)
   where id = v_cur.id
  returning * into v_new;

  return v_new;
end;
$$;

comment on function public.review_content_item(uuid, int, text, text, text, text) is
  'Decisão do Victor sobre a versão atual de um item de bot, com a capa escolhida. Só a Edge Function production-room (service role)';

revoke execute on function public.review_content_item(uuid, int, text, text, text, text) from public, anon, authenticated;
grant execute on function public.review_content_item(uuid, int, text, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual): recriar a função da Fase 3 (20261202140000) e
-- drop function if exists public.review_content_item(uuid, int, text, text, text, text);
-- A view volta com o create da Fase 1 só depois de: drop view public.v_content_review_feed;
-- alter table public.content_reviews drop column if exists cover_path;
-- alter table public.content_production_items drop column if exists cover_path;
