-- Nova ideia (pedido do Felipe, 14/12/2026): o Victor escreve ou fala uma ideia
-- do zero e manda para o bot da página. Transacional → Post LinkedIn, Fundo de
-- funil → LinkedIn Fundo de Funil, Revisão dos bots → Showrunner (roteiro).
--
-- Mesmo molde da referência (20261209100000_referencias_de_conteudo.sql): a
-- Edge Function production-room grava (send_new_idea) e acorda o bot; o bot lê
-- em `requests` da production-inbox e entrega com upsert_item no content_kind
-- da ideia e com o code dela (NI-XXXXXXXX). O code liga a entrega à ideia.
--
-- O que entra: tabela content_new_ideas, função send_new_idea e view
-- v_new_idea_feed. Aditivo; pode rodar de novo. Rollback no fim, comentado.

create table if not exists public.content_new_ideas (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  -- espelho de NEW_IDEA_BOTS (supabase/functions/_shared/newIdeas.ts)
  target_kind text not null,
  target_bot text not null,
  idea text not null check (length(btrim(idea)) > 0),
  requested_by text not null check (length(btrim(requested_by)) > 0),
  created_at timestamptz not null default now(),
  constraint content_new_ideas_code_key unique (code),
  constraint content_new_ideas_code_check check (code ~ '^NI-[0-9A-F]{8}$'),
  constraint content_new_ideas_kind_check check (target_kind in ('post_linkedin', 'post_linkedin_fundo', 'roteiro'))
);

comment on table public.content_new_ideas is
  'Ideia do zero que o Victor ou o Felipe mandam ao bot da página (escrita ou falada). Uma linha por envio';
comment on column public.content_new_ideas.code is
  'Code que o bot usa no upsert_item (content_kind = target_kind); liga a entrega à ideia';

create index if not exists content_new_ideas_bot_created_idx
  on public.content_new_ideas (target_bot, created_at, id);
create index if not exists content_new_ideas_kind_created_idx
  on public.content_new_ideas (target_kind, created_at desc);

-- Sem acesso pelo navegador: quem lê e escreve são as Edge Functions (service key).
alter table public.content_new_ideas enable row level security;
revoke all on public.content_new_ideas from public, anon, authenticated;
grant select, insert on public.content_new_ideas to service_role;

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
  v_bot text := case p_target_kind
    when 'post_linkedin' then 'Post LinkedIn'
    when 'post_linkedin_fundo' then 'LinkedIn Fundo de Funil'
    when 'roteiro' then 'Showrunner'
  end;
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
  insert into public.content_new_ideas (id, code, target_kind, target_bot, idea, requested_by)
  values (v_id, 'NI-' || upper(left(replace(v_id::text, '-', ''), 8)), p_target_kind, v_bot, v_idea, v_by)
  returning *;
end;
$$;

comment on function public.send_new_idea(text, text, text) is
  'Grava uma ideia do zero para o bot da página. Só a Edge Function production-room (service role)';

revoke execute on function public.send_new_idea(text, text, text) from public, anon, authenticated;
grant execute on function public.send_new_idea(text, text, text) to service_role;

-- Uma linha por ideia, com a entrega se o bot já mandou (item com o code e o tipo).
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
   where x.code = n.code and x.content_kind = n.target_kind
   limit 1
) d on true;

comment on view public.v_new_idea_feed is
  'Uma linha por ideia do zero, com o conteúdo entregue. Lida só pelas Edge Functions (service key)';

revoke all on public.v_new_idea_feed from public, anon, authenticated;
grant select on public.v_new_idea_feed to service_role;

-- ROLLBACK (manual; apaga as ideias mandadas)
-- drop view if exists public.v_new_idea_feed;
-- drop function if exists public.send_new_idea(text, text, text);
-- drop table if exists public.content_new_ideas;
