-- ─────────────────────────────────────────────────────────────────────────────
-- Trocar o dia de um Reels já agendado, pelo hub.
--
-- O R19 (10/12) foi agendado pelo bot antes de o hub ter o campo de dia, e o
-- Felipe quer escolher o dia ele mesmo. Agora set_publish_slot aceita Reels
-- Agendado: grava o dia novo, volta o vídeo para Aprovado e limpa o
-- scheduled_at. O Social Media é avisado (production-room), tira o agendamento
-- antigo do Zernio e agenda no dia novo (inbox_mark_scheduled confere o dia).
-- Publicado continua sem troca.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.set_publish_slot(p_item_id uuid, p_by text, p_date date, p_time text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_by), '');
  v_time text := nullif(btrim(p_time), '');
  v_item public.content_production_items;
begin
  if v_by is null then
    raise exception 'quem marcou o dia é obrigatório' using errcode = '22023';
  end if;
  if p_date is null then
    raise exception 'escolha o dia de publicação' using errcode = '22023';
  end if;
  if v_time is null or v_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'escolha a hora de publicação (HH:MM)' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id and i.content_kind = 'reels_editado'
   for update;
  if not found then
    raise exception 'vídeo editado não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; o dia só é escolhido com o vídeo aprovado ou agendado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  -- Já agendado: volta para Aprovado até o Social Media reagendar no dia novo.
  update public.content_production_items
     set publish_date = p_date,
         publish_time = v_time,
         status = 'Aprovado',
         scheduled_at = null,
         status_changed_by = case when v_item.status = 'Agendado' then v_by else status_changed_by end
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

revoke all on function public.set_publish_slot(uuid, text, date, text) from public, anon, authenticated;
grant execute on function public.set_publish_slot(uuid, text, date, text) to service_role;
