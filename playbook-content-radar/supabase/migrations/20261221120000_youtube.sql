-- ─────────────────────────────────────────────────────────────────────────
-- Página YouTube (pedido do Felipe, 21/12/2026).
--
-- Um bot, "YouTube", cuida de tudo que é do canal do Victor. A primeira
-- entrega é a capa do vídeo longo: o Victor cola o link do vídeo na Nova
-- ideia da página YouTube, o bot baixa, tira os quadros bons do Victor e
-- entrega um item 'capa_youtube' com 5 capas (role cover_option) e 5 títulos
-- (caption_options), em pares pela ordem. A revisão fica na página YouTube.
--
-- Três lugares conhecem a lista de tipos: o CHECK da tabela, o if do
-- inbox_upsert_item (reescrito a partir da definição do banco, como na
-- 20261214220000) e o destino da Nova ideia (CHECK + new_idea_bot).
-- Pode rodar de novo. Prova: supabase/tests/youtube.migration.test.js.
-- ─────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  drop constraint if exists content_production_items_content_kind_check;
alter table public.content_production_items
  add constraint content_production_items_content_kind_check check (
    content_kind is null or content_kind in (
      'roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo', 'post_linkedin', 'post_linkedin_fundo', 'cheat_sheet', 'capa_youtube'
    )
  );

do $$
declare
  v_old text := pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure);
  v_new text;
begin
  if position('capa_youtube' in v_old) > 0 then
    return; -- já aplicada
  end if;
  v_new := replace(v_old,
    $q$'post_linkedin', 'post_linkedin_fundo', 'cheat_sheet') then$q$,
    $q$'post_linkedin', 'post_linkedin_fundo', 'cheat_sheet', 'capa_youtube') then$q$);
  v_new := replace(v_new,
    $q$when 'cheat_sheet' then 'Cheat sheet'$q$,
    $q$when 'cheat_sheet' then 'Cheat sheet'
        when 'capa_youtube' then 'Capas do YouTube'$q$);
  if (length(v_new) - length(replace(v_new, 'capa_youtube', ''))) / length('capa_youtube') <> 2 then
    raise exception 'inbox_upsert_item mudou: não achei a lista de tipos ou o rótulo para incluir capa_youtube';
  end if;
  execute v_new;
end $$;

alter table public.content_new_ideas drop constraint if exists content_new_ideas_kind_check;
alter table public.content_new_ideas add constraint content_new_ideas_kind_check
  check (target_kind in ('post_linkedin', 'post_linkedin_fundo', 'roteiro', 'lead_magnet', 'capa_youtube'));

create or replace function public.new_idea_bot(p_target_kind text)
returns text
language sql
immutable
set search_path = public
as $$
  select case p_target_kind
    when 'post_linkedin' then 'Post LinkedIn'
    when 'post_linkedin_fundo' then 'LinkedIn Fundo de Funil'
    when 'roteiro' then 'Showrunner'
    when 'lead_magnet' then 'Lead Magnet'
    when 'capa_youtube' then 'YouTube'
  end;
$$;

revoke execute on function public.new_idea_bot(text) from public, anon, authenticated;
grant execute on function public.new_idea_bot(text) to service_role;

-- ROLLBACK (manual, só sem nenhum capa_youtube no banco):
-- refaça os dois CHECK e o new_idea_bot sem 'capa_youtube' e rode de novo o
-- bloco do inbox_upsert_item trocando as substituições de volta.
