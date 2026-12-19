-- ─────────────────────────────────────────────────────────────────────────────
-- "Já publiquei" (Felipe, 19/12/2026): o Victor postou direto no LinkedIn, fora
-- do agendador do hub. Ele cola o link e o post vai para Publicado, de qualquer
-- etapa antes disso (Aguardando Victor/Ajuste feito, Com o bot, Aprovado,
-- Agendado). Reprovado não. Já publicado: só troca o link.
-- Só acrescenta uma função; nenhum item muda. Pode rodar de novo.
-- Prova: supabase/tests/jaPubliquei.migration.test.js.
-- ─────────────────────────────────────────────────────────────────────────────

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
         published_url = v_url
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

comment on function public.mark_content_published(uuid, text, text) is
  'Hub: o Victor postou fora do hub e marca como publicado, com o link. Chamada só pela Edge Function production-room (service role)';

revoke all on function public.mark_content_published(uuid, text, text) from public, anon, authenticated;
grant execute on function public.mark_content_published(uuid, text, text) to service_role;

-- ROLLBACK (manual):
-- drop function if exists public.mark_content_published(uuid, text, text);
