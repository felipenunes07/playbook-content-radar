-- ─────────────────────────────────────────────────────────────────────────────
-- Referências do LinkedIn por página (Felipe, 14/12/2026).
--
-- O Fundo de funil ganhou a própria aba Referências. As do Transacional e as
-- do Fundo de funil ficam na mesma tabela, separadas pela coluna `pagina`:
-- 'transacional' (lida pelo Post LinkedIn) ou 'fundo' (lida pelo LinkedIn
-- Fundo de Funil). O mesmo link pode estar nas duas páginas.
-- Tudo o que já existe é do Transacional.
-- ─────────────────────────────────────────────────────────────────────────────

alter table public.linkedin_references
  add column if not exists pagina text not null default 'transacional';

alter table public.linkedin_references
  drop constraint if exists linkedin_references_pagina_check;
alter table public.linkedin_references
  add constraint linkedin_references_pagina_check check (pagina in ('transacional', 'fundo'));

alter table public.linkedin_references
  drop constraint if exists linkedin_references_url_key;
alter table public.linkedin_references
  drop constraint if exists linkedin_references_pagina_url_key;
alter table public.linkedin_references
  add constraint linkedin_references_pagina_url_key unique (pagina, url);

comment on column public.linkedin_references.pagina is
  'De qual página é a referência: transacional (Post LinkedIn) ou fundo (LinkedIn Fundo de Funil)';

-- ROLLBACK (manual):
-- alter table public.linkedin_references drop constraint linkedin_references_pagina_url_key;
-- delete from public.linkedin_references where pagina = 'fundo';
-- alter table public.linkedin_references add constraint linkedin_references_url_key unique (url);
-- alter table public.linkedin_references drop column pagina;
