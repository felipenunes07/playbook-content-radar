-- Opções de post: o bot (o Lead Magnet, por enquanto) manda de 2 a 5 versões do
-- post do LinkedIn, e o time escolhe uma na pauta. A escolhida vira a legenda
-- (caption) pela edit_content_text, como qualquer edição; as opções ficam
-- guardadas aqui para a escolha. A legenda continua sendo o post que vale.
-- Função à parte (não mexe na inbox_upsert_item): a production-inbox chama esta
-- logo depois do upsert, quando o bot manda caption_options.
-- Prova: supabase/tests/opcoesDePost.migration.test.js. Pode rodar de novo.

alter table public.content_production_items
  add column if not exists caption_options jsonb not null default '[]'::jsonb;

comment on column public.content_production_items.caption_options is
  'Versões do post que o bot mandou para o time escolher (lista de textos). A escolhida vira caption';

create or replace function public.inbox_set_caption_options(p_bot text, p_code text, p_kind text, p_options jsonb)
returns public.content_production_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cur public.content_production_items;
  v_new public.content_production_items;
  v_n int;
begin
  if p_options is null or jsonb_typeof(p_options) <> 'array' then
    raise exception 'caption_options precisa ser uma lista de textos' using errcode = '22023';
  end if;
  v_n := jsonb_array_length(p_options);
  if v_n = 1 or v_n > 5 then
    raise exception 'caption_options tem de 2 a 5 opções (ou lista vazia para apagar)' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_options) o
     where jsonb_typeof(o.value) <> 'string' or btrim(o.value #>> '{}') = '' or length(o.value #>> '{}') > 5000
  ) then
    raise exception 'cada opção de post é um texto de 1 a 5.000 caracteres' using errcode = '22023';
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

  update public.content_production_items set caption_options = p_options where id = v_cur.id
  returning * into v_new;
  return v_new;
end;
$$;

comment on function public.inbox_set_caption_options(text, text, text, jsonb) is
  'O bot grava as opções de post do item dele. Chamada só pela Edge Function production-inbox (service role)';

revoke execute on function public.inbox_set_caption_options(text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_set_caption_options(text, text, text, jsonb) to service_role;

-- ROLLBACK (manual):
-- drop function if exists public.inbox_set_caption_options(text, text, text, jsonb);
-- alter table public.content_production_items drop column if exists caption_options;
