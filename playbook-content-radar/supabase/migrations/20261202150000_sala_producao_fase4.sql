-- Sala de Produção, Fase 4: saída para os bots e publicação.
-- Plano: OpenBot/Shared/playbook-lab/plano-sala-de-producao.md, Fase 4.
-- Depende das Fases 1 e 2 (já aplicadas). Independe da Fase 3 (tela do Victor).
--
-- NÃO APLICADA. Aplicar só depois da revisão do Felipe.
--
-- O que entra:
--   1) colunas status_changed_at / status_changed_by + gatilho que as preenche
--      quando o status muda (a limpeza dos mp4 conta os 30 dias a partir daqui);
--   2) inbox_mark_scheduled e inbox_mark_published, chamadas pela Edge Function
--      production-inbox (service role) quando o bot de agendamento age;
--   3) production_cleanup_candidates e production_mark_media_deleted, chamadas
--      pela Edge Function production-cleanup.
-- Não cria cron: o agendamento diário está comentado em docs/production-inbox.md.
-- Pode rodar de novo sem efeito colateral. Rollback no fim, comentado.

-- ─────────────────────────────────────────────────────────────────────────────
-- 1) Quando e por quem o status mudou.
--    updated_at não serve para contar os 30 dias: muda em qualquer edição
--    (inclusive quando a própria limpeza marca o anexo como apagado).
--    As linhas que já existem ganham a hora da migração (default now(), sem
--    UPDATE, então updated_at delas não muda). Isso só atrasa a limpeza delas,
--    nunca adianta.
-- ─────────────────────────────────────────────────────────────────────────────
alter table public.content_production_items
  add column if not exists status_changed_at timestamptz not null default now(),
  add column if not exists status_changed_by text;

comment on column public.content_production_items.status_changed_at is
  'Quando o status mudou pela última vez (gatilho). A limpeza dos mp4 conta 30 dias daqui';
comment on column public.content_production_items.status_changed_by is
  'Bot que mudou o status pela última vez via inbox_mark_*. Vazio = outra via (Victor, app, upsert do bot)';

-- O bot vem de app.actor, que inbox_mark_* liga só dentro da própria transação
-- (set_config(..., true)). Qualquer outra mudança de status deixa vazio.
create or replace function public.content_production_items_track_status()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    new.status_changed_at := now();
    new.status_changed_by := nullif(current_setting('app.actor', true), '');
  end if;
  return new;
end;
$$;

drop trigger if exists content_production_items_status_changed on public.content_production_items;
create trigger content_production_items_status_changed
before update on public.content_production_items
for each row execute function public.content_production_items_track_status();

revoke execute on function public.content_production_items_track_status() from public, anon, authenticated;

create index if not exists content_production_items_status_changed_idx
  on public.content_production_items (status, status_changed_at);

-- ─────────────────────────────────────────────────────────────────────────────
-- 2) Agendar e publicar. Qualquer bot com chave válida pode marcar (o Social
--    Media | Instagram agenda itens criados por outros bots). O item é o par
--    code + content_kind. Erros: 22023 = dado inválido, P0002 = não existe,
--    55000 = status não permite.
-- ─────────────────────────────────────────────────────────────────────────────

-- Aprovado → Agendado, ou Agendado → Agendado (reagendar).
create or replace function public.inbox_mark_scheduled(
  p_bot text, p_code text, p_content_kind text, p_scheduled_at timestamptz
)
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

  perform set_config('app.actor', btrim(p_bot), true);
  update public.content_production_items
     set status = 'Agendado',
         scheduled_at = p_scheduled_at,
         -- reagendar não muda o status, então o gatilho não grava o bot
         status_changed_by = btrim(p_bot)
   where id = v_cur.id
  returning * into v_new;
  return v_new;
end;
$$;

-- Aprovado ou Agendado → Published, com o link do post (https).
-- Repetir a mesma chamada num item já Published com o mesmo link não é erro
-- (o bot pode repetir depois de uma falha de rede).
create or replace function public.inbox_mark_published(
  p_bot text, p_code text, p_content_kind text, p_published_url text
)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
  v_url text := btrim(p_published_url);
begin
  if nullif(btrim(p_bot), '') is null then
    raise exception 'bot não informado' using errcode = '22023';
  end if;
  if v_url is null or v_url !~ '^https://[^/\s?#]+\S*$' or length(v_url) > 2048 then
    raise exception 'published_url precisa ser um link https://' using errcode = '22023';
  end if;

  select * into v_cur
    from public.content_production_items
   where code = p_code and content_kind = p_content_kind
   for update;
  if not found then
    raise exception 'item % (%) não existe', p_code, p_content_kind using errcode = 'P0002';
  end if;
  if v_cur.status = 'Published' and v_cur.published_url = v_url then
    return v_cur;
  end if;
  if v_cur.status not in ('Aprovado', 'Agendado') then
    raise exception 'item % (%) está %; só Aprovado ou Agendado pode ser publicado',
      p_code, p_content_kind, v_cur.status
      using errcode = '55000';
  end if;

  perform set_config('app.actor', btrim(p_bot), true);
  update public.content_production_items
     set status = 'Published',
         published_url = v_url
   where id = v_cur.id
  returning * into v_new;
  return v_new;
end;
$$;

comment on function public.inbox_mark_scheduled(text, text, text, timestamptz) is
  'Bot de agendamento: Aprovado/Agendado → Agendado. Chamada só pela Edge Function production-inbox';
comment on function public.inbox_mark_published(text, text, text, text) is
  'Bot de agendamento: Aprovado/Agendado → Published. Chamada só pela Edge Function production-inbox';

revoke execute on function public.inbox_mark_scheduled(text, text, text, timestamptz) from public, anon, authenticated;
revoke execute on function public.inbox_mark_published(text, text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_mark_scheduled(text, text, text, timestamptz) to service_role;
grant execute on function public.inbox_mark_published(text, text, text, text) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- 3) Limpeza dos mp4 (regra aprovada pelo Felipe): 30 dias depois de o item
--    ficar Published ou Reprovado, o mp4 sai do bucket bot-deliveries e o
--    anexo ganha deleted_at. O anexo continua na lista e o link do post
--    (published_url) continua no item.
-- ─────────────────────────────────────────────────────────────────────────────

-- Itens que ainda têm mp4 do bucket na lista de anexos, sem deleted_at.
create or replace function public.production_cleanup_candidates(p_cutoff timestamptz, p_limit integer default 100)
returns table (
  id uuid, code text, content_kind text, status text, version integer,
  status_changed_at timestamptz, attachments jsonb
)
language sql
stable
set search_path = public
as $$
  select i.id, i.code, i.content_kind, i.status, i.version, i.status_changed_at, i.attachments
    from public.content_production_items i
   where i.status in ('Published', 'Reprovado')
     and i.status_changed_at < p_cutoff
     and i.origin_bot is not null
     and exists (
       select 1 from jsonb_array_elements(i.attachments) a
        where a.value->>'provider' = 'storage'
          and a.value->>'mime' = 'video/mp4'
          and not (a.value ? 'deleted_at')
     )
   order by i.status_changed_at
   limit greatest(1, least(coalesce(p_limit, 100), 500));
$$;

-- Marca deleted_at nos anexos com estes paths. Só marca se o item ainda está
-- no mesmo status (um bot pode ter refeito um item Reprovado nesse meio-tempo).
-- Devolve quantos anexos foram marcados.
create or replace function public.production_mark_media_deleted(
  p_item_id uuid, p_paths text[], p_status text, p_deleted_at timestamptz default now()
)
returns integer
language plpgsql
set search_path = public
as $$
declare
  v_count integer;
begin
  select count(*) into v_count
    from public.content_production_items i, jsonb_array_elements(i.attachments) a
   where i.id = p_item_id and i.status = p_status
     and a.value->>'path' = any (p_paths)
     and not (a.value ? 'deleted_at');
  if v_count = 0 then
    return 0;
  end if;

  update public.content_production_items i
     set attachments = (
       select coalesce(jsonb_agg(
                case when a.value->>'path' = any (p_paths) and not (a.value ? 'deleted_at')
                     then a.value || jsonb_build_object('deleted_at', p_deleted_at)
                     else a.value end
                order by a.ordinality), '[]'::jsonb)
         from jsonb_array_elements(i.attachments) with ordinality a(value, ordinality)
     )
   where i.id = p_item_id and i.status = p_status;
  return v_count;
end;
$$;

comment on function public.production_cleanup_candidates(timestamptz, integer) is
  'Itens Published/Reprovado antes do corte que ainda têm mp4 no bucket. Só a Edge Function production-cleanup';
comment on function public.production_mark_media_deleted(uuid, text[], text, timestamptz) is
  'Marca deleted_at nos anexos apagados do bucket. Só a Edge Function production-cleanup';

revoke execute on function public.production_cleanup_candidates(timestamptz, integer) from public, anon, authenticated;
revoke execute on function public.production_mark_media_deleted(uuid, text[], text, timestamptz) from public, anon, authenticated;
grant execute on function public.production_cleanup_candidates(timestamptz, integer) to service_role;
grant execute on function public.production_mark_media_deleted(uuid, text[], text, timestamptz) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual)
-- ─────────────────────────────────────────────────────────────────────────────
-- drop function if exists public.production_mark_media_deleted(uuid, text[], text, timestamptz);
-- drop function if exists public.production_cleanup_candidates(timestamptz, integer);
-- drop function if exists public.inbox_mark_published(text, text, text, text);
-- drop function if exists public.inbox_mark_scheduled(text, text, text, timestamptz);
-- drop trigger if exists content_production_items_status_changed on public.content_production_items;
-- drop function if exists public.content_production_items_track_status();
-- drop index if exists public.content_production_items_status_changed_idx;
-- alter table public.content_production_items
--   drop column if exists status_changed_at,
--   drop column if exists status_changed_by;
