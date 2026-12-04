-- Sala de Produção: pedidos do Victor a partir de um roteiro (pedido do Felipe, 04/12).
-- Depende das Fases 1 a 4 e das capas.
--
-- O Victor gosta de um roteiro e quer, a partir dele, um carrossel, um Reels com
-- avatar ou um post tweet. Ele pede na tela (Edge Function production-room), o
-- bot certo lê o pedido (production-inbox, ação requests), monta e entrega com
-- upsert_item usando o code do roteiro. O mesmo code liga a entrega ao roteiro
-- (parent_id, Fase 2), e é assim que a tela sabe que o pedido foi entregue.
--
-- O que entra:
--   1) tabela content_production_requests (um pedido por tipo por roteiro);
--   2) função request_content_derivative, chamada só pela production-room;
--   3) view v_content_request_feed, lida só pela production-inbox.
-- Pedir NÃO aprova nem muda o status do roteiro.
-- Aditivo: nada que existe muda. Pode rodar de novo. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Pedidos. O bot que monta é fixo por tipo (nomes do BOT_INBOX_KEYS):
--    carrossel e post_tweet -> Carrossel Twitter; reels_avatar -> Reels Avatar.
--    Espelho em supabase/functions/_shared/productionRoom.ts (DERIVATIVE_BOTS);
--    a prova em supabase/tests confere que os dois batem.
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.content_production_requests (
  id uuid primary key default gen_random_uuid(),
  source_item_id uuid not null references public.content_production_items(id) on delete cascade,
  target_kind text not null check (target_kind in ('carrossel', 'reels_avatar', 'post_tweet')),
  target_bot text not null,
  comment text,
  requested_by text not null check (length(btrim(requested_by)) > 0),
  created_at timestamptz not null default now(),
  -- Pedir de novo o mesmo tipo devolve o pedido que já existe (toque duplo,
  -- duas abas): um roteiro nunca gera dois carrosséis por engano.
  constraint content_production_requests_one_per_kind unique (source_item_id, target_kind),
  constraint content_production_requests_bot_check check (
    (target_kind in ('carrossel', 'post_tweet') and target_bot = 'Carrossel Twitter')
    or (target_kind = 'reels_avatar' and target_bot = 'Reels Avatar')
  )
);

comment on table public.content_production_requests is
  'Pedido do Victor para um bot montar carrossel, Reels com avatar ou post tweet a partir de um roteiro. Um por tipo por roteiro';
comment on column public.content_production_requests.target_bot is
  'Bot que monta (nome do BOT_INBOX_KEYS). Definido pelo tipo, nunca pelo navegador';
comment on column public.content_production_requests.comment is 'Observação opcional do Victor para o bot';

-- O bot lê por ordem de chegada (feed com since).
create index if not exists content_production_requests_bot_created_idx
  on public.content_production_requests (target_bot, created_at, id);

-- Sem acesso pelo navegador, como content_reviews: RLS ligada sem políticas.
-- Quem lê e escreve são as Edge Functions com a service key.
alter table public.content_production_requests enable row level security;
revoke all on public.content_production_requests from public, anon, authenticated;
grant select, insert on public.content_production_requests to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) request_content_derivative: grava o pedido numa transação só.
--
-- Regras:
--   - o item de origem precisa existir (P0002), ser de bot (42501) e ser um
--     roteiro com code (22023): é o code que liga a entrega ao roteiro;
--   - target_kind só carrossel, reels_avatar ou post_tweet (22023);
--   - requested_by obrigatório (22023). Quem pode pedir (BOT_REVIEWERS) é
--     conferido pela Edge Function, como na decisão;
--   - idempotente: se já existe pedido desse tipo para o roteiro, devolve o
--     existente com created = false e não muda nada (nem o comentário).
-- Não mexe no roteiro: status, versão e updated_at ficam como estão.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.request_content_derivative(
  p_item_id uuid,
  p_target_kind text,
  p_comment text,
  p_requested_by text
)
returns table (
  id uuid,
  source_item_id uuid,
  target_kind text,
  target_bot text,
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
  v_src public.content_production_items;
  v_req public.content_production_requests;
  v_by text := nullif(btrim(p_requested_by), '');
  v_comment text := nullif(btrim(p_comment), '');
  v_bot text;
  v_created boolean := true;
begin
  if p_item_id is null then
    raise exception 'roteiro é obrigatório' using errcode = '22023';
  end if;
  v_bot := case p_target_kind
             when 'carrossel' then 'Carrossel Twitter'
             when 'post_tweet' then 'Carrossel Twitter'
             when 'reels_avatar' then 'Reels Avatar'
           end;
  if v_bot is null then
    raise exception 'tipo inválido: % (use carrossel, reels_avatar ou post_tweet)', coalesce(p_target_kind, 'vazio')
      using errcode = '22023';
  end if;
  if v_by is null then
    raise exception 'quem pediu é obrigatório' using errcode = '22023';
  end if;

  select * into v_src from public.content_production_items i where i.id = p_item_id;
  if not found then
    raise exception 'item % não existe', p_item_id using errcode = 'P0002';
  end if;
  if v_src.origin_bot is null then
    raise exception 'item % não veio de um bot', p_item_id using errcode = '42501';
  end if;
  if v_src.content_kind is distinct from 'roteiro' or v_src.code is null then
    raise exception 'só dá para pedir a partir de um roteiro (este item é %)', coalesce(v_src.content_kind, 'sem tipo')
      using errcode = '22023';
  end if;

  insert into public.content_production_requests as r (source_item_id, target_kind, target_bot, comment, requested_by)
  values (v_src.id, p_target_kind, v_bot, v_comment, v_by)
  on conflict on constraint content_production_requests_one_per_kind do nothing
  returning r.* into v_req;

  if v_req.id is null then
    v_created := false;
    select * into v_req
      from public.content_production_requests r
     where r.source_item_id = v_src.id and r.target_kind = p_target_kind;
  end if;

  return query select v_req.id, v_req.source_item_id, v_req.target_kind, v_req.target_bot,
    v_req.comment, v_req.requested_by, v_req.created_at, v_created;
end;
$$;

comment on function public.request_content_derivative(uuid, text, text, text) is
  'Pedido do Victor a partir de um roteiro (idempotente por tipo). Só a Edge Function production-room (service role)';

revoke execute on function public.request_content_derivative(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.request_content_derivative(uuid, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Feed de pedidos para os bots: uma linha por pedido, com o roteiro como
--    está agora e se a entrega já existe (mesmo code + content_kind pedido).
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.v_content_request_feed
with (security_invoker = true)
as
select
  r.id as request_id,
  r.created_at,
  r.target_kind,
  r.target_bot,
  r.comment,
  r.requested_by,
  i.id as source_item_id,
  i.code,
  i.title,
  i.script,
  i.caption,
  i.source_links,
  i.inspiration,
  i.version,
  i.status,
  exists (
    select 1 from public.content_production_items d
     where d.code = i.code and d.content_kind = r.target_kind
  ) as delivered
from public.content_production_requests r
join public.content_production_items i on i.id = r.source_item_id;

comment on view public.v_content_request_feed is
  'Uma linha por pedido do Victor, com o roteiro atual e delivered. Lida só pela Edge Function production-inbox (service key)';

revoke all on public.v_content_request_feed from public, anon, authenticated;
grant select on public.v_content_request_feed to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual; apaga os pedidos já feitos)
-- ─────────────────────────────────────────────────────────────────────────────
-- drop view if exists public.v_content_request_feed;
-- drop function if exists public.request_content_derivative(uuid, text, text, text);
-- drop table if exists public.content_production_requests;
