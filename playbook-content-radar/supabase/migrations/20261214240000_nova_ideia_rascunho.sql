-- ─────────────────────────────────────────────────────────────────────────────
-- Nova ideia: rascunho e Lead Magnet (Victor, 14/12/2026).
--
-- "Tive uma ideia de post fundo de funil agora e queria deixar anotado pra
-- começar a trabalhar no post depois." Rascunho = linha com sent_at null: fica
-- na página para o Victor editar e mandar depois, e o bot não vê (a view
-- v_new_idea_feed só traz as mandadas). Ao mandar, created_at vira a hora do
-- envio, porque o bot lê por created_at (production-inbox, `requests`).
--
-- "Se é um lead magnet, criar lá dentro": destino novo lead_magnet, bot Lead
-- Magnet. Ele entrega um ROTEIRO com o code NI- (como nos pedidos das ideias
-- curtidas), então a view liga a entrega por content_kind 'roteiro'.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_new_ideas add column if not exists sent_at timestamptz;
update public.content_new_ideas set sent_at = created_at where sent_at is null;
alter table public.content_new_ideas alter column sent_at set default now();

comment on column public.content_new_ideas.sent_at is
  'Quando foi mandada ao bot. null = rascunho: o bot não vê';

alter table public.content_new_ideas drop constraint if exists content_new_ideas_kind_check;
alter table public.content_new_ideas add constraint content_new_ideas_kind_check
  check (target_kind in ('post_linkedin', 'post_linkedin_fundo', 'roteiro', 'lead_magnet'));

grant update, delete on public.content_new_ideas to service_role;

create or replace function public.new_idea_bot(p_target_kind text)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_target_kind
    when 'post_linkedin' then 'Post LinkedIn'
    when 'post_linkedin_fundo' then 'LinkedIn Fundo de Funil'
    when 'roteiro' then 'Showrunner'
    when 'lead_magnet' then 'Lead Magnet'
  end;
$$;

revoke execute on function public.new_idea_bot(text) from public, anon, authenticated;
grant execute on function public.new_idea_bot(text) to service_role;

create or replace function public.send_new_idea(
  p_target_kind text,
  p_idea text,
  p_requested_by text
)
returns setof public.content_new_ideas
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := gen_random_uuid();
  v_by text := nullif(btrim(p_requested_by), '');
  v_idea text := nullif(btrim(p_idea), '');
  v_bot text := public.new_idea_bot(p_target_kind);
begin
  if v_by is null then
    raise exception 'quem mandou é obrigatório' using errcode = '22023';
  end if;
  if v_idea is null then
    raise exception 'a ideia é obrigatória' using errcode = '22023';
  end if;
  if v_bot is null then
    raise exception 'destino inválido: %', p_target_kind using errcode = '22023';
  end if;
  return query
  insert into public.content_new_ideas (id, code, target_kind, target_bot, idea, requested_by, sent_at)
  values (v_id, 'NI-' || upper(left(replace(v_id::text, '-', ''), 8)), p_target_kind, v_bot, v_idea, v_by, now())
  returning *;
end;
$$;

-- Cria (p_id null) ou atualiza um rascunho. Não devolve nada se o rascunho já foi mandado ou não existe.
create or replace function public.save_new_idea_draft(
  p_target_kind text,
  p_idea text,
  p_requested_by text,
  p_id uuid default null
)
returns setof public.content_new_ideas
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := coalesce(p_id, gen_random_uuid());
  v_by text := nullif(btrim(p_requested_by), '');
  v_idea text := nullif(btrim(p_idea), '');
  v_bot text := public.new_idea_bot(p_target_kind);
begin
  if v_by is null then
    raise exception 'quem anotou é obrigatório' using errcode = '22023';
  end if;
  if v_idea is null then
    raise exception 'a ideia é obrigatória' using errcode = '22023';
  end if;
  if v_bot is null then
    raise exception 'destino inválido: %', p_target_kind using errcode = '22023';
  end if;
  if p_id is not null then
    return query
    update public.content_new_ideas
       set idea = v_idea, requested_by = v_by
     where id = p_id and sent_at is null
    returning *;
    return;
  end if;
  return query
  insert into public.content_new_ideas (id, code, target_kind, target_bot, idea, requested_by, sent_at)
  values (v_id, 'NI-' || upper(left(replace(v_id::text, '-', ''), 8)), p_target_kind, v_bot, v_idea, v_by, null)
  returning *;
end;
$$;

-- Manda o rascunho ao bot com o texto final.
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
   where id = p_id and sent_at is null
  returning *;
end;
$$;

create or replace function public.delete_new_idea_draft(p_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.content_new_ideas where id = p_id and sent_at is null;
  return found;
end;
$$;

revoke execute on function public.save_new_idea_draft(text, text, text, uuid) from public, anon, authenticated;
revoke execute on function public.send_new_idea_draft(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.delete_new_idea_draft(uuid) from public, anon, authenticated;
grant execute on function public.save_new_idea_draft(text, text, text, uuid) to service_role;
grant execute on function public.send_new_idea_draft(uuid, text, text) to service_role;
grant execute on function public.delete_new_idea_draft(uuid) to service_role;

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
where n.sent_at is not null;

revoke all on public.v_new_idea_feed from public, anon, authenticated;
grant select on public.v_new_idea_feed to service_role;

-- ROLLBACK (manual): apagar os rascunhos e as ideias de lead_magnet, recriar a
-- view e o CHECK da 20261214120000_nova_ideia.sql, drop das três funções do
-- rascunho e de new_idea_bot, drop column sent_at.
