// Agendamento pelo hub, sem bot (Felipe, 14/12/2026). Depois de aprovado, o
// Victor escolhe a rede (LinkedIn e/ou Instagram), o dia e a hora, e a
// production-room agenda direto no Zernio (segredo ZERNIO_API_KEY). Cada rede
// é uma linha em content_publications; as regras de status ficam no banco
// (20261214201708_agendamento_pelo_hub.sql). Reels editado continua com o
// Social Media, porque depende da DM do Instagram Magnet.
//
// Ordem do agendar: valida a mídia para a rede → reserva a linha no banco (as
// travas de status) → sobe a mídia para o Zernio → cria o post agendado →
// guarda o id. Se o Zernio recusar, a reserva sai e o item volta ao que era.
// O resultado (publicado/falhou) é lido do Zernio por sync_publications, que o
// calendário chama ao abrir.

export const PUBLICATION_ACTIONS = ['schedule_publication', 'cancel_publication', 'publications', 'sync_publications', 'zernio_scheduled', 'publish_now'] as const;
export const NETWORKS = ['linkedin', 'instagram'] as const;
export type Network = typeof NETWORKS[number];
/** Espelho de public.hub_publishable_kind. */
export const HUB_PUBLISHABLE_KINDS = ['post_linkedin', 'post_linkedin_fundo', 'carrossel', 'post_tweet'];
export const TIMEZONE = 'America/Sao_Paulo';
/** Brasília não tem horário de verão desde 2019. */
const BRT_OFFSET = '-03:00';
/** Contas do Victor no Zernio (accounts_list, 14/12). O segredo troca sem deploy. */
export const DEFAULT_ACCOUNTS: Record<Network, string> = {
  linkedin: '6b1be79c94d750d39c314563',
  instagram: '6af3d9730984b7db8dd45fe8',
};
export const PUBLICATION_COLUMNS = 'id, item_id, network, scheduled_for, status, zernio_post_id, post_url, error, created_by, created_at, published_at, caption';

const MB = 1024 * 1024;
const LIMITS: Record<Network, { text: number; items: number; label: string }> = {
  linkedin: { text: 3000, items: 20, label: 'LinkedIn' },
  instagram: { text: 2200, items: 20, label: 'Instagram' },
};

export type PublicationRow = {
  id: string;
  item_id: string;
  network: Network;
  scheduled_for: string;
  status: 'agendado' | 'publicado' | 'falhou' | 'cancelado';
  zernio_post_id: string | null;
  post_url: string | null;
  error: string | null;
  created_by: string;
  created_at: string;
  published_at: string | null;
  /** Copy própria desta rede; null = saiu a copy do post. */
  caption?: string | null;
};

type Attachment = { kind?: string; mime?: string; path?: string | null; provider?: string; role?: string; order?: number; size?: number; [k: string]: unknown };
export type PublishItem = {
  id: string; code: string | null; title: string; status: string; content_kind: string | null;
  caption: string | null; cover_path: string | null; attachments: Attachment[] | null;
};
export type MediaFile = { path: string; mime: string; type: 'image' | 'video'; size: number | null };

export type PublicationDeps = {
  getItem(id: string): Promise<PublishItem | null>;
  listForItem(itemId: string): Promise<PublicationRow[]>;
  getPublication(id: string): Promise<PublicationRow | null>;
  /** Agendados com id no Zernio cujo horário já passou. */
  listDue(): Promise<PublicationRow[]>;
  /** public.schedule_publication. Erro do banco sobe com `code`. */
  reserve(itemId: string, network: Network, scheduledFor: string, by: string): Promise<PublicationRow>;
  /** public.publish_now_publication: mesma reserva, com o horário de agora. */
  reserveNow(itemId: string, network: Network, by: string): Promise<PublicationRow>;
  /** caption: a copy própria da rede, ou null quando saiu a copy do post. */
  attachZernio(id: string, zernioPostId: string, caption: string | null): Promise<PublicationRow>;
  drop(id: string, by: string): Promise<unknown>;
  cancel(id: string, by: string): Promise<PublicationRow>;
  mark(id: string, status: 'publicado' | 'falhou', url: string | null, error: string | null): Promise<PublicationRow>;
  /** Baixa o arquivo do bucket bot-deliveries. */
  download(path: string): Promise<Uint8Array>;
};

export type ZernioPostBody = {
  content: string;
  mediaItems?: Array<{ type: 'image' | 'video'; url: string }>;
  platforms: Array<{ platform: Network; accountId: string }>;
  scheduledFor?: string;
  timezone?: string;
  publishNow?: boolean;
};
type ZernioPlatform = { platform?: string; status?: string; platformPostUrl?: string; errorMessage?: string };
export type ZernioClient = {
  upload(file: { bytes: Uint8Array; mime: string; filename: string }): Promise<string>;
  /** Com publishNow, platforms traz o resultado de cada rede. */
  createPost(body: ZernioPostBody, idempotencyKey: string): Promise<{ id: string; platforms?: ZernioPlatform[] }>;
  deletePost(id: string): Promise<void>;
  getPost(id: string): Promise<{ status?: string; platforms?: ZernioPlatform[] }>;
  listScheduled(): Promise<ZernioListedPost[]>;
};
export type ZernioListedPost = {
  _id?: string;
  content?: string;
  scheduledFor?: string;
  status?: string;
  platforms?: Array<{ platform?: string; accountId?: string | { _id?: string } }>;
};

export type PublicationContext = {
  reviewers: readonly string[];
  /** Sem a chave do Zernio a função responde 503 e não grava nada. */
  zernio?: ZernioClient;
  accounts: Record<Network, string>;
  warn(message: string): void;
};

type Response = { status: number; body: Record<string, unknown> };
type Obj = Record<string, unknown>;
const fail = (status: number, error: string, code?: string): Response => ({ status, body: { ok: false, error, ...(code ? { code } : {}) } });

class PublicationError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export function isPublicationAction(action: unknown): boolean {
  return typeof action === 'string' && (PUBLICATION_ACTIONS as readonly string[]).includes(action);
}

const MIME_BY_EXT: Record<string, string> = { gif: 'image/gif', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', mp4: 'video/mp4', mov: 'video/quicktime' };
const mimeOf = (a: Attachment) => a.mime || MIME_BY_EXT[(a.path ?? '').split('.').pop()?.toLowerCase() ?? ''] || 'application/octet-stream';
const toMedia = (a: Attachment): MediaFile => {
  const mime = mimeOf(a);
  return { path: a.path as string, mime, type: mime.startsWith('video/') ? 'video' : 'image', size: typeof a.size === 'number' ? a.size : null };
};

/** O que vai no post: a mídia final em ordem (sem as opções de estilo); sem ela, o estilo escolhido. */
export function mediaFor(item: PublishItem): MediaFile[] {
  const files = (item.attachments ?? []).filter((a) => a.provider === 'storage' && a.path);
  const final = files.filter((a) => a.role !== 'cover_option').sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  if (final.length) return final.map(toMedia);
  if (!item.cover_path) return [];
  const chosen = files.find((a) => a.path === item.cover_path) ?? { path: item.cover_path };
  return [toMedia({ ...chosen, size: chosen.size })];
}

/** Motivo de a rede recusar o post, ou null. */
export function checkMedia(network: Network, media: MediaFile[], text: string): string | null {
  const limit = LIMITS[network];
  if (text.length > limit.text) return `O texto passa de ${limit.text} caracteres, o limite do ${limit.label}`;
  if (media.length > limit.items) return `O ${limit.label} aceita até ${limit.items} arquivos por post`;
  const videos = media.filter((m) => m.type === 'video').length;
  if (network === 'instagram') {
    if (!media.length) return 'O Instagram precisa de imagem ou vídeo; este post é só texto';
    if (media.some((m) => m.mime === 'image/gif')) return 'O Instagram não aceita GIF: agende só no LinkedIn ou peça a imagem ao bot';
    return null;
  }
  if (videos && videos !== media.length) return 'O LinkedIn não mistura vídeo e imagem no mesmo post';
  if (videos > 1) return 'O LinkedIn aceita um vídeo por post';
  if (media.some((m) => m.type === 'image' && (m.size ?? 0) > 5 * MB)) return 'Imagem acima de 5 MB: o LinkedIn recusa';
  return null;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const FIELDS: Record<string, string[]> = {
  schedule_publication: ['item_id', 'networks', 'date', 'time', 'reviewer', 'captions'],
  cancel_publication: ['id', 'reviewer'],
  publications: ['item_id'],
  sync_publications: [],
  zernio_scheduled: [],
  publish_now: ['item_id', 'networks', 'reviewer', 'captions'],
};

function str(body: Obj, key: string): string {
  const v = body[key];
  if (typeof v !== 'string' || !v.trim()) throw new PublicationError(`${key} é obrigatório`);
  return v.trim();
}
function reviewer(body: Obj, reviewers: readonly string[]): string {
  const r = body.reviewer;
  if (typeof r !== 'string' || !reviewers.includes(r)) throw new PublicationError(`reviewer deve ser um destes: ${reviewers.join(', ')}`, 403);
  return r;
}

/**
 * Copy por rede (Felipe, 18/12): nos dois, o Victor pode mudar a copy de uma
 * rede só. O que vem em branco ou igual à copy do post sai com a copy do post.
 */
function captionsFor(body: Obj, networks: Network[]): Partial<Record<Network, string>> {
  const raw = body.captions;
  if (raw === undefined || raw === null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new PublicationError('captions deve ser { linkedin?, instagram? }');
  const out: Partial<Record<Network, string>> = {};
  for (const [key, value] of Object.entries(raw as Obj)) {
    if (!networks.includes(key as Network)) throw new PublicationError(`captions.${key}: rede não escolhida`);
    if (typeof value !== 'string') throw new PublicationError(`captions.${key} deve ser texto`);
    if (value.trim()) out[key as Network] = value.trim();
  }
  return out;
}

function dbError(error: unknown, fallback: string): Response {
  const e = (error ?? {}) as { code?: string; message?: string };
  if (e.code === '22023') return fail(400, e.message || fallback, 'invalid');
  if (e.code === '23505' || e.code === '55000') return fail(409, e.message || fallback, 'conflict');
  if (e.code === 'P0002') return fail(404, e.message || fallback, 'not_found');
  return fail(500, fallback);
}

const msg = (error: unknown) => (error instanceof Error ? error.message : String(error));
const filename = (path: string) => path.split('/').pop() || 'arquivo';

export async function handlePublication(body: Obj, deps: PublicationDeps | undefined, ctx: PublicationContext): Promise<Response> {
  if (!deps) return fail(500, 'Agendamento não configurado');
  const action = body.action as typeof PUBLICATION_ACTIONS[number];
  try {
    const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
    if (extra.length) throw new PublicationError(`Campo não aceito em ${action}: ${extra.join(', ')}`);
    if (action === 'publications') {
      return { status: 200, body: { ok: true, publications: await deps.listForItem(str(body, 'item_id')) } };
    }
    if (!ctx.zernio) return fail(503, 'A chave do Zernio (ZERNIO_API_KEY) não está configurada', 'no_zernio');
    if (action === 'sync_publications') return await sync(deps, ctx.zernio, ctx);
    if (action === 'zernio_scheduled') return await zernioScheduled(ctx.zernio, ctx);
    if (action === 'cancel_publication') return await cancel(str(body, 'id'), reviewer(body, ctx.reviewers), deps, ctx.zernio);
    return await schedule(body, deps, ctx, ctx.zernio);
  } catch (error) {
    if (error instanceof PublicationError) return fail(error.status, error.message);
    throw error;
  }
}

/** Agendar (date/time) ou publicar agora (publish_now): mesmas regras, um post por rede no Zernio. */
async function schedule(body: Obj, deps: PublicationDeps, ctx: PublicationContext, zernio: ZernioClient): Promise<Response> {
  const itemId = str(body, 'item_id');
  const now = body.action === 'publish_now';
  const date = now ? '' : str(body, 'date');
  const time = now ? '' : str(body, 'time');
  const by = reviewer(body, ctx.reviewers);
  if (!now && !DATE.test(date)) throw new PublicationError('date deve ser AAAA-MM-DD');
  if (!now && !TIME.test(time)) throw new PublicationError('time deve ser HH:MM');
  const raw = Array.isArray(body.networks) ? body.networks : [];
  const networks = [...new Set(raw)] as Network[];
  if (!networks.length || networks.some((n) => !(NETWORKS as readonly unknown[]).includes(n))) {
    throw new PublicationError('Escolha LinkedIn, Instagram ou os dois');
  }

  const item = await deps.getItem(itemId);
  if (!item) return fail(404, 'Conteúdo não encontrado', 'not_found');
  const postText = (item.caption ?? '').trim();
  const own = captionsFor(body, networks);
  const textFor = (network: Network) => own[network] ?? postText;
  const media = mediaFor(item);
  for (const network of networks) {
    const why = checkMedia(network, media, textFor(network));
    if (why) return fail(400, why, 'media');
  }

  const uploaded = new Map<string, string>();
  const results: Array<Record<string, unknown>> = [];
  for (const network of networks) {
    let reserved: PublicationRow;
    try {
      reserved = now
        ? await deps.reserveNow(item.id, network, by)
        : await deps.reserve(item.id, network, `${date}T${time}:00${BRT_OFFSET}`, by);
    } catch (error) {
      if (!results.length) return dbError(error, 'Não consegui agendar');
      results.push({ network, ok: false, error: (error as { message?: string })?.message ?? 'Não consegui agendar' });
      continue;
    }
    try {
      const mediaItems = [];
      for (const m of media) {
        if (!uploaded.has(m.path)) {
          uploaded.set(m.path, await zernio.upload({ bytes: await deps.download(m.path), mime: m.mime, filename: filename(m.path) }));
        }
        mediaItems.push({ type: m.type, url: uploaded.get(m.path)! });
      }
      const post = await zernio.createPost({
        content: textFor(network),
        ...(mediaItems.length ? { mediaItems } : {}),
        platforms: [{ platform: network, accountId: ctx.accounts[network] }],
        ...(now ? { publishNow: true } : { scheduledFor: `${date}T${time}:00`, timezone: TIMEZONE }),
      }, reserved.id);
      const saved = await deps.attachZernio(reserved.id, post.id, textFor(network) === postText ? null : textFor(network));
      const done = (post.platforms ?? []).find((p) => p.platform === network);
      if (now && done?.status === 'published') {
        results.push({ network, ok: true, publication: await deps.mark(reserved.id, 'publicado', done.platformPostUrl ?? null, null) });
      } else if (now && done?.status === 'failed') {
        const why = done.errorMessage || 'a rede recusou no Zernio';
        await deps.mark(reserved.id, 'falhou', null, why);
        results.push({ network, ok: false, error: why });
      } else {
        // Agendado, ou o Zernio ainda publicando: o sync_publications confere depois.
        results.push({ network, ok: true, publication: saved });
      }
    } catch (error) {
      await deps.drop(reserved.id, by).catch((e) => ctx.warn(`publications: reserva ${reserved.id} ficou sem post no Zernio: ${msg(e)}`));
      results.push({ network, ok: false, error: msg(error) });
    }
  }
  // Uma rede saiu e a outra não: 200 com o motivo da que falhou em results.
  const anyOk = results.some((r) => r.ok);
  const firstError = results.find((r) => !r.ok)?.error as string | undefined;
  return {
    status: anyOk ? 200 : 502,
    body: { ok: anyOk, partial: anyOk && Boolean(firstError), results, ...(anyOk ? {} : { error: firstError ?? 'Não consegui agendar' }) },
  };
}

async function cancel(id: string, by: string, deps: PublicationDeps, zernio: ZernioClient): Promise<Response> {
  const row = await deps.getPublication(id);
  if (!row) return fail(404, 'Agendamento não encontrado', 'not_found');
  if (row.status !== 'agendado') return fail(409, `Este agendamento está ${row.status}; só dá para cancelar o que ainda vai sair`, 'conflict');
  if (row.zernio_post_id) {
    try {
      await zernio.deletePost(row.zernio_post_id);
    } catch (error) {
      return fail(502, `O Zernio não apagou o post: ${msg(error)}`, 'zernio');
    }
  }
  try {
    return { status: 200, body: { ok: true, publication: await deps.cancel(id, by) } };
  } catch (error) {
    return dbError(error, 'Não consegui cancelar');
  }
}

async function sync(deps: PublicationDeps, zernio: ZernioClient, ctx: PublicationContext): Promise<Response> {
  const due = await deps.listDue();
  let published = 0;
  let failed = 0;
  for (const row of due) {
    try {
      const post = await zernio.getPost(row.zernio_post_id!);
      const entry = (post.platforms ?? []).find((p) => p.platform === row.network);
      const status = entry?.status ?? post.status;
      if (status === 'published') {
        await deps.mark(row.id, 'publicado', entry?.platformPostUrl ?? null, null);
        published += 1;
      } else if (status === 'failed' || status === 'cancelled') {
        await deps.mark(row.id, 'falhou', null, entry?.errorMessage ?? `status ${status} no Zernio`);
        failed += 1;
      }
    } catch (error) {
      ctx.warn(`publications: não li o post ${row.zernio_post_id} no Zernio: ${msg(error)}`);
    }
  }
  return { status: 200, body: { ok: true, checked: due.length, published, failed } };
}

/**
 * O que está agendado no Zernio nas contas do Victor, inclusive o que foi
 * agendado à mão no app do Zernio. Uma linha por rede. O calendário junta com
 * v_calendar_publications e descarta o que já conhece (mesma rede, mesmo minuto).
 */
async function zernioScheduled(zernio: ZernioClient, ctx: PublicationContext): Promise<Response> {
  let listed: ZernioListedPost[];
  try {
    listed = await zernio.listScheduled();
  } catch (error) {
    ctx.warn(`publications: não li os agendados do Zernio: ${msg(error)}`);
    return { status: 200, body: { ok: true, posts: [], error: msg(error) } };
  }
  const posts = [];
  for (const post of listed) {
    if (!post._id || !post.scheduledFor) continue;
    for (const p of post.platforms ?? []) {
      const network = p.platform as Network;
      const account = typeof p.accountId === 'string' ? p.accountId : p.accountId?._id;
      if (!NETWORKS.includes(network) || account !== ctx.accounts[network]) continue;
      posts.push({
        id: `${post._id}-${network}`, zernio_post_id: post._id, network,
        scheduled_for: post.scheduledFor, caption: (post.content ?? '').slice(0, 280),
      });
    }
  }
  return { status: 200, body: { ok: true, posts } };
}

/** Cliente REST do Zernio (https://docs.zernio.com). Nunca loga a chave. */
export function zernioClient(apiKey: string, fetcher: typeof fetch = fetch, base = 'https://zernio.com/api/v1'): ZernioClient {
  const call = async (path: string, init: RequestInit = {}, extra: Record<string, string> = {}) => {
    const res = await fetcher(`${base}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json', ...extra },
    });
    const text = await res.text();
    let data: Record<string, unknown> = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 200) }; }
    if (!res.ok) throw new Error(`Zernio ${res.status}: ${String(data.error ?? data.message ?? 'erro sem mensagem')}`);
    return data;
  };
  return {
    async upload(file) {
      const presigned = await call('/media/presign', { method: 'POST', body: JSON.stringify({ filename: file.filename, contentType: file.mime, size: file.bytes.byteLength }) });
      const put = await fetcher(String(presigned.uploadUrl), { method: 'PUT', headers: { 'Content-Type': file.mime }, body: file.bytes as unknown as BodyInit });
      if (!put.ok) throw new Error(`Zernio upload ${put.status}`);
      return String(presigned.publicUrl);
    },
    async createPost(body, idempotencyKey) {
      const data = await call('/posts', { method: 'POST', body: JSON.stringify(body) }, { 'Idempotency-Key': idempotencyKey });
      const post = (data.post ?? {}) as { _id?: string; id?: string };
      const id = post._id ?? post.id;
      if (!id) throw new Error('Zernio não devolveu o id do post');
      return { id, platforms: ((data.post as { platforms?: ZernioPlatform[] })?.platforms) ?? [] };
    },
    async deletePost(id) {
      try {
        await call(`/posts/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (error) {
        // Já apagado lá: segue para cancelar aqui.
        if (!/^Zernio 404/.test(msg(error))) throw error;
      }
    },
    async getPost(id) {
      const data = await call(`/posts/${encodeURIComponent(id)}`);
      return (data.post ?? {}) as { status?: string; platforms?: ZernioPlatform[] };
    },
    async listScheduled() {
      const q = new URLSearchParams({ status: 'scheduled', platform: 'linkedin,instagram', sortBy: 'scheduled-asc', limit: '200' });
      const data = await call(`/posts?${q}`);
      return (data.posts ?? []) as ZernioListedPost[];
    },
  };
}

export function accountsFromEnv(env: Record<string, string | undefined>): Record<Network, string> {
  return {
    linkedin: env.ZERNIO_LINKEDIN_ACCOUNT_ID?.trim() || DEFAULT_ACCOUNTS.linkedin,
    instagram: env.ZERNIO_INSTAGRAM_ACCOUNT_ID?.trim() || DEFAULT_ACCOUNTS.instagram,
  };
}
