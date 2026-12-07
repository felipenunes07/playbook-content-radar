# Histórico de migrations — por que os timestamps não batem

Este projeto teve migrations aplicadas de duas formas: pelos arquivos desta pasta
(`supabase db push`) e ad-hoc, pelo MCP do Supabase / dashboard, que gera o próprio
número de versão na hora. O resultado é que a mesma mudança aparece duas vezes no
histórico com números diferentes — um do arquivo, outro da aplicação ad-hoc.

Em 27/08/2026, para conseguir aplicar as migrations do multi-ICP, o histórico foi
reconciliado:

1. As versões dos arquivos locais que já estavam no banco (conferidas uma a uma
   consultando as tabelas/colunas/funções que cada uma cria) foram marcadas como
   **applied** sem re-executar o SQL:

   ```
   20260712180000 20260712213000 20260712214225 20260712231415 20260712233000
   20260712233100 20260712233200 20260716120000 20260814180000 20260814210000
   20260814230000 20260815010000 20260815020000 20260817130000 20260817140000
   ```

2. As versões que existiam **só no remoto**, sem arquivo local — as aplicações
   ad-hoc das mesmas mudanças acima — foram marcadas como **reverted**, o que apaga
   a linha do histórico mas **não desfaz nada no banco**:

   ```
   20260708150000 20260814173814 20260814201303 20260814203949 20260815004050
   20260815155535 20260817130551 20260817135615 20260817135712 20260817140005
   20260817140052
   ```

   Ficam registradas aqui para não se perderem. O efeito delas no schema continua
   valendo; o que saiu foi só o número no ledger, substituído pelo do arquivo
   equivalente.

Em 07/12/2026 aconteceu de novo, com a Sala de Produção e o pedido ao bot Lead
Magnet: nove mudanças tinham entrado pelo MCP/API e o `db push` travou. O SQL de
cada versão ad-hoc (que fica em `supabase_migrations.schema_migrations.statements`)
foi comparado com o arquivo de mesmo nome e era igual, tirando espaços e
comentários. Três arquivos já valiam no banco sem linha nenhuma no histórico: os
dois do cron `prospect-enrich-drain` (job 13, de 2 em 2 min, lote 10) e o
`sala_producao_pedidos` (tabela, view e função conferidas contra o arquivo).

1. Marcadas como **applied**, sem re-executar o SQL:

   ```
   20260911150000 20260911160000 20261202120000 20261202130000 20261202140000
   20261202150000 20261202170000 20261203120000 20261204120000 20261205120000
   20261205130000 20261206180000
   ```

2. Marcadas como **reverted** (sai só a linha do histórico), com o arquivo que
   ficou no lugar de cada uma:

   ```
   20261202142459 -> 20261202120000 sala_producao_fase1
   20261202142524 -> 20261202130000 sala_producao_fase2
   20261202145627 -> 20261202140000 sala_producao_fase3
   20261202150034 -> 20261202150000 sala_producao_fase4
   20261202163104 -> 20261202170000 lead_comments_indice_paginacao
   20261203130533 -> 20261203120000 sala_producao_capas
   20261204165724 -> 20261205120000 ideias_dos_bots
   20261204173713 -> 20261205130000 sala_producao_andamento
   20261207030017 -> 20261206180000 pedidos_de_ideia
   ```

Depois disso o `supabase db push --dry-run` respondeu "Remote database is up to
date" e o histórico ficou com 64 versões, uma por arquivo desta pasta.

**Como evitar de novo:** aplicar mudança de schema sempre por arquivo nesta pasta e
`supabase db push`. Aplicar pelo MCP/dashboard cria uma versão que nenhum arquivo
explica, e o `db push` seguinte trava até alguém reconciliar de novo.
