// Ideias de post vindas dos bots (Garimpo LinkedIn) para a votação do Victor.
// Entra pela production-inbox (mesma chave x-bot-key), mas grava na tabela
// `ideas`, não na Sala de Produção. Lógica pura: o index.ts injeta o banco e o
// storage em `IdeaDeps`.

/** Bucket público que a tela já usa para imagens (content-production). */
export const IDEA_BUCKET = 'content-production';
/** Limite do bucket content-production. */
export const MAX_IDEA_IMAGE_BYTES = 25 * 1024 * 1024;
export const IDEA_ACTIONS = ['upsert_idea', 'request_idea_upload'] as const;
export const IDEA_PRIORITIES = ['Alta', 'Média', 'Baixa'] as const;

const IMAGE_EXT: Record<string, string[]> = {
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
};

const LIMITS = { title: 300, text: 5_000, short: 200, url: 2_048, fileName: 200 };
const MAX_COUNT = 100_000_000;
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const IDEA_PATH = new RegExp(`^ideas/${UUID}\\.(jpg|png|webp)$`);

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
};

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
  return idea;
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
  if (size > MAX_IDEA_IMAGE_BYTES) throw new IdeaError('Imagem maior que 25 MB');
  return { action: 'request_idea_upload', file_name: fileName, mime, size };
}

export function ideaUploadPath(uuid: string, mime: string): string {
  return `ideas/${uuid}.${IMAGE_EXT[mime][0]}`;
}

export type IdeaDeps = {
  /** public.inbox_upsert_idea. Erro do banco sobe com `code` do Postgres. */
  upsertIdea(bot: string, idea: Record<string, unknown>): Promise<{ id: string; result: 'created' | 'updated'; filled: string[] }>;
  createIdeaUploadUrl(path: string): Promise<{ signedUrl: string; token: string }>;
  statIdeaImage(path: string): Promise<{ size: number; mime: string | null } | null>;
  ideaImageUrl(path: string): string;
  uuid(): string;
};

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

  const { image_path: imagePath, ...idea } = req.idea;
  const payload: Record<string, unknown> = { ...idea };
  if (imagePath) {
    const stored = await deps.statIdeaImage(imagePath);
    if (!stored) return fail(404, `Imagem ${imagePath} não está no bucket; faça o PUT na upload_url antes`);
    if (stored.size > MAX_IDEA_IMAGE_BYTES) return fail(400, `Imagem ${imagePath} passa de 25 MB`);
    payload.image_url = deps.ideaImageUrl(imagePath);
  }

  try {
    const saved = await deps.upsertIdea(bot, payload);
    return {
      status: saved.result === 'created' ? 201 : 200,
      body: { ok: true, idea: { id: saved.id, result: saved.result, filled: saved.filled ?? [], image_url: payload.image_url ?? null } },
    };
  } catch (error) {
    const e = (error ?? {}) as { code?: string; message?: string };
    if (e.code === '22023' || e.code === '22P02') return fail(400, e.message || 'Ideia inválida');
    return fail(500, 'Erro interno ao gravar a ideia');
  }
}
