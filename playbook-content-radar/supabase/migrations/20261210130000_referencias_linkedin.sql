-- ─────────────────────────────────────────────────────────────────────────────
-- Referências do LinkedIn do post transacional (Felipe, 10/12/2026).
--
-- Na página Transacional, o time salva links do LinkedIn (perfil de quem vale
-- acompanhar ou um post específico) com o que olhar ali. Toda semana o bot do
-- post transacional lê os ativos, analisa e traz ideias adaptadas para a
-- Playbook. Tabela própria: a reference_creators é do Instagram e o Showrunner
-- lê os ativos dela todo dia.
--
-- Mesmo acesso da reference_creators: o hub grava pela chave pública (anon),
-- sem apagar; pausar é ativo = false.
-- ─────────────────────────────────────────────────────────────────────────────

create table if not exists public.linkedin_references (
  id uuid primary key default gen_random_uuid(),
  url text not null,
  tipo text not null check (tipo in ('perfil', 'post')),
  nome text,
  observacao text,
  ativo boolean not null default true,
  adicionado_por text,
  created_at timestamptz not null default now(),
  constraint linkedin_references_url_key unique (url),
  constraint linkedin_references_url_check check (url ~ '^https://www\.linkedin\.com/')
);

alter table public.linkedin_references enable row level security;
drop policy if exists "anon le linkedin_references" on public.linkedin_references;
create policy "anon le linkedin_references" on public.linkedin_references
  for select to anon using (true);
drop policy if exists "anon adiciona linkedin_references" on public.linkedin_references;
create policy "anon adiciona linkedin_references" on public.linkedin_references
  for insert to anon with check (true);
drop policy if exists "anon edita linkedin_references" on public.linkedin_references;
create policy "anon edita linkedin_references" on public.linkedin_references
  for update to anon using (true) with check (true);
-- O Supabase dá tudo ao anon/authenticated em tabela nova; fica só o previsto.
revoke all on public.linkedin_references from anon, authenticated;
grant select, insert, update on public.linkedin_references to anon;
grant all on public.linkedin_references to service_role;

-- ROLLBACK (manual): drop table if exists public.linkedin_references;
