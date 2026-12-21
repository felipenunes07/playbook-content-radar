-- Radar Lifestyle (pedido do Felipe, 21/12): o bot Radar Lifestyle procura post
-- de lifestyle que viralizou (LinkedIn, Instagram, TikTok, YouTube, X) e manda
-- como ideia de vídeo para o Victor. O Victor marca Gostei / Não gostei, com um
-- comentário opcional, e o bot lê os votos para ajustar o que procura.
--
-- Mesmo desenho do Radar Conteúdo YouTube (20261208220000), só aditivo:
--   1) public.lifestyle_video_ideas: uma linha por post (post_key = rede:id do
--      post, único: o mesmo post não duplica mesmo vindo em outro formato de link);
--   2) voted_at é carimbado pelo banco quando o voto ou o comentário mudam;
--   3) public.inbox_upsert_lifestyle_idea(p_bot, p_idea): cria ou atualiza pelo
--      post. Só a Edge Function production-inbox (service role) chama.
--      Atualizar só renova números e preenche campos vazios: nunca mexe em
--      voto, comentário nem status.
--   4) O app (anon) lê, vota, comenta e arquiva. Não cria nem apaga.
-- Pode rodar de novo. Rollback no fim.

create table if not exists public.lifestyle_video_ideas (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('linkedin', 'instagram', 'tiktok', 'youtube', 'x')),
  post_key text not null unique check (post_key ~ '^(linkedin|instagram|tiktok|youtube|x):[A-Za-z0-9_-]{5,40}$'),
  post_url text not null,
  title text not null check (length(title) between 1 and 300),
  author_name text,
  author_url text,
  format text check (format in ('reel', 'video', 'carrossel', 'texto', 'foto')),
  hook text,
  views bigint check (views >= 0),
  likes bigint check (likes >= 0),
  comments bigint check (comments >= 0),
  shares bigint check (shares >= 0),
  why_it_worked text,
  proposed_angle text,
  thumbnail_url text,
  published_at timestamptz,
  origin_bot text not null,
  status text not null default 'ativa' check (status in ('ativa', 'arquivada')),
  vote text check (vote in ('gostei', 'nao_gostei')),
  vote_comment text check (length(vote_comment) <= 2000),
  voted_by text,
  voted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

comment on table public.lifestyle_video_ideas is
  'Posts de lifestyle que viralizaram, trazidos pelo bot Radar Lifestyle como ideia de vídeo; o Victor vota Gostei / Não gostei';
comment on column public.lifestyle_video_ideas.proposed_angle is
  'Como o Victor faria esse vídeo do jeito dele';

create index if not exists lifestyle_video_ideas_voted_at_idx
  on public.lifestyle_video_ideas (voted_at) where vote is not null or vote_comment is not null;
create index if not exists lifestyle_video_ideas_created_at_idx
  on public.lifestyle_video_ideas (created_at desc);

create or replace function public.lifestyle_video_ideas_touch()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at := now();
  if new.vote is distinct from old.vote or new.vote_comment is distinct from old.vote_comment then
    new.voted_at := case when new.vote is null and new.vote_comment is null then null else now() end;
  end if;
  return new;
end;
$$;

drop trigger if exists lifestyle_video_ideas_touch on public.lifestyle_video_ideas;
create trigger lifestyle_video_ideas_touch
  before update on public.lifestyle_video_ideas
  for each row execute function public.lifestyle_video_ideas_touch();

alter table public.lifestyle_video_ideas enable row level security;

drop policy if exists lifestyle_video_ideas_anon_select on public.lifestyle_video_ideas;
create policy lifestyle_video_ideas_anon_select on public.lifestyle_video_ideas
  for select to anon using (true);
drop policy if exists lifestyle_video_ideas_anon_update on public.lifestyle_video_ideas;
create policy lifestyle_video_ideas_anon_update on public.lifestyle_video_ideas
  for update to anon using (true) with check (true);

-- O app só mexe no voto, no comentário e no status (arquivar). Sem insert e sem delete.
revoke all on public.lifestyle_video_ideas from anon, authenticated;
grant select on public.lifestyle_video_ideas to anon;
grant update (vote, vote_comment, voted_by, status) on public.lifestyle_video_ideas to anon;

create or replace function public.inbox_upsert_lifestyle_idea(p_bot text, p_idea jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bot text := nullif(btrim(p_bot), '');
  v_key text := nullif(btrim(p_idea->>'post_key'), '');
  v_cur public.lifestyle_video_ideas;
  v_row public.lifestyle_video_ideas;
  v_filled text[] := '{}';
  v_field text;
begin
  if v_bot is null then
    raise exception 'bot é obrigatório' using errcode = '22023';
  end if;
  if v_key is null then
    raise exception 'post_key é obrigatório' using errcode = '22023';
  end if;
  if nullif(btrim(p_idea->>'title'), '') is null then
    raise exception 'title é obrigatório' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('inbox_upsert_lifestyle_idea:' || v_key));

  select * into v_cur from public.lifestyle_video_ideas where post_key = v_key for update;

  if not found then
    insert into public.lifestyle_video_ideas (
      platform, post_key, post_url, title, author_name, author_url, format, hook,
      views, likes, comments, shares, why_it_worked, proposed_angle, thumbnail_url, published_at, origin_bot
    ) values (
      btrim(p_idea->>'platform'),
      v_key,
      btrim(p_idea->>'post_url'),
      btrim(p_idea->>'title'),
      nullif(btrim(p_idea->>'author_name'), ''),
      nullif(btrim(p_idea->>'author_url'), ''),
      nullif(btrim(p_idea->>'format'), ''),
      nullif(btrim(p_idea->>'hook'), ''),
      (p_idea->>'views')::bigint,
      (p_idea->>'likes')::bigint,
      (p_idea->>'comments')::bigint,
      (p_idea->>'shares')::bigint,
      nullif(btrim(p_idea->>'why_it_worked'), ''),
      nullif(btrim(p_idea->>'proposed_angle'), ''),
      nullif(btrim(p_idea->>'thumbnail_url'), ''),
      (p_idea->>'published_at')::timestamptz,
      v_bot
    )
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'result', 'created', 'filled', '[]'::jsonb);
  end if;

  -- Textos só entram se o campo estava vazio.
  foreach v_field in array array['author_name', 'author_url', 'format', 'hook', 'why_it_worked', 'proposed_angle', 'thumbnail_url', 'published_at']
  loop
    if nullif(btrim(p_idea->>v_field), '') is not null
       and nullif(btrim(to_jsonb(v_cur)->>v_field), '') is null then
      v_filled := v_filled || v_field;
    end if;
  end loop;

  update public.lifestyle_video_ideas
     set author_name    = case when 'author_name' = any (v_filled) then btrim(p_idea->>'author_name') else author_name end,
         author_url     = case when 'author_url' = any (v_filled) then btrim(p_idea->>'author_url') else author_url end,
         format         = case when 'format' = any (v_filled) then btrim(p_idea->>'format') else format end,
         hook           = case when 'hook' = any (v_filled) then btrim(p_idea->>'hook') else hook end,
         why_it_worked  = case when 'why_it_worked' = any (v_filled) then btrim(p_idea->>'why_it_worked') else why_it_worked end,
         proposed_angle = case when 'proposed_angle' = any (v_filled) then btrim(p_idea->>'proposed_angle') else proposed_angle end,
         thumbnail_url  = case when 'thumbnail_url' = any (v_filled) then btrim(p_idea->>'thumbnail_url') else thumbnail_url end,
         published_at   = case when 'published_at' = any (v_filled) then (p_idea->>'published_at')::timestamptz else published_at end,
         -- Números: o mais novo vale.
         views    = coalesce((p_idea->>'views')::bigint, views),
         likes    = coalesce((p_idea->>'likes')::bigint, likes),
         comments = coalesce((p_idea->>'comments')::bigint, comments),
         shares   = coalesce((p_idea->>'shares')::bigint, shares)
   where id = v_cur.id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'result', 'updated', 'filled', to_jsonb(v_filled));
end;
$$;

comment on function public.inbox_upsert_lifestyle_idea(text, jsonb) is
  'Post de lifestyle vindo de um bot: cria ou atualiza pelo post_key. Só a Edge Function production-inbox (service role)';

revoke execute on function public.inbox_upsert_lifestyle_idea(text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_upsert_lifestyle_idea(text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual):
-- drop function if exists public.inbox_upsert_lifestyle_idea(text, jsonb);
-- drop table if exists public.lifestyle_video_ideas;
-- drop function if exists public.lifestyle_video_ideas_touch();
