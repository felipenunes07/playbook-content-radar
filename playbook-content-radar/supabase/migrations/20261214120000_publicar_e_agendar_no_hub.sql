-- ─────────────────────────────────────────────────────────────────────────────
-- Publicar agora ou Agendar, pelo hub, para post tweet, carrossel e Reels com avatar.
--
-- Até aqui só o Reels editado tinha dia e hora escolhidos no hub; nos outros
-- posts a aprovação já acordava o Social Media, sem o time dizer quando. Agora:
--   1) publish_mode guarda a escolha: 'agendar' (no publish_date/publish_time),
--      'agora' (publicar já) ou null (ninguém escolheu: nada sai);
--   2) set_publish_slot e clear_publish_slot valem também para os três tipos;
--   3) publish_now marca "publicar agora";
--   4) inbox_mark_scheduled recusa os três tipos sem escolha, ou num dia e hora
--      diferentes dos escolhidos.
-- O Reels editado mantém as regras de antes (dia escolhido, material e DM), e o
-- inbox_mark_published não muda: com o post no ar, recusar o registro só
-- arriscaria publicar duas vezes. Repositórios da Semana fica de fora (o bot
-- dele posta na comunidade).
-- Aditiva. Só a service_role (Edge Functions).
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  add column if not exists publish_mode text,
  add column if not exists publish_chosen_by text,
  add column if not exists publish_chosen_at timestamptz;

alter table public.content_production_items
  drop constraint if exists content_production_items_publish_mode_check;
alter table public.content_production_items
  add constraint content_production_items_publish_mode_check
  check (publish_mode is null or publish_mode in ('agendar', 'agora'));

comment on column public.content_production_items.publish_mode is
  'Escolha do time no hub: agendar (em publish_date/publish_time), agora (publicar já) ou null (ninguém escolheu, nada sai)';
comment on column public.content_production_items.publish_chosen_by is 'Quem escolheu publish_mode no hub';
comment on column public.content_production_items.publish_chosen_at is 'Quando publish_mode foi escolhido no hub';

-- Igual à versão anterior, mais: saiu de aprovado (versão nova, ajuste), a
-- escolha de publicação cai junto. Aprovar de novo pede uma escolha nova.
create or replace function public.content_production_items_track_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    new.status_changed_at := now();
    new.status_changed_by := nullif(current_setting('app.actor', true), '');
    if new.status not in ('Aprovado', 'Agendado', 'Published') then
      new.publish_mode := null;
      new.publish_chosen_by := null;
      new.publish_chosen_at := null;
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.content_production_items_track_status() from public, anon, authenticated;

-- Escolher (ou trocar) o dia e a hora. Nos posts, horário que já passou não vale.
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
   where i.id = p_item_id
     and i.content_kind in ('reels_editado', 'post_tweet', 'carrossel', 'reels_avatar')
     and i.origin_bot is distinct from 'Repositórios da Semana'
   for update;
  if not found then
    raise exception 'conteúdo não encontrado, ou de um tipo que não se agenda pelo hub' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; o dia só é escolhido com o conteúdo aprovado ou agendado', v_item.code, v_item.status using errcode = '55000';
  end if;
  if v_item.content_kind <> 'reels_editado'
     and (p_date + v_time::time) at time zone 'America/Sao_Paulo' <= now() then
    raise exception 'esse horário já passou; escolha outro ou use Publicar agora' using errcode = '22023';
  end if;
  perform set_config('app.actor', v_by, true);
  -- Já agendado: volta para Aprovado até o Social Media reagendar no dia novo.
  update public.content_production_items
     set publish_mode = 'agendar',
         publish_chosen_by = v_by,
         publish_chosen_at = now(),
         publish_date = p_date,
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

-- Cancelar: volta para "ninguém escolheu".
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
   where i.id = p_item_id
     and i.content_kind in ('reels_editado', 'post_tweet', 'carrossel', 'reels_avatar')
     and i.origin_bot is distinct from 'Repositórios da Semana'
   for update;
  if not found then
    raise exception 'conteúdo não encontrado, ou de um tipo que não se agenda pelo hub' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; só dá para cancelar o agendamento de conteúdo aprovado ou agendado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set publish_mode = null,
         publish_chosen_by = null,
         publish_chosen_at = null,
         publish_date = null,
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

-- Publicar agora: só os três tipos de post. O Reels editado depende do material
-- e da DM, então segue pelo dia escolhido.
create or replace function public.publish_now(p_item_id uuid, p_by text)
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
    raise exception 'quem mandou publicar é obrigatório' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id
     and i.content_kind in ('post_tweet', 'carrossel', 'reels_avatar')
     and i.origin_bot is distinct from 'Repositórios da Semana'
   for update;
  if not found then
    raise exception 'conteúdo não encontrado, ou de um tipo que não se publica pelo hub' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado') then
    raise exception 'o % está %; só dá para publicar conteúdo aprovado ou agendado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set publish_mode = 'agora',
         publish_chosen_by = v_by,
         publish_chosen_at = now(),
         publish_date = null,
         publish_time = null,
         status = 'Aprovado',
         scheduled_at = null,
         status_changed_by = case when v_item.status = 'Agendado' then v_by else status_changed_by end
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

comment on function public.publish_now(uuid, text) is
  'Hub: o time mandou publicar agora. Chamada só pela Edge Function production-room (service role)';

revoke all on function public.publish_now(uuid, text) from public, anon, authenticated;
grant execute on function public.publish_now(uuid, text) to service_role;

-- Igual à versão anterior, mais a trava da escolha para os três tipos de post.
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
  elsif v_cur.content_kind in ('post_tweet', 'carrossel', 'reels_avatar')
        and v_cur.origin_bot is distinct from 'Repositórios da Semana' then
    if v_cur.publish_mode is null then
      raise exception 'ninguém escolheu no hub quando publicar o %; espere o time marcar Publicar agora ou Agendar', p_code
        using errcode = '55000';
    end if;
    if v_cur.publish_mode = 'agora' then
      raise exception 'o time mandou publicar o % agora; publique e use mark_published', p_code
        using errcode = '55000';
    end if;
    if to_char(p_scheduled_at at time zone 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI')
       is distinct from to_char(v_cur.publish_date, 'YYYY-MM-DD') || ' ' || v_cur.publish_time then
      raise exception 'o % foi marcado para % às % (Brasília) no hub; agende nesse dia e hora',
        p_code, to_char(v_cur.publish_date, 'DD/MM/YYYY'), v_cur.publish_time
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

revoke all on function public.inbox_mark_scheduled(text, text, text, timestamptz) from public, anon, authenticated;
grant execute on function public.inbox_mark_scheduled(text, text, text, timestamptz) to service_role;

-- ROLLBACK (manual): rodar de novo inbox_mark_scheduled de 20261210160000,
-- set_publish_slot de 20261210170000, clear_publish_slot de 20261210180000 e
-- content_production_items_track_status de 20261202150000. Depois:
-- drop function if exists public.publish_now(uuid, text);
-- alter table public.content_production_items drop constraint if exists content_production_items_publish_mode_check;
-- alter table public.content_production_items drop column if exists publish_mode;
-- alter table public.content_production_items drop column if exists publish_chosen_by;
-- alter table public.content_production_items drop column if exists publish_chosen_at;
