-- ─────────────────────────────────────────────────────────────────────────────
-- Nova ideia: arquivar (Felipe, 18/12/2026). "Esses que ele salvar lá têm que
-- aparecer no hub, ficar salvos até ele querer arquivar, e os bots têm que ler."
--
-- A aba Salvas mostra rascunhos e ideias mandadas até o Victor arquivar.
-- O bot continua lendo só as mandadas (decisão do Felipe: rascunho não vai ao
-- bot), e deixa de ver a ideia arquivada: v_new_idea_feed some com ela.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_new_ideas add column if not exists archived_at timestamptz;

comment on column public.content_new_ideas.archived_at is
  'Quando o Victor arquivou. null = aparece em Salvas (e, se mandada, o bot lê)';

-- Arquiva rascunho ou mandada. false se não existe ou já estava arquivada.
create or replace function public.archive_new_idea(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.content_new_ideas set archived_at = now() where id = p_id and archived_at is null;
  return found;
end;
$$;

revoke execute on function public.archive_new_idea(uuid) from public, anon, authenticated;
grant execute on function public.archive_new_idea(uuid) to service_role;

-- Mandar um rascunho já arquivado não faz sentido: some da lista e não vai ao bot.
create or replace function public.send_new_idea_draft(
  p_id uuid,
  p_idea text,
  p_requested_by text
)
returns setof public.content_new_ideas
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_requested_by), '');
  v_idea text := nullif(btrim(p_idea), '');
begin
  if v_by is null then
    raise exception 'quem mandou é obrigatório' using errcode = '22023';
  end if;
  if v_idea is null then
    raise exception 'a ideia é obrigatória' using errcode = '22023';
  end if;
  return query
  update public.content_new_ideas
     set idea = v_idea, requested_by = v_by, sent_at = now(), created_at = now()
   where id = p_id and sent_at is null and archived_at is null
  returning *;
end;
$$;

create or replace view public.v_new_idea_feed
with (security_invoker = true)
as
select
  n.id as request_id,
  n.created_at,
  n.code,
  n.target_kind,
  n.target_bot,
  n.idea,
  n.requested_by,
  d.id is not null as delivered,
  d.id as delivered_item_id,
  d.status as delivered_status,
  d.title as delivered_title
from public.content_new_ideas n
left join lateral (
  select x.id, x.status, x.title
    from public.content_production_items x
   where x.code = n.code
     and x.content_kind = case n.target_kind when 'lead_magnet' then 'roteiro' else n.target_kind end
   limit 1
) d on true
where n.sent_at is not null
  and n.archived_at is null;

revoke all on public.v_new_idea_feed from public, anon, authenticated;
grant select on public.v_new_idea_feed to service_role;

-- ROLLBACK (manual): recriar v_new_idea_feed e send_new_idea_draft da
-- 20261214240000_nova_ideia_rascunho.sql, drop function archive_new_idea,
-- drop column archived_at.
