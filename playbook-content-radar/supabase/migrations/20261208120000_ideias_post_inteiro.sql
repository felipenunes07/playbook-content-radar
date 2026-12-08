-- Post inteiro nas ideias do Garimpo (pedido do Felipe, 08/12): o texto original
-- completo e todas as mídias do post, em ordem, com o GIF animado.
--
-- O que muda (só aditivo; votos, status, agendamento e texto final não mudam):
--   1) ideas.full_text: texto original completo do post (summary continua);
--   2) ideas.media: lista de mídias em ordem, [{type: image|gif|video, url, order}].
--      image_url continua como capa;
--   3) public.inbox_upsert_idea: grava os dois campos. Num post que já existe, o
--      reenvio do bot TROCA texto completo, mídias e capa (antes só preenchia
--      campo vazio). A capa só é trocada em ideia de bot que ainda não tem
--      texto final: com texto final, image_url é a imagem escolhida no Estúdio.
-- Pode rodar de novo. Rollback no fim.

alter table public.ideas add column if not exists full_text text;
alter table public.ideas add column if not exists media jsonb not null default '[]'::jsonb;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'ideas_media_is_array'
                  and conrelid = 'public.ideas'::regclass) then
    alter table public.ideas add constraint ideas_media_is_array check (jsonb_typeof(media) = 'array');
  end if;
end $$;

comment on column public.ideas.full_text is
  'Texto original completo do post, como o bot capturou (summary pode ser um resumo)';
comment on column public.ideas.media is
  'Mídias do post em ordem: [{type: image|gif|video, url, order}]. image_url é a capa';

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
  v_full text := nullif(btrim(p_idea->>'full_text'), '');
  v_image text := nullif(btrim(p_idea->>'image_url'), '');
  v_media jsonb := p_idea->'media';
  v_key text;
  v_cur public.ideas;
  v_row public.ideas;
  v_filled text[] := '{}';
  v_replaced text[] := '{}';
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
  if v_media is not null and jsonb_typeof(v_media) = 'null' then
    v_media := null;
  end if;
  if v_media is not null and jsonb_typeof(v_media) <> 'array' then
    raise exception 'media deve ser uma lista' using errcode = '22023';
  end if;
  if v_media = '[]'::jsonb then
    v_media := null;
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
      status, mock_likes, mock_comments_count, mock_reposts_count, origin_bot, full_text, media
    ) values (
      gen_random_uuid()::text, v_title, v_url,
      nullif(btrim(p_idea->>'source_author'), ''),
      nullif(btrim(p_idea->>'author_headline'), ''),
      nullif(btrim(p_idea->>'author_avatar'), ''),
      nullif(btrim(p_idea->>'summary'), ''),
      nullif(btrim(p_idea->>'playbook_angle'), ''),
      nullif(btrim(p_idea->>'category'), ''),
      'Post LinkedIn',
      coalesce(v_image, ''),
      nullif(btrim(p_idea->>'initial_priority'), ''),
      nullif(btrim(p_idea->>'internal_notes'), ''),
      'pendente',
      coalesce((p_idea->>'likes')::int, 0),
      coalesce((p_idea->>'comments')::int, 0),
      coalesce((p_idea->>'reposts')::int, 0),
      v_bot,
      v_full,
      coalesce(v_media, '[]'::jsonb)
    )
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'result', 'created', 'filled', '[]'::jsonb, 'replaced', '[]'::jsonb);
  end if;

  -- Campos que só são preenchidos se estiverem vazios na ideia existente.
  foreach v_field in array array['source_author', 'author_headline', 'author_avatar', 'summary',
                                 'playbook_angle', 'category', 'initial_priority', 'internal_notes']
  loop
    if nullif(btrim(p_idea->>v_field), '') is not null
       and nullif(btrim(to_jsonb(v_cur)->>v_field), '') is null then
      v_filled := v_filled || v_field;
    end if;
  end loop;

  -- O post como o bot capturou agora: texto completo e mídias trocam quando mudam.
  if v_full is not null and v_full is distinct from v_cur.full_text then
    v_replaced := v_replaced || 'full_text'::text;
  end if;
  if v_media is not null and v_media is distinct from v_cur.media then
    v_replaced := v_replaced || 'media'::text;
  end if;
  -- Capa: com texto final, image_url é a imagem do Estúdio; numa ideia feita por
  -- humano, é a que a pessoa escolheu. Nos dois casos só preenche se vazia.
  if v_image is not null and v_image is distinct from v_cur.image_url then
    if nullif(btrim(v_cur.image_url), '') is null then
      v_filled := v_filled || 'image_url'::text;
    elsif v_cur.origin_bot is not null
          and nullif(btrim(v_cur.final_post_text), '') is null then
      v_replaced := v_replaced || 'image_url'::text;
    end if;
  end if;

  update public.ideas
     set source_author    = case when 'source_author' = any (v_filled) then btrim(p_idea->>'source_author') else source_author end,
         author_headline  = case when 'author_headline' = any (v_filled) then btrim(p_idea->>'author_headline') else author_headline end,
         author_avatar    = case when 'author_avatar' = any (v_filled) then btrim(p_idea->>'author_avatar') else author_avatar end,
         summary          = case when 'summary' = any (v_filled) then btrim(p_idea->>'summary') else summary end,
         playbook_angle   = case when 'playbook_angle' = any (v_filled) then btrim(p_idea->>'playbook_angle') else playbook_angle end,
         category         = case when 'category' = any (v_filled) then btrim(p_idea->>'category') else category end,
         initial_priority = case when 'initial_priority' = any (v_filled) then btrim(p_idea->>'initial_priority') else initial_priority end,
         internal_notes   = case when 'internal_notes' = any (v_filled) then btrim(p_idea->>'internal_notes') else internal_notes end,
         image_url        = case when 'image_url' = any (v_filled || v_replaced) then v_image else image_url end,
         full_text        = case when 'full_text' = any (v_replaced) then v_full else full_text end,
         media            = case when 'media' = any (v_replaced) then v_media else media end,
         -- Contagens: o número mais novo do post vale.
         mock_likes          = coalesce((p_idea->>'likes')::int, mock_likes),
         mock_comments_count = coalesce((p_idea->>'comments')::int, mock_comments_count),
         mock_reposts_count  = coalesce((p_idea->>'reposts')::int, mock_reposts_count)
   where id = v_cur.id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'result', 'updated',
                            'filled', to_jsonb(v_filled), 'replaced', to_jsonb(v_replaced));
end;
$$;

comment on function public.inbox_upsert_idea(text, jsonb) is
  'Ideia de post vinda de um bot: cria ou atualiza pelo post (idea_url_key). Só a Edge Function production-inbox (service role)';

revoke execute on function public.inbox_upsert_idea(text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_upsert_idea(text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual): reaplicar inbox_upsert_idea de 20261205120000_ideias_dos_bots.sql e
-- alter table public.ideas drop constraint if exists ideas_media_is_array;
-- alter table public.ideas drop column if exists media;
-- alter table public.ideas drop column if exists full_text;
