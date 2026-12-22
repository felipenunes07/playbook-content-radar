// Lógica pura da Edge Function production-inbox (entrada dos bots na Sala de
// Produção). Sem Deno nem rede aqui: o index.ts injeta o banco e o storage em
// `InboxDeps`, e os testes do Vitest injetam versões falsas.

import { handleIdea, IDEA_ACTIONS, type IdeaDeps, isIdeaAction } from './ideaInbox.ts';
import { handleLessons, type LessonDeps, LESSONS_ACTION } from './botLessons.ts';
import { type IdeaFeedRow, ideaRequestForBot } from './ideaRequests.ts';
import { type ReferenceFeedRow, referenceForBot } from './contentReferences.ts';
import { type NewIdeaFeedRow, newIdeaForBot } from './newIdeas.ts';
import { handleMediaInbox, isMediaInboxAction, type MediaFeedRow, type MediaInboxDeps, mediaPathsForBot, mediaRequestForBot } from './mediaStudio.ts';
import { handleYoutube, isYoutubeAction, YOUTUBE_ACTIONS, type YoutubeDeps } from './youtubeInbox.ts';
import { handleLifestyle, isLifestyleAction, LIFESTYLE_ACTIONS, type LifestyleDeps } from './lifestyleInbox.ts';

export const BUCKET = 'bot-deliveries';
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;
export const MAX_BODY_CHARS = 512 * 1024;
export const MAX_FILES_PER_ATTACH = 10;
export const UPLOAD_URL_TTL_SECONDS = 2 * 60 * 60; // padrão do Supabase para link de upload
export const SIGNED_URL_TTL_SECONDS = 60 * 60; // links de leitura do list_approved
export const FEED_DEFAULT_LIMIT = 50;
export const FEED_MAX_LIMIT = 200;
export const APPROVED_DEFAULT_LIMIT = 50;
export const APPROVED_MAX_LIMIT = 100;

/** Bot do vídeo longo semanal com repositórios: tem página própria no hub e posta ele mesmo na comunidade. */
export const REPOS_BOT = 'Repositórios da Semana';
/** Bot do curso de segundo cérebro: topo, meio e fundo de funil em post do LinkedIn, carrossel e roteiro. Página própria no hub. */
export const SECOND_BRAIN_BOT = 'Segundo Cérebro';
/**
 * Bots do Instagram da Playbook Lab (página PlaybookLab no hub): a decisão vai só
 * para o bot dono, e o Social Media não agenda nada deles (não é o Instagram do Victor).
 */
export const PLAYBOOKLAB_BOTS: readonly string[] = ['Reels Diagrama', 'Carrossel Noticia'];
export const isPlaybookLabBot = (bot: string | null | undefined) => PLAYBOOKLAB_BOTS.includes(bot ?? '');
/** Etapas do funil que o bot pode marcar no item (coluna funnel_stage). */
export const FUNNEL_STAGES = ['topo', 'meio', 'fundo'] as const;
export type FunnelStage = typeof FUNNEL_STAGES[number];
export const CONTENT_KINDS = ['roteiro', 'reels_editado', 'reels_avatar', 'carrossel', 'post_tweet', 'video_longo', 'post_linkedin', 'post_linkedin_fundo', 'cheat_sheet', 'capa_youtube'] as const;
export type ContentKind = typeof CONTENT_KINDS[number];

export const MIME_EXT: Record<string, string> = {
  'video/mp4': 'mp4',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'application/pdf': 'pdf',
};

const FILE_EXTS: Record<string, string[]> = {
  'video/mp4': ['mp4'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
  'image/webp': ['webp'],
  'image/gif': ['gif'],
  'application/pdf': ['pdf'],
};

/** O kind que cada arquivo leva em attachments. PDF é documento (o material do lead magnet, por exemplo). */
export const ATTACHMENT_KINDS = ['image', 'video', 'document'] as const;
type AttachmentKind = typeof ATTACHMENT_KINDS[number];
const kindForMime = (mime: string): AttachmentKind =>
  mime === 'video/mp4' ? 'video' : mime === 'application/pdf' ? 'document' : 'image';

const LIMITS = {
  code: 40,
  title: 300,
  platform: 40,
  script: 50_000,
  caption: 5_000,
  url: 2_048,
  label: 200,
  fileName: 200,
  links: 20,
  order: 99,
  dimension: 10_000,
  durationS: 4 * 60 * 60,
};

export class InboxError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
    this.name = 'InboxError';
  }
}

// ─── autenticação ───────────────────────────────────────────────────────────

/** Lê BOT_INBOX_KEYS = {"<chave>":"<nome do bot>"}. Chave curta é recusada. */
export function parseBotKeys(raw: string | undefined | null, name = 'BOT_INBOX_KEYS'): Array<[string, string]> {
  if (!raw) throw new InboxError(`${name} não configurado no servidor`, 500);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new InboxError(`${name} não é um JSON válido`, 500);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new InboxError(`${name} precisa ser um objeto {"chave":"bot"}`, 500);
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (!entries.length) throw new InboxError(`${name} está vazio`, 500);
  for (const [key, bot] of entries) {
    if (key.length < 24) throw new InboxError(`${name} tem chave com menos de 24 caracteres`, 500);
    if (typeof bot !== 'string' || !bot.trim() || bot.length > 60) {
      throw new InboxError(`${name} tem nome de bot inválido`, 500);
    }
  }
  return entries.map(([key, bot]) => [key, (bot as string).trim()]);
}

/**
 * Junta as chaves do BOT_INBOX_KEYS com as de cada BOT_INBOX_KEYS_<bot>. Um
 * segredo por bot deixa ligar um bot novo sem reescrever (nem ler, o Supabase
 * não devolve o valor) as chaves dos outros. Segredo de bot quebrado fica de
 * fora com um aviso no log (só o nome da variável); o BOT_INBOX_KEYS quebrado,
 * ou nenhuma chave em lugar nenhum, continua erro de servidor.
 */
export function botKeysFromEnv(env: Record<string, string | undefined>, warn: (message: string) => void): Array<[string, string]> {
  const perBot: Array<[string, string]> = [];
  for (const name of Object.keys(env).filter((k) => k.startsWith('BOT_INBOX_KEYS_')).sort()) {
    try {
      perBot.push(...parseBotKeys(env[name], name));
    } catch {
      warn(`production-inbox: ${name} inválido; as chaves dele ficaram de fora`);
    }
  }
  const main = env.BOT_INBOX_KEYS || !perBot.length ? parseBotKeys(env.BOT_INBOX_KEYS) : [];
  return [...main, ...perBot];
}

const encoder = new TextEncoder();

/** Compara em tempo que não depende de onde os textos diferem. */
export function constantTimeEqual(a: string, b: string): boolean {
  const x = encoder.encode(a);
  const y = encoder.encode(b);
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** Devolve o nome do bot dono da chave, ou null. Passa por todas as chaves sempre. */
export function botForKey(header: string | null | undefined, keys: Array<[string, string]>): string | null {
  const given = header ?? '';
  let found: string | null = null;
  for (const [key, bot] of keys) {
    if (constantTimeEqual(given, key) && given.length > 0) found = bot;
  }
  return found;
}

// ─── validação ──────────────────────────────────────────────────────────────

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function text(obj: Obj, field: string, max: number, required: boolean): string | undefined {
  const value = obj[field];
  if (value === undefined || value === null) {
    if (required) throw new InboxError(`${field} é obrigatório`);
    return undefined;
  }
  if (typeof value !== 'string') throw new InboxError(`${field} deve ser texto`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new InboxError(`${field} é obrigatório`);
  if (value.length > max) throw new InboxError(`${field} passa de ${max} caracteres`);
  return field === 'script' || field === 'caption' ? value : trimmed;
}

function int(obj: Obj, field: string, min: number, max: number, required: boolean): number | undefined {
  const value = obj[field];
  if (value === undefined || value === null) {
    if (required) throw new InboxError(`${field} é obrigatório`);
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new InboxError(`${field} deve ser um número inteiro entre ${min} e ${max}`);
  }
  return value;
}

export function httpUrl(value: unknown, field: string): string {
  if (typeof value !== 'string' || !value.trim()) throw new InboxError(`${field} é obrigatório`);
  const raw = value.trim();
  if (raw.length > LIMITS.url) throw new InboxError(`${field} passa de ${LIMITS.url} caracteres`);
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new InboxError(`${field} não é uma URL válida`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new InboxError(`${field} precisa começar com http:// ou https://`);
  }
  if (url.username || url.password) throw new InboxError(`${field} não pode ter usuário e senha`);
  return url.toString();
}

function code(obj: Obj): string {
  const value = text(obj, 'code', LIMITS.code, true)!;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(value)) {
    throw new InboxError('code aceita só letras, números, - e _ (ex.: R03)');
  }
  return value;
}

function contentKind(obj: Obj): ContentKind {
  const value = obj.content_kind;
  if (typeof value !== 'string' || !(CONTENT_KINDS as readonly string[]).includes(value)) {
    throw new InboxError(`content_kind deve ser um destes: ${CONTENT_KINDS.join(', ')}`);
  }
  return value as ContentKind;
}

function isoDate(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new InboxError(`${field} deve estar no formato AAAA-MM-DD`);
  }
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new InboxError(`${field} não é uma data válida`);
  }
  return value;
}

function list(obj: Obj, field: string): unknown[] | undefined {
  const value = obj[field];
  if (value === undefined) return undefined;
  if (!Array.isArray(value)) throw new InboxError(`${field} deve ser uma lista`);
  if (value.length > LIMITS.links) throw new InboxError(`${field} aceita no máximo ${LIMITS.links} itens`);
  return value;
}

export type SourceLink = { url: string; label: string | null };
export type Inspiration = {
  url: string; platform: string | null; posted_at: string | null; views: number | null; creator?: string;
  /** Opcionais (post de LinkedIn de referência): nome de quem postou, trecho do post e modelo de copy usado. */
  author?: string; excerpt?: string; model?: string;
};
export const INSPIRATION_TEXT_LIMITS = { author: 120, excerpt: 1000, model: 80 } as const;

// @ do Instagram de quem postou a referência (ex.: nick_saraev), sem o @ e em minúsculas.
const HANDLE = /^@?[A-Za-z0-9._]{1,40}$/;

function sourceLinks(obj: Obj): SourceLink[] | undefined {
  return list(obj, 'source_links')?.map((entry, i) => {
    if (!isObj(entry)) throw new InboxError(`source_links[${i}] deve ser {url, label}`);
    return { url: httpUrl(entry.url, `source_links[${i}].url`), label: text(entry, 'label', LIMITS.label, false) ?? null };
  });
}

function creatorOf(value: unknown, i: number): { creator?: string } {
  if (value === undefined || value === null || value === '') return {};
  if (typeof value !== 'string' || !HANDLE.test(value.trim())) {
    throw new InboxError(`inspiration[${i}].creator deve ser o @ do perfil (ex.: nick_saraev)`);
  }
  return { creator: value.trim().replace(/^@/, '').toLowerCase() };
}

function inspiration(obj: Obj): Inspiration[] | undefined {
  return list(obj, 'inspiration')?.map((entry, i) => {
    if (!isObj(entry)) throw new InboxError(`inspiration[${i}] deve ser {url, platform, posted_at, views}`);
    let postedAt: string | null = null;
    if (entry.posted_at !== undefined && entry.posted_at !== null) {
      if (typeof entry.posted_at !== 'string' || Number.isNaN(Date.parse(entry.posted_at)) || entry.posted_at.length > 40) {
        throw new InboxError(`inspiration[${i}].posted_at deve ser uma data ISO (ex.: 2026-11-30)`);
      }
      postedAt = entry.posted_at;
    }
    return {
      url: httpUrl(entry.url, `inspiration[${i}].url`),
      platform: text(entry, 'platform', LIMITS.platform, false) ?? null,
      posted_at: postedAt,
      views: int(entry, 'views', 0, Number.MAX_SAFE_INTEGER, false) ?? null,
      ...creatorOf(entry.creator, i),
      ...inspirationTexts(entry, i),
    };
  });
}

type InspirationTexts = Partial<Pick<Inspiration, 'author' | 'excerpt' | 'model'>>;

function inspirationTexts(entry: Obj, i: number): InspirationTexts {
  const out: InspirationTexts = {};
  for (const key of Object.keys(INSPIRATION_TEXT_LIMITS) as (keyof typeof INSPIRATION_TEXT_LIMITS)[]) {
    const value = entry[key];
    const max = INSPIRATION_TEXT_LIMITS[key];
    if (value === undefined || value === null || value === '') continue;
    if (typeof value !== 'string' || !value.trim()) throw new InboxError(`inspiration[${i}].${key} deve ser um texto`);
    if (value.trim().length > max) throw new InboxError(`inspiration[${i}].${key} passa de ${max} caracteres`);
    out[key] = value.trim();
  }
  return out;
}

export type ItemKey = { code: string; content_kind: ContentKind };

export type UpsertItem = ItemKey & {
  title: string;
  platform?: string;
  script?: string | null;
  caption?: string | null;
  source_links?: SourceLink[];
  inspiration?: Inspiration[];
  publish_date?: string | null;
  /** Versões do post para o time escolher (2 a 5). [] apaga. Gravadas à parte, depois do item. */
  caption_options?: string[];
  /** Etapa do funil (topo, meio, fundo). null apaga. Gravada à parte, depois do item. */
  funnel_stage?: FunnelStage | null;
  /** Rótulos do post (ângulo, modelo de copy, tipo de pedido). {} apaga. Gravados à parte, depois do item. */
  meta?: ItemMeta;
};

export const META_KEYS = ['angulo', 'modelo', 'pedido'] as const;
export type ItemMeta = Partial<Record<typeof META_KEYS[number], string>>;
export const META_MAX = 80;

/** null ou {} = apagar; senão objeto só com angulo, modelo e pedido, cada um texto de 1 a 80 caracteres. */
function itemMeta(value: unknown): ItemMeta {
  if (value === null) return {};
  if (!isObj(value)) throw new InboxError('meta deve ser um objeto {angulo, modelo, pedido}');
  const out: ItemMeta = {};
  for (const [key, v] of Object.entries(value)) {
    if (!(META_KEYS as readonly string[]).includes(key)) throw new InboxError(`meta só aceita ${META_KEYS.join(', ')} (veio ${key})`);
    if (v === null || v === undefined || v === '') continue;
    if (typeof v !== 'string' || !v.trim()) throw new InboxError(`meta.${key} deve ser um texto`);
    if (v.trim().length > META_MAX) throw new InboxError(`meta.${key} passa de ${META_MAX} caracteres`);
    out[key as typeof META_KEYS[number]] = v.trim();
  }
  return out;
}

export const CAPTION_OPTIONS_MIN = 2;
export const CAPTION_OPTIONS_MAX = 5;

/** null ou [] = apagar; senão de 2 a 5 textos, cada um com até 5.000 caracteres. */
function captionOptions(value: unknown): string[] {
  if (value === null) return [];
  if (!Array.isArray(value)) throw new InboxError('caption_options deve ser uma lista de textos');
  if (!value.length) return [];
  if (value.length < CAPTION_OPTIONS_MIN || value.length > CAPTION_OPTIONS_MAX) {
    throw new InboxError(`caption_options tem de ${CAPTION_OPTIONS_MIN} a ${CAPTION_OPTIONS_MAX} opções`);
  }
  return value.map((option, i) => {
    if (typeof option !== 'string' || !option.trim()) throw new InboxError(`caption_options[${i}] deve ser um texto`);
    if (option.length > LIMITS.caption) throw new InboxError(`caption_options[${i}] passa de ${LIMITS.caption} caracteres`);
    return option.trim();
  });
}

/** Papel do anexo. Sem role = card/mídia do post. 'cover_option' = opção de capa para o Victor escolher. */
export const ATTACHMENT_ROLES = ['cover_option'] as const;
export type AttachmentRole = typeof ATTACHMENT_ROLES[number];

export type FileToAttach = {
  path: string;
  order: number;
  kind: AttachmentKind;
  role?: AttachmentRole;
  width?: number;
  height?: number;
  duration_s?: number;
};

export type FeedScope = { bot: string } | { all: true } | { own: true };

export type InboxRequest =
  | { action: 'upsert_item'; item: UpsertItem }
  | { action: 'feed'; since: string; limit: number; scope: FeedScope }
  | { action: 'requests'; since: string; limit: number }
  | { action: 'list_approved'; limit: number }
  | { action: 'deliver_material'; code: string; notion_url: string; keyword: string | null }
  | { action: 'set_automation'; code: string; automation: AutomationReport }
  | (ItemKey & { action: 'mark_scheduled'; scheduled_at: string })
  | (ItemKey & { action: 'mark_published'; published_url: string })
  | (ItemKey & { action: 'set_progress'; status: ProgressStatus; message: string | null })
  | (ItemKey & { action: 'request_upload'; file_name: string; mime: string; size: number })
  | (ItemKey & { action: 'attach_file'; files: FileToAttach[]; replace: boolean })
  | (ItemKey & { action: 'detach_file'; paths: string[] })
  | (ItemKey & { action: 'add_link'; url: string; provider: 'youtube' | 'drive'; cover_url: string | null; order: number; replace: boolean });

const ACTIONS = [
  'upsert_item', 'request_upload', 'attach_file', 'detach_file', 'add_link',
  'feed', 'list_approved', 'deliver_material', 'set_automation', 'mark_scheduled', 'mark_published', 'requests', 'set_progress',
];

/** Andamento que o bot marca no item (content_item_progress). */
export const PROGRESS_STATUSES = ['recebido', 'em_producao', 'bloqueado'] as const;
export type ProgressStatus = typeof PROGRESS_STATUSES[number];
export const MAX_PROGRESS_MESSAGE = 280;

const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
const HAS_ZONE = /[T ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?(Z|[+-]\d{2}:?\d{2})$/;

/**
 * Data (e hora) ISO. Com `requireZone`, exige hora e fuso (Z ou ±hh:mm), para
 * um horário de agendamento nunca ser lido no fuso errado. Devolve o texto
 * como veio (sem passar por Date), para não perder os microssegundos que o
 * banco devolve no next_since.
 */
export function isoDateTime(value: unknown, field: string, requireZone: boolean): string {
  const ok = typeof value === 'string'
    && value.length <= 40
    && ISO_DATE_TIME.test(value)
    && (!requireZone || HAS_ZONE.test(value))
    && !Number.isNaN(Date.parse(value.replace(' ', 'T')));
  if (!ok) {
    throw new InboxError(
      requireZone
        ? `${field} deve ser data e hora ISO com fuso (ex.: 2026-12-10T12:00:00-03:00)`
        : `${field} deve ser uma data ISO (ex.: 2026-12-01T00:00:00Z)`,
    );
  }
  return value as string;
}

function httpsUrl(value: unknown, field: string): string {
  const url = httpUrl(value, field);
  if (!url.startsWith('https://')) throw new InboxError(`${field} precisa começar com https://`);
  return url;
}

/** null apaga; senão topo, meio ou fundo (sem diferença de maiúscula ou espaço). */
function funnelStage(value: unknown): FunnelStage | null {
  if (value === null) return null;
  const stage = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!(FUNNEL_STAGES as readonly string[]).includes(stage)) throw new InboxError(`funnel_stage deve ser um destes: ${FUNNEL_STAGES.join(', ')} (ou null para apagar)`);
  return stage as FunnelStage;
}

function parseItem(raw: unknown): UpsertItem {
  if (!isObj(raw)) throw new InboxError('item deve ser um objeto');
  const item: UpsertItem = {
    code: code(raw),
    content_kind: contentKind(raw),
    title: text(raw, 'title', LIMITS.title, true)!,
  };
  const platform = text(raw, 'platform', LIMITS.platform, false);
  if (platform) item.platform = platform;
  // null apaga o campo; ausente não mexe.
  for (const field of ['script', 'caption'] as const) {
    if (field in raw) item[field] = raw[field] === null ? null : text(raw, field, LIMITS[field], false) ?? null;
  }
  if ('publish_date' in raw) item.publish_date = raw.publish_date === null ? null : isoDate(raw.publish_date, 'publish_date');
  const links = sourceLinks(raw);
  if (links) item.source_links = links;
  const insp = inspiration(raw);
  if (insp) item.inspiration = insp;
  if ('caption_options' in raw) {
    item.caption_options = captionOptions(raw.caption_options);
    // Sem legenda no envio, a primeira opção é o post até o time escolher outra.
    if (item.caption_options.length && !('caption' in raw)) item.caption = item.caption_options[0];
  }
  if ('funnel_stage' in raw) item.funnel_stage = funnelStage(raw.funnel_stage);
  if ('meta' in raw) item.meta = itemMeta(raw.meta);
  return item;
}

function parseFile(raw: unknown, label: string): FileToAttach {
  if (!isObj(raw)) throw new InboxError(`${label} deve ser um objeto`);
  if (typeof raw.path !== 'string' || !raw.path.trim()) throw new InboxError(`${label}.path é obrigatório`);
  if (!(ATTACHMENT_KINDS as readonly unknown[]).includes(raw.kind)) {
    throw new InboxError(`${label}.kind deve ser um destes: ${ATTACHMENT_KINDS.join(', ')}`);
  }
  const file: FileToAttach = {
    path: raw.path.trim(),
    order: int(raw, 'order', 0, LIMITS.order, true)!,
    kind: raw.kind as AttachmentKind,
  };
  if (raw.role !== undefined && raw.role !== null) {
    if (!(ATTACHMENT_ROLES as readonly unknown[]).includes(raw.role)) {
      throw new InboxError(`${label}.role deve ser um destes: ${ATTACHMENT_ROLES.join(', ')} (ou ausente, para card)`);
    }
    if (raw.kind !== 'image') throw new InboxError(`${label}: opção de capa precisa ser imagem (kind 'image')`);
    file.role = raw.role as AttachmentRole;
  }
  const width = int(raw, 'width', 1, LIMITS.dimension, false);
  const height = int(raw, 'height', 1, LIMITS.dimension, false);
  if (width !== undefined) file.width = width;
  if (height !== undefined) file.height = height;
  if (raw.duration_s !== undefined && raw.duration_s !== null) {
    if (typeof raw.duration_s !== 'number' || !(raw.duration_s > 0) || raw.duration_s > LIMITS.durationS) {
      throw new InboxError(`${label}.duration_s deve ser um número de segundos entre 0 e ${LIMITS.durationS}`);
    }
    file.duration_s = raw.duration_s;
  }
  return file;
}

function replaceFlag(body: Obj): boolean {
  if (body.replace === undefined || body.replace === null) return false;
  if (typeof body.replace !== 'boolean') throw new InboxError('replace deve ser true ou false');
  return body.replace;
}

export function parseInboxRequest(body: unknown): InboxRequest {
  if (!isObj(body)) throw new InboxError('O corpo precisa ser um objeto JSON');
  const action = body.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action)) {
    throw new InboxError(`Ação desconhecida. Use uma destas: ${[...ACTIONS, LESSONS_ACTION, ...IDEA_ACTIONS, ...YOUTUBE_ACTIONS, ...LIFESTYLE_ACTIONS].join(', ')}`);
  }

  if (action === 'upsert_item') return { action, item: parseItem(body.item) };

  if (action === 'feed') {
    const since = isoDateTime(body.since, 'since', false);
    const limit = int(body, 'limit', 1, FEED_MAX_LIMIT, false) ?? FEED_DEFAULT_LIMIT;
    if (body.all !== undefined && body.all !== null && typeof body.all !== 'boolean') {
      throw new InboxError('all deve ser true ou false');
    }
    const bot = text(body, 'bot', 60, false);
    if (bot && body.all === true) throw new InboxError('Use bot ou all, não os dois');
    const scope: FeedScope = bot ? { bot } : body.all === true ? { all: true } : { own: true };
    return { action, since, limit, scope };
  }

  // Pedidos do Victor para o bot da chave: sempre só os dele (sem bot/all).
  if (action === 'requests') {
    const since = isoDateTime(body.since, 'since', false);
    const limit = int(body, 'limit', 1, FEED_MAX_LIMIT, false) ?? FEED_DEFAULT_LIMIT;
    return { action, since, limit };
  }

  if (action === 'list_approved') {
    return { action, limit: int(body, 'limit', 1, APPROVED_MAX_LIMIT, false) ?? APPROVED_DEFAULT_LIMIT };
  }

  if (action === 'deliver_material') {
    return {
      action, code: code(body), notion_url: httpsUrl(body.notion_url, 'notion_url'),
      keyword: text(body, 'keyword', MAX_KEYWORD, false) || null,
    };
  }

  if (action === 'set_automation') {
    const scope = body.scope;
    if (scope !== 'post' && scope !== 'qualquer_post') throw new InboxError('scope deve ser "post" (regra limitada ao post) ou "qualquer_post"');
    const status = body.status;
    if (status !== 'rascunho' && status !== 'ligado' && status !== 'desligado') {
      throw new InboxError('status deve ser rascunho, ligado ou desligado (como a regra está no Gaio)');
    }
    return {
      action, code: code(body),
      automation: {
        tool: text(body, 'tool', 40, false) || 'Gaio',
        workflow_id: text(body, 'workflow_id', 120, false) || null,
        keyword: text(body, 'keyword', MAX_KEYWORD, true)!,
        dm_text: text(body, 'dm_text', 1000, true)!,
        button_label: text(body, 'button_label', 40, false) || null,
        button_url: httpsUrl(body.button_url, 'button_url'),
        comment_reply: text(body, 'comment_reply', 500, false) || null,
        scope, status,
      },
    };
  }

  const key: ItemKey = { code: code(body), content_kind: contentKind(body) };

  if (action === 'request_upload') {
    const fileName = text(body, 'file_name', LIMITS.fileName, true)!;
    const mime = body.mime;
    if (typeof mime !== 'string' || !MIME_EXT[mime]) {
      throw new InboxError(`mime não aceito. Use um destes: ${Object.keys(MIME_EXT).join(', ')}`);
    }
    const ext = fileName.toLowerCase().split('.').pop() ?? '';
    if (!FILE_EXTS[mime].includes(ext)) {
      throw new InboxError(`file_name precisa terminar em .${FILE_EXTS[mime].join(' ou .')} para ${mime}`);
    }
    const size = body.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size <= 0) {
      throw new InboxError('size deve ser o tamanho do arquivo em bytes');
    }
    if (size > MAX_UPLOAD_BYTES) {
      throw new InboxError('Arquivo maior que 50 MB. Vídeo longo vai por link (add_link) com YouTube ou Drive');
    }
    return { action, ...key, file_name: fileName, mime, size };
  }

  if (action === 'attach_file') {
    let files: FileToAttach[];
    if (body.files !== undefined) {
      if (!Array.isArray(body.files) || !body.files.length) throw new InboxError('files deve ser uma lista com pelo menos 1 arquivo');
      if (body.files.length > MAX_FILES_PER_ATTACH) {
        throw new InboxError(`files aceita no máximo ${MAX_FILES_PER_ATTACH} arquivos por chamada`);
      }
      files = body.files.map((f, i) => parseFile(f, `files[${i}]`));
    } else {
      files = [parseFile(body, 'arquivo')];
    }
    if (new Set(files.map((f) => f.path)).size !== files.length) throw new InboxError('O mesmo path aparece duas vezes');
    return { action, ...key, files, replace: replaceFlag(body) };
  }

  if (action === 'detach_file') {
    // Um path (path) ou vários (paths). Tira só da lista do item; o arquivo
    // fica no bucket até a limpeza.
    const raw = body.paths !== undefined ? body.paths : body.path !== undefined ? [body.path] : undefined;
    if (!Array.isArray(raw) || !raw.length || raw.some((p) => typeof p !== 'string' || !p.trim())) {
      throw new InboxError('Mande path (texto) ou paths (lista com pelo menos 1 path)');
    }
    const paths = raw.map((p) => (p as string).trim());
    if (new Set(paths).size !== paths.length) throw new InboxError('O mesmo path aparece duas vezes');
    return { action, ...key, paths };
  }

  if (action === 'mark_scheduled') {
    return { action, ...key, scheduled_at: isoDateTime(body.scheduled_at, 'scheduled_at', true) };
  }

  if (action === 'mark_published') {
    return { action, ...key, published_url: httpsUrl(body.published_url, 'published_url') };
  }

  if (action === 'set_progress') {
    const status = body.status;
    if (typeof status !== 'string' || !(PROGRESS_STATUSES as readonly string[]).includes(status)) {
      throw new InboxError(`status deve ser um destes: ${PROGRESS_STATUSES.join(', ')}`);
    }
    const message = text(body, 'message', MAX_PROGRESS_MESSAGE, false) || null;
    if (status === 'bloqueado' && !message) throw new InboxError('bloqueado precisa de message com o motivo (o Victor vê)');
    return { action, ...key, status: status as ProgressStatus, message };
  }

  // add_link
  const url = httpUrl(body.url, 'url');
  const provider = videoLinkProvider(url);
  const cover = body.cover_url === undefined || body.cover_url === null ? null : httpUrl(body.cover_url, 'cover_url');
  return {
    action: 'add_link', ...key, url, provider, cover_url: cover,
    order: int(body, 'order', 0, LIMITS.order, true)!,
    replace: replaceFlag(body),
  };
}

/** Só YouTube (watch, youtu.be, shorts) e arquivo do Google Drive. */
export function videoLinkProvider(raw: string): 'youtube' | 'drive' {
  const url = new URL(raw);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new InboxError('url precisa ser http(s)');
  const host = url.hostname.toLowerCase();
  const id = /^[A-Za-z0-9_-]{6,}$/;
  if (host === 'youtu.be') {
    if (id.test(url.pathname.slice(1))) return 'youtube';
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
    if (url.pathname === '/watch' && id.test(url.searchParams.get('v') ?? '')) return 'youtube';
    const shorts = url.pathname.match(/^\/shorts\/([^/]+)\/?$/);
    if (shorts && id.test(shorts[1])) return 'youtube';
  } else if (host === 'drive.google.com') {
    if (/^\/file\/d\/[A-Za-z0-9_-]{10,}(\/(view|preview))?\/?$/.test(url.pathname)) return 'drive';
  }
  throw new InboxError(
    'Link não aceito. Use YouTube (youtube.com/watch?v=..., youtu.be/..., youtube.com/shorts/...) ou Google Drive (drive.google.com/file/d/...)',
  );
}

// ─── caminhos no bucket ─────────────────────────────────────────────────────

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

export function uploadPath(itemId: string, version: number, uuid: string, mime: string): string {
  return `items/${itemId}/v${version}/${uuid}.${MIME_EXT[mime]}`;
}

/** O path tem que ser exatamente um que request_upload gera para este item. */
export function pathBelongsToItem(path: string, itemId: string): boolean {
  const match = new RegExp(`^items/(${UUID})/v[1-9][0-9]{0,5}/${UUID}\\.(${Object.values(MIME_EXT).join('|')})$`).exec(path);
  return !!match && match[1] === itemId.toLowerCase();
}

export function mimeForPath(path: string): string {
  const ext = path.split('.').pop();
  return Object.entries(MIME_EXT).find(([, e]) => e === ext)![0];
}

// ─── execução ───────────────────────────────────────────────────────────────

export type InboxItem = {
  id: string;
  code: string;
  content_kind: string;
  origin_bot: string | null;
  version: number;
  status: string;
  updated_at?: string;
  title?: string;
  parent_id?: string | null;
  attachments?: unknown[];
  /** Quem do time escreveu o texto da versão atual (null = o bot). */
  edited_by?: string | null;
  script?: string | null;
  caption?: string | null;
};

/** Textos (script, caption) das versões anteriores de um item, do content_item_versions. */
export type PastText = { script?: string | null; caption?: string | null };

const VICTOR_TEXT_FIELDS = ['script', 'caption'] as const;

/**
 * A copy (ou o roteiro) que o Victor escreveu não volta para uma versão antiga.
 * Caso do T09 (14/12/2026): ele reescreveu a copy e pediu só o GIF; o bot mandou
 * a versão nova com a copy antiga dele. Se a versão atual foi escrita pelo time
 * (edited_by) e o bot manda um texto igual ao de uma versão anterior, fica o
 * texto atual. Texto novo de verdade passa: o ajuste pode ter pedido isso.
 */
/**
 * Opções de copy de um item que já existia: a copy mais nova é a opção 1 e é a
 * que fica no post (Felipe, 18/12/2026). "Nova" = nunca foi a copy do post
 * (nem agora, nem numa versão antiga). Se o bot mandou uma copy nova entre as
 * opções, ela vai primeiro; senão, a primeira nova. Sem nenhuma nova, nada muda.
 */
export function newestCopyFirst(options: string[], current: string | null, past: PastText[], sent: string | null) {
  const norm = (t: string | null | undefined) => (t ?? '').trim();
  const old = new Set([norm(current), ...past.map((p) => norm(p.caption))].filter(Boolean));
  const fresh = options.filter((o) => !old.has(norm(o)));
  if (!fresh.length) return { options, caption: null };
  const lead = sent && fresh.some((o) => norm(o) === norm(sent)) ? fresh.find((o) => norm(o) === norm(sent))! : fresh[0];
  const ordered = [lead, ...fresh.filter((o) => o !== lead), ...options.filter((o) => old.has(norm(o)))];
  const sentOutside = !!sent && !old.has(norm(sent)) && !options.some((o) => norm(o) === norm(sent));
  return { options: ordered, caption: sentOutside ? null : lead };
}

export function keepVictorText(before: InboxItem, item: Record<string, unknown>, past: PastText[]) {
  const kept: string[] = [];
  const out = { ...item };
  for (const field of VICTOR_TEXT_FIELDS) {
    const sent = item[field];
    const current = before[field] ?? null;
    if (typeof sent !== 'string' || sent === current) continue;
    if (past.some((p) => (p[field] ?? null) === sent)) {
      out[field] = current;
      kept.push(field);
    }
  }
  return { item: out, kept };
}

export type StoredObject = { size: number; mime: string | null };

/** Uma linha de v_content_review_feed. */
/** Ajustes de edição (content_edit_notes) mandados juntos numa decisão. */
export type SentNoteRow = { review_id: string; at_seconds: number | null; comment: string; author: string; image_path: string | null };
export type EditNoteForBot = { at_seconds: number | null; at: string | null; comment: string; author: string; image_url: string | null };
/** 65 -> "1:05" (minuto do vídeo). */
export const noteTime = (seconds: number | null | undefined) =>
  seconds === null || seconds === undefined ? null : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
export function notesForBot(n: { at_seconds: number | null; comment: string; author: string; image_path: string | null }, signed: Record<string, string>): EditNoteForBot {
  return { at_seconds: n.at_seconds, at: noteTime(n.at_seconds), comment: n.comment, author: n.author, image_url: n.image_path ? signed[n.image_path] ?? null : null };
}

/** Material do Reels: o Instagram Magnet entrega, o Social Media agenda com ele. */
export const MATERIAL_BOT = 'Instagram Magnet';
/** Quem agenda e monta a resposta automática ("comenta PALAVRA") no Gaio. */
export const AUTOMATION_BOT = 'Social Media';
/** Como a regra "comenta PALAVRA" ficou no Gaio, nas palavras do Social Media. */
export type AutomationReport = {
  tool: string; workflow_id: string | null; keyword: string; dm_text: string; button_label: string | null;
  button_url: string; comment_reply: string | null; scope: 'post' | 'qualquer_post'; status: 'rascunho' | 'ligado' | 'desligado';
};
const MAX_KEYWORD = 60;
export type DeliveredMaterial = {
  item_id: string; code: string; title: string; version: number; status: string; publish_date: string | null;
  cover_path: string | null; notion_url: string; keyword: string | null; delivered_at: string;
};
export type MaterialLink = { item_id: string; notion_url: string; keyword: string | null };
/** Aviso ao Social Media: vídeo aprovado com material pronto (mesmo evento da aprovação de post). */
export type MaterialReadyPayload = {
  type: 'aprovado_para_agendar'; event: 'aprovado_para_agendar'; timestamp: string; item_id: string; code: string;
  content_kind: 'reels_editado'; title: string; version: number; publish_date: string | null; cover_path: string | null;
  notion_url: string; keyword: string | null;
};

export type FeedRow = {
  review_id: string;
  created_at: string;
  decision: 'approve' | 'adjust' | 'reject';
  comment: string | null;
  reviewer: string;
  version: number;
  item_id: string;
  code: string | null;
  content_kind: string | null;
  origin_bot: string | null;
  title: string;
  status: string;
  /** Capa escolhida nesta decisão (path no bucket), ou null. */
  cover_path?: string | null;
};

/** Uma linha de v_content_request_feed (pedido do Victor + roteiro atual). */
export type RequestFeedRow = {
  request_id: string;
  created_at: string;
  target_kind: string;
  target_bot: string;
  comment: string | null;
  requested_by: string;
  source_item_id: string;
  code: string;
  title: string;
  script: string | null;
  caption: string | null;
  source_links: unknown[] | null;
  inspiration: unknown[] | null;
  version: number;
  status: string;
  delivered: boolean;
  /** Pedido de Reels editado: o vídeo que o Victor gravou e subiu no hub. */
  recording_path?: string | null;
  /** Vídeo acima do limite do Storage: link do arquivo no Drive (…/file/d/<id>/view). */
  recording_url?: string | null;
};

export type ApprovedItem = {
  id: string;
  code: string;
  content_kind: string;
  origin_bot: string | null;
  title: string;
  platform: string | null;
  caption: string | null;
  publish_date: string | null;
  /** Hora do post (HH:MM, Brasília) escolhida no hub; null = o bot usa 11h. */
  publish_time?: string | null;
  version: number;
  attachments: unknown[];
  cover_path?: string | null;
};

export type ProgressRow = {
  id: string;
  item_id: string;
  version: number;
  bot: string;
  status: ProgressStatus;
  message: string | null;
  created_at: string;
};

export type MarkedItem = InboxItem & { scheduled_at: string | null; published_url: string | null };

export type InboxDeps = {
  keys: Array<[string, string]>;
  findItem(code: string, kind: string): Promise<InboxItem | null>;
  /** Textos das versões anteriores do item (para a trava da copy do Victor). */
  pastTexts?(itemId: string): Promise<PastText[]>;
  /** Chama public.inbox_upsert_item. Erro do banco sobe com `code` do Postgres. */
  upsertItem(bot: string, item: Record<string, unknown>): Promise<InboxItem>;
  createSignedUploadUrl(path: string): Promise<{ signedUrl: string; token: string }>;
  statObject(path: string): Promise<StoredObject | null>;
  uuid(): string;
  /** Chama public.inbox_set_caption_options: troca as opções de post do item do bot. */
  setCaptionOptions(bot: string, code: string, kind: string, options: string[]): Promise<void>;
  /** Chama public.inbox_set_funnel_stage. */
  setFunnelStage(bot: string, code: string, kind: string, stage: FunnelStage | null): Promise<void>;
  /** Chama public.inbox_set_meta: troca os rótulos (ângulo, modelo, pedido) do item do bot. */
  setMeta?(bot: string, code: string, kind: string, meta: ItemMeta): Promise<void>;
  /** v_content_review_feed com created_at > since, em ordem crescente. originBot null = todos. */
  feed(since: string, originBot: string | null, limit: number): Promise<FeedRow[]>;
  /** v_content_request_feed do bot com created_at > since, em ordem crescente. */
  requests(since: string, targetBot: string, limit: number): Promise<RequestFeedRow[]>;
  /** v_idea_request_feed do bot com created_at > since, em ordem crescente (pedidos a partir de ideia). */
  ideaRequests?(since: string, targetBot: string, limit: number): Promise<IdeaFeedRow[]>;
  /** Referências de conteúdo mandadas à mão (v_reference_feed), do bot, depois de `since`. */
  referenceRequests?(since: string, targetBot: string, limit: number): Promise<ReferenceFeedRow[]>;
  /** Ideias do zero do Victor (v_new_idea_feed), do bot, depois de `since`. */
  newIdeaRequests?(since: string, targetBot: string, limit: number): Promise<NewIdeaFeedRow[]>;
  /** Pedidos de mídia da página Mídia (v_media_request_feed), do bot, depois de `since`. */
  mediaRequests?(since: string, targetBot: string, limit: number): Promise<MediaFeedRow[]>;
  /** media_upload e deliver_media (página Mídia). */
  media?: MediaInboxDeps;
  /** Itens com status Aprovado e code, menos roteiro, por data sugerida. */
  listApproved(limit: number): Promise<ApprovedItem[]>;
  /** Links assinados de leitura. Path sem link fica fora do mapa. */
  createSignedUrls(paths: string[], expiresIn: number): Promise<Record<string, string>>;
  /** deliver_material: grava o material do vídeo editado (inbox_deliver_material). */
  deliverMaterial?(bot: string, code: string, notionUrl: string, keyword: string | null): Promise<DeliveredMaterial>;
  /** set_automation: grava a regra do Gaio relatada (inbox_set_automation). */
  setAutomation?(bot: string, code: string, report: AutomationReport): Promise<unknown>;
  /** Acorda o Social Media (rotina de webhook dele). false = não avisou. */
  notifyScheduler?(payload: MaterialReadyPayload): Promise<boolean>;
  /** Material dos vídeos aprovados (list_approved). Sem isso, o filtro de material fica desligado. */
  materials?(itemIds: string[]): Promise<MaterialLink[]>;
  /** Ajustes de edição mandados nestas decisões (com o print). Opcional. */
  editNotes?(reviewIds: string[]): Promise<SentNoteRow[]>;
  /** public.inbox_mark_scheduled / inbox_mark_published. Erro do banco sobe com `code`. */
  markScheduled(bot: string, key: ItemKey, scheduledAt: string): Promise<MarkedItem>;
  markPublished(bot: string, key: ItemKey, publishedUrl: string): Promise<MarkedItem>;
  /** public.inbox_set_progress. Erro do banco sobe com `code`. */
  setProgress(bot: string, key: ItemKey, status: ProgressStatus, message: string | null): Promise<ProgressRow>;
  /** Ideias de post (tabela ideas): upsert_idea e request_idea_upload. */
  ideas?: IdeaDeps;
  /** Ação lessons: o que o Victor gostou e não gostou. */
  lessons?: LessonDeps;
  /** Radar Conteúdo YouTube (youtube_video_ideas). */
  youtube?: YoutubeDeps;
  /** Radar Lifestyle (lifestyle_video_ideas). */
  lifestyle?: LifestyleDeps;
  /** Relógio (testes passam um fixo). */
  now?: () => Date;
};

export type InboxResponse = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): InboxResponse => ({ status, body: { ok: false, error } });

/** Traduz erro do Postgres (errcode da RPC) em status HTTP. */
export function dbErrorToResponse(error: unknown): InboxResponse {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = e.message || 'Erro no banco';
  switch (e.code) {
    case '42501': return fail(403, message);
    case 'P0002': return fail(404, message);
    case '55000': return fail(409, message);
    case '22023': case '22007': case '22008': case '23514': case '22P02': return fail(400, message);
    default: return fail(500, 'Erro interno ao gravar o item');
  }
}

function itemSummary(item: InboxItem, result?: string) {
  return {
    id: item.id,
    code: item.code,
    content_kind: item.content_kind,
    version: item.version,
    status: item.status,
    parent_id: item.parent_id ?? null,
    ...(result ? { result } : {}),
  };
}

type Attachment = Record<string, unknown>;

const isCoverOption = (a: Attachment) => a.role === 'cover_option';

/**
 * Mídia do post como vai ao ar: a capa escolhida (se ainda for uma das opções)
 * vira a primeira, com role 'cover'; depois os cards na ordem. Opções não
 * escolhidas ficam de fora.
 */
export function postMedia(attachments: unknown[], coverPath: string | null | undefined): Attachment[] {
  const all = attachments.filter(isObj) as Attachment[];
  const cards = all.filter((a) => !isCoverOption(a))
    .sort((a, b) => Number(a.order ?? 0) - Number(b.order ?? 0));
  const cover = coverPath ? all.find((a) => isCoverOption(a) && a.path === coverPath) : undefined;
  return cover ? [{ ...cover, role: 'cover' }, ...cards] : cards;
}

/** Mídias na ordem, com link assinado nas do bucket (null se o arquivo já foi apagado). */
function mediaWithUrls(attachments: unknown[], signed: Record<string, string>) {
  return (attachments.filter(isObj) as Attachment[])
    .map((a) => {
      const fromStorage = a.provider === 'storage' && typeof a.path === 'string';
      return {
        kind: a.kind ?? null,
        ...(a.role ? { role: a.role } : {}),
        provider: a.provider ?? null,
        order: a.order ?? null,
        mime: a.mime ?? null,
        width: a.width ?? null,
        height: a.height ?? null,
        ...(a.duration_s !== undefined ? { duration_s: a.duration_s } : {}),
        url: fromStorage ? signed[a.path as string] ?? null : (a.url ?? null),
        cover_url: a.cover_url ?? null,
        ...(fromStorage ? { path: a.path } : {}),
        ...(a.deleted_at ? { deleted_at: a.deleted_at } : {}),
      };
    });
}

function storagePaths(attachments: unknown[]): string[] {
  return (attachments.filter(isObj) as Attachment[])
    .filter((a) => a.provider === 'storage' && typeof a.path === 'string' && !a.deleted_at)
    .map((a) => a.path as string);
}

function markedSummary(item: MarkedItem) {
  return { ...itemSummary(item), scheduled_at: item.scheduled_at ?? null, published_url: item.published_url ?? null };
}

async function ownedItem(deps: InboxDeps, bot: string, key: ItemKey): Promise<InboxItem> {
  const item = await deps.findItem(key.code, key.content_kind);
  if (!item) throw new InboxError(`Item ${key.code} (${key.content_kind}) não existe; crie com upsert_item primeiro`, 404);
  if (item.origin_bot !== bot) {
    throw new InboxError(`Item ${key.code} (${key.content_kind}) pertence a ${item.origin_bot ?? 'um humano'}, não a ${bot}`, 403);
  }
  return item;
}

async function upsert(deps: InboxDeps, bot: string, payload: Record<string, unknown>, before: InboxItem | null): Promise<InboxResponse> {
  let saved: InboxItem;
  try {
    saved = await deps.upsertItem(bot, payload);
  } catch (error) {
    return dbErrorToResponse(error);
  }
  // created: item novo. new_version: o Victor já tinha revisado a versão
  // anterior, então nasceu outra. updated: a versão atual (ainda sem review)
  // foi atualizada no lugar. unchanged: nada mudou.
  const result = !before
    ? 'created'
    : saved.version > before.version
      ? 'new_version'
      : saved.updated_at && before.updated_at && saved.updated_at !== before.updated_at
        ? 'updated'
        : 'unchanged';
  return { status: before ? 200 : 201, body: { ok: true, item: itemSummary(saved, result) } };
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Como o bot vê um pedido a partir de roteiro em `requests`. */
function roteiroRequestForBot(r: RequestFeedRow, signed: Record<string, string>) {
  return {
    request_id: r.request_id,
    created_at: r.created_at,
    target_kind: r.target_kind,
    comment: r.comment,
    requested_by: r.requested_by,
    // true: já existe item com o code do roteiro e este target_kind
    // (o bot pode ter entregue antes); não precisa montar de novo.
    delivered: r.delivered,
    roteiro: {
      code: r.code,
      title: r.title,
      script: r.script,
      caption: r.caption,
      source_links: r.source_links ?? [],
      inspiration: r.inspiration ?? [],
      version: r.version,
      status: r.status,
    },
    // Só no pedido de Reels editado: baixar o vídeo pela url (vale expires_in segundos).
    ...(r.recording_path
      ? { recording: {
        path: r.recording_path,
        url: signed[r.recording_path] ?? null,
        mime: r.recording_path.endsWith('.mov') ? 'video/quicktime' : 'video/mp4',
        expires_in: SIGNED_URL_TTL_SECONDS,
      } }
      : r.recording_url
        ? { recording: { source: 'drive', url: r.recording_url, download_url: driveDownloadUrl(r.recording_url) } }
        : {}),
  };
}

/** Download direto do arquivo público do Drive, sem a página de aviso de vírus dos arquivos grandes. */
function driveDownloadUrl(viewUrl: string): string | null {
  const id = viewUrl.match(/\/file\/d\/([A-Za-z0-9_-]+)/)?.[1];
  return id ? `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` : null;
}

/**
 * O corpo como texto. No Windows, `curl -d '{...}'` manda o JSON em Windows-1252
 * ("ó" vira o byte 0xF3), que não é UTF-8. Lido como UTF-8, cada letra acentuada
 * virava "�" no banco. Texto UTF-8 válido nunca cai na segunda leitura.
 */
export function decodeBody(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export async function handleInbox(
  input: { method: string; botKey: string | null; body: string | Uint8Array },
  deps: InboxDeps,
): Promise<InboxResponse> {
  if (input.method !== 'POST') return fail(405, 'Use POST');

  const bot = botForKey(input.botKey, deps.keys);
  if (!bot) return fail(401, 'Chave do bot ausente ou inválida (cabeçalho x-bot-key)');

  const text = typeof input.body === 'string' ? input.body : decodeBody(input.body);
  if (text.length > MAX_BODY_CHARS) return fail(413, 'Corpo maior que 512 KB');

  let req: InboxRequest;
  try {
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new InboxError('O corpo não é um JSON válido');
    }
    // Ideias de post vão para a tabela ideas (votação do Victor), não para a Sala.
    if (body && typeof body === 'object' && !Array.isArray(body) && isIdeaAction((body as Record<string, unknown>).action)) {
      if (!deps.ideas) return fail(500, 'Entrada de ideias não configurada');
      return await handleIdea(bot, body as Record<string, unknown>, deps.ideas);
    }
    // Ideias de vídeo do YouTube vão para youtube_video_ideas (Radar Conteúdo YouTube).
    if (body && typeof body === 'object' && !Array.isArray(body) && isYoutubeAction((body as Record<string, unknown>).action)) {
      if (!deps.youtube) return fail(500, 'Radar Conteúdo YouTube não configurado');
      return await handleYoutube(bot, body as Record<string, unknown>, deps.youtube);
    }
    // Posts de lifestyle que viralizaram vão para lifestyle_video_ideas (Radar Lifestyle).
    if (body && typeof body === 'object' && !Array.isArray(body) && isLifestyleAction((body as Record<string, unknown>).action)) {
      if (!deps.lifestyle) return fail(500, 'Radar Lifestyle não configurado');
      return await handleLifestyle(bot, body as Record<string, unknown>, deps.lifestyle);
    }
    // Pedido de mídia da página Mídia: o bot sobe e entrega no pedido, não no item.
    if (body && typeof body === 'object' && !Array.isArray(body) && isMediaInboxAction((body as Record<string, unknown>).action)) {
      if (!deps.media) return fail(500, 'Página Mídia não configurada');
      return await handleMediaInbox(bot, body as Record<string, unknown>, deps.media, {
        mimeExt: MIME_EXT, fileExts: FILE_EXTS, maxBytes: MAX_UPLOAD_BYTES, uploadTtl: UPLOAD_URL_TTL_SECONDS,
      });
    }
    if (body && typeof body === 'object' && !Array.isArray(body) && (body as Record<string, unknown>).action === LESSONS_ACTION) {
      if (!deps.lessons) return fail(500, 'Ação lessons não configurada');
      return await handleLessons(bot, body as Record<string, unknown>, deps.lessons, deps.now?.() ?? new Date());
    }
    req = parseInboxRequest(body);
  } catch (error) {
    if (error instanceof InboxError) return fail(error.status, error.message);
    throw error;
  }

  try {
    switch (req.action) {
      case 'upsert_item': {
        const { caption_options: sentOptions, meta, funnel_stage: stage, ...item } = req.item;
        if (meta !== undefined && !deps.setMeta) return fail(501, 'meta ainda não está ligado');
        const before = await deps.findItem(item.code, item.content_kind);
        // Refez um item que já existia: a copy nova vira a opção 1 e a copy do post.
        let options = sentOptions;
        if (sentOptions?.length && before && before.origin_bot === bot) {
          const past = deps.pastTexts ? await deps.pastTexts(before.id) : [];
          const sent = typeof (item as Record<string, unknown>).caption === 'string' ? (item as Record<string, unknown>).caption as string : null;
          const fresh = newestCopyFirst(sentOptions, (before as Record<string, unknown>).caption as string | null ?? null, past, sent);
          options = fresh.options;
          if (fresh.caption) (item as Record<string, unknown>).caption = fresh.caption;
        }
        let payload: Record<string, unknown> = item;
        let kept: string[] = [];
        const sendsText = VICTOR_TEXT_FIELDS.some((f) => typeof (item as Record<string, unknown>)[f] === 'string');
        if (before?.edited_by && sendsText && deps.pastTexts && before.origin_bot === bot) {
          ({ item: payload, kept } = keepVictorText(before, item, await deps.pastTexts(before.id)));
        }
        const saved = await upsert(deps, bot, payload, before);
        if (kept.length && saved.status < 300) {
          const what = kept.map((f) => (f === 'caption' ? 'a copy' : 'o roteiro')).join(' e ');
          saved.body.kept_victor_text = kept;
          saved.body.warning = `Você mandou ${what} de uma versão antiga. Ficou ${what} que o Victor escreveu (a copy que o Victor escreveu não volta atrás). Para mudar o texto, escreva um texto novo a partir do atual.`;
        }
        if ((options === undefined && meta === undefined && stage === undefined) || saved.status >= 300) return saved;
        try {
          if (options !== undefined) await deps.setCaptionOptions(bot, item.code, item.content_kind, options);
          if (meta !== undefined) await deps.setMeta!(bot, item.code, item.content_kind, meta);
          if (stage !== undefined) await deps.setFunnelStage(bot, item.code, item.content_kind, stage);
        } catch (error) {
          return dbErrorToResponse(error);
        }
        return saved;
      }

      case 'request_upload': {
        const item = await ownedItem(deps, bot, req);
        const path = uploadPath(item.id, item.version, deps.uuid(), req.mime);
        const signed = await deps.createSignedUploadUrl(path);
        return {
          status: 200,
          body: {
            ok: true,
            path,
            upload_url: signed.signedUrl,
            token: signed.token,
            method: 'PUT',
            headers: { 'content-type': req.mime },
            expires_in: UPLOAD_URL_TTL_SECONDS,
            item: itemSummary(item),
          },
        };
      }

      case 'attach_file': {
        const item = await ownedItem(deps, bot, req);
        const attachments = [];
        for (const file of req.files) {
          if (!pathBelongsToItem(file.path, item.id)) {
            return fail(403, `path ${file.path} não é deste item; use o path devolvido por request_upload`);
          }
          const mime = mimeForPath(file.path);
          if (file.kind !== kindForMime(mime)) {
            return fail(400, `kind '${file.kind}' não combina com o arquivo ${file.path}`);
          }
          const stored = await deps.statObject(file.path);
          if (!stored) return fail(404, `Arquivo ${file.path} não está no bucket; faça o PUT na upload_url antes`);
          if (stored.size > MAX_UPLOAD_BYTES) return fail(400, `Arquivo ${file.path} passa de 50 MB`);
          if (stored.mime && stored.mime !== mime) {
            return fail(400, `Arquivo ${file.path} foi enviado como ${stored.mime}, mas o path é de ${mime}`);
          }
          attachments.push({
            kind: file.kind,
            provider: 'storage',
            path: file.path,
            mime,
            size: stored.size,
            order: file.order,
            width: file.width ?? null,
            height: file.height ?? null,
            ...(file.duration_s !== undefined ? { duration_s: file.duration_s } : {}),
            ...(file.role ? { role: file.role } : {}),
          });
        }
        const key = { code: req.code, content_kind: req.content_kind };
        if (!req.replace) return await upsert(deps, bot, { ...key, append_attachments: attachments }, item);
        // replace troca só o grupo enviado: mandar os cards não apaga as opções
        // de capa, e mandar as capas não apaga os cards.
        const replacingCovers = attachments.every((a) => a.role === 'cover_option');
        const replacingCards = attachments.every((a) => !a.role);
        if (!replacingCovers && !replacingCards) {
          return fail(400, 'Com replace, mande só cards ou só opções de capa na mesma chamada');
        }
        const kept = ((item.attachments ?? []).filter(isObj) as Attachment[])
          .filter((a) => (replacingCovers ? !isCoverOption(a) : isCoverOption(a)));
        return await upsert(deps, bot, { ...key, attachments: [...kept, ...attachments] }, item);
      }

      case 'detach_file': {
        const item = await ownedItem(deps, bot, req);
        const current = (item.attachments ?? []).filter(isObj) as Attachment[];
        const has = (a: Attachment, p: string) => a.path === p || a.url === p;
        const missing = req.paths.filter((p) => !current.some((a) => has(a, p)));
        if (missing.length) return fail(404, `Não está nos anexos deste item: ${missing.join(', ')}`);
        const left = current.filter((a) => !req.paths.some((p) => has(a, p)));
        return await upsert(deps, bot, { code: req.code, content_kind: req.content_kind, attachments: left }, item);
      }

      case 'feed': {
        const originBot = 'bot' in req.scope ? req.scope.bot : 'all' in req.scope ? null : bot;
        const rows = await deps.feed(req.since, originBot, req.limit);
        // Ajustes de edição: cada um com minuto e print (link assinado agora).
        const adjusts = rows.filter((r) => r.decision === 'adjust').map((r) => r.review_id);
        const notes = adjusts.length && deps.editNotes ? await deps.editNotes(adjusts) : [];
        const images = notes.flatMap((n) => (n.image_path ? [n.image_path] : []));
        const signedNotes = images.length ? await deps.createSignedUrls(images, SIGNED_URL_TTL_SECONDS) : {};
        const items = rows.map((r) => {
          const mine = notes.filter((n) => n.review_id === r.review_id);
          return mine.length ? { ...r, notes: mine.map((n) => notesForBot(n, signedNotes)) } : r;
        });
        return {
          status: 200,
          body: {
            ok: true,
            items,
            next_since: rows.length ? rows[rows.length - 1].created_at : req.since,
            has_more: rows.length === req.limit,
          },
        };
      }

      case 'requests': {
        // Pedidos a partir de roteiro, de ideia (bot Lead Magnet), referências de
        // conteúdo (Showrunner) e ideias do zero do Victor, na ordem de chegada. Cada fonte vem limitada;
        // juntas, cortadas no limite.
        const [rows, ideaRows, refRows, newRows, mediaRows] = await Promise.all([
          deps.requests(req.since, bot, req.limit),
          deps.ideaRequests ? deps.ideaRequests(req.since, bot, req.limit) : Promise.resolve([] as IdeaFeedRow[]),
          deps.referenceRequests ? deps.referenceRequests(req.since, bot, req.limit) : Promise.resolve([] as ReferenceFeedRow[]),
          deps.newIdeaRequests ? deps.newIdeaRequests(req.since, bot, req.limit) : Promise.resolve([] as NewIdeaFeedRow[]),
          deps.mediaRequests ? deps.mediaRequests(req.since, bot, req.limit) : Promise.resolve([] as MediaFeedRow[]),
        ]);
        const videos = [...rows.flatMap((r) => (r.recording_path ? [r.recording_path] : [])), ...mediaPathsForBot(mediaRows)];
        const signed = videos.length ? await deps.createSignedUrls(videos, SIGNED_URL_TTL_SECONDS) : {};
        const merged = [
          ...rows.map((r) => ({ at: r.created_at, id: r.request_id, item: roteiroRequestForBot(r, signed) })),
          ...ideaRows.map((r) => ({ at: r.created_at, id: r.request_id, item: ideaRequestForBot(r) })),
          ...refRows.map((r) => ({ at: r.created_at, id: r.request_id, item: referenceForBot(r) })),
          ...newRows.map((r) => ({ at: r.created_at, id: r.request_id, item: newIdeaForBot(r) })),
          ...mediaRows.map((r) => ({ at: r.created_at, id: r.request_id, item: mediaRequestForBot(r, signed) })),
        ].sort((a, b) => cmp(a.at, b.at) || cmp(a.id, b.id));
        const page = merged.slice(0, req.limit);
        return {
          status: 200,
          body: {
            ok: true,
            items: page.map((p) => p.item),
            next_since: page.length ? page[page.length - 1].at : req.since,
            has_more: merged.length > req.limit || [rows, ideaRows, refRows, newRows, mediaRows].some((r) => r.length === req.limit),
          },
        };
      }

      case 'list_approved': {
        // Roteiro é só texto: aprovado, vira Reels ou carrossel, não post.
        // Reels só sai com o dia escolhido no hub: quem decide o dia é o time, não o bot.
        // Repositórios da Semana também não: o bot dele posta na comunidade, não o Social Media.
        // Nem os bots da Playbook Lab: o Instagram deles não é o do Victor.
        const approved = (await deps.listApproved(req.limit))
          .filter((i) => i.content_kind !== 'roteiro' && i.origin_bot !== REPOS_BOT && !isPlaybookLabBot(i.origin_bot) && (i.content_kind !== 'reels_editado' || i.publish_date));
        // Vídeo do Reels só sai para agendar com o material do Instagram Magnet pronto.
        const mats = deps.materials ? await deps.materials(approved.map((i) => i.id)) : null;
        const matOf = (id: string) => mats?.find((m) => m.item_id === id) ?? null;
        const items = mats ? approved.filter((i) => i.content_kind !== 'reels_editado' || matOf(i.id)) : approved;
        const paths = [...new Set(items.flatMap((i) => storagePaths(postMedia(i.attachments ?? [], i.cover_path))))];
        const signed = paths.length ? await deps.createSignedUrls(paths, SIGNED_URL_TTL_SECONDS) : {};
        return {
          status: 200,
          body: {
            ok: true,
            expires_in: SIGNED_URL_TTL_SECONDS,
            items: items.map((i) => ({
              id: i.id,
              code: i.code,
              content_kind: i.content_kind,
              origin_bot: i.origin_bot,
              version: i.version,
              title: i.title,
              platform: i.platform,
              caption: i.caption,
              publish_date: i.publish_date,
              publish_time: i.publish_time ?? null,
              cover_path: postMedia(i.attachments ?? [], i.cover_path)[0]?.role === 'cover' ? i.cover_path : null,
              media: mediaWithUrls(postMedia(i.attachments ?? [], i.cover_path), signed),
              ...(mats ? { material: matOf(i.id) ? { notion_url: matOf(i.id)!.notion_url, keyword: matOf(i.id)!.keyword } : null } : {}),
            })),
          },
        };
      }

      case 'deliver_material': {
        if (bot !== MATERIAL_BOT) return fail(403, `Só o ${MATERIAL_BOT} entrega material`);
        if (!deps.deliverMaterial) return fail(501, 'Material ainda não está ligado');
        let m: DeliveredMaterial;
        try {
          m = await deps.deliverMaterial(bot, req.code, req.notion_url, req.keyword);
        } catch (error) {
          return dbErrorToResponse(error);
        }
        // Sem dia escolhido no hub o Social Media não age: quem acorda ele é o set_publish_slot.
        const notified = deps.notifyScheduler && m.publish_date
          ? await deps.notifyScheduler({
            type: 'aprovado_para_agendar', event: 'aprovado_para_agendar', timestamp: new Date().toISOString(),
            item_id: m.item_id, code: m.code, content_kind: 'reels_editado', title: m.title, version: m.version,
            publish_date: m.publish_date, cover_path: m.cover_path, notion_url: m.notion_url, keyword: m.keyword,
          })
          : false;
        console.log(`production-inbox: ${bot} entregou o material de ${m.code}`);
        return { status: 200, body: { ok: true, notified, material: { code: m.code, notion_url: m.notion_url, keyword: m.keyword, delivered_at: m.delivered_at } } };
      }

      case 'set_automation': {
        if (bot !== AUTOMATION_BOT) return fail(403, `Só o ${AUTOMATION_BOT} relata a regra do Gaio`);
        if (!deps.setAutomation) return fail(501, 'Resposta automática ainda não está ligada');
        try {
          await deps.setAutomation(bot, req.code, req.automation);
        } catch (error) {
          return dbErrorToResponse(error);
        }
        console.log(`production-inbox: ${bot} relatou a regra ${req.automation.keyword} de ${req.code} (${req.automation.status})`);
        return { status: 200, body: { ok: true, automation: { code: req.code, keyword: req.automation.keyword.toUpperCase(), status: req.automation.status, scope: req.automation.scope } } };
      }

      case 'mark_scheduled':
      case 'mark_published': {
        const itemKey = { code: req.code, content_kind: req.content_kind };
        let marked: MarkedItem;
        try {
          marked = req.action === 'mark_scheduled'
            ? await deps.markScheduled(bot, itemKey, req.scheduled_at)
            : await deps.markPublished(bot, itemKey, req.published_url);
        } catch (error) {
          return dbErrorToResponse(error);
        }
        // Quem marcou também fica no banco (status_changed_by).
        console.log(`production-inbox: ${bot} ${req.action} ${req.code} (${req.content_kind}) → ${marked.status}`);
        return { status: 200, body: { ok: true, item: markedSummary(marked) } };
      }

      case 'set_progress': {
        let row: ProgressRow;
        try {
          row = await deps.setProgress(bot, { code: req.code, content_kind: req.content_kind }, req.status, req.message);
        } catch (error) {
          return dbErrorToResponse(error);
        }
        return {
          status: 201,
          body: {
            ok: true,
            progress: {
              code: req.code,
              content_kind: req.content_kind,
              version: row.version,
              bot: row.bot,
              status: row.status,
              message: row.message,
              created_at: row.created_at,
            },
          },
        };
      }

      case 'add_link': {
        const item = await ownedItem(deps, bot, req);
        const link = { kind: 'link', provider: req.provider, url: req.url, cover_url: req.cover_url, order: req.order };
        const key = { code: req.code, content_kind: req.content_kind };
        if (!req.replace) return await upsert(deps, bot, { ...key, append_attachments: [link] }, item);
        // replace troca a mídia, mas mantém as opções de capa.
        const covers = ((item.attachments ?? []).filter(isObj) as Attachment[]).filter(isCoverOption);
        return await upsert(deps, bot, { ...key, attachments: [...covers, link] }, item);
      }
    }
  } catch (error) {
    if (error instanceof InboxError) return fail(error.status, error.message);
    throw error;
  }
}
