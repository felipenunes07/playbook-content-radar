-- ─────────────────────────────────────────────────────────────────────────
-- Cheat sheet / one-pager de vendas (Victor, daily de 14/12/2026).
--
-- Material de uma página sobre vendas e gestão de time comercial (framework,
-- planilha ou PDF) para imprimir e rabiscar, muitas vezes lead magnet. Entra
-- pelo mesmo upsert_item, com content_kind 'cheat_sheet'. A revisão do
-- Victor fica na página Cheat sheet do hub, fora da Revisão dos bots.
--
-- Mesmo caminho da 20261210150000: o CHECK da tabela e o if do
-- inbox_upsert_item conhecem a lista de tipos. A função é reescrita a partir
-- da definição que está no banco; se o texto esperado não estiver lá, a
-- migração para em vez de seguir pela metade. Pode rodar de novo.
-- Prova: supabase/tests/cheatSheet.migration.test.js.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  drop constraint if exists content_production_items_content_kind_check;
alter table public.content_production_items
  add constraint content_production_items_content_kind_check check (
    content_kind is null or content_kind in (
      'roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo', 'post_linkedin', 'post_linkedin_fundo', 'cheat_sheet'
    )
  );

do $$
declare
  v_old text := pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure);
  v_new text;
begin
  if position('cheat_sheet' in v_old) > 0 then
    return; -- já aplicada
  end if;
  v_new := replace(v_old,
    $q$'post_linkedin', 'post_linkedin_fundo') then$q$,
    $q$'post_linkedin', 'post_linkedin_fundo', 'cheat_sheet') then$q$);
  v_new := replace(v_new,
    $q$when 'post_linkedin_fundo' then 'Post fundo de funil'$q$,
    $q$when 'post_linkedin_fundo' then 'Post fundo de funil'
        when 'cheat_sheet' then 'Cheat sheet'$q$);
  if (length(v_new) - length(replace(v_new, 'cheat_sheet', ''))) / length('cheat_sheet') <> 2 then
    raise exception 'inbox_upsert_item mudou: não achei a lista de tipos ou o rótulo para incluir cheat_sheet';
  end if;
  execute v_new;
end $$;

-- ROLLBACK (manual, só sem nenhum cheat_sheet no banco):
-- refaça o CHECK sem 'cheat_sheet' e rode de novo o mesmo bloco trocando as
-- substituições de volta.
