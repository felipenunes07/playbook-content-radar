-- Página Mídia (Felipe, 18/12/2026). Duas coisas:
--
-- 1. Gerar mídia: o Victor escolhe qualquer post do hub e manda para qualquer
--    bot que faz mídia (ex.: post só de texto do Transacional → Carrossel
--    Twitter). O bot lê o pedido em `requests` da production-inbox, sobe os
--    arquivos (media_upload) e entrega (deliver_media). A entrega fica no
--    pedido; o Victor vê no post e na biblioteca e, se quiser, "Usar no post"
--    põe o arquivo como opção de capa escolhida do post.
-- 2. Biblioteca: tudo que os bots já criaram, com feedback (Gostei / Não
--    gostei + comentário) por arquivo. O feedback vai para o bot em `lessons`.

-- Bots que fazem mídia. Espelho de MEDIA_BOTS em _shared/mediaStudio.ts.
create or replace function public.media_bot(p_bot text)
returns boolean
language sql
immutable
as $$
  select p_bot in ('Post LinkedIn', 'LinkedIn Fundo de Funil', 'Carrossel Twitter', 'Segundo Cérebro', 'Cheat Sheet', 'Reels Avatar');
$$;

create table if not exists public.content_media_requests (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  target_bot text not null check (public.media_bot(target_bot)),
  note text check (note is null or char_length(note) <= 2000),
  requested_by text not null,
  created_at timestamptz not null default now(),
  -- O que o bot entregou: [{ path, kind, mime, size, order, width, height }].
  files jsonb not null default '[]'::jsonb check (jsonb_typeof(files) = 'array'),
  bot_note text check (bot_note is null or char_length(bot_note) <= 2000),
  delivered_at timestamptz,
  used_path text,
  used_by text,
  used_at timestamptz
);

create index if not exists content_media_requests_item on public.content_media_requests (item_id, created_at desc);
create index if not exists content_media_requests_bot on public.content_media_requests (target_bot, created_at);

alter table public.content_media_requests enable row level security;
revoke all on public.content_media_requests from public, anon, authenticated;
grant select, insert, update, delete on public.content_media_requests to service_role;

comment on table public.content_media_requests is
  'Página Mídia: pedido do Victor para um bot fazer mídia para um post do hub. files = entrega do bot; used_path = o arquivo que ele usou no post.';

create table if not exists public.content_media_feedback (
  path text primary key,
  item_id uuid references public.content_production_items(id) on delete set null,
  maker_bot text,
  verdict text not null check (verdict in ('gostei', 'nao_gostei')),
  comment text check (comment is null or char_length(comment) <= 1000),
  reviewer text not null,
  updated_at timestamptz not null default now()
);

create index if not exists content_media_feedback_bot on public.content_media_feedback (maker_bot, updated_at desc);

alter table public.content_media_feedback enable row level security;
revoke all on public.content_media_feedback from public, anon, authenticated;
grant select, insert, update, delete on public.content_media_feedback to service_role;

comment on table public.content_media_feedback is
  'Biblioteca da página Mídia: Gostei / Não gostei do Victor por arquivo (path no bucket bot-deliveries). Vai para o bot em lessons.media_feedback.';

-- O Victor pede mídia para um post.
create or replace function public.request_media(p_item_id uuid, p_target_bot text, p_note text, p_by text)
returns public.content_media_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.content_media_requests;
begin
  if not public.media_bot(p_target_bot) then
    raise exception 'este bot não faz mídia: %', p_target_bot using errcode = '22023';
  end if;
  if nullif(btrim(p_by), '') is null then
    raise exception 'quem pediu é obrigatório' using errcode = '22023';
  end if;
  if not exists (select 1 from public.content_production_items where id = p_item_id) then
    raise exception 'post não encontrado' using errcode = 'P0002';
  end if;
  insert into public.content_media_requests (item_id, target_bot, note, requested_by)
  values (p_item_id, p_target_bot, nullif(btrim(p_note), ''), btrim(p_by))
  returning * into v_row;
  return v_row;
end;
$$;

-- O bot entrega (ou reentrega: troca a lista) os arquivos do pedido dele.
create or replace function public.inbox_deliver_media(p_bot text, p_request_id uuid, p_files jsonb, p_note text)
returns public.content_media_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.content_media_requests;
begin
  select * into v_row from public.content_media_requests where id = p_request_id for update;
  if not found then
    raise exception 'pedido de mídia não encontrado' using errcode = 'P0002';
  end if;
  if v_row.target_bot <> p_bot then
    raise exception 'este pedido de mídia é do %', v_row.target_bot using errcode = '42501';
  end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) = 0 then
    raise exception 'mande pelo menos um arquivo' using errcode = '22023';
  end if;
  update public.content_media_requests
     set files = p_files, bot_note = nullif(btrim(p_note), ''), delivered_at = now()
   where id = p_request_id
  returning * into v_row;
  return v_row;
end;
$$;

-- "Usar no post": o arquivo entregue vira opção de capa do post, já escolhida.
-- Agendado e publicado não mudam (a mídia já foi para o Zernio).
create or replace function public.hub_use_media(p_request_id uuid, p_path text, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req public.content_media_requests;
  v_item public.content_production_items;
  v_file jsonb;
  v_atts jsonb;
begin
  select * into v_req from public.content_media_requests where id = p_request_id for update;
  if not found then
    raise exception 'pedido de mídia não encontrado' using errcode = 'P0002';
  end if;
  select f into v_file from jsonb_array_elements(v_req.files) f where f->>'path' = p_path limit 1;
  if v_file is null then
    raise exception 'este arquivo não é deste pedido' using errcode = '22023';
  end if;
  if v_file->>'kind' <> 'image' then
    raise exception 'só imagem vira capa do post' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items where id = v_req.item_id for update;
  if v_item.status in ('Agendado', 'Published') then
    raise exception 'o % já está %; cancele o agendamento para trocar a mídia', coalesce(v_item.code, 'post'),
      case when v_item.status = 'Published' then 'publicado' else 'agendado' end using errcode = '55000';
  end if;
  v_atts := coalesce(v_item.attachments, '[]'::jsonb);
  if not exists (select 1 from jsonb_array_elements(v_atts) a where a->>'path' = p_path) then
    v_atts := v_atts || jsonb_build_array(jsonb_build_object(
      'kind', 'image', 'provider', 'storage', 'path', p_path,
      'mime', v_file->>'mime', 'size', v_file->'size', 'width', v_file->'width', 'height', v_file->'height',
      'order', 90 + (select count(*) from jsonb_array_elements(v_atts) a where a->>'role' = 'cover_option'),
      'role', 'cover_option', 'made_by', v_req.target_bot, 'media_request_id', v_req.id));
  end if;
  update public.content_production_items
     set attachments = v_atts, cover_path = p_path
   where id = v_item.id
  returning * into v_item;
  update public.content_media_requests
     set used_path = p_path, used_by = btrim(p_by), used_at = now()
   where id = v_req.id;
  return v_item;
end;
$$;

-- Gostei / Não gostei de um arquivo da biblioteca (o último vale).
create or replace function public.set_media_feedback(p_path text, p_item_id uuid, p_bot text, p_verdict text, p_comment text, p_by text)
returns public.content_media_feedback
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.content_media_feedback;
begin
  if nullif(btrim(p_path), '') is null then
    raise exception 'arquivo é obrigatório' using errcode = '22023';
  end if;
  insert into public.content_media_feedback (path, item_id, maker_bot, verdict, comment, reviewer, updated_at)
  values (btrim(p_path), p_item_id, nullif(btrim(p_bot), ''), p_verdict, nullif(btrim(p_comment), ''), btrim(p_by), now())
  on conflict (path) do update
     set verdict = excluded.verdict, comment = excluded.comment, reviewer = excluded.reviewer,
         maker_bot = coalesce(excluded.maker_bot, content_media_feedback.maker_bot),
         item_id = coalesce(excluded.item_id, content_media_feedback.item_id), updated_at = now()
  returning * into v_row;
  return v_row;
end;
$$;

-- Como o bot vê o pedido em `requests`: o post inteiro (texto e mídia atual).
create or replace view public.v_media_request_feed as
select r.id as request_id, r.created_at, r.target_bot, r.note, r.requested_by,
       r.delivered_at is not null as delivered,
       i.id as item_id, i.code, i.content_kind, i.origin_bot, i.title, i.caption, i.script,
       i.attachments, i.cover_path
  from public.content_media_requests r
  join public.content_production_items i on i.id = r.item_id;

revoke all on public.v_media_request_feed from public, anon, authenticated;
grant select on public.v_media_request_feed to service_role;

revoke all on function public.media_bot(text) from public;
grant execute on function public.media_bot(text) to service_role;
revoke all on function public.request_media(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.request_media(uuid, text, text, text) to service_role;
revoke all on function public.inbox_deliver_media(text, uuid, jsonb, text) from public, anon, authenticated;
grant execute on function public.inbox_deliver_media(text, uuid, jsonb, text) to service_role;
revoke all on function public.hub_use_media(uuid, text, text) from public, anon, authenticated;
grant execute on function public.hub_use_media(uuid, text, text) to service_role;
revoke all on function public.set_media_feedback(text, uuid, text, text, text, text) from public, anon, authenticated;
grant execute on function public.set_media_feedback(text, uuid, text, text, text, text) to service_role;
