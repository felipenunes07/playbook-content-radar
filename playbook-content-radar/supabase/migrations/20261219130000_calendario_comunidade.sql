-- Calendário: o Repositórios da Semana sai na comunidade (Whop), não no Instagram.
--
-- A segunda parte da view (item agendado por bot, sem linha em
-- content_publications) tratava como Instagram tudo que não fosse LinkedIn.
-- Agora o bot Repositórios da Semana devolve a rede 'comunidade', qualquer que
-- seja a plataforma do item, e continua no calendário depois de publicado, com
-- o link do post (a coleta não lê o Whop, então só a view pode mostrar).
-- Dia e hora do publicado: o horário agendado; sem ele, quando virou Published.
--
-- Só troca a view: mesmas colunas, nenhum dado alterado. Os outros bots seguem
-- iguais. A tela nova funciona com a view antiga; a tela antiga esconde a rede
-- 'comunidade'. Ordem para subir: tela na Vercel, depois esta migração.
--
-- Para desfazer: rodar de novo o create or replace view de
-- 20261218220000_copy_por_rede.sql. A primeira parte é a mesma dela (copy
-- por rede); só muda a segunda.

create or replace view public.v_calendar_publications as
select p.id, p.item_id, p.network, p.scheduled_for, p.status, p.post_url, p.error, p.created_by, p.published_at,
       i.code, i.title, i.content_kind, left(coalesce(p.caption, i.caption), 280) as caption, 'hub'::text as source
  from public.content_publications p
  join public.content_production_items i on i.id = p.item_id
 where p.status <> 'cancelado'
union all
select i.id, i.id,
       case when b.comunidade then 'comunidade'
            when lower(coalesce(i.platform, '')) like '%linkedin%' then 'linkedin'
            else 'instagram' end,
       case when i.status = 'Published' then coalesce(i.scheduled_at, i.status_changed_at) else i.scheduled_at end,
       case when i.status = 'Published' then 'publicado' else 'agendado' end,
       case when i.status = 'Published' then i.published_url end,
       null, i.status_changed_by, null,
       i.code, i.title, i.content_kind, left(i.caption, 280),
       case when b.comunidade then 'repositorios' else 'social_media' end
  from public.content_production_items i
 cross join lateral (select coalesce(i.origin_bot = 'Repositórios da Semana', false) as comunidade) b
 where ((i.status = 'Agendado' and i.scheduled_at is not null) or (i.status = 'Published' and b.comunidade))
   and not exists (
     select 1 from public.content_publications p
      where p.item_id = i.id and p.status in ('agendado', 'publicado'));

grant select on public.v_calendar_publications to anon, authenticated, service_role;
