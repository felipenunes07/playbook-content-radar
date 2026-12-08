-- Foto do Instagram dos criadores de referência. A função creator-photos busca
-- pela Bright Data e guarda uma cópia no bucket público creator-photos, porque o
-- link do CDN do Instagram expira. Só aditivo.
alter table public.reference_creators
  add column if not exists foto_url text,
  -- última tentativa de buscar a foto (com ou sem sucesso)
  add column if not exists foto_atualizada_em timestamptz;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('creator-photos', 'creator-photos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Para desfazer:
-- alter table public.reference_creators drop column foto_url, drop column foto_atualizada_em;
-- delete from storage.objects where bucket_id = 'creator-photos';
-- delete from storage.buckets where id = 'creator-photos';
