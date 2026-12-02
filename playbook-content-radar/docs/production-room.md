# production-room: a revisão do Victor na Sala de Produção

A tela **Revisão dos bots** tem item próprio no menu lateral, logo abaixo de **Produção**. Ela segue o visual da Sala de produção: cabeçalho com eyebrow, abas por status, fila à esquerda e detalhe à direita. O Victor vê ali o que os bots entregaram (roteiro, Reels, carrossel, post tweet, vídeo longo) e decide: **Aprovar**, **Pedir ajuste** ou **Reprovar**.

> Estado: a migração **não foi aplicada** e as funções **não foram publicadas**. Veja "Antes de usar" no fim.

## Quem decide

Não há PIN nem login (decisão do Felipe, 02/12/2026). A decisão grava como revisor o perfil logado no app, e esse perfil precisa estar em `BOT_REVIEWERS` (`src/teamConfig.js`, hoje Victor e Felipe). A função tem uma cópia da lista (`REVIEWERS` em `supabase/functions/_shared/productionRoom.ts`); um teste garante que as duas são iguais.

Atenção: a função usa a chave pública do app, como o `notion-development-board`. Quem tiver essa chave consegue ler a fila e decidir como Victor ou Felipe. É o mesmo risco do resto do app hoje.

## Regras da decisão (RPC `review_content_item`)

- A decisão vale para a **versão que está na tela**. Se o bot mandou uma versão nova enquanto o Victor olhava, a decisão é recusada (`409`, `code: "version_conflict"`). A tela avisa, recarrega a versão nova e mantém o comentário digitado.
- Status depois da decisão: Aprovar → `Aprovado`, Pedir ajuste → `Ajustar`, Reprovar → `Reprovado`.
- Só aceita decisão em `Aguardando Victor`, `Ajustar` ou `Aprovado`. Um item Aprovado ainda pode virar Ajustar ou Reprovado, até ser Agendado. `Agendado`, `Published` e `Reprovado` recusam (`409`, `code: "status_locked"`). Aprovar o que já está Aprovado também recusa.
- Comentário obrigatório para pedir ajuste ou reprovar.
- O review e a mudança de status entram juntos, numa transação. Se um falhar, nada muda.

## Ações da função

`POST /functions/v1/production-room`, corpo JSON com `action`.

| Ação | Campos | Devolve |
|---|---|---|
| `list` | `status`, `content_kind`, `origin_bot`, `platform` (todos opcionais) | Até 200 itens de bot, mais recentes primeiro, com os campos do cartão, a contagem de revisões e a capa (primeira imagem, com link assinado, ou a `cover_url`). Também devolve a contagem por status e as listas de bots e plataformas para os filtros. |
| `get` | `id` | O item completo, com link assinado de 1 hora para cada mídia do bucket `bot-deliveries`, as versões anteriores (com as mídias delas assinadas), as revisões e o roteiro pai ou os itens filhos (`parent_id`). |
| `review` | `id`, `version`, `decision` (`approve`, `adjust`, `reject`), `comment`, `reviewer` | O item com o status novo. |

Campo desconhecido ou ação desconhecida: `400`. Revisor fora da lista: `403`.

## Prévia na tela

- mp4: player com controles (`<video controls playsInline>`).
- Carrossel: imagens na ordem, deslizáveis, com contador `1/7`.
- YouTube: embutido por `youtube-nocookie.com`. Google Drive: embutido por `/preview` (o arquivo precisa estar compartilhado como "qualquer pessoa com o link").
- "O que mudou": quando o item está na versão 2 ou mais, a versão anterior aparece ao lado da atual, só com o que mudou, junto com o comentário que pediu a mudança.

## Modo demonstração (só no `npm run dev`)

Abra `http://localhost:5173/?demo=bots` (ou `&user=Felipe`). O app abre completo (menu lateral, perfil) já na Revisão dos bots, com dados falsos e sem ler nem gravar no Supabase. No carrossel C12, a primeira decisão simula o conflito de versão. O demo não existe no build de produção: o bloco está atrás de `import.meta.env.DEV` e o Vite o remove.

## Antes de usar (Felipe)

1. Aplicar as migrações, nesta ordem (as duas primeiras são das Fases 1 e 2):
   - `supabase/migrations/20261202120000_sala_producao_fase1.sql`;
   - `supabase/migrations/20261202130000_sala_producao_fase2.sql`;
   - `supabase/migrations/20261202140000_sala_producao_fase3.sql` (função `review_content_item`).
2. Publicar a função `production-room`. O `config.toml` já está com `verify_jwt = false`.
3. Publicar de novo a `notion-development-board`, que passa a ignorar os itens dos bots. **Só depois da migração da Fase 1**: o filtro usa a coluna `origin_bot`, que antes dela não existe, e o kanban do Desenvolvimento quebraria.
4. Publicar o front (Vercel). Até a função estar no ar, a tela Revisão dos bots mostra "Não consegui carregar os conteúdos dos bots". As outras telas não mudam.
