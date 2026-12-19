-- ─────────────────────────────────────────────────────────────────────────────
-- Agendar o vídeo longo do Repositórios da Semana pelo hub.
--
-- Uma pessoa escolhe dia e hora no hub. Na hora marcada, o cron
-- 'publicar-video-longo' (comando em docs/production-inbox.md) chama a
-- production-room, que manda UM aviso assinado para a rotina do bot.
--
-- Só esta tabela dispara aviso, e só o hub escreve nela: item agendado pelo
-- próprio bot (RS-2026-12-16) não tem linha aqui e nunca é avisado.
--
-- delivery_id é o número do aviso. Ele é um por agendamento e se repete em toda
-- nova tentativa, para o OpenBot descartar o aviso repetido.
--
-- Desfazer: drop das funções e da tabela abaixo, e cron.unschedule.
-- ─────────────────────────────────────────────────────────────────────────────

create table public.content_video_schedules (
  item_id      uuid primary key references public.content_production_items(id) on delete cascade,
  scheduled_at timestamptz not null,
  delivery_id  text not null default 'msg_' || gen_random_uuid()::text,
  created_by   text not null,
  created_at   timestamptz not null default now(),
  attempts     integer not null default 0,
  next_try_at  timestamptz not null,
  give_up_at   timestamptz not null,
  sent_at      timestamptz,
  failed_at    timestamptz,
  last_error   text
);
create index content_video_schedules_due on public.content_video_schedules (next_try_at)
  where sent_at is null and failed_at is null;

alter table public.content_video_schedules enable row level security;
revoke all on public.content_video_schedules from public, anon, authenticated;
grant select, insert, update, delete on public.content_video_schedules to service_role;

-- Trava o item e confere se a pessoa ainda pode mexer no horário dele.
create function public.lock_video_for_schedule(p_item_id uuid, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
  v_row public.content_video_schedules;
begin
  if nullif(btrim(p_by), '') is null then
    raise exception 'quem agendou é obrigatório' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id and i.content_kind = 'video_longo' and i.origin_bot = 'Repositórios da Semana'
   for update;
  if not found then
    raise exception 'vídeo do Repositórios da Semana não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; o horário só muda com o vídeo aprovado ou agendado', v_item.code, v_item.status using errcode = '55000';
  end if;
  if v_item.status = 'Agendado' then
    select * into v_row from public.content_video_schedules s
     where s.item_id = v_item.id and s.scheduled_at = v_item.scheduled_at
     for update;
    if not found then
      raise exception 'o % foi agendado pelo próprio bot; o horário não muda pelo hub', v_item.code using errcode = '55000';
    end if;
    -- O bot foi (ou pode ter sido) avisado: ele está publicando. Meia hora
    -- depois, se o vídeo não saiu, a pessoa pode marcar de novo.
    if v_row.attempts > 0 and v_row.failed_at is null
       and coalesce(v_row.sent_at, now()) > now() - interval '30 minutes' then
      raise exception 'o bot já foi chamado para publicar o %; espere 30 minutos para mudar o horário', v_item.code using errcode = '55000';
    end if;
  end if;
  return v_item;
end;
$$;

create function public.schedule_video(p_item_id uuid, p_by text, p_when timestamptz)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
begin
  v_item := public.lock_video_for_schedule(p_item_id, p_by);
  if p_when is null or p_when <= now() then
    raise exception 'escolha um horário que ainda não passou' using errcode = '22023';
  end if;
  -- Linha nova a cada agendamento: horário novo, número de aviso novo.
  delete from public.content_video_schedules s where s.item_id = v_item.id;
  insert into public.content_video_schedules (item_id, scheduled_at, created_by, next_try_at, give_up_at)
  values (v_item.id, p_when, btrim(p_by), p_when, p_when + interval '15 minutes');
  perform set_config('app.actor', btrim(p_by), true);
  update public.content_production_items i
     set status = 'Agendado', scheduled_at = p_when, status_changed_by = btrim(p_by)
   where i.id = v_item.id
  returning i.* into v_item;
  return v_item;
end;
$$;

create function public.cancel_video_schedule(p_item_id uuid, p_by text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
begin
  v_item := public.lock_video_for_schedule(p_item_id, p_by);
  if v_item.status <> 'Agendado' then
    raise exception 'o % não está agendado', v_item.code using errcode = '55000';
  end if;
  delete from public.content_video_schedules s where s.item_id = v_item.id;
  perform set_config('app.actor', btrim(p_by), true);
  update public.content_production_items i
     set status = 'Aprovado', scheduled_at = null, status_changed_by = btrim(p_by)
   where i.id = v_item.id
  returning i.* into v_item;
  return v_item;
end;
$$;

-- Pega os avisos na hora de sair, cada um por uma rodada só. Quem pega tem 2
-- minutos para responder; sem resposta, a rodada seguinte tenta de novo com o
-- mesmo número, até 15 minutos depois da hora. Passou disso, vira falha na tela:
-- publicar muito atrasado sem ninguém saber é pior que não publicar.
create function public.claim_due_videos(p_limit integer default 5)
returns table (item_id uuid, code text, scheduled_at timestamptz, delivery_id text)
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.content_video_schedules s
     set failed_at = now(), last_error = coalesce(s.last_error, 'O hub não conseguiu avisar o bot na hora marcada')
   where s.sent_at is null and s.failed_at is null and s.next_try_at <= now() and s.give_up_at <= now();
  return query
  with due as (
    select s.item_id from public.content_video_schedules s
      join public.content_production_items i on i.id = s.item_id
     where s.sent_at is null and s.failed_at is null and s.next_try_at <= now()
       and i.status = 'Agendado' and i.scheduled_at = s.scheduled_at
     order by s.next_try_at
     limit greatest(1, least(coalesce(p_limit, 5), 20))
     for update of s, i skip locked
  )
  update public.content_video_schedules s
     set attempts = s.attempts + 1, next_try_at = now() + interval '2 minutes'
    from due, public.content_production_items i
   where s.item_id = due.item_id and i.id = s.item_id
  returning s.item_id, i.code, s.scheduled_at, s.delivery_id;
end;
$$;

-- "Avisar de novo": só depois da falha, com o mesmo número de aviso.
create function public.retry_video_notice(p_item_id uuid, p_by text)
returns table (item_id uuid, code text, scheduled_at timestamptz, delivery_id text)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_item public.content_production_items;
begin
  v_item := public.lock_video_for_schedule(p_item_id, p_by);
  return query
  update public.content_video_schedules s
     set failed_at = null, last_error = null, attempts = s.attempts + 1,
         next_try_at = now() + interval '2 minutes', give_up_at = now() + interval '15 minutes'
   where s.item_id = v_item.id and s.scheduled_at = v_item.scheduled_at and s.failed_at is not null
  returning s.item_id, v_item.code, s.scheduled_at, s.delivery_id;
  if not found then
    raise exception 'o % não tem aviso que falhou', v_item.code using errcode = '55000';
  end if;
end;
$$;

-- Resultado de uma tentativa. Falha passageira só guarda o motivo: o cron repete.
create function public.save_video_notice(p_delivery_id text, p_ok boolean, p_error text, p_final boolean)
returns void
language sql
security definer
set search_path = public
as $$
  update public.content_video_schedules s
     set sent_at = case when p_ok then now() end,
         failed_at = case when not p_ok and p_final then now() end,
         last_error = case when p_ok then null else left(p_error, 300) end
   where s.delivery_id = p_delivery_id and s.sent_at is null;
$$;

revoke all on function public.lock_video_for_schedule(uuid, text) from public, anon, authenticated;
revoke all on function public.schedule_video(uuid, text, timestamptz) from public, anon, authenticated;
revoke all on function public.cancel_video_schedule(uuid, text) from public, anon, authenticated;
revoke all on function public.claim_due_videos(integer) from public, anon, authenticated;
revoke all on function public.retry_video_notice(uuid, text) from public, anon, authenticated;
revoke all on function public.save_video_notice(text, boolean, text, boolean) from public, anon, authenticated;
grant execute on function public.schedule_video(uuid, text, timestamptz) to service_role;
grant execute on function public.cancel_video_schedule(uuid, text) to service_role;
grant execute on function public.claim_due_videos(integer) to service_role;
grant execute on function public.retry_video_notice(uuid, text) to service_role;
grant execute on function public.save_video_notice(text, boolean, text, boolean) to service_role;
