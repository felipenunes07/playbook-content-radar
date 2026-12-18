-- ─────────────────────────────────────────────────────────────────────────────
-- Conferir a regra "comenta PALAVRA" no próprio Gaio (Felipe, 18/12/2026).
--
-- R10: o Reels foi ao ar às 10h com a regra ainda em rascunho no Gaio. Quem
-- comentou antes das 11:07 ficou sem o Direct. O hub só sabia o que o bot
-- relatava (content_dm_automations); ninguém conferia no Gaio.
--
-- O pg_cron chama a production-room (ação check_dm_rules), que lê cada regra de
-- dm_rules_to_check no Gaio e guarda aqui o que achou. Só lê o Gaio: quem liga
-- ou conserta a regra continua sendo o Social Media.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_dm_rule_checks (
  item_id uuid primary key references public.content_production_items(id) on delete cascade,
  problem text,
  checked_at timestamptz not null default now(),
  alerted_at timestamptz
);

comment on table public.content_dm_rule_checks is
  'Última conferência da regra do Gaio de cada Reels (production-room, check_dm_rules). problem nulo = regra certa; alerted_at = último aviso que chegou ao Social Media';

alter table public.content_dm_rule_checks enable row level security;
revoke all on public.content_dm_rule_checks from public, anon, authenticated;
grant select, insert, update on public.content_dm_rule_checks to service_role;

-- Reels com palavra-chave já agendado, o que foi ao ar há menos de 3 dias e o
-- que ainda está com problema (até a conferência ver que foi resolvido).
create or replace function public.dm_rules_to_check()
returns table (
  item_id uuid, code text, title text, scheduled_at timestamptz, keyword text,
  workflow_id text, problem text, alerted_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, i.code, i.title, i.scheduled_at, m.keyword, a.workflow_id, c.problem, c.alerted_at
    from public.content_production_items i
    join public.content_materials m on m.item_id = i.id
    left join public.content_dm_automations a on a.item_id = i.id
    left join public.content_dm_rule_checks c on c.item_id = i.id
   where i.content_kind = 'reels_editado'
     and i.status in ('Agendado', 'Published', 'Publicado')
     and nullif(btrim(m.keyword), '') is not null
     and (i.scheduled_at > now() - interval '3 days' or c.problem is not null)
   order by i.scheduled_at desc
   limit 50;
$$;

comment on function public.dm_rules_to_check() is
  'Reels com palavra-chave agendados, no ar há menos de 3 dias ou com problema aberto, para conferir a regra no Gaio. Só a production-room (service role)';

revoke execute on function public.dm_rules_to_check() from public, anon, authenticated;
grant execute on function public.dm_rules_to_check() to service_role;

-- O agendamento (pg_cron) fica em docs/production-inbox.md, "Conferir a regra
-- no Gaio": ele usa a chave cleanup_cron_key do Vault.

-- ROLLBACK (manual):
-- select cron.unschedule('conferir-regra-gaio');
-- drop function if exists public.dm_rules_to_check();
-- drop table if exists public.content_dm_rule_checks;
