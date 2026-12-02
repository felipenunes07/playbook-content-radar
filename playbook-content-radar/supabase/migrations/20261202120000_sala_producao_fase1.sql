-- Sala de Produção, Fase 1: banco para receber o que os bots de conteúdo criam
-- (roteiro, Reels editado, Reels com avatar, carrossel, post estilo tweet, vídeo
-- longo) e guardar a decisão do Victor (aprovar, pedir ajuste, reprovar).
-- Plano: OpenBot/Shared/playbook-lab/plano-sala-de-producao.md, Fase 1.
--
-- NÃO APLICADA. Aplicar só depois da revisão do Felipe. Antes de aplicar, conferir:
--   select distinct status from public.content_production_items;
-- Todo valor que aparecer ali precisa estar na lista do CHECK de status (passo 3).
-- Se aparecer um que não está, a migração inteira falha e nada muda.
--
-- Tudo aqui é aditivo: as linhas existentes de content_production_items não mudam
-- (as colunas novas aceitam vazio ou têm default). Pode rodar de novo sem efeito
-- colateral. O rollback está no fim do arquivo, em bloco comentado.
-- gen_random_uuid() é nativo do Postgres 13+, não precisa de pgcrypto.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Colunas novas no item de produção
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.content_production_items
  add column if not exists code text,
  add column if not exists content_kind text,
  add column if not exists origin_bot text,
  add column if not exists script text,
  add column if not exists caption text,
  add column if not exists source_links jsonb not null default '[]'::jsonb,
  add column if not exists inspiration jsonb not null default '[]'::jsonb,
  add column if not exists version integer not null default 1,
  add column if not exists published_url text,
  add column if not exists scheduled_at timestamptz;

alter table public.content_production_items
  drop constraint if exists content_production_items_content_kind_check;
alter table public.content_production_items
  add constraint content_production_items_content_kind_check
  check (content_kind is null or content_kind in (
    'roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo'
  ));

-- code sem content_kind escaparia do índice único (null conta como diferente),
-- então quem tem code precisa dizer o tipo.
alter table public.content_production_items
  drop constraint if exists content_production_items_code_needs_kind_check;
alter table public.content_production_items
  add constraint content_production_items_code_needs_kind_check
  check (code is null or content_kind is not null);

alter table public.content_production_items
  drop constraint if exists content_production_items_version_check;
alter table public.content_production_items
  add constraint content_production_items_version_check check (version >= 1);

comment on column public.content_production_items.code is 'ID humano do conteúdo (ex.: R03). O mesmo code liga o roteiro ao reels';
comment on column public.content_production_items.content_kind is 'roteiro | reels_editado | reels_avatar | carrossel | post_tweet | video_longo';
comment on column public.content_production_items.origin_bot is 'Bot que criou o item (Showrunner, Reels Editor...). Vazio = item feito à mão';
comment on column public.content_production_items.source_links is '[{url,label}]';
comment on column public.content_production_items.inspiration is '[{url,platform,posted_at,views}]';
comment on column public.content_production_items.version is 'Versão atual. As anteriores ficam em content_item_versions';
comment on column public.content_production_items.scheduled_at is 'Horário agendado no Zernio';

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Um bot reenviar o mesmo code + content_kind não duplica o item
-- ─────────────────────────────────────────────────────────────────────────────
create unique index if not exists content_production_items_code_kind_key
  on public.content_production_items (code, content_kind)
  where code is not null;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Lista fixa de status. Validada contra as linhas atuais (sem NOT VALID):
--    se algum valor atual faltar aqui, a migração falha inteira.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.content_production_items
  drop constraint if exists content_production_items_status_check;
alter table public.content_production_items
  add constraint content_production_items_status_check
  check (status in (
    -- valores que já existem
    'Not started', 'In progress', 'Em edição', 'Ready to publish', 'Programado',
    'Published', 'Cancelled',
    -- revisão do Victor e agendamento
    'Aguardando Victor', 'Aprovado', 'Ajustar', 'Reprovado', 'Agendado'
  ));

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) e 5) Histórico só de inserção: versões anteriores e decisões do Victor
-- ─────────────────────────────────────────────────────────────────────────────
create table if not exists public.content_item_versions (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  version integer not null check (version >= 1),
  snapshot jsonb not null,
  created_by text,
  created_at timestamptz not null default now(),
  unique (item_id, version)
);

comment on table public.content_item_versions is 'Foto de cada versão anterior do item (script, caption, attachments...). Só aceita inserção';

create table if not exists public.content_reviews (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  version integer not null check (version >= 1),
  decision text not null check (decision in ('approve', 'adjust', 'reject')),
  comment text,
  reviewer text not null,
  created_at timestamptz not null default now(),
  constraint content_reviews_comment_required
    check (decision = 'approve' or length(trim(coalesce(comment, ''))) > 0)
);

comment on table public.content_reviews is 'Cada decisão do Victor sobre uma versão do item. Só aceita inserção. Ajuste e reprovação exigem comentário';

create index if not exists content_reviews_item_created_idx
  on public.content_reviews (item_id, created_at desc);
create index if not exists content_reviews_created_idx
  on public.content_reviews (created_at);
create index if not exists content_production_items_bot_status_idx
  on public.content_production_items (origin_bot, status);

-- ─────────────────────────────────────────────────────────────────────────────
-- 6) Só inserção: bloqueia UPDATE, DELETE e TRUNCATE.
--    Exceção: apagar o item pai apaga o histórico dele (ON DELETE CASCADE).
--    No cascade, a linha do item pai já foi removida quando o DELETE chega aqui,
--    então o DELETE só passa quando o item não existe mais. Um DELETE direto,
--    com o item ainda vivo, é recusado.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.content_history_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if not exists (
      select 1 from public.content_production_items i where i.id = old.item_id
    ) then
      return old;
    end if;
  end if;
  raise exception '% é só de inserção: % não é permitido', tg_table_name, tg_op
    using errcode = 'insufficient_privilege';
end;
$$;

drop trigger if exists content_item_versions_append_only on public.content_item_versions;
create trigger content_item_versions_append_only
before update or delete on public.content_item_versions
for each row execute function public.content_history_append_only();

drop trigger if exists content_item_versions_no_truncate on public.content_item_versions;
create trigger content_item_versions_no_truncate
before truncate on public.content_item_versions
for each statement execute function public.content_history_append_only();

drop trigger if exists content_reviews_append_only on public.content_reviews;
create trigger content_reviews_append_only
before update or delete on public.content_reviews
for each row execute function public.content_history_append_only();

drop trigger if exists content_reviews_no_truncate on public.content_reviews;
create trigger content_reviews_no_truncate
before truncate on public.content_reviews
for each statement execute function public.content_history_append_only();

-- Sem acesso pelo navegador: RLS ligada sem políticas e nenhum privilégio para
-- anon/authenticated. Quem lê e escreve é a Edge Function com a service key.
alter table public.content_item_versions enable row level security;
alter table public.content_reviews enable row level security;

revoke all on public.content_item_versions from public, anon, authenticated;
revoke all on public.content_reviews from public, anon, authenticated;
grant select, insert on public.content_item_versions to service_role;
grant select, insert on public.content_reviews to service_role;
revoke execute on function public.content_history_append_only() from public, anon, authenticated;

-- ─────────────────────────────────────────────────────────────────────────────
-- 7) Feed de decisões para os bots: uma linha por review, com o estado atual do item
-- ─────────────────────────────────────────────────────────────────────────────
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
  i.status
from public.content_reviews r
join public.content_production_items i on i.id = r.item_id;

comment on view public.v_content_review_feed is 'Uma linha por decisão do Victor, com code, bot e status atual do item. Lida só pela Edge Function (service key)';

revoke all on public.v_content_review_feed from public, anon, authenticated;
grant select on public.v_content_review_feed to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual; apaga o histórico de revisões, então só antes de usar)
-- ─────────────────────────────────────────────────────────────────────────────
-- drop view if exists public.v_content_review_feed;
-- drop table if exists public.content_reviews;
-- drop table if exists public.content_item_versions;
-- drop function if exists public.content_history_append_only();
-- drop index if exists public.content_production_items_bot_status_idx;
-- drop index if exists public.content_production_items_code_kind_key;
-- alter table public.content_production_items
--   drop constraint if exists content_production_items_status_check,
--   drop constraint if exists content_production_items_content_kind_check,
--   drop constraint if exists content_production_items_code_needs_kind_check,
--   drop constraint if exists content_production_items_version_check,
--   drop column if exists code,
--   drop column if exists content_kind,
--   drop column if exists origin_bot,
--   drop column if exists script,
--   drop column if exists caption,
--   drop column if exists source_links,
--   drop column if exists inspiration,
--   drop column if exists version,
--   drop column if exists published_url,
--   drop column if exists scheduled_at;
