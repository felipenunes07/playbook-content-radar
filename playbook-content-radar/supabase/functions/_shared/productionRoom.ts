// Lógica pura da Edge Function production-room (tela de revisão do Victor na
// Sala de Produção). Sem Deno nem rede aqui: o index.ts injeta o banco e o
// storage em `RoomDeps`, e os testes do Vitest injetam versões falsas.
//
// Sem PIN e sem login (decisão do Felipe, 02/12): o navegador manda o perfil
// logado no app como `reviewer`, e ele precisa estar em REVIEWERS.

import { BUCKET, CONTENT_KINDS } from './productionInbox.ts';

export { BUCKET };

/** Espelho de BOT_REVIEWERS em src/teamConfig.js (um teste garante que são iguais). */
export const REVIEWERS = ['Victor', 'Felipe'] as const;

/** Mesma lista do CHECK de status da Fase 1. */
export const STATUSES = [
  'Not started', 'In progress', 'Em edição', 'Ready to publish', 'Programado',
  'Published', 'Cancelled',
  'Aguardando Victor', 'Aprovado', 'Ajustar', 'Reprovado', 'Agendado',
] as const;

export const DECISIONS = ['approve', 'adjust', 'reject'] as const;
export type Decision = typeof DECISIONS[number];

/**
 * O que o Victor pode pedir a partir de um roteiro, e o bot que monta cada um
 * (nomes do BOT_INBOX_KEYS). Espelho do CHECK e da RPC request_content_derivative
 * (migração 20261204120000); a prova em supabase/tests confere que batem.
 */
export const DERIVATIVE_BOTS = {
  carrossel: 'Carrossel Twitter',
  reels_avatar: 'Reels Avatar',
  post_tweet: 'Carrossel Twitter',
} as const;
export type DerivativeKind = keyof typeof DERIVATIVE_BOTS;
export const DERIVATIVE_KINDS = Object.keys(DERIVATIVE_BOTS) as DerivativeKind[];

export const SIGNED_URL_TTL_SECONDS = 60 * 60;
export const LIST_LIMIT = 200;
export const MAX_BODY_CHARS = 32 * 1024;
const MAX_COMMENT = 5_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class RoomError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: string) {
    super(message);
    this.name = 'RoomError';
  }
}

// ─── entrada ────────────────────────────────────────────────────────────────

export type ListFilters = {
  status?: string;
  content_kind?: string;
  origin_bot?: string;
  platform?: string;
};

export type ReviewInput = {
  id: string;
  version: number;
  decision: Decision;
  comment: string | null;
  reviewer: string;
  /** Capa escolhida (path de um anexo role = cover_option), ou null. */
  cover_path: string | null;
};

export type DerivativeInput = {
  /** O roteiro de origem. */
  item_id: string;
  target_kind: DerivativeKind;
  comment: string | null;
  reviewer: string;
};

export type RoomRequest =
  | { action: 'list'; filters: ListFilters }
  | { action: 'get'; id: string }
  | ({ action: 'review' } & ReviewInput)
  | ({ action: 'request_derivative' } & DerivativeInput);

const ACTIONS = ['list', 'get', 'review', 'request_derivative'];
const FIELDS: Record<string, string[]> = {
  list: ['status', 'content_kind', 'origin_bot', 'platform'],
  get: ['id'],
  review: ['id', 'version', 'decision', 'comment', 'reviewer', 'cover_path'],
  request_derivative: ['item_id', 'target_kind', 'comment', 'reviewer'],
};

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function uuid(value: unknown, field = 'id'): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new RoomError(`${field} deve ser um uuid`);
  return value.toLowerCase();
}

function optionalComment(body: Obj): string | null {
  if (body.comment === undefined || body.comment === null) return null;
  if (typeof body.comment !== 'string') throw new RoomError('comment deve ser texto');
  if (body.comment.length > MAX_COMMENT) throw new RoomError(`comment passa de ${MAX_COMMENT} caracteres`);
  return body.comment.trim() || null;
}

/** Só quem decide pode pedir (mesma regra, mesma mensagem). */
function reviewerOf(body: Obj): string {
  const reviewer = body.reviewer;
  if (typeof reviewer !== 'string' || !(REVIEWERS as readonly string[]).includes(reviewer)) {
    throw new RoomError(`reviewer deve ser um destes: ${REVIEWERS.join(', ')}`, 403);
  }
  return reviewer;
}

/** Filtro opcional: ausente, null ou "" = sem filtro. */
function filter(body: Obj, field: string, max: number, allowed?: readonly string[]): string | undefined {
  const value = body[field];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new RoomError(`${field} deve ser texto`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new RoomError(`${field} inválido`);
  if (allowed && !allowed.includes(trimmed)) throw new RoomError(`${field} deve ser um destes: ${allowed.join(', ')}`);
  return trimmed;
}

export function parseRoomRequest(body: unknown): RoomRequest {
  if (!isObj(body)) throw new RoomError('O corpo precisa ser um objeto JSON');
  const action = body.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action)) {
    throw new RoomError(`Ação desconhecida. Use uma destas: ${ACTIONS.join(', ')}`);
  }
  const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
  if (extra.length) throw new RoomError(`Campo não aceito em ${action}: ${extra.join(', ')}`);

  if (action === 'list') {
    const filters: ListFilters = {};
    const status = filter(body, 'status', 40, STATUSES);
    const kind = filter(body, 'content_kind', 40, CONTENT_KINDS);
    const bot = filter(body, 'origin_bot', 60);
    const platform = filter(body, 'platform', 40);
    if (status) filters.status = status;
    if (kind) filters.content_kind = kind;
    if (bot) filters.origin_bot = bot;
    if (platform) filters.platform = platform;
    return { action, filters };
  }

  if (action === 'get') return { action, id: uuid(body.id) };

  if (action === 'request_derivative') {
    const itemId = uuid(body.item_id, 'item_id');
    const kind = body.target_kind;
    if (typeof kind !== 'string' || !(DERIVATIVE_KINDS as string[]).includes(kind)) {
      throw new RoomError(`target_kind deve ser um destes: ${DERIVATIVE_KINDS.join(', ')}`);
    }
    const comment = optionalComment(body);
    return { action, item_id: itemId, target_kind: kind as DerivativeKind, comment, reviewer: reviewerOf(body) };
  }

  // review
  const id = uuid(body.id);
  const version = body.version;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > 1_000_000) {
    throw new RoomError('version deve ser o número inteiro da versão que você está vendo');
  }
  const decision = body.decision;
  if (typeof decision !== 'string' || !(DECISIONS as readonly string[]).includes(decision)) {
    throw new RoomError(`decision deve ser uma destas: ${DECISIONS.join(', ')}`);
  }
  const comment = optionalComment(body);
  if (decision !== 'approve' && !comment) {
    throw new RoomError('Comentário obrigatório para pedir ajuste ou reprovar');
  }
  const reviewer = reviewerOf(body);
  let coverPath: string | null = null;
  if (body.cover_path !== undefined && body.cover_path !== null && body.cover_path !== '') {
    if (typeof body.cover_path !== 'string' || body.cover_path.length > 300 || !/^items\/[\w./-]+$/.test(body.cover_path)) {
      throw new RoomError('cover_path deve ser o path de uma das opções de capa');
    }
    coverPath = body.cover_path;
  }
  return { action: 'review', id, version, decision: decision as Decision, comment, reviewer, cover_path: coverPath };
}

// ─── formato dos dados ──────────────────────────────────────────────────────

export type Attachment = {
  kind?: string;
  provider?: string;
  url?: string | null;
  path?: string | null;
  cover_url?: string | null;
  order?: number;
  [key: string]: unknown;
};

export type ItemRow = {
  id: string;
  code: string | null;
  content_kind: string | null;
  origin_bot: string | null;
  title: string;
  status: string;
  platform: string | null;
  version: number;
  publish_date: string | null;
  created_at: string;
  updated_at?: string | null;
  parent_id: string | null;
  attachments: Attachment[] | null;
  cover_path?: string | null;
  script?: string | null;
  caption?: string | null;
  source_links?: unknown[] | null;
  inspiration?: unknown[] | null;
  scheduled_at?: string | null;
  published_url?: string | null;
};

export type VersionRow = { version: number; snapshot: Record<string, unknown>; created_by: string | null; created_at: string };
export type ReviewRow = { id: string; version: number; decision: string; comment: string | null; reviewer: string; created_at: string };
/** Uma linha de content_production_requests (created só vem da RPC). */
export type RequestRow = {
  id: string;
  source_item_id: string;
  target_kind: string;
  target_bot: string;
  comment: string | null;
  requested_by: string;
  created_at: string;
  created?: boolean;
};
export type FacetRow = { status: string; content_kind: string | null; origin_bot: string | null; platform: string | null };

/** Colunas da lista: sem links; script e caption só viram o trecho do cartão. */
export const LIST_COLUMNS =
  'id, code, content_kind, origin_bot, title, status, platform, version, publish_date, created_at, updated_at, parent_id, attachments, cover_path, script, caption';
export const DETAIL_COLUMNS =
  `${LIST_COLUMNS}, source_links, inspiration, scheduled_at, published_url`;

const EXCERPT_MAX = 240;

/** Começo do roteiro (ou da legenda) para a capa do cartão na grade. */
export function excerpt(item: Pick<ItemRow, 'script' | 'caption'>): string | null {
  const text = [item.script, item.caption].map((t) => (t ?? '').replace(/\s+/g, ' ').trim()).find(Boolean);
  if (!text) return null;
  return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX).trimEnd()}…` : text;
}

export function sortedAttachments(list: unknown): Attachment[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(isObj)
    .map((a, i) => ({ a: a as Attachment, i }))
    .sort((x, y) => (Number(x.a.order ?? 0) - Number(y.a.order ?? 0)) || x.i - y.i)
    .map(({ a }) => a);
}

const isStored = (a: Attachment) => a.provider === 'storage' && typeof a.path === 'string' && a.path.length > 0;

export const isCoverOption = (a: Attachment) => a.role === 'cover_option';

/** Capa escolhida, se ainda for uma das opções de capa do item. */
export function chosenCoverPath(item: Pick<ItemRow, 'attachments' | 'cover_path'>): string | null {
  const path = item.cover_path;
  if (!path) return null;
  return sortedAttachments(item.attachments).some((a) => isCoverOption(a) && a.path === path) ? path : null;
}

/**
 * O que a capa do cartão precisa: um path para assinar, ou uma cover_url pronta.
 * Ordem: capa escolhida, primeira imagem dos cards, cover_url de um link, primeira opção de capa.
 */
export function coverSource(item: Pick<ItemRow, 'attachments' | 'cover_path'>): { path: string } | { url: string } | null {
  const chosen = chosenCoverPath(item);
  if (chosen) return { path: chosen };
  const all = sortedAttachments(item.attachments);
  const atts = all.filter((a) => !isCoverOption(a));
  const image = atts.find((a) => a.kind === 'image' && isStored(a));
  if (image) return { path: image.path as string };
  const option = all.find((a) => isCoverOption(a) && isStored(a));
  if (option && !atts.some((a) => typeof a.cover_url === 'string')) return { path: option.path as string };
  const withCover = atts.find((a) => typeof a.cover_url === 'string' && /^https?:\/\//.test(a.cover_url));
  return withCover ? { url: withCover.cover_url as string } : null;
}

export function mediaKind(atts: Attachment[]): 'video' | 'carousel' | 'image' | 'link' | 'none' {
  if (!atts.length) return 'none';
  if (atts.some((a) => a.kind === 'video')) return 'video';
  const images = atts.filter((a) => a.kind === 'image').length;
  if (images > 1) return 'carousel';
  if (images === 1) return 'image';
  return 'link';
}

export function toCard(item: ItemRow, coverUrl: string | null, reviewCount: number) {
  const all = sortedAttachments(item.attachments);
  const atts = all.filter((a) => !isCoverOption(a));
  return {
    id: item.id,
    code: item.code,
    content_kind: item.content_kind,
    origin_bot: item.origin_bot,
    title: item.title,
    status: item.status,
    platform: item.platform,
    version: item.version,
    publish_date: item.publish_date,
    created_at: item.created_at,
    updated_at: item.updated_at ?? null,
    parent_id: item.parent_id,
    media_kind: mediaKind(atts),
    media_count: atts.length,
    cover_option_count: all.length - atts.length,
    cover_path: chosenCoverPath(item),
    cover_url: coverUrl,
    excerpt: excerpt(item),
    review_count: reviewCount,
  };
}

/** Assina cada mídia do bucket. Mídia que não assinou fica com signed_url null. */
export function withSignedUrls(list: unknown, signed: Record<string, string>) {
  return sortedAttachments(list).map((a) => (isStored(a) ? { ...a, signed_url: signed[a.path as string] ?? null } : a));
}

export function summarizeFacets(rows: FacetRow[]) {
  const counts: Record<string, number> = {};
  const bots = new Set<string>();
  const platforms = new Set<string>();
  const kinds = new Set<string>();
  for (const row of rows) {
    counts[row.status] = (counts[row.status] ?? 0) + 1;
    if (row.origin_bot) bots.add(row.origin_bot);
    if (row.platform) platforms.add(row.platform);
    if (row.content_kind) kinds.add(row.content_kind);
  }
  const sort = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return { counts, total: rows.length, origin_bots: sort(bots), platforms: sort(platforms), content_kinds: sort(kinds) };
}

// ─── execução ───────────────────────────────────────────────────────────────

export type RoomDeps = {
  /** Itens com origin_bot preenchido, filtrados, mais recentes primeiro, até `limit`. */
  listItems(filters: ListFilters, limit: number): Promise<ItemRow[]>;
  /** status/tipo/bot/plataforma de todos os itens de bot (para contagens e filtros). */
  facetRows(): Promise<FacetRow[]>;
  /** Uma linha por review dos itens pedidos. */
  reviewItemIds(itemIds: string[]): Promise<Array<{ item_id: string }>>;
  getItem(id: string): Promise<ItemRow | null>;
  getChildren(parentId: string): Promise<ItemRow[]>;
  getVersions(itemId: string): Promise<VersionRow[]>;
  getReviews(itemId: string): Promise<ReviewRow[]>;
  /** path -> URL assinada (paths que falharem ficam de fora). */
  signUrls(paths: string[], ttlSeconds: number): Promise<Record<string, string>>;
  /** Chama public.review_content_item. Erro do banco sobe com `code` do Postgres. */
  reviewItem(input: ReviewInput): Promise<ItemRow>;
  /** Pedidos feitos a partir deste roteiro. */
  getRequests(sourceItemId: string): Promise<RequestRow[]>;
  /** Chama public.request_content_derivative (idempotente). Erro do banco sobe com `code`. */
  requestDerivative(input: DerivativeInput): Promise<RequestRow & { created: boolean }>;
};

export type RoomResponse = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string, code?: string): RoomResponse => ({
  status,
  body: { ok: false, error, ...(code ? { code } : {}) },
});

/** Traduz erro do Postgres (errcode da RPC) em status HTTP. */
export function reviewErrorToResponse(error: unknown, fallback = 'Erro interno ao gravar a decisão'): RoomResponse {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = e.message || 'Erro no banco';
  switch (e.code) {
    case 'PV409': return fail(409, message, 'version_conflict');
    case '55000': return fail(409, message, 'status_locked');
    case 'P0002': return fail(404, message, 'not_found');
    case '42501': return fail(403, message, 'not_bot_item');
    case '22023': case '23514': case '22P02': return fail(400, message, 'invalid');
    default: return fail(500, fallback);
  }
}

async function list(deps: RoomDeps, filters: ListFilters): Promise<RoomResponse> {
  const [items, facets] = await Promise.all([deps.listItems(filters, LIST_LIMIT), deps.facetRows()]);
  const ids = items.map((i) => i.id);
  const reviews = ids.length ? await deps.reviewItemIds(ids) : [];
  const reviewCount: Record<string, number> = {};
  for (const r of reviews) reviewCount[r.item_id] = (reviewCount[r.item_id] ?? 0) + 1;

  const covers = items.map(coverSource);
  const paths = covers.flatMap((c) => (c && 'path' in c ? [c.path] : []));
  const signed = paths.length ? await deps.signUrls([...new Set(paths)], SIGNED_URL_TTL_SECONDS) : {};

  return {
    status: 200,
    body: {
      ok: true,
      items: items.map((item, i) => {
        const c = covers[i];
        const cover = !c ? null : 'path' in c ? signed[c.path] ?? null : c.url;
        return toCard(item, cover, reviewCount[item.id] ?? 0);
      }),
      facets: summarizeFacets(facets),
      limit: LIST_LIMIT,
    },
  };
}

const requestSummary = (r: RequestRow) => ({
  id: r.id,
  target_kind: r.target_kind,
  target_bot: r.target_bot,
  comment: r.comment,
  requested_by: r.requested_by,
  created_at: r.created_at,
});

/**
 * Para cada tipo que dá para pedir: o pedido (se houver) e a entrega (se o bot
 * já mandou). A entrega é o filho de mesmo code e content_kind: o upsert_item
 * do bot liga ao roteiro pelo code (parent_id). Fora de roteiro, lista vazia.
 */
export function derivativesOf(item: ItemRow, children: ItemRow[], requests: RequestRow[]) {
  if (item.content_kind !== 'roteiro' || !item.code) return [];
  return DERIVATIVE_KINDS.map((kind) => {
    const request = requests.find((r) => r.target_kind === kind);
    const delivered = children.find((c) => c.content_kind === kind && c.code === item.code);
    return {
      target_kind: kind,
      target_bot: DERIVATIVE_BOTS[kind],
      request: request ? requestSummary(request) : null,
      delivered: delivered ? toCard(delivered, null, 0) : null,
    };
  });
}

async function get(deps: RoomDeps, id: string): Promise<RoomResponse> {
  const item = await deps.getItem(id);
  if (!item || !item.origin_bot) return fail(404, 'Conteúdo não encontrado', 'not_found');

  const [versions, reviews, children, parent, requests] = await Promise.all([
    deps.getVersions(id),
    deps.getReviews(id),
    deps.getChildren(id),
    item.parent_id ? deps.getItem(item.parent_id) : Promise.resolve(null),
    item.content_kind === 'roteiro' ? deps.getRequests(id) : Promise.resolve([] as RequestRow[]),
  ]);

  const paths = new Set<string>();
  const collect = (atts: unknown) => sortedAttachments(atts).forEach((a) => isStored(a) && paths.add(a.path as string));
  collect(item.attachments);
  versions.forEach((v) => collect(v.snapshot?.attachments));
  const signed = paths.size ? await deps.signUrls([...paths], SIGNED_URL_TTL_SECONDS) : {};

  const reviewCount = reviews.length;
  return {
    status: 200,
    body: {
      ok: true,
      item: {
        ...toCard(item, null, reviewCount),
        script: item.script ?? null,
        caption: item.caption ?? null,
        source_links: Array.isArray(item.source_links) ? item.source_links : [],
        inspiration: Array.isArray(item.inspiration) ? item.inspiration : [],
        scheduled_at: item.scheduled_at ?? null,
        published_url: item.published_url ?? null,
        attachments: withSignedUrls(item.attachments, signed),
      },
      versions: [...versions]
        .sort((a, b) => b.version - a.version)
        .map((v) => ({
          version: v.version,
          created_by: v.created_by,
          created_at: v.created_at,
          snapshot: { ...v.snapshot, attachments: withSignedUrls(v.snapshot?.attachments, signed) },
        })),
      reviews: [...reviews].sort((a, b) => b.created_at.localeCompare(a.created_at)),
      parent: parent ? toCard(parent, null, 0) : null,
      children: children.map((c) => toCard(c, null, 0)),
      derivatives: derivativesOf(item, children, requests),
      signed_url_ttl: SIGNED_URL_TTL_SECONDS,
    },
  };
}

async function review(deps: RoomDeps, input: ReviewInput): Promise<RoomResponse> {
  let saved: ItemRow;
  try {
    saved = await deps.reviewItem(input);
  } catch (error) {
    return reviewErrorToResponse(error);
  }
  return { status: 200, body: { ok: true, item: toCard(saved, null, 0) } };
}

async function requestDerivative(deps: RoomDeps, input: DerivativeInput): Promise<RoomResponse> {
  let saved: RequestRow & { created: boolean };
  try {
    saved = await deps.requestDerivative(input);
  } catch (error) {
    return reviewErrorToResponse(error, 'Erro interno ao gravar o pedido');
  }
  // Pedir de novo o mesmo tipo não é erro: devolve o pedido que já existe.
  return { status: saved.created ? 201 : 200, body: { ok: true, created: saved.created, request: requestSummary(saved) } };
}

export async function handleRoom(input: { method: string; body: string }, deps: RoomDeps): Promise<RoomResponse> {
  if (input.method !== 'POST') return fail(405, 'Use POST');
  if (input.body.length > MAX_BODY_CHARS) return fail(413, 'Corpo grande demais');

  let req: RoomRequest;
  try {
    let body: unknown;
    try {
      body = JSON.parse(input.body);
    } catch {
      throw new RoomError('O corpo não é um JSON válido');
    }
    req = parseRoomRequest(body);
  } catch (error) {
    if (error instanceof RoomError) return fail(error.status, error.message, error.code);
    throw error;
  }

  switch (req.action) {
    case 'list': return await list(deps, req.filters);
    case 'get': return await get(deps, req.id);
    case 'review': {
      const { action: _action, ...rest } = req;
      return await review(deps, rest);
    }
    case 'request_derivative': {
      const { action: _action, ...rest } = req;
      return await requestDerivative(deps, rest);
    }
  }
}
