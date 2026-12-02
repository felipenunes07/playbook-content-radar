-- Roda como dono do schema storage (supabase_admin no Docker; no PGlite é o
-- superusuário). No remoto isso já existe e este arquivo não é usado.
-- storage.buckets: a imagem supabase/postgres só traz id/name/owner; as colunas
-- abaixo vêm das migrações do serviço de Storage, que no projeto remoto já
-- rodaram (as migrações de 2026-07-12 já usam essas colunas).
create schema if not exists storage;
create table if not exists storage.buckets (id text primary key, name text not null unique);
alter table storage.buckets
  add column if not exists public boolean default false,
  add column if not exists file_size_limit bigint,
  add column if not exists allowed_mime_types text[];

