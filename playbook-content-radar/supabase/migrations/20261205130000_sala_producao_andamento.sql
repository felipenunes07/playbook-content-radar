-- Andamento dos bots e novidades para o Victor (pedido do Showrunner, 05/12).
--
-- O que muda (só aditivo; itens, versões e revisões atuais não mudam):
--   1) public.content_item_progress: o bot avisa que recebeu, está produzindo
--      ou travou ('recebido' | 'em_producao' | 'bloqueado'), com mensagem curta.
--      Só aceita inserção. Sem acesso direto: só a service role.
--   2) public.inbox_set_progress(...): chamada pela production-inbox
--      (ação set_progress). Qualquer bot com chave válida marca (como
--      mark_scheduled), e o nome do bot fica gravado.
--   3) public.v_content_news: o que mudou para o Victor ver (versão nova para
--      revisar, agendado, publicado, bot travado). Lida pela production-room.
-- Pode rodar de novo. Rollback no fim.

create table if not exists public.content_item_progress (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.content_production_items(id) on delete cascade,
  version integer not null check (version >= 1),
  bot text not null,
  status text not null check (status in ('recebido', 'em_producao', 'bloqueado')),
  message text check (message is null or length(message) <= 280),
  created_at timestamptz not null default now(),
  constraint content_item_progress_blocked_reason
    check (status <> 'bloqueado' or length(btrim(coalesce(message, ''))) > 0)
);

comment on table public.content_item_progress is
  'Andamento que o bot marca no item (set_progress da production-inbox). Só aceita inserção';

create index if not exists content_item_progress_item_idx
  on public.content_item_progress (item_id, created_at);
create index if not exists content_item_progress_created_idx
  on public.content_item_progress (created_at);

alter table public.content_item_progress enable row level security;
revoke all on public.content_item_progress from public, anon, authenticated;
grant select, insert on public.content_item_progress to service_role;

create or replace function public.inbox_set_progress(
  p_bot text, p_code text, p_content_kind text, p_status text, p_message text
)
returns public.content_item_progress
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bot text := nullif(btrim(p_bot), '');
  v_message text := nullif(btrim(p_message), '');
  v_item public.content_production_items;
  v_row public.content_item_progress;
begin
  if v_bot is null then
    raise exception 'bot não informado' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('recebido', 'em_producao', 'bloqueado') then
    raise exception 'status deve ser recebido, em_producao ou bloqueado' using errcode = '22023';
  end if;
  if p_status = 'bloqueado' and v_message is null then
    raise exception 'bloqueado precisa de message com o motivo' using errcode = '22023';
  end if;
  if length(v_message) > 280 then
    raise exception 'message passa de 280 caracteres' using errcode = '22023';
  end if;

  select * into v_item
    from public.content_production_items
   where code = p_code and content_kind = p_content_kind;
  if not found then
    raise exception 'item % (%) não existe', p_code, p_content_kind using errcode = 'P0002';
  end if;

  insert into public.content_item_progress (item_id, version, bot, status, message)
  values (v_item.id, v_item.version, v_bot, p_status, v_message)
  returning * into v_row;
  return v_row;
end;
$$;

comment on function public.inbox_set_progress(text, text, text, text, text) is
  'Bot marca o andamento de um item (code + content_kind). Só a Edge Function production-inbox (service role)';

revoke execute on function public.inbox_set_progress(text, text, text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_set_progress(text, text, text, text, text) to service_role;

-- Novidades: uma linha por acontecimento, com a hora em que aconteceu.
--   nova_versao: v1 chegou (created_at do item) ou vN chegou (a foto da versão
--                N-1 é gravada quando a N chega);
--   agendado / publicado: status atual, na hora em que mudou;
--   bloqueado: o bot marcou que travou.
create or replace view public.v_content_news
with (security_invoker = true) as
select i.id as item_id, i.code, i.content_kind, i.origin_bot, i.title,
       'nova_versao'::text as kind, 1 as version, i.created_at as at, null::text as detail
  from public.content_production_items i
 where i.origin_bot is not null
union all
select i.id, i.code, i.content_kind, i.origin_bot, i.title,
       'nova_versao', v.version + 1, v.created_at, null
  from public.content_item_versions v
  join public.content_production_items i on i.id = v.item_id
 where i.origin_bot is not null
union all
select i.id, i.code, i.content_kind, i.origin_bot, i.title,
       case i.status when 'Agendado' then 'agendado' else 'publicado' end,
       i.version, i.status_changed_at,
       case i.status when 'Agendado' then i.scheduled_at::text else i.published_url end
  from public.content_production_items i
 where i.origin_bot is not null and i.status in ('Agendado', 'Published')
union all
select i.id, i.code, i.content_kind, i.origin_bot, i.title,
       'bloqueado', p.version, p.created_at, p.message
  from public.content_item_progress p
  join public.content_production_items i on i.id = p.item_id
 where p.status = 'bloqueado';

comment on view public.v_content_news is
  'Novidades da Sala de Produção para o Victor (production-room, ação news)';

revoke all on public.v_content_news from public, anon, authenticated;
grant select on public.v_content_news to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual):
-- drop view if exists public.v_content_news;
-- drop function if exists public.inbox_set_progress(text, text, text, text, text);
-- drop table if exists public.content_item_progress;
