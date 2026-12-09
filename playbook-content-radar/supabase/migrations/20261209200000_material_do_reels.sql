-- ─────────────────────────────────────────────────────────────────────────────
-- Material do Reels (fase Material).
--
-- Vídeo editado aprovado vai para a aba Material: o bot Instagram Magnet monta
-- no Notion o material que quem comenta a palavra-chave recebe. Só com o
-- material pronto o Social Media agenda.
--   1) public.content_materials: o material atual de cada vídeo (link do
--      Notion e palavra-chave do comentário). Entregar de novo troca.
--   2) public.inbox_deliver_material: a entrega do bot (production-inbox).
-- Aditiva. Só a service_role (Edge Functions).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_materials (
  item_id uuid primary key references public.content_production_items(id) on delete cascade,
  version int not null,
  notion_url text not null constraint content_materials_url_check check (notion_url ~ '^https://'),
  keyword text constraint content_materials_keyword_check check (keyword is null or length(keyword) between 1 and 60),
  delivered_by text not null,
  delivered_at timestamptz not null default now()
);

alter table public.content_materials enable row level security;
revoke all on public.content_materials from public, anon, authenticated;
grant select, insert, update, delete on public.content_materials to service_role;

-- Regras:
--   - link https (22023);
--   - o vídeo editado com esse code existe (P0002);
--   - só Aprovado ou Agendado (55000): o material vem depois da aprovação.
-- A palavra-chave fica em maiúsculas, sem espaço nas pontas; vazia vira null.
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

  return query select v_item.id, v_item.code, v_item.title, v_item.version, v_item.status, v_item.publish_date,
    v_item.cover_path, v_mat.notion_url, v_mat.keyword, v_mat.delivered_at;
end;
$$;

comment on function public.inbox_deliver_material(text, text, text, text) is
  'Entrega do Instagram Magnet: link do Notion e palavra-chave do vídeo aprovado. Só a Edge Function production-inbox (service role)';

revoke all on function public.inbox_deliver_material(text, text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_deliver_material(text, text, text, text) to service_role;

-- Rollback:
-- drop function if exists public.inbox_deliver_material(text, text, text, text);
-- drop table if exists public.content_materials;
