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

## Editar o texto (RPC `edit_content_text`)

Pedido do Victor no Squad Sync de 04/12: reescrever o roteiro e a legenda com as palavras dele e deixar pronto no Hub.

- No painel 02, **Editar texto** abre o roteiro e a legenda em caixas de texto. Enquanto a edição está aberta, Aprovar, Pedir ajuste e Reprovar ficam travados.
- Salvar cria uma versão nova. A anterior vai para `content_item_versions` com `created_by` = quem editou, e "O que mudou" mostra "Victor reescreveu o texto". **O status não muda**: editar não é aprovar.
- Mesmas travas da decisão: versão desatualizada é `409 version_conflict` (a tela recarrega e mantém o texto digitado) e item Agendado, Publicado ou Reprovado é `409 status_locked`. Texto igual ao salvo não grava nada.
- O bot nunca apaga a edição: a coluna `edited_by` marca a versão escrita pelo time, e o `inbox_upsert_item` passa a guardar essa versão no histórico antes de gravar a do bot, em vez de sobrescrever no lugar.
- Migração: `supabase/migrations/20261206120000_revisao_editar_texto.sql`. Prova: `supabase/tests/sql/30_prova_editar_texto.sql`.

## Ações da função

`POST /functions/v1/production-room`, corpo JSON com `action`.

| Ação | Campos | Devolve |
|---|---|---|
| `list` | `status`, `content_kind`, `origin_bot`, `platform` (todos opcionais) | Até 200 itens de bot, mais recentes primeiro, com os campos do cartão, a contagem de revisões, a capa (primeira imagem, com link assinado, ou a `cover_url`) e `returned`: `{ from_version, decision, reviewer, at }` quando a versão atual veio depois de um ajuste ou reprovação na anterior e ninguém decidiu sobre ela ainda (senão `null`). Também devolve a contagem por status e as listas de bots e plataformas para os filtros. |
| `get` | `id` | O item completo, com link assinado de 1 hora para cada mídia do bucket `bot-deliveries`, as versões anteriores (com as mídias delas assinadas), as revisões e o roteiro pai ou os itens filhos (`parent_id`). |
| `review` | `id`, `version`, `decision` (`approve`, `adjust`, `reject`), `comment`, `reviewer` | O item com o status novo e `notified` (quem foi acordado na hora: `Showrunner` sempre, `Social Media` quando aprova um post; `false` = vê na próxima leitura). Veja "Aviso de decisão" em production-inbox.md. |
| `edit` | `id`, `version`, `script`, `caption`, `editor` (os dois textos sempre vão; vazio ou `null` apaga) | O item na versão nova. |
| `recording_upload` | `item_id` (o roteiro), `mime` (`video/mp4` ou `video/quicktime`), `size` (bytes), `reviewer` | Link assinado para o navegador fazer o PUT do vídeo direto no bucket: `path` (`recordings/<roteiro>/<uuid>.mp4` ou `.mov`), `upload_url`, `method`, `headers`, `expires_in`. Acima de 50 MB: `413 too_large`, com o que fazer. |
| `request_recording` | `item_id`, `recording_path` (o `path` do `recording_upload`), `comment`, `reviewer` | Confere que o vídeo chegou (`404 missing_upload` se não) e grava o pedido de Reels editado para o Reels Editor. Pedido novo: `201`, e o Reels Editor é acordado (`notified`). O roteiro já tinha vídeo: `200` com o pedido que existe, sem avisar de novo. |

Campo desconhecido ou ação desconhecida: `400`. Revisor fora da lista: `403`.

## Gravação do Victor (Reels editado)

O Victor grava o roteiro e sobe o vídeo na própria tela, em "Criar a partir deste roteiro", na linha **Reels editado**:

1. "Enviar vídeo gravado" abre a escolha do arquivo. Só MP4 ou MOV, até 50 MB (limite do plano grátis do Supabase). Acima disso a tela diz para exportar em 1080p ou cortar, e não sobe nada.
2. A tela pede o link (`recording_upload`) e sobe o arquivo direto no bucket `bot-deliveries`, mostrando a porcentagem. Dá para cancelar no meio.
3. Terminado o envio, `request_recording` grava o pedido com o vídeo e acorda o Reels Editor pela rotina de webhook dele. A observação do campo "Observação para o bot" vai junto.
4. Depois disso a linha mostra "Vídeo enviado em … · aguardando o Reels Editor", o link "Ver o vídeo enviado", o andamento que o Reels Editor marcar no roteiro (recebeu, em produção, travou) e "Avisar o bot de novo".
5. Quando o Reels Editor entrega o Reels editado com o `code` do roteiro, a linha vira "Já criado: R12 · Reels editado", e daí em diante é a revisão normal.

Um roteiro tem um vídeo só. Para trocar o vídeo depois de enviado, por enquanto, fale com o Felipe.

O vídeo sai do bucket 30 dias depois de o Reels editado ficar Published ou Reprovado, pela limpeza diária (`production-cleanup`). Envio que não virou pedido sai em 24 horas. Regras em `docs/production-inbox.md`, "Limpeza dos mp4".

Migração: `supabase/migrations/20261207130000_gravacao_do_victor.sql` (coluna `recording_path`, função `request_recording_edit`, `video/quicktime` no bucket). Prova: `supabase/tests/sql/90_prova_gravacao.sql`.

## Página Segundo Cérebro (topo, meio e fundo de funil do curso)

Item no menu lateral, logo abaixo de Repositórios da Semana. É a mesma tela da revisão, presa ao bot **Segundo Cérebro** (pelo `origin_bot`, não pelo tipo): post do LinkedIn, carrossel e roteiro de Reels na mesma lista. Cada cartão mostra a etapa do funil (`funnel_stage`) e um filtro Todas, Topo, Meio, Fundo fica acima da lista (`list` aceita `funnel_stage`). O post do LinkedIn desse bot mora aqui, não no Transacional, e nada dele aparece na página Instagram, com uma exceção: roteiro aprovado sai daqui e entra na Gravação de lá. A decisão acorda só o próprio bot; post e carrossel aprovados o Victor agenda no bloco Publicação.

## Página Cheat sheet (one-pager de vendas)

Pedido do Victor na daily de 14/12/2026. Item em **Aprovar**, abaixo de Fundo de funil, preso ao `content_kind` `cheat_sheet`: material de uma página sobre vendas e gestão de time comercial (framework, planilha ou PDF) para imprimir e rabiscar, muitas vezes usado como lead magnet.

- Abas Aguardando Victor, Com o bot, Aprovado, Reprovado e Todos; sem Gravação, Edição, Material, Agendado e Publicado, e sem filtros. A Revisão dos bots não vê nem conta esses itens.
- O detalhe mostra o one-pager inteiro: PDF na altura de uma folha A4 (abre ajustado à largura, sem miniaturas) e imagem sem corte. Cada arquivo tem **Abrir** e **Baixar** (o link assinado ganha `download=`). Link de fora (planilha no Google, por exemplo) aparece como "Abrir o arquivo em …". Ao lado ficam o texto do post, as referências, as fontes e a linha do tempo.
- Decisão: acorda só o bot dono (`decisao_do_victor`), nunca o Showrunner nem o Social Media. Não há agendamento pelo hub: o aprovado o Victor baixa e posta ou manda como lead magnet.

Migração: `supabase/migrations/20261214220000_cheat_sheet.sql`. Prova: `supabase/tests/cheatSheet.migration.test.js`.

## Página Fundo de funil (post do LinkedIn para marcar reunião)

Item no menu lateral, logo abaixo de Transacional. É a mesma tela da página Transacional, presa ao `content_kind` `post_linkedin_fundo` (bot **LinkedIn Fundo de Funil**). Cada página vê só o seu tipo e a Revisão dos bots não vê nenhum dos dois. Não tem a aba Referências. A decisão acorda só o bot dono do post.

## Página Transacional (post do LinkedIn)

Item próprio no menu lateral, abaixo de Lead Magnet. É a mesma tela da revisão, presa ao `content_kind` `post_linkedin` (o post transacional que o bot **LinkedIn Transacional** do OpenBot faz todo dia com copy e GIF; no hub ele aparece como **Post LinkedIn**):

- A `list` com `content_kind: "post_linkedin"` traz e conta só esses posts; sem esse filtro (a Revisão dos bots), eles ficam de fora da lista e das contagens.
- Só as abas de status (sem Gravação, Edição e Material, nem Agendado e Publicado) e sem os filtros de tipo, bot e plataforma.
- O detalhe mostra o post como fica no feed do LinkedIn (foto, nome, a copy cortada no "…mais" e o GIF), com **Publicação** (agendar no Zernio, veja "Agendar publicação pelo hub"), **Copiar a copy**, **Baixar o GIF** e **Editar a copy** ao lado (o link assinado ganha `download=`, e o navegador salva em vez de abrir).
- **Estilo**: se o bot mandou opções de estilo (`role: "cover_option"`), elas aparecem embaixo do post. O escolhido vai na decisão (`cover_path`) e no aviso ao bot (`cover_path` e `style_option`). Sem GIF, a prévia mostra o estilo escolhido.
- **Pedidos prontos** embaixo do estilo: "Fazer o GIF neste estilo", "Marcar na imagem" (clica nos pontos, escreve o que mudar em cada um; vai no comentário do ajuste com a posição em %) e "Pedir outras variações". Todos são ajuste; nada novo no banco.
- **Lado a lado**: com versão anterior, o botão "Lado a lado: V1 e V2" abre cada versão inteira (legenda e GIF) numa coluna. No bloco "O que mudou", o botão "Lado a lado" da legenda abre o texto antigo e o novo em duas colunas, com o que saiu e o que entrou marcado.
- Decisão: acorda só o bot dono do post (`decisao_do_victor`), nunca o Showrunner nem o Social Media.
- **Referências do LinkedIn** (aba "Referências", a última da página): links de perfis e posts para o bot ler toda semana, na tabela `linkedin_references`, gravados direto pela chave pública como a `reference_creators`. Regras em production-inbox.md, "Post transacional do LinkedIn". A foto de cada perfil vem da função `linkedin-ref-photos` (Bright Data), chamada quando a página abre; a cópia fica no bucket `creator-photos`, pasta `linkedin/`, e renova a cada 30 dias. Post e perfil sem foto mostram as iniciais.

## Agendar publicação pelo hub (sem bot)

Pedido do Felipe em 14/12: depois de aprovado, agendar direto pelo hub, escolhendo LinkedIn e/ou Instagram, e ver tudo no Calendário Editorial.

- **Onde**: bloco **Publicação** no detalhe do conteúdo aprovado, no Transacional (`post_linkedin`), no Fundo de funil (`post_linkedin_fundo`) e na Revisão dos bots para carrossel e post tweet. Escolhe a rede (pílulas), o dia e a hora (de 30 em 30 minutos, horário de Brasília) e clica **Agendar**.
- **Como sai**: a `production-room` agenda no Zernio (`POST /v1/posts` com `scheduledFor` e `timezone: America/Sao_Paulo`), um post por rede, com a copy aprovada (`caption`) e a mídia final do item. A mídia sai do bucket e sobe para o Zernio (`/v1/media/presign`) na hora de agendar, então não depende de link assinado.
- **Que mídia vai**: os anexos que não são opção de estilo, na ordem. Sem eles, o estilo escolhido (`cover_path`). Sem nenhum, post só de texto (só LinkedIn).
- **Regras da rede**: o Instagram não aceita GIF nem post só de texto (a pílula fica travada, com o motivo). O LinkedIn recusa imagem acima de 5 MB e vídeo com imagem no mesmo post. Texto: até 3.000 caracteres no LinkedIn e 2.200 no Instagram.
- **Status do item**: alguma rede agendada → **Agendado**; todas as ativas publicadas → **Published** com o link; nenhuma ativa (cancelou ou falhou) → volta para **Aprovado** e dá para agendar de novo. Agendado trava a decisão, como antes.
- **Publicar agora**: no mesmo bloco, com confirmação. Reserva a rede com o horário de agora (`publish_now_publication`, mesmas regras do agendamento) e manda ao Zernio com `publishNow`. Se a rede responder na hora, já fica Publicado com o link, ou "Não saiu" com o motivo. Se o Zernio ainda estiver publicando, fica Agendado e o `sync_publications` confere depois. Substitui o PR #95, que fazia isso pelo Social Media.
- **Cancelar**: apaga o post no Zernio e marca cancelado. Se o Zernio não apagar (já está saindo), nada muda aqui e a tela diz o motivo.
- **Resultado**: o Calendário Editorial chama `sync_publications` ao abrir, que lê no Zernio o que já passou do horário e marca publicado (com o link) ou falhou (com o motivo do Zernio).
- **Fora daqui**: Reels editado continua no "Dia e hora do Reels" (o Social Media agenda, porque depende da DM do Instagram Magnet). Item que o Social Media já agendou aparece como "agendado pelo Social Media" e o hub não agenda de novo.
- **Agendado direto no Zernio**: o calendário também chama `zernio_scheduled`, que lista no Zernio os posts agendados nas contas do Victor (LinkedIn e Instagram), inclusive os feitos à mão no app do Zernio. O que cai na mesma rede e no mesmo minuto de um agendamento do hub ou do Social Media é o mesmo post e aparece uma vez só. Se o Zernio não responder, o calendário segue sem eles.
- **Calendário**: a view `v_calendar_publications` (chave pública, só leitura) junta o que o hub agendou e o que o Social Media agendou. Cada post aparece no dia, com o ícone da rede e a hora, e na lista "Agenda do mês". Publicado que a coleta já trouxe (mesma rede, mesmo dia) aparece uma vez só, com as métricas. O Repositórios da Semana sai na comunidade (Whop): a view devolve a rede `comunidade` pelo `origin_bot`, sem olhar `platform`, e ele continua lá depois de publicado, com o link do post (migração `20261218220000_calendario_comunidade.sql`).

| Ação | Campos | Devolve |
|---|---|---|
| `schedule_publication` | `item_id`, `networks` (`["linkedin"]`, `["instagram"]` ou os dois), `date` (`AAAA-MM-DD`), `time` (`HH:MM`), `reviewer` | `results`: uma linha por rede, `{ network, ok, publication }` ou `{ network, ok: false, error }`. Uma rede saiu e a outra não: `200` com `partial: true`. Nenhuma: `502` com o motivo. Regra do banco (não aprovado, rede já agendada): `409`. Mídia que a rede recusa: `400`. Sem `ZERNIO_API_KEY`: `503`. |
| `publish_now` | `item_id`, `networks`, `reviewer` | Igual ao `schedule_publication`; `publication.status` vem `publicado` quando a rede já respondeu. |
| `cancel_publication` | `id`, `reviewer` | A linha cancelada. |
| `publications` | `item_id` | As linhas do item, mais novas primeiro. |
| `sync_publications` | nenhum | `checked`, `published`, `failed`. |
| `zernio_scheduled` | nenhum | `posts`: `{ id, zernio_post_id, network, scheduled_for, caption }`, um por rede. Zernio fora do ar: `posts: []` com `error`. |

Segredos: `ZERNIO_API_KEY` (obrigatório). As contas do Victor no Zernio ficam no código (`DEFAULT_ACCOUNTS` em `_shared/publications.ts`); se ele reconectar e o id mudar, `ZERNIO_LINKEDIN_ACCOUNT_ID` e `ZERNIO_INSTAGRAM_ACCOUNT_ID` trocam sem deploy.

Migração: `supabase/migrations/20261214201708_agendamento_pelo_hub.sql` (tabela `content_publications`, funções `schedule_publication`, `publish_now_publication` (migração `20261214222853_publicar_agora_pelo_hub.sql`), `set_publication_zernio`, `drop_publication`, `cancel_publication`, `mark_publication`, `refresh_item_schedule`, view `v_calendar_publications`). Prova: `supabase/tests/agendamentoPeloHub.migration.test.js`.

## Prévia na tela

- mp4: player com controles (`<video controls playsInline>`).
- Carrossel: imagens na ordem, deslizáveis, com contador `1/7`.
- YouTube: embutido por `youtube-nocookie.com`. Google Drive: embutido por `/preview` (o arquivo precisa estar compartilhado como "qualquer pessoa com o link").
- "O que mudou": quando o item está na versão 2 ou mais, a versão anterior aparece ao lado da atual, só com o que mudou, junto com o comentário que pediu a mudança.
- Versão nova depois de um ajuste: o cartão da fila ganha o selo "Ajuste feito · v2" ("Refeito" se foi reprovado), o sino mostra "Versão 2 pronta para revisar" em verde e o topo do item diz quem refez e depois de quê, com o botão "Ver o que mudou" que desce até a comparação. O selo e a faixa somem quando alguém decide sobre a versão nova.

## Modo demonstração (só no `npm run dev`)

Abra `http://localhost:5173/?demo=bots` (ou `&user=Felipe`). O app abre completo (menu lateral, perfil) já na Revisão dos bots, com dados falsos e sem ler nem gravar no Supabase. No carrossel C12, a primeira decisão simula o conflito de versão. No roteiro R05, "Enviar vídeo gravado" simula o envio (o arquivo não sai do navegador). O demo não existe no build de produção: o bloco está atrás de `import.meta.env.DEV` e o Vite o remove.

## Antes de usar (Felipe)

1. Aplicar as migrações, nesta ordem (as duas primeiras são das Fases 1 e 2):
   - `supabase/migrations/20261202120000_sala_producao_fase1.sql`;
   - `supabase/migrations/20261202130000_sala_producao_fase2.sql`;
   - `supabase/migrations/20261202140000_sala_producao_fase3.sql` (função `review_content_item`).
2. Publicar a função `production-room`. O `config.toml` já está com `verify_jwt = false`.
3. Publicar de novo a `notion-development-board`, que passa a ignorar os itens dos bots. **Só depois da migração da Fase 1**: o filtro usa a coluna `origin_bot`, que antes dela não existe, e o kanban do Desenvolvimento quebraria.
4. Publicar o front (Vercel). Até a função estar no ar, a tela Revisão dos bots mostra "Não consegui carregar os conteúdos dos bots". As outras telas não mudam.
