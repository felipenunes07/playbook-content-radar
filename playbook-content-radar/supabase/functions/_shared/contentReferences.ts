// Referência manual: o Victor ou o Felipe colam um conteúdo de que gostaram (link
// do YouTube, LinkedIn, Instagram, X... e/ou o texto) e o Showrunner transforma em
// roteiro. Mesmo molde do pedido de ideia (ideaRequests.ts): a production-room
// grava e acorda o bot; o bot lê em `requests` da production-inbox e entrega um
// ROTEIRO com o code da referência (RF-XXXXXXXX), que cai na Revisão dos bots.
// Tabela e view: migração 20261209100000_referencias_de_conteudo.sql.

/** Bot que faz o roteiro a partir da referência (nome do BOT_INBOX_KEYS). Espelho do default da migração. */
export const REFERENCE_BOT = 'Showrunner';
export const REFERENCE_DELIVERY_KIND = 'roteiro';
export const REFERENCE_EVENT = 'pedido_de_referencia';
export const REFERENCE_ACTIONS = ['send_reference', 'references'] as const;
export const REFERENCES_LIMIT = 300;
/** Espelho do CHECK da migração. */
export const REFERENCE_FORMATS = ['reels', 'video_longo', 'carrossel', 'post'] as const;
export const REFERENCE_PLATFORMS = ['youtube', 'linkedin', 'instagram', 'x', 'tiktok', 'outro', 'texto'] as const;
export type ReferenceFormat = typeof REFERENCE_FORMATS[number];
export type ReferencePlatform = typeof REFERENCE_PLATFORMS[number];

export const REFERENCE_FEED_COLUMNS =
  'request_id, created_at, code, url, platform, pasted_text, note, target_format, target_bot, requested_by, ' +
  'delivered, delivered_item_id, delivered_status, delivered_title';

const MAX_URL = 2_000;
const MAX_TEXT = 20_000;
const MAX_NOTE = 5_000;
const FIELDS: Record<string, string[]> = {
  send_reference: ['url', 'pasted_text', 'note', 'target_format', 'reviewer'],
  references: [],
};

const HOSTS: [RegExp, ReferencePlatform][] = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(x\.com|twitter\.com)$/, 'x'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
];

export function detectPlatform(url: string | null): ReferencePlatform {
  if (!url) return 'texto';
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch { return 'outro'; }
  return HOSTS.find(([re]) => re.test(host))?.[1] ?? 'outro';
}

export type ReferenceInput = {
  url: string | null;
  platform: ReferencePlatform;
  pasted_text: string | null;
  note: string | null;
  target_format: ReferenceFormat;
  reviewer: string;
};

/** O que a public.send_content_reference devolve. */
export type SavedReference = {
  id: string;
  code: string;
  url: string | null;
  platform: string;
  pasted_text: string | null;
  note: string | null;
  target_format: string;
  target_bot: string;
  requested_by: string;
  created_at: string;
};

/** Uma linha de v_reference_feed. */
export type ReferenceFeedRow = Omit<SavedReference, 'id'> & {
  request_id: string;
  delivered: boolean;
  delivered_item_id: string | null;
  delivered_status: string | null;
  delivered_title: string | null;
};

export type ReferenceDeps = {
  /** Chama public.send_content_reference. Erro do banco sobe com `code`. */
  create(input: ReferenceInput): Promise<SavedReference>;
  /** v_reference_feed, mais recentes primeiro, até `limit`. */
  list(limit: number): Promise<ReferenceFeedRow[]>;
};

export type ReferenceWebhookPayload = {
  type: typeof REFERENCE_EVENT;
  timestamp: string;
  event: typeof REFERENCE_EVENT;
  request_id: string;
  code: string;
  url: string | null;
  platform: string;
  target_format: string;
  note: string | null;
  requested_by: string;
};

export type ReferenceContext = {
  reviewers: readonly string[];
  /** Acorda o bot pela rotina de webhook; nunca lança. */
  notify(bot: string, payload: ReferenceWebhookPayload): Promise<boolean>;
  warn(message: string): void;
};

type Response = { status: number; body: Record<string, unknown> };
type Obj = Record<string, unknown>;

const fail = (status: number, error: string, code?: string): Response => ({ status, body: { ok: false, error, ...(code ? { code } : {}) } });

class ReferenceError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function isReferenceAction(action: unknown): boolean {
  return typeof action === 'string' && (REFERENCE_ACTIONS as readonly string[]).includes(action);
}

function optionalText(body: Obj, key: string, max: number): string | null {
  const value = body[key];
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ReferenceError(`${key} deve ser texto`);
  if (value.length > max) throw new ReferenceError(`${key} passa de ${max} caracteres`);
  return value.trim() || null;
}

export function parseReference(body: Obj, reviewers: readonly string[]): { action: 'references' } | ({ action: 'send_reference' } & ReferenceInput) {
  const action = body.action as string;
  const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
  if (extra.length) throw new ReferenceError(`Campo não aceito em ${action}: ${extra.join(', ')}`);
  if (action === 'references') return { action };

  const url = optionalText(body, 'url', MAX_URL);
  if (url && !/^https?:\/\/\S+$/i.test(url)) throw new ReferenceError('O link deve começar com http:// ou https://');
  const pastedText = optionalText(body, 'pasted_text', MAX_TEXT);
  if (!url && !pastedText) throw new ReferenceError('Mande o link ou o texto do conteúdo');
  const format = body.target_format ?? 'reels';
  if (typeof format !== 'string' || !(REFERENCE_FORMATS as readonly string[]).includes(format)) {
    throw new ReferenceError(`target_format deve ser um destes: ${REFERENCE_FORMATS.join(', ')}`);
  }
  const reviewer = body.reviewer;
  if (typeof reviewer !== 'string' || !reviewers.includes(reviewer)) {
    throw new ReferenceError(`reviewer deve ser um destes: ${reviewers.join(', ')}`, 403);
  }
  return {
    action: 'send_reference', url, platform: detectPlatform(url), pasted_text: pastedText,
    note: optionalText(body, 'note', MAX_NOTE), target_format: format as ReferenceFormat, reviewer,
  };
}

function dbError(error: unknown): Response {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (e.code === '22023' || e.code === '23514') return fail(400, e.message || 'Referência inválida', 'invalid');
  return fail(500, 'Erro interno ao gravar a referência');
}

const summary = (r: SavedReference | ReferenceFeedRow) => {
  const row = r as Partial<ReferenceFeedRow> & Partial<SavedReference>;
  return {
    id: row.request_id ?? row.id,
    code: r.code,
    url: r.url,
    platform: r.platform,
    pasted_text: r.pasted_text,
    note: r.note,
    target_format: r.target_format,
    target_bot: r.target_bot,
    requested_by: r.requested_by,
    created_at: r.created_at,
    delivered: row.delivered && row.delivered_item_id
      ? { id: row.delivered_item_id, status: row.delivered_status ?? null, title: row.delivered_title ?? null }
      : null,
  };
};

export function referencePayload(saved: SavedReference): ReferenceWebhookPayload {
  return {
    type: REFERENCE_EVENT,
    timestamp: new Date().toISOString(),
    event: REFERENCE_EVENT,
    request_id: saved.id,
    code: saved.code,
    url: saved.url,
    platform: saved.platform,
    target_format: saved.target_format,
    note: saved.note,
    requested_by: saved.requested_by,
  };
}

/** send_reference (manda ao bot) e references (a tela lê o que foi mandado e o que voltou). */
export async function handleReference(body: Obj, deps: ReferenceDeps | undefined, ctx: ReferenceContext): Promise<Response> {
  if (!deps) return fail(500, 'Referências não configuradas');
  let req: ReturnType<typeof parseReference>;
  try {
    req = parseReference(body, ctx.reviewers);
  } catch (error) {
    if (error instanceof ReferenceError) return fail(error.status, error.message);
    throw error;
  }
  if (req.action === 'references') {
    const rows = await deps.list(REFERENCES_LIMIT);
    return { status: 200, body: { ok: true, items: rows.map(summary), limit: REFERENCES_LIMIT } };
  }
  const { action: _action, ...input } = req;
  let saved: SavedReference;
  try {
    saved = await deps.create(input);
  } catch (error) {
    return dbError(error);
  }
  const notified = await ctx.notify(saved.target_bot, referencePayload(saved));
  if (!notified) ctx.warn(`production-room: referência ${saved.code} gravada sem aviso ao ${saved.target_bot}; ele vê na próxima consulta`);
  return { status: 201, body: { ok: true, notified, reference: summary(saved) } };
}

/** Como o bot vê a referência em `requests` da production-inbox. */
export function referenceForBot(r: ReferenceFeedRow) {
  return {
    request_id: r.request_id,
    created_at: r.created_at,
    target_kind: 'referencia',
    requested_by: r.requested_by,
    // o que a pessoa gostou ou quer no roteiro
    comment: r.note,
    // true: já existe roteiro com este code; não precisa fazer de novo.
    delivered: r.delivered,
    deliver_as: { code: r.code, content_kind: REFERENCE_DELIVERY_KIND },
    referencia: { url: r.url, platform: r.platform, pasted_text: r.pasted_text, target_format: r.target_format },
  };
}
