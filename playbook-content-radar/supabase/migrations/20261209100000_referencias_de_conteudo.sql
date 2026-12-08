-- Referências de conteúdo (pedido do Felipe, 08/12/2026): o Victor ou o Felipe
-- colam um conteúdo de que gostaram (link do YouTube, LinkedIn, Instagram, X,
-- TikTok, qualquer site, e/ou o texto) e o Showrunner faz o nosso roteiro.
--
-- Mesmo molde do pedido de ideia (20261206180000_pedidos_de_ideia.sql): a Edge
-- Function production-room grava (send_content_reference) e acorda o bot; o bot
-- lê em `requests` da production-inbox e entrega com upsert_item um ROTEIRO com
-- o code da referência (RF-XXXXXXXX). O code liga a entrega à referência, e a
-- entrega cai na Revisão dos bots como qualquer roteiro.
--
-- O que entra: tabela content_references, função send_content_reference e view
-- v_reference_feed. Aditivo; pode rodar de novo. Rollback no fim, comentado.

create table if not exists public.content_references (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  url text,
  -- espelho de REFERENCE_PLATFORMS (supabase/functions/_shared/contentReferences.ts)
  platform text not null,
  -- texto colado: post que só abre logado, legenda, roteiro de outra pessoa
  pasted_text text,
  -- o que a pessoa gostou ou quer no roteiro
  note text,
  target_format text not null default 'reels',
  target_bot text not null default 'Showrunner',
  requested_by text not null check (length(btrim(requested_by)) > 0),
  created_at timestamptz not null default now(),
  constraint content_references_code_key unique (code),
  constraint content_references_code_check check (code ~ '^RF-[0-9A-F]{8}$'),
  constraint content_references_tem_conteudo check (url is not null or pasted_text is not null),
  constraint content_references_url_check check (url is null or url ~* '^https?://'),
  constraint content_references_platform_check check (platform in ('youtube', 'linkedin', 'instagram', 'x', 'tiktok', 'outro', 'texto')),
  constraint content_references_format_check check (target_format in ('reels', 'video_longo', 'carrossel', 'post'))
);

comment on table public.content_references is
  'Conteúdo de referência mandado à mão para o Showrunner virar roteiro. Uma linha por envio';
comment on column public.content_references.code is
  'Code que o bot usa no upsert_item (content_kind roteiro); liga a entrega à referência';

create index if not exists content_references_bot_created_idx
  on public.content_references (target_bot, created_at, id);

-- Sem acesso pelo navegador: quem lê e escreve são as Edge Functions (service key).
alter table public.content_references enable row level security;
revoke all on public.content_references from public, anon, authenticated;
grant select, insert on public.content_references to service_role;

create or replace function public.send_content_reference(
  p_url text,
  p_platform text,
  p_pasted_text text,
  p_note text,
  p_target_format text,
  p_requested_by text
)
returns setof public.content_references
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := gen_random_uuid();
  v_by text := nullif(btrim(p_requested_by), '');
begin
  if v_by is null then
    raise exception 'quem mandou é obrigatório' using errcode = '22023';
  end if;
  return query
  insert into public.content_references (id, code, url, platform, pasted_text, note, target_format, requested_by)
  values (
    v_id,
    'RF-' || upper(left(replace(v_id::text, '-', ''), 8)),
    nullif(btrim(p_url), ''),
    p_platform,
    nullif(btrim(p_pasted_text), ''),
    nullif(btrim(p_note), ''),
    coalesce(nullif(btrim(p_target_format), ''), 'reels'),
    v_by
  )
  returning *;
end;
$$;

comment on function public.send_content_reference(text, text, text, text, text, text) is
  'Grava uma referência de conteúdo para o Showrunner. Só a Edge Function production-room (service role)';

revoke execute on function public.send_content_reference(text, text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.send_content_reference(text, text, text, text, text, text) to service_role;

-- Uma linha por referência, com a entrega se o bot já mandou (roteiro com o code).
create or replace view public.v_reference_feed
with (security_invoker = true)
as
select
  r.id as request_id,
  r.created_at,
  r.code,
  r.url,
  r.platform,
  r.pasted_text,
  r.note,
  r.target_format,
  r.target_bot,
  r.requested_by,
  d.id is not null as delivered,
  d.id as delivered_item_id,
  d.status as delivered_status,
  d.title as delivered_title
from public.content_references r
left join lateral (
  select x.id, x.status, x.title
    from public.content_production_items x
   where x.code = r.code and x.content_kind = 'roteiro'
   limit 1
) d on true;

comment on view public.v_reference_feed is
  'Uma linha por referência de conteúdo, com o roteiro entregue. Lida só pelas Edge Functions (service key)';

revoke all on public.v_reference_feed from public, anon, authenticated;
grant select on public.v_reference_feed to service_role;

-- ROLLBACK (manual; apaga as referências mandadas)
-- drop view if exists public.v_reference_feed;
-- drop function if exists public.send_content_reference(text, text, text, text, text, text);
-- drop table if exists public.content_references;
