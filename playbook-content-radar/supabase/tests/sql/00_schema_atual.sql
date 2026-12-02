-- content_production_items como está hoje no banco remoto (antes da Fase 1).
-- Usado só nas provas locais (Docker supabase/postgres e PGlite). Os papéis
-- anon/authenticated/service_role e o schema storage já existem no Docker; o
-- teste do PGlite cria versões mínimas antes deste arquivo, e o
-- 00_storage_stub.sql completa storage.buckets.
create table public.content_production_items (
  id uuid primary key default gen_random_uuid(),
  owner_name text not null default 'Victor Baggio',
  title text not null,
  platform text not null default 'LinkedIn',
  template_key text not null,
  template_name text not null,
  status text not null default 'Not started',
  publish_date date,
  campaign text,
  content_url text,
  assigned_to_felipe boolean not null default false,
  sections jsonb not null default '[]'::jsonb,
  source text not null default 'system',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  notion_source_id uuid,
  description text not null default '',
  attachments jsonb not null default '[]'::jsonb,
  content_type text not null default 'Post',
  priority text not null default 'Media',
  deadline date,
  folder text not null default 'Conteudos',
  assignee text not null default 'Felipe',
  parent_id uuid references public.content_production_items(id) on delete set null
);
alter table public.content_production_items enable row level security;

create function public.set_content_production_items_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;
create trigger content_production_items_updated_at
before update on public.content_production_items
for each row execute function public.set_content_production_items_updated_at();

grant all on public.content_production_items to anon, authenticated, service_role;

insert into public.content_production_items (title, template_key, template_name, status)
values ('Item antigo', 'post', 'Post', 'Not started');
