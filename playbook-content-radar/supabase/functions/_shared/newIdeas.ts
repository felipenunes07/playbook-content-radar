// Nova ideia (pedido do Felipe, 14/12/2026): o Victor escreve ou fala uma ideia
// do zero e manda para o bot da página. Transacional → Post LinkedIn, Fundo de
// funil → LinkedIn Fundo de Funil, Revisão dos bots → Showrunner (roteiro).
// Mesmo molde da referência (contentReferences.ts): a production-room grava e
// acorda o bot; o bot lê em `requests` da production-inbox e entrega com
// upsert_item no content_kind do pedido e com o code da ideia (NI-XXXXXXXX),
// que liga a entrega à ideia. Tabela e view: 20261214120000_nova_ideia.sql.

/** Para onde a ideia vai e o bot que faz (nome do BOT_INBOX_KEYS). Espelho do CHECK e do case da migração. */
export const NEW_IDEA_BOTS = {
  post_linkedin: 'Post LinkedIn',
  post_linkedin_fundo: 'LinkedIn Fundo de Funil',
  roteiro: 'Showrunner',
} as const;
export type NewIdeaKind = keyof typeof NEW_IDEA_BOTS;
export const NEW_IDEA_KINDS = Object.keys(NEW_IDEA_BOTS) as NewIdeaKind[];

export const NEW_IDEA_EVENT = 'nova_ideia';
export const NEW_IDEA_ACTIONS = ['send_new_idea', 'new_ideas'] as const;
export const NEW_IDEAS_LIMIT = 100;
const MAX_IDEA = 10_000;

export const NEW_IDEA_FEED_COLUMNS =
  'request_id, created_at, code, target_kind, target_bot, idea, requested_by, ' +
  'delivered, delivered_item_id, delivered_status, delivered_title';

const FIELDS: Record<string, string[]> = {
  send_new_idea: ['target_kind', 'idea', 'reviewer'],
  new_ideas: ['target_kind'],
};

export type NewIdeaInput = { target_kind: NewIdeaKind; idea: string; reviewer: string };

/** O que a public.send_new_idea devolve. */
export type SavedNewIdea = {
  id: string;
  code: string;
  target_kind: string;
  target_bot: string;
  idea: string;
  requested_by: string;
  created_at: string;
};

/** Uma linha de v_new_idea_feed. */
export type NewIdeaFeedRow = Omit<SavedNewIdea, 'id'> & {
  request_id: string;
  delivered: boolean;
  delivered_item_id: string | null;
  delivered_status: string | null;
  delivered_title: string | null;
};

export type NewIdeaDeps = {
  /** Chama public.send_new_idea. Erro do banco sobe com `code`. */
  create(input: NewIdeaInput): Promise<SavedNewIdea>;
  /** v_new_idea_feed de um destino, mais recentes primeiro, até `limit`. */
  list(targetKind: NewIdeaKind, limit: number): Promise<NewIdeaFeedRow[]>;
};

export type NewIdeaWebhookPayload = {
  type: typeof NEW_IDEA_EVENT;
  timestamp: string;
  event: typeof NEW_IDEA_EVENT;
  request_id: string;
  code: string;
  target_kind: string;
  /** A ideia inteira: o bot começa sem precisar consultar `requests`. */
  idea: string;
  requested_by: string;
  deliver_as: { code: string; content_kind: string };
};

export type NewIdeaContext = {
  reviewers: readonly string[];
  /** Acorda o bot pela rotina de webhook; nunca lança. */
  notify(bot: string, payload: NewIdeaWebhookPayload): Promise<boolean>;
  warn(message: string): void;
};

type Response = { status: number; body: Record<string, unknown> };
type Obj = Record<string, unknown>;

const fail = (status: number, error: string, code?: string): Response => ({ status, body: { ok: false, error, ...(code ? { code } : {}) } });

class NewIdeaError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

export function isNewIdeaAction(action: unknown): boolean {
  return typeof action === 'string' && (NEW_IDEA_ACTIONS as readonly string[]).includes(action);
}

function targetKind(value: unknown): NewIdeaKind {
  if (typeof value !== 'string' || !(NEW_IDEA_KINDS as string[]).includes(value)) {
    throw new NewIdeaError(`target_kind deve ser um destes: ${NEW_IDEA_KINDS.join(', ')}`);
  }
  return value as NewIdeaKind;
}

export function parseNewIdea(body: Obj, reviewers: readonly string[]):
  { action: 'new_ideas'; target_kind: NewIdeaKind } | ({ action: 'send_new_idea' } & NewIdeaInput) {
  const action = body.action as string;
  const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
  if (extra.length) throw new NewIdeaError(`Campo não aceito em ${action}: ${extra.join(', ')}`);
  const kind = targetKind(body.target_kind);
  if (action === 'new_ideas') return { action, target_kind: kind };

  if (body.idea !== undefined && body.idea !== null && typeof body.idea !== 'string') throw new NewIdeaError('idea deve ser texto');
  const raw = typeof body.idea === 'string' ? body.idea : '';
  if (raw.length > MAX_IDEA) throw new NewIdeaError(`idea passa de ${MAX_IDEA} caracteres`);
  const idea = raw.trim();
  if (!idea) throw new NewIdeaError('Escreva ou fale a ideia antes de mandar');
  const reviewer = body.reviewer;
  if (typeof reviewer !== 'string' || !reviewers.includes(reviewer)) {
    throw new NewIdeaError(`reviewer deve ser um destes: ${reviewers.join(', ')}`, 403);
  }
  return { action: 'send_new_idea', target_kind: kind, idea, reviewer };
}

function dbError(error: unknown): Response {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (e.code === '22023' || e.code === '23514') return fail(400, e.message || 'Ideia inválida', 'invalid');
  return fail(500, 'Erro interno ao gravar a ideia');
}

const summary = (r: SavedNewIdea | NewIdeaFeedRow) => {
  const row = r as Partial<NewIdeaFeedRow> & Partial<SavedNewIdea>;
  return {
    id: row.request_id ?? row.id,
    code: r.code,
    target_kind: r.target_kind,
    target_bot: r.target_bot,
    idea: r.idea,
    requested_by: r.requested_by,
    created_at: r.created_at,
    delivered: row.delivered && row.delivered_item_id
      ? { id: row.delivered_item_id, status: row.delivered_status ?? null, title: row.delivered_title ?? null }
      : null,
  };
};

export function newIdeaPayload(saved: SavedNewIdea): NewIdeaWebhookPayload {
  return {
    type: NEW_IDEA_EVENT,
    timestamp: new Date().toISOString(),
    event: NEW_IDEA_EVENT,
    request_id: saved.id,
    code: saved.code,
    target_kind: saved.target_kind,
    idea: saved.idea,
    requested_by: saved.requested_by,
    deliver_as: { code: saved.code, content_kind: saved.target_kind },
  };
}

/** send_new_idea (manda ao bot) e new_ideas (a tela lê o que foi mandado e o que voltou). */
export async function handleNewIdea(body: Obj, deps: NewIdeaDeps | undefined, ctx: NewIdeaContext): Promise<Response> {
  if (!deps) return fail(500, 'Nova ideia não configurada');
  let req: ReturnType<typeof parseNewIdea>;
  try {
    req = parseNewIdea(body, ctx.reviewers);
  } catch (error) {
    if (error instanceof NewIdeaError) return fail(error.status, error.message);
    throw error;
  }
  if (req.action === 'new_ideas') {
    const rows = await deps.list(req.target_kind, NEW_IDEAS_LIMIT);
    return { status: 200, body: { ok: true, items: rows.map(summary), limit: NEW_IDEAS_LIMIT } };
  }
  const { action: _action, ...input } = req;
  let saved: SavedNewIdea;
  try {
    saved = await deps.create(input);
  } catch (error) {
    return dbError(error);
  }
  const notified = await ctx.notify(saved.target_bot, newIdeaPayload(saved));
  if (!notified) ctx.warn(`production-room: ideia ${saved.code} gravada sem aviso ao ${saved.target_bot}; ele vê na próxima consulta`);
  return { status: 201, body: { ok: true, notified, request: summary(saved) } };
}

/** Como o bot vê a ideia em `requests` da production-inbox. */
export function newIdeaForBot(r: NewIdeaFeedRow) {
  return {
    request_id: r.request_id,
    created_at: r.created_at,
    target_kind: r.target_kind,
    requested_by: r.requested_by,
    comment: r.idea,
    // true: já existe entrega com este code; não precisa fazer de novo.
    delivered: r.delivered,
    deliver_as: { code: r.code, content_kind: r.target_kind },
    nova_ideia: { idea: r.idea },
  };
}
