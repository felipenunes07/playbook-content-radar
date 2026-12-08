-- Sala de Produção: vídeo gravado por link do Drive (pedido do Victor na daily de 08/12).
-- Depende de 20261207130000_gravacao_do_victor.sql.
--
-- O Storage do plano free para em 50 MB por arquivo, e o Reels que o Victor
-- grava passa disso (o de 08/12 tinha 58 MB). Ele sobe o vídeo no Drive
-- ("qualquer pessoa com o link") e cola o link no hub; o pedido de Reels
-- editado vai para o Reels Editor com o link no lugar do arquivo.
--
-- O que muda (aditivo; o upload de arquivo continua igual):
--   1) content_production_requests ganha recording_url. Reels editado tem
--      exatamente um: o arquivo (recording_path) ou o link de arquivo do Drive;
--   2) public.request_recording_link: grava o pedido com o link (só a
--      production-room). Mesmas regras de request_recording_edit;
--   3) v_content_request_feed ganha recording_url (no fim).
-- Pode rodar de novo. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Pedidos: o link do vídeo
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.content_production_requests add column if not exists recording_url text;

comment on column public.content_production_requests.recording_url is
  'Link de arquivo do Drive do vídeo que o Victor gravou, quando passa de 50 MB. Só no Reels editado, e no lugar de recording_path';

-- Reels editado com o arquivo OU o link (um só); os outros tipos sem nenhum dos dois.
alter table public.content_production_requests drop constraint if exists content_production_requests_recording_check;
alter table public.content_production_requests add constraint content_production_requests_recording_check check (
  (
    (target_kind = 'reels_editado' and num_nonnulls(recording_path, recording_url) = 1)
    or (target_kind <> 'reels_editado' and recording_path is null and recording_url is null)
  )
  and (recording_path is null or starts_with(recording_path, 'recordings/' || source_item_id::text || '/'))
  and (recording_url is null or recording_url ~ '^https://drive\.google\.com/file/d/[A-Za-z0-9_-]{10,}')
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) request_recording_link: o pedido de Reels editado, com o link do Drive.
--
-- Regras (as de request_recording_edit, com o link no lugar do arquivo):
--   - o item precisa existir (P0002), ser de bot (42501) e ser um roteiro com
--     code (22023);
--   - o link é obrigatório e tem que ser de um arquivo do Drive (22023);
--   - requested_by obrigatório (22023);
--   - idempotente: com pedido já feito para o roteiro (por link ou arquivo),
--     devolve o existente com created = false e não muda nada. Um vídeo por roteiro.
-- Não mexe no roteiro.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.request_recording_link(
  p_item_id uuid,
  p_recording_url text,
  p_comment text,
  p_requested_by text
)
returns table (
  id uuid,
  source_item_id uuid,
  target_kind text,
  target_bot text,
  comment text,
  requested_by text,
  created_at timestamptz,
  recording_path text,
  recording_url text,
  created boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_src public.content_production_items;
  v_req public.content_production_requests;
  v_by text := nullif(btrim(p_requested_by), '');
  v_comment text := nullif(btrim(p_comment), '');
  v_url text := nullif(btrim(p_recording_url), '');
  v_created boolean := true;
begin
  if p_item_id is null then
    raise exception 'roteiro é obrigatório' using errcode = '22023';
  end if;
  if v_url is null then
    raise exception 'o Reels editado precisa do link do vídeo' using errcode = '22023';
  end if;
  if v_url !~ '^https://drive\.google\.com/file/d/[A-Za-z0-9_-]{10,}' then
    raise exception 'o link precisa ser de um arquivo do Google Drive' using errcode = '22023';
  end if;
  if v_by is null then
    raise exception 'quem pediu é obrigatório' using errcode = '22023';
  end if;

  select * into v_src from public.content_production_items i where i.id = p_item_id;
  if not found then
    raise exception 'item % não existe', p_item_id using errcode = 'P0002';
  end if;
  if v_src.origin_bot is null then
    raise exception 'item % não veio de um bot', p_item_id using errcode = '42501';
  end if;
  if v_src.content_kind is distinct from 'roteiro' or v_src.code is null then
    raise exception 'só dá para mandar o vídeo de um roteiro (este item é %)', coalesce(v_src.content_kind, 'sem tipo')
      using errcode = '22023';
  end if;

  insert into public.content_production_requests as r
    (source_item_id, target_kind, target_bot, comment, requested_by, recording_url)
  values (v_src.id, 'reels_editado', 'Reels Editor', v_comment, v_by, v_url)
  on conflict on constraint content_production_requests_one_per_kind do nothing
  returning r.* into v_req;

  if v_req.id is null then
    v_created := false;
    select * into v_req
      from public.content_production_requests r
     where r.source_item_id = v_src.id and r.target_kind = 'reels_editado';
  end if;

  return query select v_req.id, v_req.source_item_id, v_req.target_kind, v_req.target_bot,
    v_req.comment, v_req.requested_by, v_req.created_at, v_req.recording_path, v_req.recording_url, v_created;
end;
$$;

comment on function public.request_recording_link(uuid, text, text, text) is
  'O Victor manda o link do Drive do vídeo gravado de um roteiro: pedido de Reels editado para o Reels Editor (idempotente). Só a production-room';

revoke execute on function public.request_recording_link(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.request_recording_link(uuid, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Feed dos bots: o mesmo de antes, com o link no fim
-- ─────────────────────────────────────────────────────────────────────────────
create or replace view public.v_content_request_feed
with (security_invoker = true)
as
select
  r.id as request_id,
  r.created_at,
  r.target_kind,
  r.target_bot,
  r.comment,
  r.requested_by,
  i.id as source_item_id,
  i.code,
  i.title,
  i.script,
  i.caption,
  i.source_links,
  i.inspiration,
  i.version,
  i.status,
  exists (
    select 1 from public.content_production_items d
     where d.code = i.code and d.content_kind = r.target_kind
  ) as delivered,
  r.recording_path,
  r.recording_url
from public.content_production_requests r
join public.content_production_items i on i.id = r.source_item_id;

revoke all on public.v_content_request_feed from public, anon, authenticated;
grant select on public.v_content_request_feed to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual; apaga os pedidos feitos por link)
-- ─────────────────────────────────────────────────────────────────────────────
-- delete from public.content_production_requests where recording_url is not null;
-- drop function if exists public.request_recording_link(uuid, text, text, text);
-- (recriar v_content_request_feed sem recording_url, como em 20261207130000)
-- (voltar content_production_requests_recording_check de 20261207130000)
-- alter table public.content_production_requests drop column if exists recording_url;
