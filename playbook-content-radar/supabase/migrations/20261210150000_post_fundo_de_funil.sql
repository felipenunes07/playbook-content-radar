-- ─────────────────────────────────────────────────────────────────────────
-- Post de fundo de funil do LinkedIn (Felipe, 10/12/2026).
--
-- Bot novo, só para post que chama partner para a Playbook Lab e pede uma
-- reunião. Entrega pelo mesmo upsert_item, com content_kind
-- 'post_linkedin_fundo'. A revisão do Victor fica na página Fundo de funil
-- do hub, separada da Transacional.
--
-- Mesmo caminho da 20261210120000: o CHECK da tabela e o if do
-- inbox_upsert_item conhecem a lista de tipos. A função é reescrita a partir
-- da definição que está no banco; se o texto esperado não estiver lá, a
-- migração para em vez de seguir pela metade.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  drop constraint if exists content_production_items_content_kind_check;
alter table public.content_production_items
  add constraint content_production_items_content_kind_check check (
    content_kind is null or content_kind in (
      'roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo', 'post_linkedin', 'post_linkedin_fundo'
    )
  );

do $$
declare
  v_old text := pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure);
  v_new text;
begin
  if position('post_linkedin_fundo' in v_old) > 0 then
    return; -- já aplicada
  end if;
  v_new := replace(v_old,
    $q$'video_longo', 'post_linkedin') then$q$,
    $q$'video_longo', 'post_linkedin', 'post_linkedin_fundo') then$q$);
  v_new := replace(v_new,
    $q$when 'post_linkedin' then 'Post LinkedIn'$q$,
    $q$when 'post_linkedin' then 'Post LinkedIn'
        when 'post_linkedin_fundo' then 'Post fundo de funil'$q$);
  if (length(v_new) - length(replace(v_new, 'post_linkedin_fundo', ''))) / length('post_linkedin_fundo') <> 2 then
    raise exception 'inbox_upsert_item mudou: não achei a lista de tipos ou o rótulo para incluir post_linkedin_fundo';
  end if;
  execute v_new;
end $$;

-- ROLLBACK (manual, só sem nenhum post_linkedin_fundo no banco):
-- refaça o CHECK sem 'post_linkedin_fundo' e rode de novo o mesmo bloco
-- trocando as substituições de volta.
