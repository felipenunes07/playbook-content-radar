-- ─────────────────────────────────────────────────────────────────────────────
-- Voltar para Gravação.
--
-- O Victor gravou um roteiro aprovado (pedido reels_editado ao Reels Editor) e
-- quer gravar de novo. A Revisão dos bots manda o roteiro de volta para a fila
-- de Gravação:
--   1) public.content_recording_resets: histórico de cada volta (o pedido que
--      saiu, o vídeo gravado e a versão do vídeo editado que já existia).
--   2) public.reset_recording: guarda o pedido no histórico e apaga o pedido.
--      Sem pedido, o roteiro conta como não gravado e volta para a Gravação; o
--      próximo request_recording_edit/link cria um pedido novo.
-- O vídeo editado que já chegou fica no banco. A production-room esconde ele
-- até o Reels Editor entregar uma versão mais nova que a guardada aqui.
-- Aditiva: só cria a tabela e a função. Só a production-room (service_role).
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_recording_resets (
  id uuid primary key default gen_random_uuid(),
  source_item_id uuid not null references public.content_production_items(id) on delete cascade,
  request_id uuid,
  recording_path text,
  recording_url text,
  requested_by text,
  requested_at timestamptz,
  video_item_id uuid,
  video_version int,
  reset_by text not null,
  reset_at timestamptz not null default now()
);

create index if not exists content_recording_resets_source_idx
  on public.content_recording_resets (source_item_id, reset_at desc);

alter table public.content_recording_resets enable row level security;
revoke all on public.content_recording_resets from public, anon, authenticated;
grant select, insert on public.content_recording_resets to service_role;

-- Regras:
--   - reset_by obrigatório (22023);
--   - só roteiro de bot (P0002 não existe, 42501 não é de bot, 22023 não é roteiro);
--   - só roteiro Aprovado (55000);
--   - precisa ter sido gravado: pedido ao Reels Editor ou vídeo editado (22023);
--   - vídeo editado Agendado ou Publicado não volta (55000).
create or replace function public.reset_recording(
  p_item_id uuid,
  p_reset_by text
)
returns table (
  id uuid,
  source_item_id uuid,
  code text,
  title text,
  request_id uuid,
  recording_path text,
  recording_url text,
  requested_by text,
  requested_at timestamptz,
  video_item_id uuid,
  video_version int,
  reset_by text,
  reset_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_src public.content_production_items;
  v_video public.content_production_items;
  v_req public.content_production_requests;
  v_reset public.content_recording_resets;
  v_by text := nullif(btrim(p_reset_by), '');
begin
  if v_by is null then
    raise exception 'quem mandou voltar é obrigatório' using errcode = '22023';
  end if;
  if p_item_id is null then
    raise exception 'roteiro é obrigatório' using errcode = '22023';
  end if;

  select * into v_src from public.content_production_items i where i.id = p_item_id for update;
  if not found then
    raise exception 'item % não existe', p_item_id using errcode = 'P0002';
  end if;
  if v_src.origin_bot is null then
    raise exception 'item % não veio de um bot', p_item_id using errcode = '42501';
  end if;
  if v_src.content_kind is distinct from 'roteiro' then
    raise exception 'só roteiro volta para a Gravação (este item é %)', coalesce(v_src.content_kind, 'sem tipo')
      using errcode = '22023';
  end if;
  if v_src.status is distinct from 'Aprovado' then
    raise exception 'só roteiro aprovado volta para a Gravação (este está %)', v_src.status using errcode = '55000';
  end if;

  select * into v_video from public.content_production_items i
   where i.parent_id = v_src.id and i.content_kind = 'reels_editado'
   order by i.created_at desc limit 1;
  if v_video.id is not null and v_video.status in ('Agendado', 'Published') then
    raise exception 'o vídeo deste roteiro já está agendado ou publicado' using errcode = '55000';
  end if;

  select * into v_req from public.content_production_requests r
   where r.source_item_id = v_src.id and r.target_kind = 'reels_editado'
   for update;
  if v_req.id is null and v_video.id is null then
    raise exception 'este roteiro ainda não foi gravado' using errcode = '22023';
  end if;

  insert into public.content_recording_resets as x
    (source_item_id, request_id, recording_path, recording_url, requested_by, requested_at, video_item_id, video_version, reset_by)
  values
    (v_src.id, v_req.id, v_req.recording_path, v_req.recording_url, v_req.requested_by, v_req.created_at, v_video.id, v_video.version, v_by)
  returning x.* into v_reset;

  if v_req.id is not null then
    delete from public.content_production_requests r where r.id = v_req.id;
  end if;

  return query select v_reset.id, v_reset.source_item_id, v_src.code, v_src.title, v_reset.request_id,
    v_reset.recording_path, v_reset.recording_url, v_reset.requested_by, v_reset.requested_at,
    v_reset.video_item_id, v_reset.video_version, v_reset.reset_by, v_reset.reset_at;
end;
$$;

comment on function public.reset_recording(uuid, text) is
  'Voltar para Gravação: guarda o pedido de Reels editado no histórico (content_recording_resets) e apaga o pedido. Só a production-room.';

revoke execute on function public.reset_recording(uuid, text) from public, anon, authenticated;
grant execute on function public.reset_recording(uuid, text) to service_role;

-- Desfazer:
-- drop function if exists public.reset_recording(uuid, text);
-- drop table if exists public.content_recording_resets;
