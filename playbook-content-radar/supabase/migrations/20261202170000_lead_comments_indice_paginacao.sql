-- A tela Leads ICP pagina lead_comments em `order by lead_id, post_id` e dispara
-- as ~12 páginas juntas. Só havia índice em lead_id, então cada página fazia um
-- incremental sort da tabela inteira até o próprio offset (0,6 a 1,7 s cada) e,
-- somadas, estouravam o statement timeout ("leadComments: canceling statement").
-- Este índice segue exatamente a ordenação e carrega as colunas que a tela lê,
-- então a página vira leitura direta do índice.
create index if not exists lead_comments_lead_post_paginacao_idx
  on public.lead_comments (lead_id, post_id)
  include (commented_at, created_at, comment_text);
