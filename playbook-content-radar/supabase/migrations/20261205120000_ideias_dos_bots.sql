-- Ideias de post vindas dos bots (pedido do Felipe, 04/12): o Garimpo LinkedIn
-- grava os posts que achar na tabela `ideas`, a mesma da votação do Victor.
-- Independe da Sala de Produção.
--
-- O que muda (só aditivo; as ideias atuais não mudam):
--   1) ideas.origin_bot: bot que trouxe a ideia (null = humano);
--   2) public.idea_url_key(url): chave do post para não duplicar. Usa o id da
--      atividade do LinkedIn quando o link tem (activity / ugcPost / share);
--      senão, o link sem http(s), www, ?query, #fragmento e / final;
--   3) public.inbox_upsert_idea(p_bot, p_idea): cria ou atualiza pela chave.
--      Ideia nova entra 'pendente' e 'Post LinkedIn'. Ideia existente só
--      atualiza as contagens e preenche campos vazios: nunca mexe em votos,
--      status, status manual, agendamento, texto final nem na origem.
-- Pode rodar de novo. Rollback no fim.

alter table public.ideas add column if not exists origin_bot text;

comment on column public.ideas.origin_bot is
  'Bot que trouxe a ideia pela production-inbox (upsert_idea); null = criada por humano';

create or replace function public.idea_url_key(p_url text)
returns text
language sql
immutable
set search_path = public
as $$
  select coalesce(
    'li:' || (regexp_match(p_url, '(?:activity|ugcPost|share)[:-]([0-9]{10,})'))[1],
    nullif(regexp_replace(
      regexp_replace(lower(split_part(split_part(btrim(p_url), '?', 1), '#', 1)), '^https?://(www\.)?', ''),
      '/+$', ''), '')
  );
$$;

comment on function public.idea_url_key(text) is
  'Chave de um post para não duplicar ideias: id da atividade do LinkedIn ou o link limpo';

create or replace function public.inbox_upsert_idea(p_bot text, p_idea jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bot text := nullif(btrim(p_bot), '');
  v_url text := nullif(btrim(p_idea->>'linkedin_url'), '');
  v_title text := nullif(btrim(p_idea->>'title'), '');
  v_key text;
  v_cur public.ideas;
  v_row public.ideas;
  v_filled text[] := '{}';
  v_field text;
begin
  if v_bot is null then
    raise exception 'bot é obrigatório' using errcode = '22023';
  end if;
  if v_url is null then
    raise exception 'linkedin_url é obrigatório' using errcode = '22023';
  end if;
  if v_title is null then
    raise exception 'title é obrigatório' using errcode = '22023';
  end if;
  v_key := public.idea_url_key(v_url);

  -- Duas chamadas com o mesmo post ao mesmo tempo não criam duas ideias.
  perform pg_advisory_xact_lock(hashtext('inbox_upsert_idea:' || v_key));

  select * into v_cur
    from public.ideas
   where public.idea_url_key(linkedin_url) = v_key
   order by created_at
   limit 1
   for update;

  if not found then
    insert into public.ideas (
      id, title, linkedin_url, source_author, author_headline, author_avatar, summary,
      playbook_angle, category, content_type, image_url, initial_priority, internal_notes,
      status, mock_likes, mock_comments_count, mock_reposts_count, origin_bot
    ) values (
      gen_random_uuid()::text, v_title, v_url,
      nullif(btrim(p_idea->>'source_author'), ''),
      nullif(btrim(p_idea->>'author_headline'), ''),
      nullif(btrim(p_idea->>'author_avatar'), ''),
      nullif(btrim(p_idea->>'summary'), ''),
      nullif(btrim(p_idea->>'playbook_angle'), ''),
      nullif(btrim(p_idea->>'category'), ''),
      'Post LinkedIn',
      coalesce(nullif(btrim(p_idea->>'image_url'), ''), ''),
      nullif(btrim(p_idea->>'initial_priority'), ''),
      nullif(btrim(p_idea->>'internal_notes'), ''),
      'pendente',
      coalesce((p_idea->>'likes')::int, 0),
      coalesce((p_idea->>'comments')::int, 0),
      coalesce((p_idea->>'reposts')::int, 0),
      v_bot
    )
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'result', 'created', 'filled', '[]'::jsonb);
  end if;

  -- Campos que só são preenchidos se estiverem vazios na ideia existente.
  foreach v_field in array array['source_author', 'author_headline', 'author_avatar', 'summary',
                                 'playbook_angle', 'category', 'image_url', 'initial_priority', 'internal_notes']
  loop
    if nullif(btrim(p_idea->>v_field), '') is not null
       and nullif(btrim(to_jsonb(v_cur)->>v_field), '') is null then
      v_filled := v_filled || v_field;
    end if;
  end loop;

  update public.ideas
     set source_author    = case when 'source_author' = any (v_filled) then btrim(p_idea->>'source_author') else source_author end,
         author_headline  = case when 'author_headline' = any (v_filled) then btrim(p_idea->>'author_headline') else author_headline end,
         author_avatar    = case when 'author_avatar' = any (v_filled) then btrim(p_idea->>'author_avatar') else author_avatar end,
         summary          = case when 'summary' = any (v_filled) then btrim(p_idea->>'summary') else summary end,
         playbook_angle   = case when 'playbook_angle' = any (v_filled) then btrim(p_idea->>'playbook_angle') else playbook_angle end,
         category         = case when 'category' = any (v_filled) then btrim(p_idea->>'category') else category end,
         image_url        = case when 'image_url' = any (v_filled) then btrim(p_idea->>'image_url') else image_url end,
         initial_priority = case when 'initial_priority' = any (v_filled) then btrim(p_idea->>'initial_priority') else initial_priority end,
         internal_notes   = case when 'internal_notes' = any (v_filled) then btrim(p_idea->>'internal_notes') else internal_notes end,
         -- Contagens: o número mais novo do post vale.
         mock_likes          = coalesce((p_idea->>'likes')::int, mock_likes),
         mock_comments_count = coalesce((p_idea->>'comments')::int, mock_comments_count),
         mock_reposts_count  = coalesce((p_idea->>'reposts')::int, mock_reposts_count)
   where id = v_cur.id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'result', 'updated', 'filled', to_jsonb(v_filled));
end;
$$;

comment on function public.inbox_upsert_idea(text, jsonb) is
  'Ideia de post vinda de um bot: cria ou atualiza pelo post (idea_url_key). Só a Edge Function production-inbox (service role)';

revoke execute on function public.inbox_upsert_idea(text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_upsert_idea(text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual):
-- drop function if exists public.inbox_upsert_idea(text, jsonb);
-- drop function if exists public.idea_url_key(text);
-- alter table public.ideas drop column if exists origin_bot;
