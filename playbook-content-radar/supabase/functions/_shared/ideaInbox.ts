// Ideias de post vindas dos bots (Garimpo LinkedIn) para a votação do Victor.
// Entra pela production-inbox (mesma chave x-bot-key), mas grava na tabela
// `ideas`, não na Sala de Produção. Lógica pura: o index.ts injeta o banco e o
// storage em `IdeaDeps`.

/** Bucket público que a tela já usa para imagens (content-production). */
export const IDEA_BUCKET = 'content-production';
/** Limite do bucket content-production (vale para imagem, GIF e mp4). */
export const MAX_IDEA_IMAGE_BYTES = 25 * 1024 * 1024;
/** Mídias de um post (carrossel do LinkedIn vai até 20 páginas). */
export const MAX_IDEA_MEDIA = 20;
export const MEDIA_TYPES = ['image', 'gif', 'video'] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];
export const IDEA_ACTIONS = ['upsert_idea', 'request_idea_upload'] as const;
export const IDEA_PRIORITIES = ['Alta', 'Média', 'Baixa'] as const;

const IMAGE_EXT: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  // O LinkedIn entrega GIF como mp4; vídeo curto também cabe.
  'video/mp4': ['mp4'],
};

/** Extensões de arquivo enviado que cada tipo de mídia aceita. */
const MEDIA_EXT: Record<MediaType, string[]> = {
  image: ['jpg', 'png', 'webp'],
  gif: ['gif', 'mp4'],
  video: ['mp4'],
};

const LIMITS = { title: 300, text: 5_000, fullText: 10_000, short: 200, url: 2_048, fileName: 200 };
const MAX_COUNT = 100_000_000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IDEA_PATH = new RegExp(`^ideas/${UUID}\\.(jpg|png|webp|gif|mp4)$`);

export class IdeaError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'IdeaError';
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function text(obj: Obj, field: string, max: number, required = false): string | undefined {
  const value = obj[field];
  if (value === undefined || value === null) {
    if (required) throw new IdeaError(`${field} é obrigatório`);
    return undefined;
  }
  if (typeof value !== 'string') throw new IdeaError(`${field} deve ser texto`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new IdeaError(`${field} é obrigatório`);
  if (trimmed.length > max) throw new IdeaError(`${field} passa de ${max} caracteres`);
  return trimmed || undefined;
}

function httpsUrl(obj: Obj, field: string, required = false): string | undefined {
  const raw = text(obj, field, LIMITS.url, required);
  if (raw === undefined) return undefined;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new IdeaError(`${field} não é uma URL válida`);
  }
  if (url.protocol !== 'https:') throw new IdeaError(`${field} precisa começar com https://`);
  if (url.username || url.password) throw new IdeaError(`${field} não pode ter usuário e senha`);
  return url.toString();
}

function count(obj: Obj, field: string): number | undefined {
  const value = obj[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_COUNT) {
    throw new IdeaError(`${field} deve ser um número inteiro de 0 a ${MAX_COUNT}`);
  }
  return value;
}

export type IdeaInput = {
  linkedin_url: string;
  title: string;
  summary?: string;
  playbook_angle?: string;
  category?: string;
  source_author?: string;
  author_headline?: string;
  author_avatar?: string;
  initial_priority?: string;
  internal_notes?: string;
  likes?: number;
  comments?: number;
  reposts?: number;
  image_url?: string;
  image_path?: string;
  /** Texto original completo do post. */
  full_text?: string;
  /** Mídias do post em ordem. `path` vem de request_idea_upload e vira url na gravação. */
  media?: MediaInput[];
};

export type MediaInput = { type: MediaType; url?: string; path?: string; order: number };

export type IdeaRequest =
  | { action: 'upsert_idea'; idea: IdeaInput }
  | { action: 'request_idea_upload'; file_name: string; mime: string; size: number };

export function isIdeaAction(action: unknown): action is IdeaRequest['action'] {
  return typeof action === 'string' && (IDEA_ACTIONS as readonly string[]).includes(action);
}

function parseIdea(raw: unknown): IdeaInput {
  if (!isObj(raw)) throw new IdeaError('idea deve ser um objeto');
  const linkedinUrl = httpsUrl(raw, 'linkedin_url', true)!;
  const host = new URL(linkedinUrl).hostname.toLowerCase();
  if (host !== 'linkedin.com' && !host.endsWith('.linkedin.com')) {
    throw new IdeaError('linkedin_url precisa ser um link do linkedin.com');
  }
  const idea: IdeaInput = { linkedin_url: linkedinUrl, title: text(raw, 'title', LIMITS.title, true)! };
  for (const field of ['summary', 'playbook_angle', 'internal_notes'] as const) {
    const value = text(raw, field, LIMITS.text);
    if (value) idea[field] = value;
  }
  for (const field of ['category', 'source_author', 'author_headline'] as const) {
    const value = text(raw, field, LIMITS.short);
    if (value) idea[field] = value;
  }
  const avatar = httpsUrl(raw, 'author_avatar');
  if (avatar) idea.author_avatar = avatar;
  const priority = text(raw, 'initial_priority', 10);
  if (priority) {
    if (!(IDEA_PRIORITIES as readonly string[]).includes(priority)) {
      throw new IdeaError(`initial_priority deve ser um destes: ${IDEA_PRIORITIES.join(', ')}`);
    }
    idea.initial_priority = priority;
  }
  for (const field of ['likes', 'comments', 'reposts'] as const) {
    const value = count(raw, field);
    if (value !== undefined) idea[field] = value;
  }
  const imageUrl = httpsUrl(raw, 'image_url');
  const imagePath = text(raw, 'image_path', 100);
  if (imageUrl && imagePath) throw new IdeaError('Use image_url ou image_path, não os dois');
  if (imagePath && !IDEA_PATH.test(imagePath)) {
    throw new IdeaError('image_path inválido; use o path devolvido por request_idea_upload');
  }
  if (imageUrl) idea.image_url = imageUrl;
  if (imagePath) idea.image_path = imagePath;
  const fullText = text(raw, 'full_text', LIMITS.fullText);
  if (fullText) idea.full_text = fullText;
  const media = parseMedia(raw.media);
  if (media?.length) idea.media = media;
  return idea;
}

function parseMedia(raw: unknown): MediaInput[] | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (!Array.isArray(raw)) throw new IdeaError('media deve ser uma lista');
  if (raw.length > MAX_IDEA_MEDIA) throw new IdeaError(`media aceita até ${MAX_IDEA_MEDIA} itens`);
  const items = raw.map((item, index): MediaInput => {
    const where = `media[${index}]`;
    if (!isObj(item)) throw new IdeaError(`${where} deve ser um objeto`);
    const type = item.type;
    if (typeof type !== 'string' || !(MEDIA_TYPES as readonly string[]).includes(type)) {
      throw new IdeaError(`${where}.type deve ser um destes: ${MEDIA_TYPES.join(', ')}`);
    }
    const order = item.order ?? index;
    if (typeof order !== 'number' || !Number.isInteger(order) || order < 0 || order > 1000) {
      throw new IdeaError(`${where}.order deve ser um número inteiro de 0 a 1000`);
    }
    let url: string | undefined;
    let path: string | undefined;
    try {
      url = httpsUrl(item, 'url');
      path = text(item, 'path', 100);
    } catch (error) {
      if (error instanceof IdeaError) throw new IdeaError(`${where}.${error.message}`);
      throw error;
    }
    if (!!url === !!path) throw new IdeaError(`${where} precisa de url ou path (um dos dois)`);
    if (path) {
      const ext = path.split('.').pop() ?? '';
      if (!IDEA_PATH.test(path)) throw new IdeaError(`${where}.path inválido; use o path devolvido por request_idea_upload`);
      if (!MEDIA_EXT[type as MediaType].includes(ext)) {
        throw new IdeaError(`${where}: arquivo .${ext} não serve para ${type} (use .${MEDIA_EXT[type as MediaType].join(' ou .')})`);
      }
    }
    return { type: type as MediaType, order, ...(url ? { url } : { path }) };
  });
  return items.sort((a, b) => a.order - b.order);
}

export function parseIdeaRequest(body: Obj): IdeaRequest {
  if (body.action === 'upsert_idea') return { action: 'upsert_idea', idea: parseIdea(body.idea) };
  const fileName = text(body, 'file_name', LIMITS.fileName, true)!;
  const mime = body.mime;
  if (typeof mime !== 'string' || !IMAGE_EXT[mime]) {
    throw new IdeaError(`mime não aceito. Use um destes: ${Object.keys(IMAGE_EXT).join(', ')}`);
  }
  const ext = fileName.toLowerCase().split('.').pop() ?? '';
  if (!IMAGE_EXT[mime].includes(ext)) {
    throw new IdeaError(`file_name precisa terminar em .${IMAGE_EXT[mime].join(' ou .')} para ${mime}`);
  }
  const size = body.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
    throw new IdeaError('size deve ser o tamanho do arquivo em bytes');
  }
  if (size > MAX_IDEA_IMAGE_BYTES) throw new IdeaError('Arquivo maior que 25 MB');
  return { action: 'request_idea_upload', file_name: fileName, mime, size };
}

export function ideaUploadPath(uuid: string, mime: string): string {
  return `ideas/${uuid}.${IMAGE_EXT[mime][0]}`;
}

export type IdeaDeps = {
  /** public.inbox_upsert_idea. Erro do banco sobe com `code` do Postgres. */
  upsertIdea(bot: string, idea: Record<string, unknown>): Promise<{ id: string; result: 'created' | 'updated'; filled: string[]; replaced?: string[] }>;
  createIdeaUploadUrl(path: string): Promise<{ signedUrl: string; token: string }>;
  statIdeaImage(path: string): Promise<{ size: number; mime: string | null } | null>;
  ideaImageUrl(path: string): string;
  uuid(): string;
  /** Lê a página pública do post. `gifUrl` só vem quando a imagem do post é GIF. Pode falhar: a ideia é gravada assim mesmo. */
  lookupPublicPost?(url: string): Promise<PublicPost | null>;
};

/**
 * Foto do autor e imagem do post a partir do JSON-LD da página pública do
 * LinkedIn. null quando a página não traz o post (login, post apagado).
 */
export type PublicPost = { authorAvatar?: string; imageUrl?: string; videoCover?: string; isDocument?: boolean; text?: string };

export function parsePublicPost(html: string): PublicPost | null {
  for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) {
    let data: Obj;
    try {
      data = JSON.parse(match[1]);
    } catch {
      continue;
    }
    if (!isObj(data) || data['@type'] !== 'SocialMediaPosting') continue;
    const out: PublicPost = {};
    const author = isObj(data.author) ? data.author : {};
    const avatar = isObj(author.image) ? author.image.url : author.image;
    if (typeof avatar === 'string' && avatar.startsWith('https://') && !/static\.licdn|ghost/.test(avatar)) out.authorAvatar = avatar;
    const image = Array.isArray(data.image) ? data.image[0] : data.image;
    const imageUrl = isObj(image) ? image.url : image;
    if (typeof imageUrl === 'string' && imageUrl.startsWith('https://')) out.imageUrl = imageUrl;
    const text = typeof data.articleBody === 'string' ? data.articleBody.trim() : '';
    if (text) out.text = text;
    return markVideoOrDocument(postPart(html), out);
  }
  return parsePostFromHtml(html);
}

// O post vai até o primeiro comentário; depois vêm comentários e outros posts,
// com vídeos e fotos que não são deste.
function postPart(html: string): string {
  const commentAt = html.search(/<section class="comment\b/);
  return commentAt === -1 ? html : html.slice(0, commentAt);
}

// Vídeo e carrossel só abrem com login: fica a capa e a marca para a tela.
function markVideoOrDocument(html: string, out: PublicPost): PublicPost {
  const poster = html.match(/data-poster-url="([^"]+)"/)?.[1]?.replace(/&amp;/g, '&');
  if (poster?.startsWith('https://')) {
    out.videoCover = poster;
    delete out.imageUrl;
  } else if (/feedshare-document/.test(html)) {
    out.isDocument = true;
    delete out.imageUrl;
  }
  return out;
}

const decodeEntities = (value: string) => value
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'")
  .replace(/&nbsp;/g, ' ').replace(/&#(\d+);/g, (_m, code) => String.fromCodePoint(Number(code)))
  .replace(/&amp;/g, '&');

// Repost (e outras páginas sem JSON-LD): o post original está no HTML. O texto
// é o primeiro bloco de texto e a imagem é a primeira do post; o que vem depois
// do primeiro comentário é dos comentários.
function parsePostFromHtml(html: string): PublicPost | null {
  const post = postPart(html);
  const out: PublicPost = {};
  const body = post.match(/<p[^>]*class="attributed-text-segment-list__content[^"]*"[^>]*>([\s\S]*?)<\/p>/)?.[1];
  if (body) {
    const text = decodeEntities(body.replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, ''))
      .split('\n').map((line) => line.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (text) out.text = text;
  }
  const image = post.match(/(?:data-delayed-url|src)="(https:\/\/media\.licdn\.com\/dms\/image\/[^"]*feedshare[^"]*)"/)?.[1];
  if (image) out.imageUrl = image.replace(/&amp;/g, '&');
  markVideoOrDocument(post, out);
  return out.text || out.imageUrl || out.videoCover || out.isDocument ? out : null;
}

type IdeaMedia = { summary?: unknown; image_url?: unknown; author_avatar?: unknown };

/**
 * O que a página pública do post muda na ideia. Os bots mandam sem foto do autor,
 * com um resumo de uma linha e com uma miniatura do post (160 a 480 px) que
 * estoura na tela; a página tem o texto e a imagem inteiros, GIF incluído.
 * Rodar de novo sobre o resultado não muda nada.
 */
export function applyPublicPost(idea: IdeaMedia, found: PublicPost | null): IdeaMedia {
  const out: IdeaMedia = { summary: idea.summary, image_url: idea.image_url, author_avatar: idea.author_avatar };
  if (!found) return out;
  if (found.authorAvatar && !out.author_avatar) out.author_avatar = found.authorAvatar;
  if (found.text && found.text.length > String(out.summary ?? '').length) out.summary = found.text;
  if (found.imageUrl) out.image_url = found.imageUrl;
  if (found.videoCover) out.image_url = `${found.videoCover}#video`;
  if (found.isDocument && typeof out.image_url === 'string') out.image_url = `${out.image_url.split('#')[0]}#documento`;
  return out;
}

const isVideoFile = (m: { type: MediaType; url: string }) => m.type === 'video' || /\.mp4(\?|$)/i.test(m.url);

export type IdeaResponse = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): IdeaResponse => ({ status, body: { ok: false, error } });

export async function handleIdea(bot: string, body: Obj, deps: IdeaDeps): Promise<IdeaResponse> {
  let req: IdeaRequest;
  try {
    req = parseIdeaRequest(body);
  } catch (error) {
    if (error instanceof IdeaError) return fail(error.status, error.message);
    throw error;
  }

  if (req.action === 'request_idea_upload') {
    const path = ideaUploadPath(deps.uuid(), req.mime);
    const signed = await deps.createIdeaUploadUrl(path);
    return {
      status: 200,
      body: {
        ok: true,
        path,
        upload_url: signed.signedUrl,
        token: signed.token,
        method: 'PUT',
        headers: { 'content-type': req.mime },
      },
    };
  }

  const { image_path: imagePath, media: mediaIn, ...idea } = req.idea;
  const payload: Record<string, unknown> = { ...idea };
  const uploaded = async (path: string) => {
    const stored = await deps.statIdeaImage(path);
    if (!stored) return fail(404, `Arquivo ${path} não está no bucket; faça o PUT na upload_url antes`);
    if (stored.size > MAX_IDEA_IMAGE_BYTES) return fail(400, `Arquivo ${path} passa de 25 MB`);
    return deps.ideaImageUrl(path);
  };
  if (imagePath) {
    const url = await uploaded(imagePath);
    if (typeof url !== 'string') return url;
    payload.image_url = url;
  }
  let media: Array<{ type: MediaType; url: string; order: number }> | undefined;
  if (mediaIn) {
    media = [];
    for (const item of mediaIn) {
      const url = item.path ? await uploaded(item.path) : item.url!;
      if (typeof url !== 'string') return url;
      media.push({ type: item.type, url, order: item.order });
    }
    payload.media = media;
    // Capa: a primeira imagem ou GIF; só vídeo, o primeiro vídeo.
    if (!payload.image_url) payload.image_url = (media.find((m) => !isVideoFile(m)) ?? media[0]).url;
  }

  if (deps.lookupPublicPost) {
    try {
      const found = await deps.lookupPublicPost(idea.linkedin_url);
      const applied = applyPublicPost(payload, found);
      // Com mídias, a captura do bot vale mais que a imagem da página.
      if (media) applied.image_url = payload.image_url;
      Object.assign(payload, applied);
      if (!payload.full_text && found?.text) payload.full_text = found.text;
    } catch {
      // Página fora do ar ou lenta: grava o que o bot mandou.
    }
  }

  try {
    const saved = await deps.upsertIdea(bot, payload);
    return {
      status: saved.result === 'created' ? 201 : 200,
      body: {
        ok: true,
        idea: {
          id: saved.id,
          result: saved.result,
          filled: saved.filled ?? [],
          replaced: saved.replaced ?? [],
          image_url: payload.image_url ?? null,
          media: media ?? null,
          full_text_chars: typeof payload.full_text === 'string' ? payload.full_text.length : 0,
        },
      },
    };
  } catch (error) {
    const e = (error ?? {}) as { code?: string; message?: string };
    if (e.code === '22023' || e.code === '22P02') return fail(400, e.message || 'Ideia inválida');
    return fail(500, 'Erro interno ao gravar a ideia');
  }
}
