// Pedido ao bot a partir de uma ideia curtida (quadro Lead Magnet). Entra pela
// production-room (mesma função, mesmo aviso por webhook), mas fica aqui à
// parte, como as ideias do Garimpo na production-inbox (ideaInbox.ts). Lógica
// pura: o index.ts injeta o banco em `IdeaRequestDeps`.
//
// O bot entrega um ROTEIRO com o code do pedido (LM-XXXXXXXX); a migração
// 20261206180000_pedidos_de_ideia.sql explica por quê.

/** O que dá para pedir a partir de uma ideia, e o bot que faz (nome do BOT_INBOX_KEYS). Espelho do CHECK da migração. */
export const IDEA_REQUEST_BOTS = {
  lead_magnet: 'Lead Magnet',
} as const;
export type IdeaRequestKind = keyof typeof IDEA_REQUEST_BOTS;
export const IDEA_REQUEST_KINDS = Object.keys(IDEA_REQUEST_BOTS) as IdeaRequestKind[];

/** content_kind que o bot usa para entregar (o mesmo da view v_idea_request_feed). */
export const IDEA_DELIVERY_KIND = 'roteiro';

export const IDEA_REQUEST_ACTIONS = ['request_idea', 'idea_requests'] as const;
export const IDEA_REQUESTS_LIMIT = 500;
export const IDEA_WEBHOOK_EVENT = 'pedido_da_ideia';

/** Colunas de v_idea_request_feed que as funções leem. */
export const IDEA_FEED_COLUMNS =
  'request_id, created_at, target_kind, target_bot, code, comment, requested_by, idea_id, title, linkedin_url, summary, ' +
  'playbook_angle, category, source_author, author_headline, image_url, delivered, delivered_item_id, delivered_status, delivered_title';

const MAX_COMMENT = 5_000;
const MAX_IDEA_ID = 200;
const FIELDS: Record<string, string[]> = {
  request_idea: ['idea_id', 'target_kind', 'comment', 'reviewer'],
  idea_requests: [],
};

export type IdeaRequestInput = {
  idea_id: string;
  target_kind: IdeaRequestKind;
  comment: string | null;
  reviewer: string;
};

/** O que a public.request_idea_content devolve. */
export type SavedIdeaRequest = {
  id: string;
  idea_id: string;
  target_kind: string;
  target_bot: string;
  code: string;
  comment: string | null;
  requested_by: string;
  created_at: string;
  created: boolean;
};

/** Uma linha de v_idea_request_feed. */
export type IdeaFeedRow = {
  request_id: string;
  created_at: string;
  target_kind: string;
  target_bot: string;
  code: string;
  comment: string | null;
  requested_by: string;
  idea_id: string;
  title: string;
  linkedin_url: string | null;
  summary: string | null;
  playbook_angle: string | null;
  category: string | null;
  source_author: string | null;
  author_headline: string | null;
  image_url: string | null;
  delivered: boolean;
  delivered_item_id: string | null;
  delivered_status: string | null;
  delivered_title: string | null;
};

export type IdeaRequestDeps = {
  /** Chama public.request_idea_content (idempotente). Erro do banco sobe com `code`. */
  request(input: IdeaRequestInput): Promise<SavedIdeaRequest>;
  /** v_idea_request_feed, mais recentes primeiro, até `limit`. */
  list(limit: number): Promise<IdeaFeedRow[]>;
};

export type IdeaWebhookPayload = {
  type: typeof IDEA_WEBHOOK_EVENT;
  timestamp: string;
  event: typeof IDEA_WEBHOOK_EVENT;
  request_id: string;
  code: string;
  target_kind: string;
  title: string;
  linkedin_url: string | null;
  comment: string | null;
  requested_by: string;
};

export type IdeaRequestContext = {
  /** Quem pode pedir (REVIEWERS da production-room). */
  reviewers: readonly string[];
  /** Acorda o bot pela rotina de webhook; nunca lança. */
  notify(bot: string, payload: IdeaWebhookPayload): Promise<boolean>;
  warn(message: string): void;
};

type Response = { status: number; body: Record<string, unknown> };
type Obj = Record<string, unknown>;

const fail = (status: number, error: string, code?: string): Response => ({
  status,
  body: { ok: false, error, ...(code ? { code } : {}) },
});

export function isIdeaRequestAction(action: unknown): boolean {
  return typeof action === 'string' && (IDEA_REQUEST_ACTIONS as readonly string[]).includes(action);
}

class IdeaRequestError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function parseIdeaRequest(body: Obj, reviewers: readonly string[]): { action: 'idea_requests' } | ({ action: 'request_idea' } & IdeaRequestInput) {
  const action = body.action as string;
  const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
  if (extra.length) throw new IdeaRequestError(`Campo não aceito em ${action}: ${extra.join(', ')}`);
  if (action === 'idea_requests') return { action };

  const ideaId = typeof body.idea_id === 'string' ? body.idea_id.trim() : '';
  if (!ideaId || ideaId.length > MAX_IDEA_ID) throw new IdeaRequestError('idea_id deve ser o id da ideia');
  const kind = body.target_kind;
  if (typeof kind !== 'string' || !(IDEA_REQUEST_KINDS as string[]).includes(kind)) {
    throw new IdeaRequestError(`target_kind deve ser um destes: ${IDEA_REQUEST_KINDS.join(', ')}`);
  }
  let comment: string | null = null;
  if (body.comment !== undefined && body.comment !== null) {
    if (typeof body.comment !== 'string') throw new IdeaRequestError('comment deve ser texto');
    if (body.comment.length > MAX_COMMENT) throw new IdeaRequestError(`comment passa de ${MAX_COMMENT} caracteres`);
    comment = body.comment.trim() || null;
  }
  const reviewer = body.reviewer;
  if (typeof reviewer !== 'string' || !reviewers.includes(reviewer)) {
    throw new IdeaRequestError(`reviewer deve ser um destes: ${reviewers.join(', ')}`, 403);
  }
  return { action: 'request_idea', idea_id: ideaId, target_kind: kind as IdeaRequestKind, comment, reviewer };
}

/** Traduz erro do Postgres (errcode da RPC) em status HTTP. */
function dbError(error: unknown): Response {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = e.message || 'Erro no banco';
  switch (e.code) {
    case 'P0002': return fail(404, message, 'not_found');
    case '22023': case '23514': return fail(400, message, 'invalid');
    default: return fail(500, 'Erro interno ao gravar o pedido');
  }
}

const summary = (r: SavedIdeaRequest | IdeaFeedRow) => {
  const row = r as Partial<IdeaFeedRow> & Partial<SavedIdeaRequest>;
  return {
    id: row.request_id ?? row.id,
    idea_id: r.idea_id,
    target_kind: r.target_kind,
    target_bot: r.target_bot,
    code: r.code,
    comment: r.comment,
    requested_by: r.requested_by,
    created_at: r.created_at,
    delivered: row.delivered && row.delivered_item_id
      ? { id: row.delivered_item_id, status: row.delivered_status ?? null, title: row.delivered_title ?? null }
      : null,
  };
};

export function ideaWebhookPayload(saved: SavedIdeaRequest, idea: { title: string; linkedin_url: string | null }): IdeaWebhookPayload {
  return {
    type: IDEA_WEBHOOK_EVENT,
    timestamp: new Date().toISOString(),
    event: IDEA_WEBHOOK_EVENT,
    request_id: saved.id,
    code: saved.code,
    target_kind: saved.target_kind,
    title: idea.title,
    linkedin_url: idea.linkedin_url,
    comment: saved.comment,
    requested_by: saved.requested_by,
  };
}

async function requestIdea(deps: IdeaRequestDeps, ctx: IdeaRequestContext, input: IdeaRequestInput): Promise<Response> {
  let saved: SavedIdeaRequest;
  try {
    saved = await deps.request(input);
  } catch (error) {
    return dbError(error);
  }
  // Pedir de novo não é erro: devolve o pedido que já existe, sem avisar de novo.
  let notified = false;
  if (saved.created) {
    try {
      const row = (await deps.list(IDEA_REQUESTS_LIMIT)).find((r) => r.request_id === saved.id);
      if (row) notified = await ctx.notify(saved.target_bot, ideaWebhookPayload(saved, row));
    } catch {
      ctx.warn('production-room: não consegui ler a ideia para avisar o bot; o pedido ficou gravado');
    }
  }
  return {
    status: saved.created ? 201 : 200,
    body: { ok: true, created: saved.created, notified, request: summary({ ...saved, delivered: false } as SavedIdeaRequest) },
  };
}

/** request_idea (o Victor pede) e idea_requests (o quadro lê os pedidos e as entregas). */
export async function handleIdeaRequest(body: Obj, deps: IdeaRequestDeps | undefined, ctx: IdeaRequestContext): Promise<Response> {
  if (!deps) return fail(500, 'Pedidos a partir de ideia não configurados');
  let req: ReturnType<typeof parseIdeaRequest>;
  try {
    req = parseIdeaRequest(body, ctx.reviewers);
  } catch (error) {
    if (error instanceof IdeaRequestError) return fail(error.status, error.message);
    throw error;
  }
  if (req.action === 'idea_requests') {
    const rows = await deps.list(IDEA_REQUESTS_LIMIT);
    return { status: 200, body: { ok: true, items: rows.map(summary), limit: IDEA_REQUESTS_LIMIT } };
  }
  const { action: _action, ...input } = req;
  return await requestIdea(deps, ctx, input);
}

/** Como o bot vê o pedido em `requests` da production-inbox. */
export function ideaRequestForBot(r: IdeaFeedRow) {
  return {
    request_id: r.request_id,
    created_at: r.created_at,
    target_kind: r.target_kind,
    comment: r.comment,
    requested_by: r.requested_by,
    // true: já existe roteiro com este code; não precisa fazer de novo.
    delivered: r.delivered,
    deliver_as: { code: r.code, content_kind: IDEA_DELIVERY_KIND },
    ideia: {
      id: r.idea_id,
      title: r.title,
      linkedin_url: r.linkedin_url,
      summary: r.summary,
      playbook_angle: r.playbook_angle,
      category: r.category,
      source_author: r.source_author,
      author_headline: r.author_headline,
      image_url: r.image_url,
    },
  };
}
