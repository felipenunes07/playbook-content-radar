-- Etapa do funil (Felipe, 16/12/2026).
--
-- O bot Segundo Cérebro faz conteúdo de topo, meio e fundo de funil para o
-- curso de segundo cérebro da Playbook Lab (post do LinkedIn, carrossel e
-- roteiro de Reels). A etapa vira etiqueta no cartão e filtro na página
-- Segundo Cérebro do hub.
-- Função à parte, como a inbox_set_caption_options (não mexe na
-- inbox_upsert_item): a production-inbox chama esta logo depois do upsert,
-- quando o bot manda funnel_stage.
-- Prova: supabase/tests/etapaDoFunil.migration.test.js. Pode rodar de novo.

alter table public.content_production_items
  add column if not exists funnel_stage text;

alter table public.content_production_items
  drop constraint if exists content_production_items_funnel_stage_check;
alter table public.content_production_items
  add constraint content_production_items_funnel_stage_check
  check (funnel_stage is null or funnel_stage in ('topo', 'meio', 'fundo'));

comment on column public.content_production_items.funnel_stage is
  'Etapa do funil que o bot marcou: topo, meio ou fundo. null = sem etapa';

create or replace function public.inbox_set_funnel_stage(p_bot text, p_code text, p_kind text, p_stage text)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
begin
  if p_stage is not null and p_stage not in ('topo', 'meio', 'fundo') then
    raise exception 'funnel_stage deve ser topo, meio ou fundo (ou null para apagar)' using errcode = '22023';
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

  update public.content_production_items set funnel_stage = p_stage where id = v_cur.id
  returning * into v_new;
  return v_new;
end;
$$;

comment on function public.inbox_set_funnel_stage(text, text, text, text) is
  'O bot grava a etapa do funil do item dele. Chamada só pela Edge Function production-inbox (service role)';

revoke execute on function public.inbox_set_funnel_stage(text, text, text, text) from public, anon, authenticated;
grant execute on function public.inbox_set_funnel_stage(text, text, text, text) to service_role;

-- ROLLBACK (manual):
-- drop function if exists public.inbox_set_funnel_stage(text, text, text, text);
-- alter table public.content_production_items drop column if exists funnel_stage;
