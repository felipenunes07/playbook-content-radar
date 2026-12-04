-- Tabela ideas como está em produção (04/12), para a prova da migração de ideias.
create table if not exists public.ideas (
  id text primary key,
  created_at timestamptz default now(),
  title text not null,
  linkedin_url text,
  source_author text,
  author_headline text,
  author_avatar text,
  summary text,
  playbook_angle text,
  category text,
  content_type text,
  image_url text,
  initial_priority text,
  internal_notes text,
  status text default 'pendente',
  manual_status text,
  mock_likes integer default 0,
  mock_comments_count integer default 0,
  mock_reposts_count integer default 0,
  scheduled_at text,
  scheduled_assignee text,
  final_post_text text
);
alter table public.ideas enable row level security;
create policy "anon full access ideas" on public.ideas for all to anon, authenticated using (true) with check (true);
grant all on public.ideas to anon, authenticated, service_role;
