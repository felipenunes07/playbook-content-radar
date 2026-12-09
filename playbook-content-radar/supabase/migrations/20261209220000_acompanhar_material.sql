-- ─────────────────────────────────────────────────────────────────────────────
-- Acompanhar o material do Reels.
--
--   1) public.content_material_events: o histórico do material de cada vídeo.
--      pedido (alguém mandou o Instagram Magnet fazer), ajuste (pediu para
--      mudar algo, com o comentário), entregue (o bot devolveu o link),
--      editado (o Victor trocou o link ou a palavra-chave pelo hub).
--      O que já estava entregue entra como "entregue".
--   2) public.inbox_deliver_material passa a gravar a entrega no histórico.
--   3) public.edit_material: o Victor troca o link do Notion e a palavra-chave
--      pelo hub (também serve para colar o link se o bot falhar).
-- Aditiva. Só a service_role (Edge Functions).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_material_events (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  kind text not null constraint content_material_events_kind_check check (kind in ('pedido', 'ajuste', 'entregue', 'editado')),
  actor text not null constraint content_material_events_actor_check check (length(btrim(actor)) between 1 and 60),
  comment text constraint content_material_events_comment_check check (
    (kind <> 'ajuste' or length(btrim(coalesce(comment, ''))) between 1 and 1000) and (comment is null or length(comment) <= 1000)
  ),
  notion_url text,
  keyword text,
  notified boolean,
  created_at timestamptz not null default now()
);

create index if not exists content_material_events_item_idx on public.content_material_events (item_id, created_at);

alter table public.content_material_events enable row level security;
revoke all on public.content_material_events from public, anon, authenticated;
grant select, insert on public.content_material_events to service_role;

insert into public.content_material_events (item_id, kind, actor, notion_url, keyword, created_at)
select m.item_id, 'entregue', m.delivered_by, m.notion_url, m.keyword, m.delivered_at
  from public.content_materials m
 where not exists (select 1 from public.content_material_events e where e.item_id = m.item_id);

create or replace function public.inbox_deliver_material(p_bot text, p_code text, p_notion_url text, p_keyword text)
returns table (
  item_id uuid, code text, title text, version int, status text, publish_date date, cover_path text,
  notion_url text, keyword text, delivered_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
  v_url text := nullif(btrim(p_notion_url), '');
  v_keyword text := nullif(upper(btrim(p_keyword)), '');
  v_mat public.content_materials;
begin
  if v_url is null or v_url !~ '^https://' then
    raise exception 'notion_url deve ser um link https' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.code = btrim(p_code) and i.content_kind = 'reels_editado'
   for update;
  if not found then
    raise exception 'não há vídeo editado com o code %', p_code using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o vídeo % está %; o material vem depois da aprovação', v_item.code, v_item.status using errcode = '55000';
  end if;

  insert into public.content_materials as m (item_id, version, notion_url, keyword, delivered_by)
  values (v_item.id, v_item.version, v_url, v_keyword, coalesce(nullif(btrim(p_bot), ''), 'bot'))
  on conflict on constraint content_materials_pkey do update
    set version = excluded.version, notion_url = excluded.notion_url, keyword = excluded.keyword,
        delivered_by = excluded.delivered_by, delivered_at = now()
  returning m.* into v_mat;

  insert into public.content_material_events (item_id, kind, actor, notion_url, keyword)
  values (v_item.id, 'entregue', v_mat.delivered_by, v_mat.notion_url, v_mat.keyword);

  return query select v_item.id, v_item.code, v_item.title, v_item.version, v_item.status, v_item.publish_date,
    v_item.cover_path, v_mat.notion_url, v_mat.keyword, v_mat.delivered_at;
end;
$$;

-- Regras do edit_material:
--   - quem edita é obrigatório e o link é https (22023);
--   - o vídeo editado existe (P0002);
--   - só Aprovado ou Agendado (55000).
create or replace function public.edit_material(p_item_id uuid, p_by text, p_notion_url text, p_keyword text)
returns public.content_materials
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_by), '');
  v_url text := nullif(btrim(p_notion_url), '');
  v_keyword text := nullif(upper(btrim(p_keyword)), '');
  v_item public.content_production_items;
  v_mat public.content_materials;
begin
  if v_by is null then
    raise exception 'quem editou é obrigatório' using errcode = '22023';
  end if;
  if v_url is null or v_url !~ '^https://' then
    raise exception 'o link do Notion deve começar com https://' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id and i.content_kind = 'reels_editado'
   for update;
  if not found then
    raise exception 'vídeo editado não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o vídeo % está %; o material vem depois da aprovação', v_item.code, v_item.status using errcode = '55000';
  end if;

  insert into public.content_materials as m (item_id, version, notion_url, keyword, delivered_by)
  values (v_item.id, v_item.version, v_url, v_keyword, v_by)
  on conflict on constraint content_materials_pkey do update
    set notion_url = excluded.notion_url, keyword = excluded.keyword,
        delivered_by = excluded.delivered_by, delivered_at = now()
  returning m.* into v_mat;

  insert into public.content_material_events (item_id, kind, actor, notion_url, keyword)
  values (v_item.id, 'editado', v_by, v_mat.notion_url, v_mat.keyword);
  return v_mat;
end;
$$;

comment on function public.edit_material(uuid, text, text, text) is
  'O Victor troca o link do Notion e a palavra-chave do material pelo hub. Só a Edge Function production-room (service role)';

revoke all on function public.inbox_deliver_material(text, text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_deliver_material(text, text, text, text) to service_role;
revoke all on function public.edit_material(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.edit_material(uuid, text, text, text) to service_role;

-- Rollback:
-- drop function if exists public.edit_material(uuid, text, text, text);
-- (inbox_deliver_material: reaplicar a de 20261209200000_material_do_reels.sql)
-- drop table if exists public.content_material_events;
