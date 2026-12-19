-- Copy por rede no agendamento (Felipe, 18/12/2026). Nos dois (LinkedIn e
-- Instagram), o Victor pode mudar a copy de uma rede só na hora de agendar.
-- A linha da publicação guarda a copy própria; null = saiu a copy do post.
-- O calendário mostra a copy que de fato sai em cada rede.

alter table public.content_publications add column if not exists caption text;

comment on column public.content_publications.caption is
  'Copy própria desta rede, escrita na hora de agendar. null = saiu a copy do post (content_production_items.caption).';

drop function if exists public.set_publication_zernio(uuid, text);

-- O Zernio aceitou: guarda o id do post de lá e a copy própria da rede, se houver.
create or replace function public.set_publication_zernio(p_id uuid, p_zernio_post_id text, p_caption text default null)
returns public.content_publications
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row public.content_publications;
begin
  if nullif(btrim(p_zernio_post_id), '') is null then
    raise exception 'id do post no Zernio é obrigatório' using errcode = '22023';
  end if;
  update public.content_publications
     set zernio_post_id = btrim(p_zernio_post_id),
         caption = nullif(btrim(p_caption), ''),
         updated_at = now()
   where id = p_id
  returning * into v_row;
  if not found then
    raise exception 'agendamento não encontrado' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

revoke all on function public.set_publication_zernio(uuid, text, text) from public, anon, authenticated;
grant execute on function public.set_publication_zernio(uuid, text, text) to service_role;

create or replace view public.v_calendar_publications as
select p.id, p.item_id, p.network, p.scheduled_for, p.status, p.post_url, p.error, p.created_by, p.published_at,
       i.code, i.title, i.content_kind, left(coalesce(p.caption, i.caption), 280) as caption, 'hub'::text as source
  from public.content_publications p
  join public.content_production_items i on i.id = p.item_id
 where p.status <> 'cancelado'
union all
select i.id, i.id, case when lower(coalesce(i.platform, '')) like '%linkedin%' then 'linkedin' else 'instagram' end,
       i.scheduled_at, 'agendado', null, null, i.status_changed_by, null,
       i.code, i.title, i.content_kind, left(i.caption, 280), 'social_media'
  from public.content_production_items i
 where i.status = 'Agendado' and i.scheduled_at is not null
   and not exists (
     select 1 from public.content_publications p
      where p.item_id = i.id and p.status in ('agendado', 'publicado')
   );

grant select on public.v_calendar_publications to anon, authenticated, service_role;
