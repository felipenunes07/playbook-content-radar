-- Sala de Produção: o Victor sobe no hub o vídeo que gravou (pedido do Felipe, 07/12).
-- Depende de 20261204120000_sala_producao_pedidos.sql.
--
-- O Victor grava o roteiro no teleprompter e sobe o vídeo na tela: a Edge
-- Function production-room dá um link assinado no bucket bot-deliveries
-- (recordings/<id do roteiro>/<uuid>.mp4|.mov) e, com o arquivo lá, grava um
-- pedido de Reels editado para o Reels Editor com o caminho do vídeo. O bot lê o
-- pedido (production-inbox, ação requests, com link para baixar), edita e
-- entrega com o code do roteiro, como os outros pedidos.
--
-- O que muda (aditivo; pedidos e funções que existem continuam iguais):
--   1) content_production_requests ganha recording_path e aceita reels_editado
--      (bot Reels Editor). Reels editado só com vídeo, e vídeo só nesse tipo;
--   2) public.request_recording_edit: grava esse pedido (só a production-room).
--      request_content_derivative fica como está e continua recusando
--      reels_editado: sem vídeo não existe Reels editado;
--   3) v_content_request_feed ganha recording_path (no fim);
--   4) bot-deliveries aceita video/quicktime (.mov do iPhone).
-- Pode rodar de novo. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Pedidos: o vídeo gravado e o tipo novo
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.content_production_requests add column if not exists recording_path text;

comment on column public.content_production_requests.recording_path is
  'Vídeo que o Victor gravou (bucket bot-deliveries, recordings/<id do roteiro>/...). Só no Reels editado';

alter table public.content_production_requests drop constraint if exists content_production_requests_target_kind_check;
alter table public.content_production_requests add constraint content_production_requests_target_kind_check
  check (target_kind in ('carrossel', 'reels_avatar', 'post_tweet', 'reels_editado'));

alter table public.content_production_requests drop constraint if exists content_production_requests_bot_check;
alter table public.content_production_requests add constraint content_production_requests_bot_check check (
  (target_kind in ('carrossel', 'post_tweet') and target_bot = 'Carrossel Twitter')
  or (target_kind = 'reels_avatar' and target_bot = 'Reels Avatar')
  or (target_kind = 'reels_editado' and target_bot = 'Reels Editor')
);

-- Reels editado sempre com vídeo, e o vídeo sempre na pasta do próprio roteiro.
alter table public.content_production_requests drop constraint if exists content_production_requests_recording_check;
alter table public.content_production_requests add constraint content_production_requests_recording_check check (
  (target_kind = 'reels_editado') = (recording_path is not null)
  and (recording_path is null or starts_with(recording_path, 'recordings/' || source_item_id::text || '/'))
);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) request_recording_edit: o pedido de Reels editado, com o vídeo.
--
-- Regras (as mesmas de request_content_derivative, mais o vídeo):
--   - o item precisa existir (P0002), ser de bot (42501) e ser um roteiro com
--     code (22023);
--   - o vídeo é obrigatório e tem que estar em recordings/<id do roteiro>/
--     (22023). Se o arquivo existe no bucket, a Edge Function confere antes;
--   - requested_by obrigatório (22023);
--   - idempotente: com pedido já feito para o roteiro, devolve o existente com
--     created = false e não muda nada (nem o vídeo). Um vídeo por roteiro.
-- Não mexe no roteiro.
-- ─────────────────────────────────────────────────────────────────────────────
create or replace function public.request_recording_edit(
  p_item_id uuid,
  p_recording_path text,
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
  v_path text := nullif(btrim(p_recording_path), '');
  v_created boolean := true;
begin
  if p_item_id is null then
    raise exception 'roteiro é obrigatório' using errcode = '22023';
  end if;
  if v_path is null then
    raise exception 'o Reels editado precisa do vídeo gravado' using errcode = '22023';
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
  if not starts_with(v_path, 'recordings/' || v_src.id::text || '/') then
    raise exception 'o vídeo não é deste roteiro' using errcode = '22023';
  end if;

  insert into public.content_production_requests as r
    (source_item_id, target_kind, target_bot, comment, requested_by, recording_path)
  values (v_src.id, 'reels_editado', 'Reels Editor', v_comment, v_by, v_path)
  on conflict on constraint content_production_requests_one_per_kind do nothing
  returning r.* into v_req;

  if v_req.id is null then
    v_created := false;
    select * into v_req
      from public.content_production_requests r
     where r.source_item_id = v_src.id and r.target_kind = 'reels_editado';
  end if;

  return query select v_req.id, v_req.source_item_id, v_req.target_kind, v_req.target_bot,
    v_req.comment, v_req.requested_by, v_req.created_at, v_req.recording_path, v_created;
end;
$$;

comment on function public.request_recording_edit(uuid, text, text, text) is
  'O Victor manda o vídeo gravado de um roteiro: pedido de Reels editado para o Reels Editor (idempotente). Só a production-room';

revoke execute on function public.request_recording_edit(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.request_recording_edit(uuid, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Feed dos bots: o mesmo de antes, com o vídeo no fim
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
  r.recording_path
from public.content_production_requests r
join public.content_production_items i on i.id = r.source_item_id;

revoke all on public.v_content_request_feed from public, anon, authenticated;
grant select on public.v_content_request_feed to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 4) .mov do iPhone no bucket (o resto da lista e o limite de 50 MB não mudam)
-- ─────────────────────────────────────────────────────────────────────────────
update storage.buckets
   set allowed_mime_types = array(
     select distinct m from unnest(coalesce(allowed_mime_types, '{}'::text[]) || array['video/quicktime']) as m order by m
   )
 where id = 'bot-deliveries'
   and not ('video/quicktime' = any(coalesce(allowed_mime_types, '{}'::text[])));

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual; apaga os pedidos de Reels editado)
-- ─────────────────────────────────────────────────────────────────────────────
-- delete from public.content_production_requests where target_kind = 'reels_editado';
-- drop function if exists public.request_recording_edit(uuid, text, text, text);
-- (recriar v_content_request_feed sem recording_path, como em 20261204120000)
-- alter table public.content_production_requests drop constraint if exists content_production_requests_recording_check;
-- alter table public.content_production_requests drop column if exists recording_path;
-- (voltar os CHECKs de target_kind e de bot de 20261204120000)
