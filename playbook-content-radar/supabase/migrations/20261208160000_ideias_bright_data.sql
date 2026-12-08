-- Post inteiro nas ideias pela Bright Data (pedido do Felipe, 08/12).
--
-- O Garimpo nem sempre manda o texto inteiro (full_text) e às vezes sobe só uma
-- miniatura. A página pública do LinkedIn pede login em muitos posts. A função
-- idea-enrich busca o post na Bright Data e preenche o que falta.
--
--   1) ideas.public_post_attempts / public_post_checked_at: quantas vezes tentou
--      e quando achou. Depois de 3 tentativas sem achar, desiste;
--   2) public.ideas_to_enrich(limit): ideias de LinkedIn sem texto inteiro ou com
--      a miniatura do bot, mais novas primeiro, fora arquivada/publicada;
--   3) public.idea_enrich_save(id, found, changes): grava só os campos que vieram
--      (full_text, media, image_url, author_avatar) e conta a tentativa.
-- Só service_role executa. Pode rodar de novo. Rollback no fim.

alter table public.ideas add column if not exists public_post_attempts int not null default 0;
alter table public.ideas add column if not exists public_post_checked_at timestamptz;

create or replace function public.ideas_to_enrich(p_limit int)
returns table (id text, linkedin_url text, full_text text, media jsonb, image_url text, author_avatar text)
language sql
stable
security definer
set search_path = public
as $$
  select i.id::text, i.linkedin_url, i.full_text, i.media, i.image_url, i.author_avatar
  from public.ideas i
  where i.linkedin_url ~ '^https://([a-z]+\.)?linkedin\.com/'
    and i.public_post_checked_at is null
    and i.public_post_attempts < 3
    and coalesce(i.manual_status, '') not in ('arquivada', 'publicada')
    and (i.full_text is null or i.image_url is null or i.image_url like '%/content-production/ideas/%')
  order by i.created_at desc
  limit greatest(1, least(coalesce(p_limit, 5), 20));
$$;

create or replace function public.idea_enrich_save(p_id text, p_found boolean, p_changes jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  c jsonb := coalesce(p_changes, '{}'::jsonb);
begin
  if c ? 'media' and jsonb_typeof(c->'media') <> 'array' then
    raise exception 'media deve ser uma lista' using errcode = '22023';
  end if;
  update public.ideas i set
    public_post_attempts = i.public_post_attempts + 1,
    public_post_checked_at = case when p_found then now() else i.public_post_checked_at end,
    full_text = case when p_found and c ? 'full_text' then c->>'full_text' else i.full_text end,
    media = case when p_found and c ? 'media' then c->'media' else i.media end,
    image_url = case when p_found and c ? 'image_url' then c->>'image_url' else i.image_url end,
    author_avatar = case when p_found and c ? 'author_avatar' then c->>'author_avatar' else i.author_avatar end
  where i.id::text = p_id;
end;
$$;

revoke all on function public.ideas_to_enrich(int) from public, anon, authenticated;
revoke all on function public.idea_enrich_save(text, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.ideas_to_enrich(int) to service_role;
grant execute on function public.idea_enrich_save(text, boolean, jsonb) to service_role;

-- Rollback:
--   drop function if exists public.idea_enrich_save(text, boolean, jsonb);
--   drop function if exists public.ideas_to_enrich(int);
--   alter table public.ideas drop column if exists public_post_checked_at;
--   alter table public.ideas drop column if exists public_post_attempts;
