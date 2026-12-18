// Página Mídia (Felipe, 18/12/2026). Duas partes, regras no banco em
// 20261218230000_pagina_midia.sql:
//
// - Gerar mídia: o Victor escolhe qualquer post do hub e um bot que faz mídia.
//   A production-room grava o pedido e acorda o bot; o bot lê o pedido em
//   `requests` da production-inbox (tipo "midia"), sobe os arquivos com
//   media_upload e entrega com deliver_media. A entrega fica no pedido: o
//   Victor vê no post e na biblioteca e "Usar no post" põe a imagem como capa.
// - Biblioteca: tudo que os bots criaram (mídia atual, opções de capa não
//   escolhidas, versões antigas e entregas dos pedidos), com Gostei / Não gostei.

export const MEDIA_BOTS = ['Post LinkedIn', 'LinkedIn Fundo de Funil', 'Carrossel Twitter', 'Segundo Cérebro', 'Cheat Sheet', 'Reels Avatar'] as const;
export const MEDIA_ACTIONS = ['request_media', 'media_requests', 'media_library', 'media_feedback', 'use_media', 'media_posts', 'notify_media'] as const;
export const MEDIA_INBOX_ACTIONS = ['media_upload', 'deliver_media'] as const;
export const MEDIA_EVENT = 'pedido_midia';
export const LIBRARY_LIMIT = 400;
const MAX_NOTE = 2000;
const MAX_COMMENT = 1000;
const MAX_FILES = 10;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Obj = Record<string, unknown>;
type Response = { status: number; body: Record<string, unknown> };
const fail = (status: number, error: string, code?: string): Response => ({ status, body: { ok: false, error, ...(code ? { code } : {}) } });
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

class MediaError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export type MediaFile = { path: string; kind: 'image' | 'video' | 'document'; mime: string; size: number | null; order: number; width?: number | null; height?: number | null };

export type MediaRequestRow = {
  id: string; item_id: string; target_bot: string; note: string | null; requested_by: string; created_at: string;
  files: MediaFile[]; bot_note: string | null; delivered_at: string | null; used_path: string | null; used_by: string | null; used_at: string | null;
};

type Attachment = { kind?: string; provider?: string; path?: string | null; mime?: string; role?: string; order?: number; made_by?: string; [k: string]: unknown };

export type LibraryItem = {
  id: string; code: string | null; title: string; content_kind: string | null; origin_bot: string | null; status: string;
  version: number; cover_path: string | null; attachments: Attachment[] | null; updated_at: string;
};
export type PostRow = {
  id: string; code: string | null; title: string; content_kind: string | null; origin_bot: string | null; status: string;
  caption: string | null; cover_path: string | null; attachments: Attachment[] | null; updated_at: string;
};
export type LibraryVersion = { item_id: string; version: number; attachments: Attachment[] | null; created_at: string };
export type FeedbackRow = { path: string; item_id: string | null; maker_bot: string | null; verdict: 'gostei' | 'nao_gostei'; comment: string | null; reviewer: string; updated_at: string };

export type MediaDeps = {
  /** public.request_media. Erro do banco sobe com `code`. */
  create(itemId: string, bot: string, note: string | null, by: string): Promise<MediaRequestRow>;
  /** Pedidos, mais novos primeiro; com itemId, só os do post. */
  listRequests(itemId: string | null, limit: number): Promise<MediaRequestRow[]>;
  /** Todos os posts do hub (com bot), mais novos primeiro: a lista de "Gerar mídia". */
  posts(limit: number): Promise<PostRow[]>;
  /** Posts com mídia, mais novos primeiro. */
  libraryItems(limit: number): Promise<LibraryItem[]>;
  /** Versões antigas (snapshot.attachments) destes posts. */
  versions(itemIds: string[]): Promise<LibraryVersion[]>;
  feedback(paths: string[]): Promise<FeedbackRow[]>;
  /** public.set_media_feedback. */
  setFeedback(row: Omit<FeedbackRow, 'updated_at'>): Promise<FeedbackRow>;
  /** public.hub_use_media: devolve o post atualizado. */
  use(requestId: string, path: string, by: string): Promise<{ id: string; code: string | null; cover_path: string | null }>;
  signUrls(paths: string[]): Promise<Record<string, string>>;
};

export type MediaWebhookPayload = {
  type: typeof MEDIA_EVENT; event: typeof MEDIA_EVENT; timestamp: string;
  request_id: string; item_code: string | null; note: string | null; requested_by: string;
  /** O pedido inteiro, igual ao de `requests`: o bot começa sem consultar nada. */
  pedido: ReturnType<typeof mediaRequestForBot> | null;
  /** Como entregar, para o bot que ainda não tem a instrução da página Mídia. */
  instrucoes: string;
};

/** Vai em todo aviso: assim até o bot que ainda não aprendeu o pedido de mídia sabe entregar. */
export const MEDIA_INSTRUCTIONS = [
  'Pedido de mídia da página Mídia do hub: o Victor quer que você faça a mídia (imagem, GIF, carrossel, PDF ou vídeo) do post em "pedido.post", seguindo "pedido.observacao".',
  'O post pode ser de outro bot: NÃO use upsert_item, request_upload nem attach_file com o code dele. A entrega vai no pedido.',
  'Antes, chame "lessons" na production-inbox e leia "media_feedback" (o que o Victor gostou e não gostou nas mídias).',
  '1) Para cada arquivo: POST na production-inbox {"action":"media_upload","request_id":"<request_id>","file_name":"arquivo.png","mime":"image/png","size":<bytes>} (png, jpeg, webp, gif, mp4 ou pdf, até 50 MB).',
  '2) PUT do arquivo na upload_url da resposta, com o mesmo content-type.',
  '3) Um único {"action":"deliver_media","request_id":"<request_id>","note":"o que você fez","files":[{"path":"<path do media_upload>","width":1080,"height":1350}]} com todos os arquivos, na ordem.',
  'Se a observação pedir mudança no TEXTO do post, faça só a mídia: texto muda pelo "Ajustar" do post. Depois de entregar, diga no chat o code do post e quantos arquivos mandou.',
].join('\n');

export type MediaContext = {
  reviewers: readonly string[];
  notify(bot: string, payload: MediaWebhookPayload): Promise<boolean>;
  /** O pedido como o bot vê (v_media_request_feed), para o aviso. */
  feedRow?(requestId: string): Promise<MediaFeedRow | null>;
  warn(message: string): void;
};

export function isMediaAction(action: unknown): boolean {
  return typeof action === 'string' && (MEDIA_ACTIONS as readonly string[]).includes(action);
}
export function isMediaInboxAction(action: unknown): boolean {
  return typeof action === 'string' && (MEDIA_INBOX_ACTIONS as readonly string[]).includes(action);
}

const FIELDS: Record<string, string[]> = {
  request_media: ['item_id', 'target_bot', 'note', 'reviewer'],
  media_requests: ['item_id'],
  media_library: [],
  media_posts: [],
  notify_media: ['request_id', 'reviewer'],
  media_feedback: ['path', 'item_id', 'maker_bot', 'verdict', 'comment', 'reviewer'],
  use_media: ['request_id', 'path', 'reviewer'],
};

function uuid(body: Obj, key: string, optional = false): string | null {
  const v = body[key];
  if ((v === undefined || v === null) && optional) return null;
  if (typeof v !== 'string' || !UUID.test(v)) throw new MediaError(`${key} inválido`);
  return v;
}
function text(body: Obj, key: string, max: number): string | null {
  const v = body[key];
  if (v === undefined || v === null) return null;
  if (typeof v !== 'string') throw new MediaError(`${key} deve ser texto`);
  if (v.length > max) throw new MediaError(`${key} passa de ${max} caracteres`);
  return v.trim() || null;
}
function reviewerOf(body: Obj, reviewers: readonly string[]): string {
  const r = body.reviewer;
  if (typeof r !== 'string' || !reviewers.includes(r)) throw new MediaError(`reviewer deve ser um destes: ${reviewers.join(', ')}`, 403);
  return r;
}
function dbError(error: unknown, fallback: string): Response {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (e.code === '22023' || e.code === '23514') return fail(400, e.message || fallback, 'invalid');
  if (e.code === 'P0002') return fail(404, e.message || fallback, 'not_found');
  if (e.code === '55000') return fail(409, e.message || fallback, 'status_locked');
  if (e.code === '42501') return fail(403, e.message || fallback, 'forbidden');
  return fail(500, fallback);
}

// ─── biblioteca ─────────────────────────────────────────────────────────────

export type LibraryEntry = {
  path: string; kind: string; mime: string | null;
  item: { id: string; code: string | null; title: string; content_kind: string | null; status: string };
  maker_bot: string | null;
  /** no_post: está no post (mídia final ou capa escolhida). opcao: opção de capa que ficou de fora. antiga: só numa versão anterior. pedido: entregue num pedido e não usada. */
  state: 'no_post' | 'opcao' | 'antiga' | 'pedido';
  version: number | null;
  request_id: string | null;
  at: string;
};

const isFile = (a: Attachment) => a.provider === 'storage' && typeof a.path === 'string' && ['image', 'video', 'document'].includes(a.kind ?? '');

/** Tudo que os bots criaram, um por arquivo, o mais novo primeiro. */
export function libraryEntries(items: LibraryItem[], versions: LibraryVersion[], requests: MediaRequestRow[]): LibraryEntry[] {
  const byPath = new Map<string, LibraryEntry>();
  const itemOf = new Map(items.map((i) => [i.id, i]));
  const card = (i: LibraryItem) => ({ id: i.id, code: i.code, title: i.title, content_kind: i.content_kind, status: i.status });
  for (const i of items) {
    for (const a of (i.attachments ?? []).filter(isFile)) {
      const option = a.role === 'cover_option';
      byPath.set(a.path as string, {
        path: a.path as string, kind: a.kind as string, mime: a.mime ?? null, item: card(i), maker_bot: a.made_by ?? i.origin_bot,
        state: !option || a.path === i.cover_path ? 'no_post' : 'opcao', version: i.version,
        request_id: typeof a.media_request_id === 'string' ? a.media_request_id : null, at: i.updated_at,
      });
    }
  }
  for (const v of versions) {
    const i = itemOf.get(v.item_id);
    if (!i) continue;
    for (const a of (v.attachments ?? []).filter(isFile)) {
      if (byPath.has(a.path as string)) continue;
      byPath.set(a.path as string, {
        path: a.path as string, kind: a.kind as string, mime: a.mime ?? null, item: card(i), maker_bot: a.made_by ?? i.origin_bot,
        state: 'antiga', version: v.version, request_id: null, at: v.created_at,
      });
    }
  }
  for (const r of requests) {
    const i = itemOf.get(r.item_id);
    if (!i) continue;
    for (const f of r.files ?? []) {
      if (byPath.has(f.path)) continue;
      byPath.set(f.path, {
        path: f.path, kind: f.kind, mime: f.mime ?? null, item: card(i), maker_bot: r.target_bot,
        state: 'pedido', version: null, request_id: r.id, at: r.delivered_at ?? r.created_at,
      });
    }
  }
  return [...byPath.values()].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : a.path.localeCompare(b.path)));
}

// ─── hub (production-room) ──────────────────────────────────────────────────

/** Acorda o bot com o pedido inteiro e o passo a passo. Nunca lança. */
async function notifyMedia(saved: MediaRequestRow, deps: MediaDeps, ctx: MediaContext): Promise<boolean> {
  let row: MediaFeedRow | null = null;
  let signed: Record<string, string> = {};
  try {
    row = ctx.feedRow ? await ctx.feedRow(saved.id) : null;
    const paths = row ? mediaPathsForBot([row]) : [];
    if (paths.length) signed = await deps.signUrls(paths);
  } catch (error) {
    ctx.warn(`pedido de mídia ${saved.id}: não montei o post para o aviso: ${(error as Error).message}`);
  }
  return await ctx.notify(saved.target_bot, {
    type: MEDIA_EVENT, event: MEDIA_EVENT, timestamp: new Date().toISOString(),
    request_id: saved.id, item_code: row?.code ?? null, note: saved.note, requested_by: saved.requested_by,
    pedido: row ? mediaRequestForBot(row, signed) : null,
    instrucoes: MEDIA_INSTRUCTIONS,
  });
}

export async function handleMedia(body: Obj, deps: MediaDeps | undefined, ctx: MediaContext): Promise<Response> {
  if (!deps) return fail(500, 'Página Mídia não configurada');
  const action = body.action as typeof MEDIA_ACTIONS[number];
  try {
    const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
    if (extra.length) throw new MediaError(`Campo não aceito em ${action}: ${extra.join(', ')}`);

    if (action === 'request_media') {
      const itemId = uuid(body, 'item_id') as string;
      const bot = body.target_bot;
      if (typeof bot !== 'string' || !(MEDIA_BOTS as readonly string[]).includes(bot)) throw new MediaError(`target_bot deve ser um destes: ${MEDIA_BOTS.join(', ')}`);
      const note = text(body, 'note', MAX_NOTE);
      const by = reviewerOf(body, ctx.reviewers);
      let saved: MediaRequestRow;
      try {
        saved = await deps.create(itemId, bot, note, by);
      } catch (error) {
        return dbError(error, 'Não consegui pedir a mídia');
      }
      const notified = await notifyMedia(saved, deps, ctx);
      return { status: 200, body: { ok: true, request: saved, notified } };
    }

    if (action === 'notify_media') {
      const requestId = uuid(body, 'request_id') as string;
      reviewerOf(body, ctx.reviewers);
      const saved = (await deps.listRequests(null, LIBRARY_LIMIT)).find((r) => r.id === requestId);
      if (!saved) return fail(404, 'Pedido de mídia não encontrado', 'not_found');
      if (saved.delivered_at) return fail(409, 'O bot já entregou este pedido', 'already_delivered');
      return { status: 200, body: { ok: true, notified: await notifyMedia(saved, deps, ctx) } };
    }

    if (action === 'media_requests') {
      const itemId = uuid(body, 'item_id', true);
      const rows = await deps.listRequests(itemId, 100);
      const paths = rows.flatMap((r) => (r.files ?? []).map((f) => f.path));
      const signed = paths.length ? await deps.signUrls([...new Set(paths)]) : {};
      return {
        status: 200,
        body: { ok: true, requests: rows.map((r) => ({ ...r, files: (r.files ?? []).map((f) => ({ ...f, url: signed[f.path] ?? null })) })) },
      };
    }

    if (action === 'media_library') {
      const items = await deps.libraryItems(LIBRARY_LIMIT);
      const [versions, requests] = await Promise.all([
        items.length ? deps.versions(items.map((i) => i.id)) : Promise.resolve([]),
        deps.listRequests(null, LIBRARY_LIMIT),
      ]);
      const entries = libraryEntries(items, versions, requests).slice(0, LIBRARY_LIMIT);
      const paths = entries.map((e) => e.path);
      const [signed, feedback] = paths.length ? await Promise.all([deps.signUrls(paths), deps.feedback(paths)]) : [{}, []];
      const fb = new Map(feedback.map((f) => [f.path, f]));
      return {
        status: 200,
        body: {
          ok: true,
          bots: MEDIA_BOTS,
          entries: entries.map((e) => {
            const f = fb.get(e.path);
            return { ...e, url: (signed as Record<string, string>)[e.path] ?? null, feedback: f ? { verdict: f.verdict, comment: f.comment, reviewer: f.reviewer, at: f.updated_at } : null };
          }),
        },
      };
    }

    if (action === 'media_posts') {
      const rows = await deps.posts(LIBRARY_LIMIT);
      const thumbOf = (p: PostRow) => {
        const files = (p.attachments ?? []).filter(isFile).filter((a) => a.kind === 'image');
        return p.cover_path ?? files.find((a) => a.role !== 'cover_option')?.path ?? files[0]?.path ?? null;
      };
      const thumbs = [...new Set(rows.map(thumbOf).filter((x): x is string => !!x))];
      const signed = thumbs.length ? await deps.signUrls(thumbs) : {};
      return {
        status: 200,
        body: {
          ok: true,
          bots: MEDIA_BOTS,
          posts: rows.map((p) => {
            const thumb = thumbOf(p);
            return {
              id: p.id, code: p.code, title: p.title, content_kind: p.content_kind, origin_bot: p.origin_bot, status: p.status, updated_at: p.updated_at,
              caption: p.caption ? p.caption.slice(0, 280) : null,
              media_count: (p.attachments ?? []).filter(isFile).length,
              thumb_url: thumb ? signed[thumb] ?? null : null,
            };
          }),
        },
      };
    }

    if (action === 'media_feedback') {
      const path = text(body, 'path', 500);
      if (!path) throw new MediaError('path é obrigatório');
      const verdict = body.verdict;
      if (verdict !== 'gostei' && verdict !== 'nao_gostei') throw new MediaError('verdict deve ser gostei ou nao_gostei');
      const row = {
        path, item_id: uuid(body, 'item_id', true), maker_bot: text(body, 'maker_bot', 100), verdict,
        comment: text(body, 'comment', MAX_COMMENT), reviewer: reviewerOf(body, ctx.reviewers),
      } as Omit<FeedbackRow, 'updated_at'>;
      try {
        return { status: 200, body: { ok: true, feedback: await deps.setFeedback(row) } };
      } catch (error) {
        return dbError(error, 'Não consegui guardar o feedback');
      }
    }

    // use_media
    const requestId = uuid(body, 'request_id') as string;
    const path = text(body, 'path', 500);
    if (!path) throw new MediaError('path é obrigatório');
    const by = reviewerOf(body, ctx.reviewers);
    try {
      return { status: 200, body: { ok: true, item: await deps.use(requestId, path, by) } };
    } catch (error) {
      return dbError(error, 'Não consegui usar a mídia no post');
    }
  } catch (error) {
    if (error instanceof MediaError) return fail(error.status, error.message);
    throw error;
  }
}

// ─── bot (production-inbox) ─────────────────────────────────────────────────

export type MediaFeedRow = {
  request_id: string; created_at: string; target_bot: string; note: string | null; requested_by: string; delivered: boolean;
  item_id: string; code: string | null; content_kind: string | null; origin_bot: string | null; title: string;
  caption: string | null; script: string | null; attachments: Attachment[] | null; cover_path: string | null;
};

/** O path tem que ser um que media_upload gera para este pedido. */
export function mediaUploadPath(requestId: string, fileId: string, ext: string): string {
  return `media/${requestId}/${fileId}.${ext}`;
}
export function pathBelongsToRequest(path: string, requestId: string, exts: string[]): boolean {
  const m = new RegExp(`^media/([0-9a-f-]{36})/[0-9a-f-]{36}\\.(${exts.join('|')})$`, 'i').exec(path);
  return !!m && m[1].toLowerCase() === requestId.toLowerCase();
}

/** Mídia que o post já tem, para o bot ver o que existe (link assinado). */
const currentMedia = (r: MediaFeedRow) => (r.attachments ?? []).filter(isFile)
  .filter((a) => a.role !== 'cover_option' || a.path === r.cover_path).map((a) => a.path as string);

/** Como o bot vê o pedido de mídia em `requests`. */
export function mediaRequestForBot(r: MediaFeedRow, signed: Record<string, string>) {
  return {
    tipo: 'midia',
    request_id: r.request_id,
    created_at: r.created_at,
    requested_by: r.requested_by,
    delivered: r.delivered,
    observacao: r.note,
    post: {
      code: r.code, content_kind: r.content_kind, origin_bot: r.origin_bot, title: r.title, caption: r.caption, script: r.script,
      midia_atual: currentMedia(r).map((p) => ({ path: p, url: signed[p] ?? null })),
    },
    entrega: {
      como: 'Suba cada arquivo com media_upload (request_id deste pedido) e entregue todos com deliver_media. Não use upsert_item nem attach_file: o post é de outro bot.',
      request_id: r.request_id,
    },
  };
}
export const mediaPathsForBot = (rows: MediaFeedRow[]) => [...new Set(rows.flatMap(currentMedia))];

export type MediaInboxDeps = {
  /** Pedido pelo id (para conferir que é deste bot). */
  getRequest(id: string): Promise<{ id: string; target_bot: string } | null>;
  createSignedUploadUrl(path: string): Promise<{ signedUrl: string; token: string }>;
  statObject(path: string): Promise<{ size: number; mime: string | null } | null>;
  /** public.inbox_deliver_media. */
  deliver(bot: string, requestId: string, files: MediaFile[], note: string | null): Promise<MediaRequestRow>;
  uuid(): string;
};

export type MediaInboxLimits = { mimeExt: Record<string, string>; fileExts: Record<string, string[]>; maxBytes: number; uploadTtl: number };

const kindOf = (mime: string): MediaFile['kind'] => (mime.startsWith('video/') ? 'video' : mime === 'application/pdf' ? 'document' : 'image');

export async function handleMediaInbox(bot: string, body: Obj, deps: MediaInboxDeps, limits: MediaInboxLimits): Promise<Response> {
  try {
    const requestId = uuid(body, 'request_id') as string;
    const req = await deps.getRequest(requestId);
    if (!req) return fail(404, 'Pedido de mídia não encontrado');
    if (req.target_bot !== bot) return fail(403, `Este pedido de mídia é do ${req.target_bot}`);

    if (body.action === 'media_upload') {
      const extra = Object.keys(body).filter((k) => !['action', 'request_id', 'file_name', 'mime', 'size'].includes(k));
      if (extra.length) throw new MediaError(`Campo não aceito em media_upload: ${extra.join(', ')}`);
      const mime = body.mime;
      if (typeof mime !== 'string' || !limits.mimeExt[mime]) throw new MediaError(`mime deve ser um destes: ${Object.keys(limits.mimeExt).join(', ')}`);
      const name = body.file_name;
      const ext = typeof name === 'string' ? name.split('.').pop()?.toLowerCase() ?? '' : '';
      if (!limits.fileExts[mime].includes(ext)) throw new MediaError(`file_name deve terminar em .${limits.fileExts[mime].join(' ou .')}`);
      const size = body.size;
      if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0 || size > limits.maxBytes) throw new MediaError('size deve ser um número de bytes até 50 MB');
      const path = mediaUploadPath(requestId, deps.uuid(), limits.mimeExt[mime]);
      const signed = await deps.createSignedUploadUrl(path);
      return { status: 200, body: { ok: true, path, upload_url: signed.signedUrl, token: signed.token, method: 'PUT', headers: { 'content-type': mime }, expires_in: limits.uploadTtl } };
    }

    // deliver_media
    const extra = Object.keys(body).filter((k) => !['action', 'request_id', 'files', 'note'].includes(k));
    if (extra.length) throw new MediaError(`Campo não aceito em deliver_media: ${extra.join(', ')}`);
    const raw = body.files;
    if (!Array.isArray(raw) || !raw.length || raw.length > MAX_FILES) throw new MediaError(`files deve ter de 1 a ${MAX_FILES} arquivos`);
    const exts = Object.values(limits.mimeExt);
    const files: MediaFile[] = [];
    for (const [n, f] of raw.entries()) {
      if (!isObj(f) || typeof f.path !== 'string') throw new MediaError(`files[${n}].path é obrigatório`);
      const path = f.path;
      if (!pathBelongsToRequest(path, requestId, exts)) return fail(403, `path ${path} não é deste pedido; use o path devolvido por media_upload`);
      const mime = Object.entries(limits.mimeExt).find(([, e]) => e === path.split('.').pop()!.toLowerCase())![0];
      const stored = await deps.statObject(path);
      if (!stored) return fail(404, `Arquivo ${path} não está no bucket; faça o PUT na upload_url antes`);
      if (stored.size > limits.maxBytes) return fail(400, `Arquivo ${path} passa de 50 MB`);
      const dim = (k: string) => (typeof f[k] === 'number' && Number.isInteger(f[k]) && (f[k] as number) > 0 ? f[k] as number : null);
      files.push({ path, kind: kindOf(mime), mime, size: stored.size, order: typeof f.order === 'number' ? f.order : n, width: dim('width'), height: dim('height') });
    }
    try {
      const saved = await deps.deliver(bot, requestId, files, text(body, 'note', MAX_NOTE));
      return { status: 200, body: { ok: true, request: { id: saved.id, delivered_at: saved.delivered_at, files: saved.files.length } } };
    } catch (error) {
      return dbError(error, 'Não consegui entregar a mídia');
    }
  } catch (error) {
    if (error instanceof MediaError) return fail(error.status, error.message);
    throw error;
  }
}

/** Feedback da biblioteca para o lessons do bot. */
export const mediaFeedbackForBot = (rows: FeedbackRow[]) => rows.map((f) => ({
  path: f.path, verdict: f.verdict, comment: f.comment, reviewer: f.reviewer, at: f.updated_at,
}));
