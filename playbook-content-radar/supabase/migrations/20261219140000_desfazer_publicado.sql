-- ─────────────────────────────────────────────────────────────────────────────
-- Desfazer o "Já publiquei" (Felipe, 19/12/2026): o Victor marcou o T01 como
-- publicado sem ter publicado. Agora o Já publiquei guarda a etapa de antes
-- (published_by_hand_from) e o Desfazer volta o post para ela, sem o link.
-- Só vale para o que foi marcado à mão: publicado pelo agendador ou pelo bot
-- não desfaz por aqui.
-- Acrescenta uma coluna (null em todo item existente) e uma função; troca a
-- mark_content_published para guardar a etapa. Pode rodar de novo.
-- Prova: supabase/tests/desfazerPublicado.migration.test.js.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  add column if not exists published_by_hand_from text;

comment on column public.content_production_items.published_by_hand_from is
  'Etapa do post antes do "Já publiquei" no hub. Null = não foi marcado à mão. O Desfazer volta para ela';

create or replace function public.mark_content_published(p_item_id uuid, p_by text, p_published_url text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_by), '');
  v_url text := nullif(btrim(p_published_url), '');
  v_item public.content_production_items;
begin
  if v_by is null then
    raise exception 'quem marcou como publicado é obrigatório' using errcode = '22023';
  end if;
  if v_url is null or v_url !~ '^https://[^/\s?#]+\S*$' or length(v_url) > 2000 then
    raise exception 'cole o link do post publicado (https://...)' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id
   for update;
  if not found then
    raise exception 'item não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aguardando Victor', 'Ajustar', 'Aprovado', 'Agendado', 'Published') then
    raise exception 'o % está %; não dá para marcar como publicado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set status = 'Published',
         published_url = v_url,
         -- Já publicado: só troca o link e mantém a etapa guardada.
         published_by_hand_from = case when v_item.status = 'Published' then v_item.published_by_hand_from else v_item.status end
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

create or replace function public.unmark_content_published(p_item_id uuid, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_by), '');
  v_item public.content_production_items;
begin
  if v_by is null then
    raise exception 'quem desfez é obrigatório' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id
   for update;
  if not found then
    raise exception 'item não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status <> 'Published' or v_item.published_by_hand_from is null then
    raise exception 'o % não foi marcado como publicado no hub; não dá para desfazer', v_item.code using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set status = v_item.published_by_hand_from,
         published_url = null,
         published_by_hand_from = null
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

comment on function public.unmark_content_published(uuid, text) is
  'Hub: desfaz o "Já publiquei" e volta o post para a etapa de antes. Chamada só pela Edge Function production-room (service role)';

revoke all on function public.mark_content_published(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mark_content_published(uuid, text, text) to service_role;
revoke all on function public.unmark_content_published(uuid, text) from public, anon, authenticated;
grant execute on function public.unmark_content_published(uuid, text) to service_role;

-- ROLLBACK (manual):
-- drop function if exists public.unmark_content_published(uuid, text);
-- rodar de novo a mark_content_published de 20261219120000_ja_publiquei.sql;
-- alter table public.content_production_items drop column if exists published_by_hand_from;
