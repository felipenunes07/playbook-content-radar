-- ─────────────────────────────────────────────────────────────────────────────
-- Voltar para Edição.
--
-- O Victor aprovou o vídeo editado e quer mais ajustes. A Revisão dos bots
-- manda o vídeo de volta para a revisão (Aguardando Victor), na aba Edição:
--   1) public.content_edit_reopens: histórico de cada volta (versão e quem);
--   2) public.reopen_edit: só vídeo editado Aprovado. Agendado ou Publicado
--      não volta. Fora de Aprovado o Social Media não consegue agendar
--      (inbox_mark_scheduled pede Aprovado), então o agendamento para sozinho.
-- A versão não muda: os ajustes entram na mesma versão e saem pelo
-- send_edit_notes de sempre. Aditiva. Só a production-room (service_role).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_edit_reopens (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  version int not null,
  reopened_by text not null,
  reopened_at timestamptz not null default now()
);

create index if not exists content_edit_reopens_item_idx on public.content_edit_reopens (item_id, reopened_at desc);

alter table public.content_edit_reopens enable row level security;
revoke all on public.content_edit_reopens from public, anon, authenticated;
grant select, insert on public.content_edit_reopens to service_role;

-- Regras:
--   - quem voltou é obrigatório (22023);
--   - item existe (P0002) e veio de bot (42501);
--   - só vídeo editado (22023);
--   - só Aprovado (55000): em revisão já está na Edição; agendado/publicado não volta.
create or replace function public.reopen_edit(p_item_id uuid, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
  v_by text := nullif(btrim(p_by), '');
begin
  if v_by is null then
    raise exception 'quem mandou voltar é obrigatório' using errcode = '22023';
  end if;
  if p_item_id is null then
    raise exception 'vídeo é obrigatório' using errcode = '22023';
  end if;

  select * into v_cur from public.content_production_items i where i.id = p_item_id for update;
  if not found then
    raise exception 'item % não existe', p_item_id using errcode = 'P0002';
  end if;
  if v_cur.origin_bot is null then
    raise exception 'item % não veio de um bot', p_item_id using errcode = '42501';
  end if;
  if v_cur.content_kind is distinct from 'reels_editado' then
    raise exception 'só o vídeo editado volta para a Edição (este item é %)', coalesce(v_cur.content_kind, 'sem tipo')
      using errcode = '22023';
  end if;
  if v_cur.status is distinct from 'Aprovado' then
    raise exception 'só vídeo aprovado volta para a Edição (este está %)', v_cur.status using errcode = '55000';
  end if;

  insert into public.content_edit_reopens (item_id, version, reopened_by) values (v_cur.id, v_cur.version, v_by);

  update public.content_production_items set status = 'Aguardando Victor'
   where id = v_cur.id
  returning * into v_new;

  return v_new;
end;
$$;

comment on function public.reopen_edit(uuid, text) is
  'Volta o vídeo editado aprovado para a revisão (aba Edição). Só a Edge Function production-room (service role)';

revoke all on function public.reopen_edit(uuid, text) from public, anon, authenticated;
grant execute on function public.reopen_edit(uuid, text) to service_role;

-- Rollback:
-- drop function if exists public.reopen_edit(uuid, text);
-- drop table if exists public.content_edit_reopens;
