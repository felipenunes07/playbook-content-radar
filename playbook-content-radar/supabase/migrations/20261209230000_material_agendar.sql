-- ─────────────────────────────────────────────────────────────────────────────
-- Agendar e resposta automática (Gaio) no hub.
--   1) O histórico do material aceita:
--      'agendar'     alguém mandou o Social Media agendar pelo cartão;
--      'automacao'   o Social Media relatou como está a regra do Gaio;
--      'dm_aprovada' o Victor aprovou a DM e mandou ligar a regra;
--      'dm_ajuste'   o Victor pediu mudança na DM.
--   2) public.content_dm_automations: a regra "comenta PALAVRA" de cada vídeo
--      como o Social Media montou no Gaio (texto da DM, botão, link, alcance,
--      se está ligada). Uma por vídeo; o relato novo substitui o anterior.
--   3) public.inbox_set_automation: o Social Media grava o relato.
-- Aditiva. Só a service_role (Edge Functions).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_material_events drop constraint if exists content_material_events_kind_check;
alter table public.content_material_events add constraint content_material_events_kind_check
  check (kind in ('pedido', 'ajuste', 'entregue', 'editado', 'agendar', 'automacao', 'dm_aprovada', 'dm_ajuste'));

create table if not exists public.content_dm_automations (
  item_id uuid primary key references public.content_production_items(id) on delete cascade,
  tool text not null default 'Gaio' check (length(tool) between 1 and 40),
  workflow_id text check (workflow_id is null or length(workflow_id) between 1 and 120),
  keyword text not null check (length(keyword) between 1 and 60),
  dm_text text not null check (length(btrim(dm_text)) between 1 and 1000),
  button_label text check (button_label is null or length(button_label) between 1 and 40),
  button_url text not null check (button_url ~ '^https://'),
  comment_reply text check (comment_reply is null or length(comment_reply) between 1 and 500),
  scope text not null check (scope in ('post', 'qualquer_post')),
  status text not null check (status in ('rascunho', 'ligado', 'desligado')),
  reported_by text not null check (length(reported_by) between 1 and 60),
  updated_at timestamptz not null default now()
);

alter table public.content_dm_automations enable row level security;
revoke all on public.content_dm_automations from public, anon, authenticated;
grant select, insert, update, delete on public.content_dm_automations to service_role;

create or replace function public.inbox_set_automation(p_bot text, p_code text, p_payload jsonb)
returns public.content_dm_automations
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
  v_row public.content_dm_automations;
  v_text text := nullif(btrim(p_payload->>'dm_text'), '');
  v_url text := nullif(btrim(p_payload->>'button_url'), '');
  v_keyword text := nullif(upper(btrim(p_payload->>'keyword')), '');
  v_scope text := coalesce(p_payload->>'scope', '');
  v_status text := coalesce(p_payload->>'status', '');
  v_by text := coalesce(nullif(btrim(p_bot), ''), 'bot');
begin
  if v_text is null then raise exception 'dm_text é o texto da DM e não pode ficar vazio' using errcode = '22023'; end if;
  if v_url is null or v_url !~ '^https://' then raise exception 'button_url deve ser um link https' using errcode = '22023'; end if;
  if v_keyword is null then raise exception 'keyword é a palavra que a pessoa comenta' using errcode = '22023'; end if;
  if v_scope not in ('post', 'qualquer_post') then raise exception 'scope deve ser post ou qualquer_post' using errcode = '22023'; end if;
  if v_status not in ('rascunho', 'ligado', 'desligado') then raise exception 'status deve ser rascunho, ligado ou desligado' using errcode = '22023'; end if;

  select * into v_item from public.content_production_items i
   where i.code = btrim(p_code) and i.content_kind = 'reels_editado';
  if not found then
    raise exception 'não há vídeo editado com o code %', p_code using errcode = 'P0002';
  end if;

  insert into public.content_dm_automations as a
    (item_id, tool, workflow_id, keyword, dm_text, button_label, button_url, comment_reply, scope, status, reported_by)
  values (
    v_item.id, coalesce(nullif(btrim(p_payload->>'tool'), ''), 'Gaio'), nullif(btrim(p_payload->>'workflow_id'), ''),
    v_keyword, v_text, nullif(btrim(p_payload->>'button_label'), ''), v_url, nullif(btrim(p_payload->>'comment_reply'), ''),
    v_scope, v_status, v_by
  )
  on conflict (item_id) do update
    set tool = excluded.tool, workflow_id = excluded.workflow_id, keyword = excluded.keyword, dm_text = excluded.dm_text,
        button_label = excluded.button_label, button_url = excluded.button_url, comment_reply = excluded.comment_reply,
        scope = excluded.scope, status = excluded.status, reported_by = excluded.reported_by, updated_at = now()
  returning a.* into v_row;

  insert into public.content_material_events (item_id, kind, actor, comment, keyword, notified)
  values (v_item.id, 'automacao', v_by, v_status, v_keyword, false);

  return v_row;
end;
$$;

comment on function public.inbox_set_automation(text, text, jsonb) is
  'Social Media relata a regra "comenta PALAVRA" do Gaio de um vídeo. Só a Edge Function production-inbox (service role)';
revoke all on function public.inbox_set_automation(text, text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_set_automation(text, text, jsonb) to service_role;

-- Rollback:
-- drop function if exists public.inbox_set_automation(text, text, jsonb);
-- drop table if exists public.content_dm_automations;
-- delete from public.content_material_events where kind in ('agendar', 'automacao', 'dm_aprovada', 'dm_ajuste');
-- alter table public.content_material_events drop constraint content_material_events_kind_check;
-- alter table public.content_material_events add constraint content_material_events_kind_check
--   check (kind in ('pedido', 'ajuste', 'entregue', 'editado'));
