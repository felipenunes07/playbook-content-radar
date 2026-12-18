-- ─────────────────────────────────────────────────────────────────────────────
-- Página Fundo de funil (post_linkedin_fundo), pedido do Felipe em 11/12.
--
-- 1. meta: rótulos do post que o bot manda (ângulo, modelo de copy, tipo de
--    pedido). Objeto pequeno de textos; {} quando o bot não manda.
--    O bot grava pela production-inbox (inbox_set_meta, logo depois do upsert,
--    igual ao caption_options); não mexe na inbox_upsert_item.
-- 2. conversations_opened: quantas conversas/reuniões o post abriu, que o
--    Victor ou o Felipe anotam no hub depois de publicar (set_content_result,
--    junto com o link publicado).
-- Só acrescenta: nenhum item existente muda (meta = {}, conversas = null).
-- Prova: supabase/tests/fundoDeFunil.migration.test.js. Pode rodar de novo.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.content_production_items
  add column if not exists meta jsonb not null default '{}'::jsonb;

alter table public.content_production_items
  add column if not exists conversations_opened integer;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'content_production_items_conversations_opened_check'
       and conrelid = 'public.content_production_items'::regclass
  ) then
    alter table public.content_production_items
      add constraint content_production_items_conversations_opened_check
      check (conversations_opened is null or conversations_opened >= 0);
  end if;
end;
$$;

comment on column public.content_production_items.meta is
  'Rótulos do post que o bot manda: {angulo, modelo, pedido} (textos curtos). {} sem rótulo';
comment on column public.content_production_items.conversations_opened is
  'Quantas conversas/reuniões o post abriu (anotado no hub depois de publicar). Null = ainda não anotado';

-- O bot grava os rótulos do item dele.
create or replace function public.inbox_set_meta(p_bot text, p_code text, p_kind text, p_meta jsonb)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
begin
  if p_meta is null or jsonb_typeof(p_meta) <> 'object' then
    raise exception 'meta precisa ser um objeto {angulo, modelo, pedido}' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(p_meta) k where k not in ('angulo', 'modelo', 'pedido')) then
    raise exception 'meta só aceita angulo, modelo e pedido' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_each(p_meta) e
     where jsonb_typeof(e.value) <> 'string' or btrim(e.value #>> '{}') = '' or length(e.value #>> '{}') > 80
  ) then
    raise exception 'cada rótulo de meta é um texto de 1 a 80 caracteres' using errcode = '22023';
  end if;

  select * into v_cur
    from public.content_production_items
   where code = p_code and content_kind = p_kind
   for update;
  if not found then
    raise exception 'item % (%) não existe; crie com upsert_item primeiro', p_code, p_kind using errcode = 'P0002';
  end if;
  if v_cur.origin_bot is distinct from p_bot then
    raise exception 'item % (%) pertence a %, não a %', p_code, p_kind, coalesce(v_cur.origin_bot, 'um humano'), p_bot
      using errcode = '42501';
  end if;
  if v_cur.status in ('Agendado', 'Published') then
    raise exception 'item % (%) já está %; não aceita mudança', p_code, p_kind, v_cur.status using errcode = '55000';
  end if;

  update public.content_production_items set meta = p_meta where id = v_cur.id
  returning * into v_new;
  return v_new;
end;
$$;

comment on function public.inbox_set_meta(text, text, text, jsonb) is
  'O bot grava os rótulos (ângulo, modelo, pedido) do item dele. Chamada só pela Edge Function production-inbox (service role)';

revoke execute on function public.inbox_set_meta(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_set_meta(text, text, text, jsonb) to service_role;

-- O Victor ou o Felipe anotam o resultado do post pelo hub.
-- p_conversations null = ainda não sabe; p_published_url null = não mexe no link.
create or replace function public.set_content_result(p_item_id uuid, p_by text, p_conversations integer, p_published_url text)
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
    raise exception 'quem anotou o resultado é obrigatório' using errcode = '22023';
  end if;
  if p_conversations is not null and (p_conversations < 0 or p_conversations > 10000) then
    raise exception 'conversas abertas é um número de 0 a 10.000' using errcode = '22023';
  end if;
  if v_url is not null and (v_url !~ '^https://' or length(v_url) > 2000) then
    raise exception 'o link publicado precisa começar com https://' using errcode = '22023';
  end if;
  select * into v_item from public.content_production_items i
   where i.id = p_item_id
   for update;
  if not found then
    raise exception 'item não encontrado' using errcode = 'P0002';
  end if;
  if v_item.status not in ('Aprovado', 'Agendado', 'Published') then
    raise exception 'o % está %; o resultado só é anotado depois de aprovado', v_item.code, v_item.status using errcode = '55000';
  end if;
  perform set_config('app.actor', v_by, true);
  update public.content_production_items
     set conversations_opened = p_conversations,
         published_url = coalesce(v_url, published_url)
   where id = v_item.id
  returning * into v_item;
  return v_item;
end;
$$;

comment on function public.set_content_result(uuid, text, integer, text) is
  'Hub: anota quantas conversas o post abriu e o link publicado. Chamada só pela Edge Function production-room (service role)';

revoke all on function public.set_content_result(uuid, text, integer, text) from public, anon, authenticated;
grant execute on function public.set_content_result(uuid, text, integer, text) to service_role;

-- ROLLBACK (manual):
-- drop function if exists public.set_content_result(uuid, text, integer, text);
-- drop function if exists public.inbox_set_meta(text, text, text, jsonb);
-- alter table public.content_production_items drop constraint if exists content_production_items_conversations_opened_check;
-- alter table public.content_production_items drop column if exists conversations_opened;
-- alter table public.content_production_items drop column if exists meta;
