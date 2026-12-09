-- ─────────────────────────────────────────────────────────────────────────────
-- Ajustes de edição.
--
-- Na aba Edição da Revisão dos bots, o Victor e o Felipe juntam ajustes no
-- vídeo editado (comentário, minuto do vídeo e print opcional) e mandam todos
-- de uma vez ao Reels Editor:
--   1) public.content_edit_notes: um ajuste por linha, da versão em que foi
--      feito. Fica pendente até ser mandado (sent_at, review_id).
--   2) public.send_edit_notes: junta os pendentes da versão num comentário só,
--      grava a decisão "ajuste" pela review_content_item (o mesmo caminho do
--      Pedir ajuste) e marca os ajustes como mandados. O bot lê o comentário no
--      feed e os prints pela production-inbox.
-- Aditiva: só cria a tabela e a função. Só a production-room (service_role).
-- O print fica no bucket bot-deliveries em edit-notes/<item>/.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_edit_notes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  version int not null check (version >= 1),
  at_seconds int,
  comment text not null,
  image_path text,
  author text not null,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  review_id uuid references public.content_reviews(id) on delete set null,
  constraint content_edit_notes_at_seconds_check check (at_seconds is null or at_seconds >= 0),
  constraint content_edit_notes_comment_check check (length(btrim(comment)) between 1 and 1000),
  constraint content_edit_notes_image_path_check
    check (image_path is null or starts_with(image_path, 'edit-notes/' || item_id::text || '/'))
);

create index if not exists content_edit_notes_item_idx on public.content_edit_notes (item_id, version, created_at);
create index if not exists content_edit_notes_review_idx on public.content_edit_notes (review_id) where review_id is not null;

alter table public.content_edit_notes enable row level security;
revoke all on public.content_edit_notes from public, anon, authenticated;
grant select, insert, update, delete on public.content_edit_notes to service_role;

-- mm:ss do minuto do vídeo.
create or replace function public.edit_note_time(p_seconds int)
returns text
language sql
immutable
as $$
  select (p_seconds / 60)::text || ':' || lpad((p_seconds % 60)::text, 2, '0');
$$;

-- Regras: pelo menos um ajuste pendente na versão (22023). O resto (versão
-- atual, status que aceita decisão, quem revisa) é a review_content_item.
create or replace function public.send_edit_notes(
  p_item_id uuid,
  p_version int,
  p_reviewer text
)
returns setof public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_comment text;
  v_item public.content_production_items;
  v_review uuid;
begin
  select 'Ajustes da edição (v' || p_version || '):' || chr(10) || string_agg(
           n.ord || '. ' ||
           coalesce('[' || public.edit_note_time(n.at_seconds) || '] ', '') ||
           btrim(n.comment) ||
           case when n.image_path is not null then ' (com print)' else '' end ||
           ' — ' || n.author,
           chr(10) order by n.ord)
    into v_comment
    from (
      select x.*, row_number() over (order by x.at_seconds nulls last, x.created_at, x.id) as ord
        from public.content_edit_notes x
       where x.item_id = p_item_id and x.version = p_version and x.sent_at is null
    ) n;

  if v_comment is null then
    raise exception 'nenhum ajuste pendente para mandar nesta versão' using errcode = '22023';
  end if;

  select * into v_item from public.review_content_item(p_item_id, p_version, 'adjust', v_comment, p_reviewer, null);

  select r.id into v_review from public.content_reviews r
   where r.item_id = p_item_id and r.version = p_version and r.decision = 'adjust'
   order by r.created_at desc, r.id desc limit 1;

  update public.content_edit_notes x
     set sent_at = now(), review_id = v_review
   where x.item_id = p_item_id and x.version = p_version and x.sent_at is null;

  return next v_item;
end;
$$;

comment on function public.send_edit_notes(uuid, int, text) is
  'Ajustes de edição: junta os ajustes pendentes da versão num pedido de ajuste (review_content_item) e marca cada um como mandado. Só a production-room.';

revoke execute on function public.send_edit_notes(uuid, int, text) from public, anon, authenticated;
grant execute on function public.send_edit_notes(uuid, int, text) to service_role;

-- Desfazer:
-- drop function if exists public.send_edit_notes(uuid, int, text);
-- drop function if exists public.edit_note_time(int);
-- drop table if exists public.content_edit_notes;
