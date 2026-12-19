-- ─────────────────────────────────────────────────────────────────────────────
-- Dia e hora do Reels escolhidos no hub.
--
-- No R19 (10/12) o Social Media agendou o Reels num dia escolhido por ele, sem
-- ninguém do time marcar o dia no hub. A partir daqui:
--   1) publish_time: a hora do post (HH:MM, Brasília), ao lado de publish_date;
--   2) set_publish_slot: quem revisa grava o dia e a hora pelo cartão do Material;
--   3) inbox_mark_scheduled recusa Reels sem dia escolhido, ou agendado num dia
--      diferente do escolhido. O bot não consegue marcar "Agendado" por conta própria.
-- Aditiva. Só a service_role (Edge Functions).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  add column if not exists publish_time text;

alter table public.content_production_items
  drop constraint if exists content_production_items_publish_time_check;
alter table public.content_production_items
  add constraint content_production_items_publish_time_check
  check (publish_time is null or publish_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');

comment on column public.content_production_items.publish_time is
  'Hora do post (HH:MM, America/Sao_Paulo), escolhida no hub junto com publish_date';

-- Regras do set_publish_slot:
--   - quem marca é obrigatório; dia e hora válidos (22023);
--   - o vídeo editado existe (P0002);
--   - só Aprovado: depois de Agendado, quem muda o dia é o Social Media (55000).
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
  if v_item.status <> 'Aprovado' then
    raise exception 'o % está %; o dia só é escolhido com o vídeo aprovado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set publish_date = p_date, publish_time = v_time
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

revoke all on function public.set_publish_slot(uuid, text, date, text) from public, anon, authenticated;
grant execute on function public.set_publish_slot(uuid, text, date, text) to service_role;

-- Igual à versão anterior, mais a trava do dia para o Reels.
create or replace function public.inbox_mark_scheduled(p_bot text, p_code text, p_content_kind text, p_scheduled_at timestamp with time zone)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
begin
  if nullif(btrim(p_bot), '') is null then
    raise exception 'bot não informado' using errcode = '22023';
  end if;
  if p_scheduled_at is null then
    raise exception 'scheduled_at é obrigatório' using errcode = '22023';
  end if;

  select * into v_cur
    from public.content_production_items
   where code = p_code and content_kind = p_content_kind
   for update;
  if not found then
    raise exception 'item % (%) não existe', p_code, p_content_kind using errcode = 'P0002';
  end if;
  if v_cur.status not in ('Aprovado', 'Agendado') then
    raise exception 'item % (%) está %; só Aprovado ou Agendado pode ser agendado',
      p_code, p_content_kind, v_cur.status
      using errcode = '55000';
  end if;
  if v_cur.content_kind = 'reels_editado' then
    if v_cur.publish_date is null then
      raise exception 'o % não tem dia escolhido no hub; o time escolhe no cartão do Material antes de agendar', p_code
        using errcode = '55000';
    end if;
    if (p_scheduled_at at time zone 'America/Sao_Paulo')::date <> v_cur.publish_date then
      raise exception 'o % foi marcado para % no hub; agende nesse dia', p_code, to_char(v_cur.publish_date, 'DD/MM/YYYY')
        using errcode = '55000';
    end if;
  end if;

  perform set_config('app.actor', btrim(p_bot), true);
  update public.content_production_items
     set status = 'Agendado',
         scheduled_at = p_scheduled_at,
         status_changed_by = btrim(p_bot)
   where id = v_cur.id
  returning * into v_new;
  return v_new;
end;
$$;
