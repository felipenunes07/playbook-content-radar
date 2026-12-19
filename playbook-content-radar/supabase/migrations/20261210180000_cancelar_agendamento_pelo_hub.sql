-- ─────────────────────────────────────────────────────────────────────────────
-- Cancelar pelo hub o agendamento de um Reels.
--
-- O Felipe quer poder desfazer o dia escolhido (10/12). clear_publish_slot apaga
-- o dia e a hora; se o Reels já estava Agendado, volta para Aprovado e limpa o
-- scheduled_at. O Social Media é avisado (production-room) para apagar o post
-- no Zernio. Sem dia, o list_approved não mostra o Reels e o
-- inbox_mark_scheduled recusa agendar. Publicado não cancela.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.clear_publish_slot(p_item_id uuid, p_by text)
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
    raise exception 'quem cancelou é obrigatório' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id and i.content_kind = 'reels_editado'
   for update;
  if not found then
    raise exception 'vídeo editado não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; só dá para cancelar o agendamento de vídeo aprovado ou agendado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set publish_date = null,
         publish_time = null,
         status = 'Aprovado',
         scheduled_at = null,
         status_changed_by = case when v_item.status = 'Agendado' then v_by else status_changed_by end
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

revoke all on function public.clear_publish_slot(uuid, text) from public, anon, authenticated;
grant execute on function public.clear_publish_slot(uuid, text) to service_role;
