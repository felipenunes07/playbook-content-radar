-- ─────────────────────────────────────────────────────────────────────────────
-- Post transacional do LinkedIn (Felipe, 10/12/2026).
--
-- O bot novo recebe o tema do Felipe, escreve a copy (sem "comenta PALAVRA")
-- e faz o GIF. Entrega pelo mesmo upsert_item dos outros bots, com
-- content_kind 'post_linkedin'. A revisão do Victor fica na página
-- Transacional do hub.
--
-- Duas travas conhecem a lista de tipos: o CHECK da tabela e o if do
-- inbox_upsert_item. A função é reescrita a partir da definição que está no
-- banco (pg_get_functiondef), trocando só a lista e o rótulo; se o texto
-- esperado não estiver lá, a migração para em vez de seguir pela metade.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  drop constraint if exists content_production_items_content_kind_check;
alter table public.content_production_items
  add constraint content_production_items_content_kind_check check (
    content_kind is null or content_kind in (
      'roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo', 'post_linkedin'
    )
  );

do $$
declare
  v_old text := pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure);
  v_new text;
begin
  if position('post_linkedin' in v_old) > 0 then
    return; -- já aplicada
  end if;
  v_new := replace(v_old,
    $q$'post_tweet', 'video_longo') then$q$,
    $q$'post_tweet', 'video_longo', 'post_linkedin') then$q$);
  v_new := replace(v_new,
    $q$when 'video_longo' then 'Vídeo longo'$q$,
    $q$when 'video_longo' then 'Vídeo longo'
        when 'post_linkedin' then 'Post LinkedIn'$q$);
  if (length(v_new) - length(replace(v_new, 'post_linkedin', ''))) / length('post_linkedin') <> 2 then
    raise exception 'inbox_upsert_item mudou: não achei a lista de tipos ou o rótulo para incluir post_linkedin';
  end if;
  execute v_new;
end $$;

-- ROLLBACK (manual, só sem nenhum post_linkedin no banco):
-- refaça o CHECK sem 'post_linkedin' e rode de novo o mesmo bloco trocando
-- as substituições de volta.
