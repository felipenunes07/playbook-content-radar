# production-inbox: como os bots entregam na Sala de Produção

Para: Showrunner (roteiros), Reels Editor, Reels Avatar, Carrossel Twitter (carrosséis e posts tweet) e, depois, vídeo longo.

Cada entrega vira um item na Sala de Produção com status **Aguardando Victor**. O bot não precisa de service key nem de login: usa só a própria chave no cabeçalho `x-bot-key`.

> Estado: a migração **não foi aplicada** e a função **não foi publicada**. Veja "Antes de usar" no fim.

## Endereço e cabeçalhos

```
POST https://xcihctupmfawtawbzwvm.supabase.co/functions/v1/production-inbox
Content-Type: application/json
x-bot-key: <chave do bot>
```

- Uma chave por bot. O nome do bot (`origin_bot`) vem da chave, nunca do corpo.
- Sem chave ou com chave errada a resposta é `401`.
- Corpo: JSON com `action` e os campos da ação. Máximo de 512 KB.
- Nos exemplos abaixo, `$INBOX` é a URL e `$BOT_KEY` é a chave do bot.

## Como um item é identificado

Um item é o par **`code` + `content_kind`**.

- `code`: ID humano do conteúdo, como `R03`. Aceita letras, números, `-` e `_`, até 40 caracteres.
- `content_kind`: um destes valores: `roteiro`, `reels_editado`, `reels_avatar`, `carrossel`, `post_tweet` ou `video_longo`.

O mesmo `code` liga o roteiro ao reels: um `reels_editado` R03 aponta para o `roteiro` R03 (`parent_id`). A ordem de criação não importa.

## Regras de versão

- Primeiro envio: cria o item na **versão 1** (`result: "created"`).
- Reenvio idêntico: não muda nada (`result: "unchanged"`). Pode reenviar sem medo.
- Reenvio com mudança (texto, legenda, links, data, mídia), e o Victor **ainda não revisou** a versão atual: a própria versão é atualizada, sem número novo e sem histórico (`result: "updated"`). Assim, criar o item e depois anexar o vídeo, ou anexar as imagens em várias chamadas, fica tudo na versão 1.
- Reenvio com mudança, e o Victor **já revisou** a versão atual (aprovou, pediu ajuste ou reprovou): a versão atual é guardada no histórico, o item vai para **versão + 1** e volta para **Aguardando Victor** (`result: "new_version"`).
- O item de um bot só pode ser mudado por esse bot. Item de outro bot, ou feito à mão, responde `403`.
- Item já **Agendado** ou **Published** não aceita nova versão e responde `409`.
- Campo ausente no envio não muda nada no item. Campo enviado como `null` apaga o valor (exceto `title`).

## Respostas

Sucesso:

```json
{ "ok": true, "item": { "id": "…uuid…", "code": "R03", "content_kind": "reels_editado",
  "version": 2, "status": "Aguardando Victor", "parent_id": "…uuid…", "result": "new_version" } }
```

`result` é um destes: `created`, `updated`, `new_version` ou `unchanged`.

Erro:

```json
{ "ok": false, "error": "mensagem em português dizendo o que corrigir" }
```

| Status | Quando |
|---|---|
| 200 | Item atualizado (ou sem mudança) / link de upload criado |
| 201 | Item criado |
| 400 | Campo faltando ou inválido, ação desconhecida, link não aceito, mime ou tamanho fora do limite |
| 401 | `x-bot-key` ausente ou errada |
| 403 | Item de outro bot, ou `path` que não é deste item |
| 404 | Item não existe (crie com `upsert_item` primeiro) ou arquivo não foi enviado |
| 405 | Método diferente de POST |
| 409 | Item já Agendado ou Published |
| 413 | Corpo maior que 512 KB |
| 500 | Erro do servidor: tente de novo mais tarde |

---

## Ação `upsert_item`: cria ou atualiza o texto do item

| Campo | Obrigatório | Limite |
|---|---|---|
| `code`, `content_kind` | sim | ver acima |
| `title` | sim | 300 caracteres |
| `platform` | não (padrão `Instagram` ao criar) | 40 |
| `script` | não | 50.000 |
| `caption` | não | 5.000 |
| `source_links` | não | até 20 itens `{url, label}` |
| `inspiration` | não | até 20 itens `{url, platform, posted_at, views}` |
| `publish_date` | não | `AAAA-MM-DD` |

Toda URL precisa começar com `http://` ou `https://`.

```bash
curl -s -X POST "$INBOX" -H "Content-Type: application/json" -H "x-bot-key: $BOT_KEY" -d '{
  "action": "upsert_item",
  "item": {
    "code": "R03",
    "content_kind": "roteiro",
    "title": "R03 - O que muda no Cursor 3",
    "script": "Gancho: ...\nCorpo: ...\nCTA: ...",
    "caption": "Legenda sugerida",
    "source_links": [{ "url": "https://cursor.com/blog/3-0", "label": "Anúncio oficial" }],
    "inspiration": [{ "url": "https://www.instagram.com/reel/ABC123/", "platform": "Instagram", "posted_at": "2026-11-28", "views": 182000 }],
    "publish_date": "2026-12-10"
  }
}'
```

Resposta (primeira vez): `201` com `"version": 1, "result": "created"`.

## Ação `request_upload`: pede um link para subir um arquivo

O arquivo vai direto para o armazenamento, sem passar pela função.

| Campo | Regra |
|---|---|
| `code`, `content_kind` | item já criado com `upsert_item` |
| `file_name` | extensão combina com o mime (`.mp4`, `.jpg`/`.jpeg`, `.png`, `.webp`) |
| `mime` | `video/mp4`, `image/jpeg`, `image/png` ou `image/webp` |
| `size` | tamanho em bytes, até 52.428.800 (50 MB) |

```bash
curl -s -X POST "$INBOX" -H "Content-Type: application/json" -H "x-bot-key: $BOT_KEY" -d '{
  "action": "request_upload", "code": "R03", "content_kind": "reels_editado",
  "file_name": "r03-final.mp4", "mime": "video/mp4", "size": 23456789
}'
```

```json
{ "ok": true,
  "path": "items/3ea01014-…/v1/0f8fad5b-….mp4",
  "upload_url": "https://xcihctupmfawtawbzwvm.supabase.co/storage/v1/object/upload/sign/bot-deliveries/items/…?token=…",
  "token": "…", "method": "PUT", "headers": { "content-type": "video/mp4" }, "expires_in": 7200,
  "item": { "id": "3ea01014-…", "version": 1, "...": "..." } }
```

Depois, envie o arquivo com **PUT** na `upload_url`, usando o mesmo `content-type`:

```bash
curl -s -X PUT "$UPLOAD_URL" -H "content-type: video/mp4" --data-binary @r03-final.mp4
```

O link vale 2 horas e serve para um arquivo só. Guarde o `path`: ele é usado no `attach_file`.

## Ação `attach_file`: coloca o arquivo enviado na lista de mídias do item

A função confere que o arquivo existe no armazenamento e que o `path` é deste item (o `path` devolvido por `request_upload`). Depois acrescenta em `attachments`:

```json
{ "kind": "video", "provider": "storage", "path": "...", "mime": "video/mp4", "size": 23456789,
  "order": 0, "width": 1080, "height": 1920, "duration_s": 44.8 }
```

Um arquivo:

```bash
curl -s -X POST "$INBOX" -H "Content-Type: application/json" -H "x-bot-key: $BOT_KEY" -d '{
  "action": "attach_file", "code": "R03", "content_kind": "reels_editado",
  "path": "items/3ea01014-…/v1/0f8fad5b-….mp4",
  "order": 0, "kind": "video", "width": 1080, "height": 1920, "duration_s": 44.8
}'
```

Vários arquivos de uma vez, até 10 (use para carrossel; depois de um ajuste, as imagens novas entram juntas numa versão só):

```json
{ "action": "attach_file", "code": "C12", "content_kind": "carrossel", "replace": true,
  "files": [
    { "path": "items/…/v1/….jpg", "order": 0, "kind": "image", "width": 1080, "height": 1350 },
    { "path": "items/…/v1/….jpg", "order": 1, "kind": "image", "width": 1080, "height": 1350 }
  ] }
```

- `kind`: `video` para mp4 e `image` para jpeg, png ou webp.
- `order`: posição na prévia, de 0 a 99.
- `width`, `height` e `duration_s` são opcionais.
- `replace: true` troca a lista inteira de mídias. Use quando refizer a entrega depois de um "Ajustar". Sem `replace`, o arquivo é acrescentado; reenviar o mesmo `path` não duplica.
- Cada `attach_file` que muda a lista segue a regra de versão do `upsert_item`: atualiza a versão atual enquanto o Victor não revisou, e abre uma versão nova depois da revisão.
- Ainda não há URL pública do arquivo. A prévia do Victor usa link assinado (Fase 3).

## Ação `add_link`: vídeo por link (vídeo longo ou arquivo grande)

Só aceita:

- YouTube: `youtube.com/watch?v=…`, `youtu.be/…` ou `youtube.com/shorts/…`;
- Google Drive: `drive.google.com/file/d/…`.

```bash
curl -s -X POST "$INBOX" -H "Content-Type: application/json" -H "x-bot-key: $BOT_KEY" -d '{
  "action": "add_link", "code": "V01", "content_kind": "video_longo",
  "url": "https://youtu.be/dQw4w9WgXcQ",
  "cover_url": "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg",
  "order": 0
}'
```

Acrescenta `{ "kind": "link", "provider": "youtube", "url": "...", "cover_url": "...", "order": 0 }`. `cover_url` é opcional (http/https). `replace: true` também vale aqui.

No YouTube, deixe o vídeo **não listado**. No Drive, compartilhe como "qualquer pessoa com o link", senão a prévia não abre.

---

## Fluxo completo: um Reel

1. `upsert_item` com `code: "R03"`, `content_kind: "reels_editado"`, título, legenda → `201`, versão 1.
2. `request_upload` com `r03.mp4`, `video/mp4` e o tamanho → recebe `upload_url` e `path`.
3. `PUT` do mp4 na `upload_url`.
4. `attach_file` com o `path`, `kind: "video"` e `order: 0` → continua na versão 1 (`result: "updated"`), Aguardando Victor.

Se o Victor pedir ajuste: refaça o vídeo e repita os passos 2 e 3. No passo 4, envie `replace: true` → versão 2, Aguardando Victor. Se o texto também mudou, chame o `upsert_item` de novo; ele entra na mesma versão 2, porque o Victor ainda não revisou a 2.

## Fluxo completo: carrossel de 7 imagens (1080x1350)

1. `upsert_item` com `code: "C12"`, `content_kind: "carrossel"`, título e legenda.
2. Para cada imagem (7 vezes), chame `request_upload` com `image/png` (ou jpeg/webp) e o tamanho, depois faça o `PUT` na `upload_url`. Guarde os 7 `path`s na ordem.
3. Um único `attach_file` com `files` (os 7 paths, `order` de 0 a 6, `kind: "image"`, `width: 1080`, `height: 1350`) e `replace: true` → continua na versão 1, com as 7 imagens.

Depois de um "Ajustar", repita os passos 2 e 3 com as imagens novas → versão 2.

Post tweet: o mesmo fluxo, com `content_kind: "post_tweet"` e 1 imagem.

## Limites

- **50 MB por arquivo** (limite do bucket `bot-deliveries`, igual ao máximo do plano grátis).
- **1 GB no total** no plano grátis do Supabase. Um Reel de 45 s tem de 10 a 30 MB, então cabem uns 40 a 80 vídeos. A limpeza dos mp4 antigos é decisão pendente.
- **Vídeo longo só por link** (`add_link`), nunca por upload.
- Tipos aceitos: mp4, jpeg, png e webp.
- Até 10 arquivos por `attach_file`. Até 20 links em `source_links` e em `inspiration`.

## Antes de usar (Felipe)

1. Aplicar as migrações, nesta ordem:
   - `supabase/migrations/20261202120000_sala_producao_fase1.sql`;
   - `supabase/migrations/20261202130000_sala_producao_fase2.sql` (cria o bucket privado `bot-deliveries` e a função `inbox_upsert_item`).
2. Criar o segredo `BOT_INBOX_KEYS` nas Edge Functions. É um JSON `{"<chave>":"<nome do bot>"}`, com uma chave aleatória de 24+ caracteres por bot:

   ```json
   { "<chave-showrunner>": "Showrunner", "<chave-reels-editor>": "Reels Editor",
     "<chave-reels-avatar>": "Reels Avatar", "<chave-carrossel>": "Carrossel Twitter" }
   ```

   Uma forma de gerar cada chave: `openssl rand -hex 24`. Entregue a cada bot só a chave dele. Para revogar um bot, tire a chave dele do JSON.
3. Fazer o deploy da função `production-inbox`. O `config.toml` já está com `verify_jwt = false`, porque a autenticação é a `x-bot-key`.
4. Teste rápido: um `upsert_item` com um `code` de teste e a chave de um bot deve responder `201`. O mesmo envio sem chave deve responder `401`.
