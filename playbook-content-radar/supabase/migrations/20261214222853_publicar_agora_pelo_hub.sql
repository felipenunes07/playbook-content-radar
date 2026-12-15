-- ─────────────────────────────────────────────────────────────────────────────
-- Publicar agora pelo hub (Felipe, 14/12), no lugar do PR #95.
--
-- O bloco Publicação ganha "Publicar agora": a production-room reserva a rede
-- com o horário de agora e manda o post ao Zernio com publishNow. As regras são
-- as do agendamento (aprovado, tipo do hub, rede livre); só o "pelo menos 5
-- minutos à frente" fica no schedule_publication.
-- Aditiva: a reserva vai para _reserve_publication, que as duas funções usam.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public._reserve_publication(p_item_id uuid, p_network text, p_scheduled_for timestamptz, p_by text)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_by), '');
  v_item public.content_production_items;
  v_row public.content_publications;
begin
  if v_by is null then
    raise exception 'quem agendou é obrigatório' using errcode = '22023';
  end if;
  if p_network is null or p_network not in ('linkedin', 'instagram') then
    raise exception 'rede inválida: escolha LinkedIn ou Instagram' using errcode = '22023';
  end if;

  select * into v_item from public.content_production_items where id = p_item_id for update;
  if not found then
    raise exception 'conteúdo não encontrado' using errcode = 'P0002';
  end if;
  if not public.hub_publishable_kind(v_item.content_kind) then
    raise exception 'o % (%) não é agendado pelo hub', coalesce(v_item.code, v_item.title), v_item.content_kind using errcode = '55000';
  end if;
  if v_item.status = 'Agendado' and not exists (
    select 1 from public.content_publications where item_id = v_item.id and status = 'agendado'
  ) then
    raise exception 'o % já foi agendado pelo Social Media', coalesce(v_item.code, v_item.title) using errcode = '55000';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; só dá para agendar conteúdo aprovado', coalesce(v_item.code, v_item.title), v_item.status using errcode = '55000';
  end if;
  if exists (
    select 1 from public.content_publications
     where item_id = v_item.id and network = p_network and status in ('agendado', 'publicado')
  ) then
    raise exception 'o % já está agendado no %', coalesce(v_item.code, v_item.title),
      case p_network when 'linkedin' then 'LinkedIn' else 'Instagram' end using errcode = '23505';
  end if;

  insert into public.content_publications (item_id, network, scheduled_for, created_by)
  values (v_item.id, p_network, p_scheduled_for, v_by)
  returning * into v_row;

  perform public.refresh_item_schedule(v_item.id, v_by);
  return v_row;
end;
$$;

create or replace function public.schedule_publication(p_item_id uuid, p_network text, p_scheduled_for timestamptz, p_by text)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_scheduled_for is null or p_scheduled_for < now() + interval '5 minutes' then
    raise exception 'escolha um horário pelo menos 5 minutos à frente' using errcode = '22023';
  end if;
  return public._reserve_publication(p_item_id, p_network, p_scheduled_for, p_by);
end;
$$;

create or replace function public.publish_now_publication(p_item_id uuid, p_network text, p_by text)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
begin
  return public._reserve_publication(p_item_id, p_network, now(), p_by);
end;
$$;

revoke all on function public._reserve_publication(uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.publish_now_publication(uuid, text, text) from public, anon, authenticated;
grant execute on function public._reserve_publication(uuid, text, timestamptz, text) to service_role;
grant execute on function public.publish_now_publication(uuid, text, text) to service_role;
