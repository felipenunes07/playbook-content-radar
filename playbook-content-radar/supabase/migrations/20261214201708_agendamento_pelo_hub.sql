-- ─────────────────────────────────────────────────────────────────────────────
-- Agendamento pelo hub, sem bot (Felipe, 14/12).
--
-- Depois de aprovado, o Victor escolhe a rede (LinkedIn e/ou Instagram), o dia
-- e a hora no próprio hub, e a production-room agenda no Zernio. Cada
-- rede é uma linha em content_publications. O status do item acompanha as
-- linhas:
--   - alguma agendada            → Agendado (scheduled_at = a mais cedo)
--   - todas as ativas publicadas → Published (published_url = a primeira)
--   - nenhuma ativa              → volta para Aprovado
-- Falhou e cancelado não contam como ativas: o Victor agenda de novo.
--
-- Reels editado fica de fora: ele depende da DM do Instagram Magnet e o
-- Social Media agenda (set_publish_slot). Item que o bot já agendou (Agendado
-- sem linha do hub) também é recusado, para não sair duas vezes.
-- Aditiva. As funções são só da service_role; o calendário lê a view
-- v_calendar_publications com a chave pública.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.content_publications (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  network text not null check (network in ('linkedin', 'instagram')),
  scheduled_for timestamptz not null,
  status text not null default 'agendado' check (status in ('agendado', 'publicado', 'falhou', 'cancelado')),
  zernio_post_id text,
  post_url text,
  error text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz
);

create unique index if not exists content_publications_uma_ativa_por_rede
  on public.content_publications (item_id, network)
  where status in ('agendado', 'publicado');
create index if not exists content_publications_scheduled_for on public.content_publications (scheduled_for);

alter table public.content_publications enable row level security;
revoke all on public.content_publications from public, anon, authenticated;
grant select, insert, update, delete on public.content_publications to service_role;

comment on table public.content_publications is
  'Uma linha por rede agendada pelo hub no Zernio (production-room). Status do item acompanha as linhas (refresh_item_schedule)';

-- Tipos que o hub agenda sozinho.
create or replace function public.hub_publishable_kind(p_kind text)
returns boolean
language sql
immutable
as $$
  select p_kind in ('post_linkedin', 'post_linkedin_fundo', 'carrossel', 'post_tweet');
$$;

-- Recalcula o status do item a partir das linhas do hub.
create or replace function public.refresh_item_schedule(p_item_id uuid, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
  v_next timestamptz;
  v_scheduled int;
  v_published int;
  v_url text;
begin
  select count(*) filter (where status = 'agendado'),
         count(*) filter (where status = 'publicado'),
         min(scheduled_for) filter (where status = 'agendado')
    into v_scheduled, v_published, v_next
    from public.content_publications
   where item_id = p_item_id;

  perform set_config('app.actor', coalesce(nullif(btrim(p_by), ''), 'Hub'), true);

  if v_scheduled > 0 then
    update public.content_production_items
       set status = 'Agendado',
           scheduled_at = v_next,
           publish_date = (v_next at time zone 'America/Sao_Paulo')::date,
           publish_time = to_char(v_next at time zone 'America/Sao_Paulo', 'HH24:MI')
     where id = p_item_id
    returning * into v_item;
  elsif v_published > 0 then
    select post_url into v_url
      from public.content_publications
     where item_id = p_item_id and status = 'publicado' and post_url is not null
     order by published_at nulls last, created_at
     limit 1;
    update public.content_production_items
       set status = 'Published',
           published_url = coalesce(v_url, published_url)
     where id = p_item_id
    returning * into v_item;
  else
    update public.content_production_items
       set status = 'Aprovado', scheduled_at = null, publish_date = null, publish_time = null
     where id = p_item_id and status = 'Agendado'
    returning * into v_item;
    if not found then
      select * into v_item from public.content_production_items where id = p_item_id;
    end if;
  end if;
  return v_item;
end;
$$;

-- Reserva a linha antes de chamar o Zernio. Se o Zernio recusar, a função
-- chama drop_publication e o item volta ao que era.
create or replace function public.schedule_publication(p_item_id uuid, p_network text, p_scheduled_for timestamptz, p_by text)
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
  if p_scheduled_for is null or p_scheduled_for < now() + interval '5 minutes' then
    raise exception 'escolha um horário pelo menos 5 minutos à frente' using errcode = '22023';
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

-- O Zernio aceitou: guarda o id do post de lá.
create or replace function public.set_publication_zernio(p_id uuid, p_zernio_post_id text)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.content_publications;
begin
  if nullif(btrim(p_zernio_post_id), '') is null then
    raise exception 'id do post no Zernio é obrigatório' using errcode = '22023';
  end if;
  update public.content_publications
     set zernio_post_id = btrim(p_zernio_post_id), updated_at = now()
   where id = p_id
  returning * into v_row;
  if not found then
    raise exception 'agendamento não encontrado' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

-- O Zernio recusou: apaga a reserva (só se ainda não tem post lá).
create or replace function public.drop_publication(p_id uuid, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item_id uuid;
begin
  delete from public.content_publications
   where id = p_id and status = 'agendado' and zernio_post_id is null
  returning item_id into v_item_id;
  if v_item_id is null then
    raise exception 'só dá para desfazer reserva sem post no Zernio' using errcode = '55000';
  end if;
  return public.refresh_item_schedule(v_item_id, p_by);
end;
$$;

create or replace function public.cancel_publication(p_id uuid, p_by text)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_by text := nullif(btrim(p_by), '');
  v_row public.content_publications;
begin
  if v_by is null then
    raise exception 'quem cancelou é obrigatório' using errcode = '22023';
  end if;
  select * into v_row from public.content_publications where id = p_id for update;
  if not found then
    raise exception 'agendamento não encontrado' using errcode = 'P0002';
  end if;
  if v_row.status <> 'agendado' then
    raise exception 'este agendamento está %; só dá para cancelar o que ainda vai sair', v_row.status using errcode = '55000';
  end if;
  update public.content_publications
     set status = 'cancelado', updated_at = now()
   where id = p_id
  returning * into v_row;
  perform public.refresh_item_schedule(v_row.item_id, v_by);
  return v_row;
end;
$$;

-- Resultado lido do Zernio depois do horário.
create or replace function public.mark_publication(p_id uuid, p_status text, p_url text, p_error text)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.content_publications;
begin
  if p_status not in ('publicado', 'falhou') then
    raise exception 'status inválido: %', p_status using errcode = '22023';
  end if;
  update public.content_publications
     set status = p_status,
         post_url = case when p_status = 'publicado' then nullif(btrim(p_url), '') else post_url end,
         error = case when p_status = 'falhou' then coalesce(nullif(btrim(p_error), ''), 'falhou no Zernio') else null end,
         published_at = case when p_status = 'publicado' then now() else published_at end,
         updated_at = now()
   where id = p_id and status = 'agendado'
  returning * into v_row;
  if not found then
    raise exception 'só dá para marcar agendamento que ainda estava agendado' using errcode = '55000';
  end if;
  perform public.refresh_item_schedule(v_row.item_id, 'Zernio');
  return v_row;
end;
$$;

-- O que o calendário mostra (chave pública, só leitura, sem a mídia): o que o
-- hub agendou e, para ficar tudo num lugar só, o que o Social Media agendou
-- (Reels e itens agendados por ele, sem linha do hub).
create or replace view public.v_calendar_publications as
select p.id, p.item_id, p.network, p.scheduled_for, p.status, p.post_url, p.error, p.created_by, p.published_at,
       i.code, i.title, i.content_kind, left(i.caption, 280) as caption, 'hub'::text as source
  from public.content_publications p
  join public.content_production_items i on i.id = p.item_id
 where p.status <> 'cancelado'
union all
select i.id, i.id, case when lower(coalesce(i.platform, '')) like '%linkedin%' then 'linkedin' else 'instagram' end,
       i.scheduled_at, 'agendado', null, null, i.status_changed_by, null,
       i.code, i.title, i.content_kind, left(i.caption, 280), 'social_media'
  from public.content_production_items i
 where i.status = 'Agendado' and i.scheduled_at is not null
   and not exists (
     select 1 from public.content_publications p
      where p.item_id = i.id and p.status in ('agendado', 'publicado')
   );

grant select on public.v_calendar_publications to anon, authenticated, service_role;

revoke all on function public.hub_publishable_kind(text) from public;
grant execute on function public.hub_publishable_kind(text) to service_role, anon, authenticated;
revoke all on function public.refresh_item_schedule(uuid, text) from public, anon, authenticated;
revoke all on function public.schedule_publication(uuid, text, timestamptz, text) from public, anon, authenticated;
revoke all on function public.set_publication_zernio(uuid, text) from public, anon, authenticated;
revoke all on function public.drop_publication(uuid, text) from public, anon, authenticated;
revoke all on function public.cancel_publication(uuid, text) from public, anon, authenticated;
revoke all on function public.mark_publication(uuid, text, text, text) from public, anon, authenticated;
grant execute on function public.refresh_item_schedule(uuid, text) to service_role;
grant execute on function public.schedule_publication(uuid, text, timestamptz, text) to service_role;
grant execute on function public.set_publication_zernio(uuid, text) to service_role;
grant execute on function public.drop_publication(uuid, text) to service_role;
grant execute on function public.cancel_publication(uuid, text) to service_role;
grant execute on function public.mark_publication(uuid, text, text, text) to service_role;
