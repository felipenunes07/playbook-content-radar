-- Foto dos perfis salvos nas Referências do LinkedIn (página Transacional). A
-- função linkedin-ref-photos busca pela Bright Data e guarda uma cópia no bucket
-- público creator-photos (pasta linkedin/), porque o link do CDN do LinkedIn
-- expira. Só aditivo.
alter table public.linkedin_references
  add column if not exists foto_url text,
  -- última tentativa de buscar a foto (com ou sem sucesso)
  add column if not exists foto_atualizada_em timestamptz;

-- Para desfazer:
-- alter table public.linkedin_references drop column foto_url, drop column foto_atualizada_em;
-- delete from storage.objects where bucket_id = 'creator-photos' and name like 'linkedin/%';
