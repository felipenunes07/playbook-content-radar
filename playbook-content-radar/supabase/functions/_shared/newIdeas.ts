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
  lead_magnet: 'Lead Magnet',
  capa_youtube: 'YouTube',
} as const;
export type NewIdeaKind = keyof typeof NEW_IDEA_BOTS;
export const NEW_IDEA_KINDS = Object.keys(NEW_IDEA_BOTS) as NewIdeaKind[];

/** O content_kind que o bot entrega. O Lead Magnet entrega um roteiro, como nos pedidos das ideias curtidas. */
export function deliveryKind(targetKind: string): string {
  return targetKind === 'lead_magnet' ? 'roteiro' : targetKind;
}

export const NEW_IDEA_EVENT = 'nova_ideia';
// Rascunho (Victor, 14/12): anotar a ideia sem mandar e mandar depois, do mesmo lugar.
// Arquivar (Felipe, 18/12): a ideia fica em Salvas até o Victor arquivar; arquivada some da tela e do bot.
export const NEW_IDEA_ACTIONS = ['send_new_idea', 'new_ideas', 'save_idea_draft', 'send_idea_draft', 'delete_idea_draft', 'archive_idea'] as const;
export const NEW_IDEAS_LIMIT = 100;
const MAX_IDEA = 10_000;

export const NEW_IDEA_FEED_COLUMNS =
  'request_id, created_at, code, target_kind, target_bot, idea, requested_by, ' +
  'delivered, delivered_item_id, delivered_status, delivered_title';

const FIELDS: Record<string, string[]> = {
  send_new_idea: ['target_kind', 'idea', 'reviewer'],
  new_ideas: ['target_kind'],
  save_idea_draft: ['id', 'target_kind', 'idea', 'reviewer'],
  send_idea_draft: ['id', 'idea', 'reviewer'],
  delete_idea_draft: ['id', 'reviewer'],
  archive_idea: ['id', 'reviewer'],
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
  /** public.save_new_idea_draft: cria (id null) ou atualiza um rascunho. null se o rascunho já foi mandado ou sumiu. */
  saveDraft(input: NewIdeaInput & { id: string | null }): Promise<SavedNewIdea | null>;
  /** public.send_new_idea_draft: grava o texto final e marca como mandado. null se já foi mandado ou sumiu. */
  sendDraft(input: { id: string; idea: string; reviewer: string }): Promise<SavedNewIdea | null>;
  /** public.delete_new_idea_draft: true se apagou. */
  deleteDraft(id: string): Promise<boolean>;
  /** public.archive_new_idea: true se arquivou (rascunho ou mandada); false se não existe ou já estava arquivada. */
  archive(id: string): Promise<boolean>;
  /** Rascunhos não arquivados de um destino, mais novos primeiro. */
  listDrafts(targetKind: NewIdeaKind, limit: number): Promise<SavedNewIdea[]>;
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

type Parsed =
  | { action: 'new_ideas'; target_kind: NewIdeaKind }
  | ({ action: 'send_new_idea' } & NewIdeaInput)
  | ({ action: 'save_idea_draft'; id: string | null } & NewIdeaInput)
  | { action: 'send_idea_draft'; id: string; idea: string; reviewer: string }
  | { action: 'delete_idea_draft' | 'archive_idea'; id: string; reviewer: string };

function ideaText(body: Obj): string {
  if (body.idea !== undefined && body.idea !== null && typeof body.idea !== 'string') throw new NewIdeaError('idea deve ser texto');
  const raw = typeof body.idea === 'string' ? body.idea : '';
  if (raw.length > MAX_IDEA) throw new NewIdeaError(`idea passa de ${MAX_IDEA} caracteres`);
  const idea = raw.trim();
  if (!idea) throw new NewIdeaError('Escreva ou fale a ideia antes de mandar');
  return idea;
}

function reviewerOf(body: Obj, reviewers: readonly string[]): string {
  const reviewer = body.reviewer;
  if (typeof reviewer !== 'string' || !reviewers.includes(reviewer)) {
    throw new NewIdeaError(`reviewer deve ser um destes: ${reviewers.join(', ')}`, 403);
  }
  return reviewer;
}

function draftId(value: unknown): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new NewIdeaError('id do rascunho inválido');
  return value;
}

export function parseNewIdea(body: Obj, reviewers: readonly string[]): Parsed {
  const action = body.action as Parsed['action'];
  const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
  if (extra.length) throw new NewIdeaError(`Campo não aceito em ${action}: ${extra.join(', ')}`);
  if (action === 'new_ideas') return { action, target_kind: targetKind(body.target_kind) };
  if (action === 'delete_idea_draft' || action === 'archive_idea') {
    const reviewer = reviewerOf(body, reviewers);
    return { action, id: draftId(body.id), reviewer };
  }
  if (action === 'send_idea_draft') {
    const reviewer = reviewerOf(body, reviewers);
    return { action, id: draftId(body.id), idea: ideaText(body), reviewer };
  }
  const kind = targetKind(body.target_kind);
  const reviewer = reviewerOf(body, reviewers);
  const idea = ideaText(body);
  if (action === 'save_idea_draft') {
    const id = body.id === undefined || body.id === null ? null : draftId(body.id);
    return { action, id, target_kind: kind, idea, reviewer };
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
    deliver_as: { code: saved.code, content_kind: deliveryKind(saved.target_kind) },
  };
}

/** send_new_idea (manda ao bot) e new_ideas (a tela lê o que foi mandado e o que voltou). */
export async function handleNewIdea(body: Obj, deps: NewIdeaDeps | undefined, ctx: NewIdeaContext): Promise<Response> {
  if (!deps) return fail(500, 'Nova ideia não configurada');
  let req: Parsed;
  try {
    req = parseNewIdea(body, ctx.reviewers);
  } catch (error) {
    if (error instanceof NewIdeaError) return fail(error.status, error.message);
    throw error;
  }
  if (req.action === 'new_ideas') {
    const [rows, drafts] = await Promise.all([
      deps.list(req.target_kind, NEW_IDEAS_LIMIT),
      deps.listDrafts(req.target_kind, NEW_IDEAS_LIMIT),
    ]);
    return { status: 200, body: { ok: true, items: rows.map(summary), drafts: drafts.map(summary), limit: NEW_IDEAS_LIMIT } };
  }
  if (req.action === 'delete_idea_draft') {
    const deleted = await deps.deleteDraft(req.id);
    return deleted ? { status: 200, body: { ok: true } } : fail(409, 'Esse rascunho já foi mandado ou apagado', 'not_draft');
  }
  if (req.action === 'archive_idea') {
    const archived = await deps.archive(req.id);
    return archived ? { status: 200, body: { ok: true } } : fail(409, 'Essa ideia já foi arquivada ou não existe', 'not_found');
  }
  if (req.action === 'save_idea_draft') {
    const { action: _a, ...input } = req;
    let draft: SavedNewIdea | null;
    try {
      draft = await deps.saveDraft(input);
    } catch (error) {
      return dbError(error);
    }
    if (!draft) return fail(409, 'Esse rascunho já foi mandado ou apagado', 'not_draft');
    return { status: input.id ? 200 : 201, body: { ok: true, draft: summary(draft) } };
  }

  let saved: SavedNewIdea | null;
  try {
    if (req.action === 'send_idea_draft') {
      saved = await deps.sendDraft({ id: req.id, idea: req.idea, reviewer: req.reviewer });
    } else {
      const { action: _a, ...input } = req;
      saved = await deps.create(input);
    }
  } catch (error) {
    return dbError(error);
  }
  if (!saved) return fail(409, 'Esse rascunho já foi mandado ou apagado', 'not_draft');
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
    deliver_as: { code: r.code, content_kind: deliveryKind(r.target_kind) },
    nova_ideia: { idea: r.idea },
  };
}
