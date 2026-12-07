-- Pedido ao bot a partir de uma ideia curtida (pedido do Felipe, 06/12).
-- Depende da tabela ideas e das Fases 1 a 4 da Sala de Produção.
--
-- O Victor curte um lead magnet no radar e, no quadro Lead Magnet, pede ao bot
-- Lead Magnet a nossa versão dele. O pedido é gravado aqui (Edge Function
-- production-room), o bot lê (production-inbox, ação requests) e entrega com
-- upsert_item: um ROTEIRO com o code do pedido (LM-XXXXXXXX). É esse code que
-- liga a entrega ao pedido, e a entrega cai na Revisão dos bots como qualquer
-- roteiro.
--
-- Por que roteiro, e não um tipo novo: o tipo de conteúdo é conferido dentro
-- da inbox_upsert_item, que o PR #33 reescreve; um tipo novo entra depois dele.
--
-- O que entra:
--   1) tabela content_idea_requests (um pedido por tipo por ideia);
--   2) função request_idea_content, chamada só pela production-room;
--   3) view v_idea_request_feed, lida pela production-inbox e pela production-room.
-- Pedir NÃO muda a ideia: quem a leva para "Em produção" é a tela.
-- Aditivo: nada que existe muda. Pode rodar de novo. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Pedidos. O bot é fixo por tipo (nome do BOT_INBOX_KEYS):
--    lead_magnet -> Lead Magnet. Espelho em
--    supabase/functions/_shared/ideaRequests.ts (IDEA_REQUEST_BOTS); o teste da
--    migração confere que os dois batem.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.content_idea_requests (
  id uuid primary key default gen_random_uuid(),
  idea_id text not null references public.ideas(id) on delete cascade,
  target_kind text not null,
  target_bot text not null,
  -- O bot entrega com este code (upsert_item, content_kind roteiro).
  code text not null,
  comment text,
  requested_by text not null check (length(btrim(requested_by)) > 0),
  created_at timestamptz not null default now(),
  -- Pedir de novo devolve o pedido que já existe (toque duplo, duas abas).
  constraint content_idea_requests_one_per_kind unique (idea_id, target_kind),
  constraint content_idea_requests_code_key unique (code),
  constraint content_idea_requests_bot_check check (target_kind = 'lead_magnet' and target_bot = 'Lead Magnet'),
  constraint content_idea_requests_code_check check (code ~ '^LM-[0-9A-F]{8}$')
);

comment on table public.content_idea_requests is
  'Pedido do Victor para um bot fazer a nossa versão de uma ideia curtida (hoje só o Lead Magnet). Um por tipo por ideia';
comment on column public.content_idea_requests.code is
  'Code que o bot usa no upsert_item (content_kind roteiro); liga a entrega ao pedido';
comment on column public.content_idea_requests.comment is 'Observação opcional do Victor para o bot';

create index if not exists content_idea_requests_bot_created_idx
  on public.content_idea_requests (target_bot, created_at, id);

-- Sem acesso pelo navegador: RLS ligada sem políticas. Quem lê e escreve são
-- as Edge Functions com a service key.
alter table public.content_idea_requests enable row level security;
revoke all on public.content_idea_requests from public, anon, authenticated;
grant select, insert on public.content_idea_requests to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) request_idea_content: grava o pedido numa transação só.
--
-- Regras:
--   - a ideia precisa existir (P0002);
--   - target_kind só lead_magnet (22023);
--   - requested_by obrigatório (22023). Quem pode pedir (BOT_REVIEWERS) é
--     conferido pela Edge Function, como na decisão;
--   - idempotente: se já existe pedido desse tipo para a ideia, devolve o
--     existente com created = false e não muda nada (nem o comentário).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.request_idea_content(
  p_idea_id text,
  p_target_kind text,
  p_comment text,
  p_requested_by text
)
returns table (
  id uuid,
  idea_id text,
  target_kind text,
  target_bot text,
  code text,
  comment text,
  requested_by text,
  created_at timestamptz,
  created boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_idea_id text := nullif(btrim(p_idea_id), '');
  v_by text := nullif(btrim(p_requested_by), '');
  v_comment text := nullif(btrim(p_comment), '');
  v_bot text;
  v_id uuid := gen_random_uuid();
  v_req public.content_idea_requests;
  v_created boolean := true;
begin
  if v_idea_id is null then
    raise exception 'ideia é obrigatória' using errcode = '22023';
  end if;
  v_bot := case p_target_kind when 'lead_magnet' then 'Lead Magnet' end;
  if v_bot is null then
    raise exception 'tipo inválido: % (use lead_magnet)', coalesce(p_target_kind, 'vazio') using errcode = '22023';
  end if;
  if v_by is null then
    raise exception 'quem pediu é obrigatório' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ideas i where i.id = v_idea_id) then
    raise exception 'ideia % não existe', v_idea_id using errcode = 'P0002';
  end if;

  insert into public.content_idea_requests as r (id, idea_id, target_kind, target_bot, code, comment, requested_by)
  values (v_id, v_idea_id, p_target_kind, v_bot, 'LM-' || upper(left(replace(v_id::text, '-', ''), 8)), v_comment, v_by)
  on conflict on constraint content_idea_requests_one_per_kind do nothing
  returning r.* into v_req;

  if v_req.id is null then
    v_created := false;
    select * into v_req
      from public.content_idea_requests r
     where r.idea_id = v_idea_id and r.target_kind = p_target_kind;
  end if;

  return query select v_req.id, v_req.idea_id, v_req.target_kind, v_req.target_bot, v_req.code,
    v_req.comment, v_req.requested_by, v_req.created_at, v_created;
end;
$$;

comment on function public.request_idea_content(text, text, text, text) is
  'Pedido do Victor a partir de uma ideia curtida (idempotente por tipo). Só a Edge Function production-room (service role)';

revoke execute on function public.request_idea_content(text, text, text, text) from public, anon, authenticated;
grant execute on function public.request_idea_content(text, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Feed de pedidos: uma linha por pedido, com a ideia como está agora e a
--    entrega, se o bot já mandou (roteiro com o code do pedido).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.v_idea_request_feed
with (security_invoker = true)
as
select
  r.id as request_id,
  r.created_at,
  r.target_kind,
  r.target_bot,
  r.code,
  r.comment,
  r.requested_by,
  i.id as idea_id,
  i.title,
  i.linkedin_url,
  i.summary,
  i.playbook_angle,
  i.category,
  i.source_author,
  i.author_headline,
  i.image_url,
  d.id is not null as delivered,
  d.id as delivered_item_id,
  d.status as delivered_status,
  d.title as delivered_title
from public.content_idea_requests r
join public.ideas i on i.id = r.idea_id
left join lateral (
  select x.id, x.status, x.title
    from public.content_production_items x
   where x.code = r.code and x.content_kind = 'roteiro'
   limit 1
) d on true;

comment on view public.v_idea_request_feed is
  'Uma linha por pedido a partir de ideia, com a ideia e a entrega. Lida só pelas Edge Functions (service key)';

revoke all on public.v_idea_request_feed from public, anon, authenticated;
grant select on public.v_idea_request_feed to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual; apaga os pedidos já feitos)
-- ─────────────────────────────────────────────────────────────────────────────
-- drop view if exists public.v_idea_request_feed;
-- drop function if exists public.request_idea_content(text, text, text, text);
-- drop table if exists public.content_idea_requests;
