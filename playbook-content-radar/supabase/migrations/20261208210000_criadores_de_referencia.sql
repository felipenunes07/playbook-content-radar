-- Criadores de referência (pedido do Showrunner, aprovado pelo Felipe em 08/12/2026):
-- o Felipe e o Victor colam no app o Instagram de quem os bots devem acompanhar, e a
-- rotina diária do Showrunner lê a lista ativa:
--   select handle, nome, idioma, observacao from public.reference_creators where ativo;
--
-- Tabela nova, só aditiva. Tirar da lista = pausar (ativo = false): o app não apaga,
-- e por isso o anon não tem política de delete.
create table if not exists public.reference_creators (
  id uuid primary key default gen_random_uuid(),
  -- sem @ e em minúsculas, como no link do Instagram. Pode ficar vazio enquanto o
  -- perfil não foi confirmado, mas aí o criador fica pausado.
  handle text unique check (handle ~ '^[a-z0-9._]{1,30}$'),
  url text,
  nome text,
  plataforma text not null default 'instagram' check (plataforma in ('instagram')),
  idioma text check (idioma in ('en', 'pt')),
  observacao text,
  ativo boolean not null default true,
  adicionado_por text,
  created_at timestamptz not null default now(),
  constraint reference_creators_ativo_tem_handle check (not ativo or handle is not null)
);

alter table public.reference_creators enable row level security;
drop policy if exists "anon le reference_creators" on public.reference_creators;
create policy "anon le reference_creators" on public.reference_creators
  for select to anon using (true);
drop policy if exists "anon adiciona reference_creators" on public.reference_creators;
create policy "anon adiciona reference_creators" on public.reference_creators
  for insert to anon with check (true);
drop policy if exists "anon edita reference_creators" on public.reference_creators;
create policy "anon edita reference_creators" on public.reference_creators
  for update to anon using (true) with check (true);
-- O Supabase dá tudo ao anon/authenticated em tabela nova; fica só o previsto.
revoke all on public.reference_creators from anon, authenticated;
grant select, insert, update on public.reference_creators to anon;

-- Os 5 de hoje. Ben AI fica pausado até alguém confirmar o perfil dele.
insert into public.reference_creators (handle, url, nome, idioma, ativo, observacao, adicionado_por)
select v.handle, v.url, v.nome, v.idioma, v.ativo, v.observacao, 'Showrunner'
from (values
  ('nick_saraev', 'https://www.instagram.com/nick_saraev/', 'Nick Saraev', 'en', true, null),
  ('nateherkai', 'https://www.instagram.com/nateherkai/', 'Nate Herk', 'en', true, null),
  ('fabianocarvalhojr', 'https://www.instagram.com/fabianocarvalhojr/', 'Fabiano Carvalho', 'pt', true, null),
  ('robonuggets', 'https://www.instagram.com/robonuggets/', 'RoboNuggets', 'en', true, null),
  (null, null, 'Ben AI', 'en', false, 'Perfil do Instagram a confirmar: cole o link para ativar.')
) as v(handle, url, nome, idioma, ativo, observacao)
where not exists (
  select 1 from public.reference_creators r
  where r.handle = v.handle or (v.handle is null and r.nome = v.nome)
);
