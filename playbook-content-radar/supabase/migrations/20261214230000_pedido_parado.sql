-- ─────────────────────────────────────────────────────────────────────────────
-- Pedido parado: o hub avisa o bot de novo sozinho (Felipe, 14/12/2026).
--
-- R09 e R10: o Victor mandou a gravação em 09/12, o Reels Editor começou
-- ("render final em andamento") e parou. Ninguém avisou de novo por 5 dias.
--
-- A cada 30 min o pg_cron chama a production-room (ação nudge_stuck). Ela pega
-- os pedidos de stuck_production_requests e avisa o bot dono de cada um, como
-- o botão "Avisar o bot de novo". Cada tentativa fica em content_request_nudges.
--
-- Pedido parado:
--   - sem entrega (nenhum item com o code do roteiro e o tipo pedido);
--   - feito há mais de 3 h e há menos de 30 dias;
--   - o bot dele não mandou andamento do roteiro nas últimas 3 h;
--   - menos de 3 avisos automáticos, e o último há mais de 6 h.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_request_nudges (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.content_production_requests(id) on delete cascade,
  ok boolean not null,
  reason text,
  created_at timestamptz not null default now()
);

comment on table public.content_request_nudges is
  'Cada aviso automático de pedido parado (production-room, ação nudge_stuck): se chegou ao bot e por que não';

create index if not exists content_request_nudges_request_idx
  on public.content_request_nudges (request_id, created_at desc);

alter table public.content_request_nudges enable row level security;
revoke all on public.content_request_nudges from public, anon, authenticated;
grant select, insert on public.content_request_nudges to service_role;

create or replace function public.stuck_production_requests(p_limit int default 10)
returns setof uuid
language sql
stable
security definer
set search_path = public
as $$
  select r.id
    from public.content_production_requests r
    join public.content_production_items s on s.id = r.source_item_id
   where s.code is not null
     and r.created_at < now() - interval '3 hours'
     and r.created_at > now() - interval '30 days'
     and not exists (
       select 1 from public.content_production_items d
        where d.code = s.code and d.content_kind = r.target_kind
     )
     and not exists (
       select 1 from public.content_item_progress p
        where p.item_id = r.source_item_id and p.bot = r.target_bot
          and p.created_at > now() - interval '3 hours'
     )
     and (select count(*) from public.content_request_nudges n where n.request_id = r.id) < 3
     and not exists (
       select 1 from public.content_request_nudges n
        where n.request_id = r.id and n.created_at > now() - interval '6 hours'
     )
   order by r.created_at
   limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;

comment on function public.stuck_production_requests(int) is
  'Pedidos sem entrega e sem andamento do bot há 3 h, com menos de 3 avisos automáticos. Só a production-room (service role)';

revoke execute on function public.stuck_production_requests(int) from public, anon, authenticated;
grant execute on function public.stuck_production_requests(int) to service_role;

-- O agendamento (pg_cron) fica em docs/production-inbox.md, "Pedido parado":
-- ele usa a chave cleanup_cron_key do Vault, que não existe no teste local.

-- ROLLBACK (manual):
-- select cron.unschedule('pedido-parado-avisar-bot');
-- drop function if exists public.stuck_production_requests(int);
-- drop table if exists public.content_request_nudges;
