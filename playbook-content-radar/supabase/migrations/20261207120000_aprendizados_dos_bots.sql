-- Aprendizados dos bots: o que o time reescreveu no texto de um item.
--
-- Uma linha por versão substituída: o texto antes (a versão guardada em
-- content_item_versions) e o texto depois (a versão seguinte, no histórico ou
-- a atual do item). `editor` é quem substituiu: o nome do bot quando o bot
-- reenviou, Victor ou Felipe quando o time editou na revisão
-- (edit_content_text). A production-inbox (ação lessons) filtra só o time.
--
-- Depende de 20261206120000_revisao_editar_texto.sql (edição pelo time).
-- Só leitura, sem tabela nova. Lida só pela Edge Function (service key).

create or replace view public.v_content_text_rewrites
with (security_invoker = true)
as
select
  v.item_id,
  v.version,
  v.created_by as editor,
  v.created_at,
  i.code,
  i.content_kind,
  i.origin_bot,
  i.title,
  v.snapshot->>'script' as before_script,
  v.snapshot->>'caption' as before_caption,
  case when n.id is not null then n.snapshot->>'script'
       when i.version = v.version + 1 then i.script end as after_script,
  case when n.id is not null then n.snapshot->>'caption'
       when i.version = v.version + 1 then i.caption end as after_caption
from public.content_item_versions v
join public.content_production_items i on i.id = v.item_id
left join public.content_item_versions n on n.item_id = v.item_id and n.version = v.version + 1;

comment on view public.v_content_text_rewrites is
  'Texto antes e depois de cada versão substituída (editor = bot ou quem do time editou). Lida só pela production-inbox (ação lessons)';

revoke all on public.v_content_text_rewrites from public, anon, authenticated;
grant select on public.v_content_text_rewrites to service_role;

-- ROLLBACK (manual):
-- drop view if exists public.v_content_text_rewrites;
