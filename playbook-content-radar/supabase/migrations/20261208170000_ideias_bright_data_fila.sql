-- Fila do idea-enrich (08/12): o Garimpo agora sobe a imagem inteira em media,
-- no mesmo Storage da miniatura antiga. Com o filtro antigo, toda ideia com capa
-- do Storage voltava para a fila e a Bright Data era chamada à toa. Agora entra
-- só quem não tem texto inteiro, ou não tem mídia e está com a capa do bot.
-- Pode rodar de novo. Rollback: a versão de 20261208160000_ideias_bright_data.sql.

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
    and (
      i.full_text is null
      or (jsonb_array_length(i.media) = 0 and (i.image_url is null or i.image_url like '%/content-production/ideas/%'))
    )
  order by i.created_at desc
  limit greatest(1, least(coalesce(p_limit, 5), 20));
$$;

