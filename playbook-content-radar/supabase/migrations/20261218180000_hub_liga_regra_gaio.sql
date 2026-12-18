-- ─────────────────────────────────────────────────────────────────────────────
-- O hub monta, corrige e liga a regra "comenta PALAVRA" no Gaio sozinho
-- (Felipe, 18/12/2026).
--
--   1) content_dm_approvals: a DM exatamente como o Victor aprovou. Antes o
--      texto editado na aprovação só ia no aviso ao bot.
--   2) content_dm_autopilot: a chave geral liga/desliga. Nasce DESLIGADA.
--   3) dm_rules_to_build: o que falta deixar pronto no Gaio.
--
-- Só vale para DM aprovada daqui em diante: R10 e R19 não entram.
-- Aditiva. Só a service_role (production-room).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_dm_approvals (
  item_id uuid primary key references public.content_production_items(id) on delete cascade,
  keyword text not null,
  dm_text text not null,
  button_label text,
  button_url text not null check (button_url ~ '^https://'),
  comment_reply text,
  approved_by text not null,
  approved_at timestamptz not null default now(),
  revoked_at timestamptz,
  rule_stage text check (rule_stage in ('qualquer_post', 'post')),
  rule_synced_at timestamptz
);
comment on table public.content_dm_approvals is
  'DM aprovada pelo Victor, palavra por palavra. rule_stage = até onde o hub levou a regra no Gaio (nulo = falta ligar; post = pronta). revoked_at = pediu ajuste';

create table if not exists public.content_dm_autopilot (
  id boolean primary key default true check (id),
  enabled boolean not null default false,
  updated_by text,
  updated_at timestamptz not null default now()
);
insert into public.content_dm_autopilot (id) values (true) on conflict do nothing;
comment on table public.content_dm_autopilot is
  'Uma linha só: o hub liga a regra do Gaio sozinho? enabled = false volta tudo para o Social Media';

alter table public.content_dm_approvals enable row level security;
alter table public.content_dm_autopilot enable row level security;
revoke all on public.content_dm_approvals, public.content_dm_autopilot from public, anon, authenticated;
grant select, insert, update on public.content_dm_approvals to service_role;
grant select, update on public.content_dm_autopilot to service_role;

-- DM aprovada, sem ajuste pedido depois, que ainda não foi limitada ao Reels.
-- Já ligada para qualquer post, só volta quando o Reels vai ao ar.
create or replace function public.dm_rules_to_build()
returns table (
  item_id uuid, code text, title text, scheduled_at timestamptz, published_url text, caption text,
  workflow_id text, keyword text, material_keyword text, dm_text text, button_label text, button_url text,
  comment_reply text, approved_at timestamptz, rule_stage text, problem text, alerted_at timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select i.id, i.code, i.title, i.scheduled_at, i.published_url, i.caption, a.workflow_id,
         p.keyword, m.keyword, p.dm_text, p.button_label, p.button_url, p.comment_reply, p.approved_at,
         p.rule_stage, c.problem, c.alerted_at
    from public.content_dm_approvals p
    join public.content_production_items i on i.id = p.item_id
    left join public.content_materials m on m.item_id = p.item_id
    left join public.content_dm_automations a on a.item_id = p.item_id
    left join public.content_dm_rule_checks c on c.item_id = p.item_id
   where (select enabled from public.content_dm_autopilot)
     and p.revoked_at is null
     and i.content_kind = 'reels_editado'
     and i.code is not null
     and i.status in ('Aprovado', 'Agendado', 'Published', 'Publicado')
     and (p.rule_stage is null
          or (p.rule_stage = 'qualquer_post' and (i.published_url is not null or i.scheduled_at <= now())))
     and (i.scheduled_at is null or i.scheduled_at > now() - interval '3 days')
   order by i.scheduled_at nulls last
   limit 20;
$$;
comment on function public.dm_rules_to_build() is
  'DMs aprovadas que o hub ainda precisa ligar ou limitar ao Reels no Gaio. Vazio com o piloto desligado. Só a production-room (service role)';
revoke execute on function public.dm_rules_to_build() from public, anon, authenticated;
grant execute on function public.dm_rules_to_build() to service_role;

-- ROLLBACK (manual). Para só desligar: update public.content_dm_autopilot set enabled = false;
-- drop function if exists public.dm_rules_to_build();
-- drop table if exists public.content_dm_autopilot;
-- drop table if exists public.content_dm_approvals;
