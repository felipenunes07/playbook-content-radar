-- Radar Conteúdo YouTube (pedido do Felipe, 08/12): o bot Radar de Conteúdo
-- manda ideias de vídeo do YouTube e o Victor marca Gostei / Não gostei, com um
-- comentário opcional. O bot lê os votos toda semana para ajustar o critério.
--
-- O que muda (só aditivo; nenhuma tabela existente muda):
--   1) public.youtube_video_ideas: uma linha por vídeo de referência
--      (video_key = id do vídeo no YouTube, único: o mesmo vídeo não duplica);
--   2) voted_at é carimbado pelo banco quando o voto ou o comentário mudam;
--   3) public.inbox_upsert_youtube_idea(p_bot, p_idea): cria ou atualiza pelo
--      vídeo. Só a Edge Function production-inbox (service role) chama.
--      Atualizar só renova números e preenche campos vazios: nunca mexe em
--      voto, comentário nem status.
--   4) O app (anon) lê, vota, comenta e arquiva. Não cria nem apaga.
-- Pode rodar de novo. Rollback no fim.

create table if not exists public.youtube_video_ideas (
  id uuid primary key default gen_random_uuid(),
  video_key text not null unique check (video_key ~ '^[A-Za-z0-9_-]{11}$'),
  video_url text not null,
  title text not null check (length(title) between 1 and 300),
  channel_name text,
  channel_url text,
  views bigint check (views >= 0),
  channel_avg_views bigint check (channel_avg_views >= 0),
  outlier_factor numeric(10, 2) check (outlier_factor >= 0),
  proposed_angle text,
  why_it_worked text,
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

comment on table public.youtube_video_ideas is
  'Ideias de vídeo do YouTube trazidas pelo bot Radar de Conteúdo; o Victor vota Gostei / Não gostei';
comment on column public.youtube_video_ideas.outlier_factor is
  'Views do vídeo divididas pela média de views do canal (3.2 = 3,2x a média)';
comment on column public.youtube_video_ideas.proposed_angle is
  'Ângulo proposto para o Victor (IA para vendas B2B)';

create index if not exists youtube_video_ideas_voted_at_idx
  on public.youtube_video_ideas (voted_at) where vote is not null;
create index if not exists youtube_video_ideas_created_at_idx
  on public.youtube_video_ideas (created_at desc);

create or replace function public.youtube_video_ideas_touch()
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

drop trigger if exists youtube_video_ideas_touch on public.youtube_video_ideas;
create trigger youtube_video_ideas_touch
  before update on public.youtube_video_ideas
  for each row execute function public.youtube_video_ideas_touch();

alter table public.youtube_video_ideas enable row level security;

drop policy if exists youtube_video_ideas_anon_select on public.youtube_video_ideas;
create policy youtube_video_ideas_anon_select on public.youtube_video_ideas
  for select to anon using (true);
drop policy if exists youtube_video_ideas_anon_update on public.youtube_video_ideas;
create policy youtube_video_ideas_anon_update on public.youtube_video_ideas
  for update to anon using (true) with check (true);

-- O app só mexe no voto, no comentário e no status (arquivar). Sem insert e sem delete.
-- O Supabase dá tudo ao anon/authenticated em tabela nova; fica só o previsto.
revoke all on public.youtube_video_ideas from anon, authenticated;
grant select on public.youtube_video_ideas to anon;
grant update (vote, vote_comment, voted_by, status) on public.youtube_video_ideas to anon;

create or replace function public.inbox_upsert_youtube_idea(p_bot text, p_idea jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bot text := nullif(btrim(p_bot), '');
  v_key text := nullif(btrim(p_idea->>'video_key'), '');
  v_cur public.youtube_video_ideas;
  v_row public.youtube_video_ideas;
  v_filled text[] := '{}';
  v_field text;
begin
  if v_bot is null then
    raise exception 'bot é obrigatório' using errcode = '22023';
  end if;
  if v_key is null or v_key !~ '^[A-Za-z0-9_-]{11}$' then
    raise exception 'video_key inválido' using errcode = '22023';
  end if;
  if nullif(btrim(p_idea->>'title'), '') is null then
    raise exception 'title é obrigatório' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtext('inbox_upsert_youtube_idea:' || v_key));

  select * into v_cur from public.youtube_video_ideas where video_key = v_key for update;

  if not found then
    insert into public.youtube_video_ideas (
      video_key, video_url, title, channel_name, channel_url, views, channel_avg_views,
      outlier_factor, proposed_angle, why_it_worked, thumbnail_url, published_at, origin_bot
    ) values (
      v_key,
      btrim(p_idea->>'video_url'),
      btrim(p_idea->>'title'),
      nullif(btrim(p_idea->>'channel_name'), ''),
      nullif(btrim(p_idea->>'channel_url'), ''),
      (p_idea->>'views')::bigint,
      (p_idea->>'channel_avg_views')::bigint,
      (p_idea->>'outlier_factor')::numeric,
      nullif(btrim(p_idea->>'proposed_angle'), ''),
      nullif(btrim(p_idea->>'why_it_worked'), ''),
      nullif(btrim(p_idea->>'thumbnail_url'), ''),
      (p_idea->>'published_at')::timestamptz,
      v_bot
    )
    returning * into v_row;
    return jsonb_build_object('id', v_row.id, 'result', 'created', 'filled', '[]'::jsonb);
  end if;

  -- Textos só entram se o campo estava vazio.
  foreach v_field in array array['channel_name', 'channel_url', 'proposed_angle', 'why_it_worked', 'thumbnail_url', 'published_at']
  loop
    if nullif(btrim(p_idea->>v_field), '') is not null
       and nullif(btrim(to_jsonb(v_cur)->>v_field), '') is null then
      v_filled := v_filled || v_field;
    end if;
  end loop;

  update public.youtube_video_ideas
     set channel_name   = case when 'channel_name' = any (v_filled) then btrim(p_idea->>'channel_name') else channel_name end,
         channel_url    = case when 'channel_url' = any (v_filled) then btrim(p_idea->>'channel_url') else channel_url end,
         proposed_angle = case when 'proposed_angle' = any (v_filled) then btrim(p_idea->>'proposed_angle') else proposed_angle end,
         why_it_worked  = case when 'why_it_worked' = any (v_filled) then btrim(p_idea->>'why_it_worked') else why_it_worked end,
         thumbnail_url  = case when 'thumbnail_url' = any (v_filled) then btrim(p_idea->>'thumbnail_url') else thumbnail_url end,
         published_at   = case when 'published_at' = any (v_filled) then (p_idea->>'published_at')::timestamptz else published_at end,
         -- Números: o mais novo vale.
         views             = coalesce((p_idea->>'views')::bigint, views),
         channel_avg_views = coalesce((p_idea->>'channel_avg_views')::bigint, channel_avg_views),
         outlier_factor    = coalesce((p_idea->>'outlier_factor')::numeric, outlier_factor)
   where id = v_cur.id
  returning * into v_row;

  return jsonb_build_object('id', v_row.id, 'result', 'updated', 'filled', to_jsonb(v_filled));
end;
$$;

comment on function public.inbox_upsert_youtube_idea(text, jsonb) is
  'Ideia de vídeo do YouTube vinda de um bot: cria ou atualiza pelo video_key. Só a Edge Function production-inbox (service role)';

revoke execute on function public.inbox_upsert_youtube_idea(text, jsonb) from public, anon, authenticated;
grant execute on function public.inbox_upsert_youtube_idea(text, jsonb) to service_role;

-- ─────────────────────────────────────────────────────────────────────────────
-- ROLLBACK (manual):
-- drop function if exists public.inbox_upsert_youtube_idea(text, jsonb);
-- drop table if exists public.youtube_video_ideas;
-- drop function if exists public.youtube_video_ideas_touch();
