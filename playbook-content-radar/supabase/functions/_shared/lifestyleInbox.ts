// Radar Lifestyle: o bot Radar Lifestyle manda posts de lifestyle que viralizaram
// (LinkedIn, Instagram, TikTok, YouTube, X) como ideia de vídeo para o Victor, e lê
// os votos dele. Entra pela production-inbox (mesma chave x-bot-key) e grava na
// tabela lifestyle_video_ideas. Lógica pura: o index.ts injeta o banco em `LifestyleDeps`.
// Documentação para o bot: docs/production-inbox.md, "Radar Lifestyle".
import { youtubeVideoKey } from './youtubeInbox.ts';

export const LIFESTYLE_ACTIONS = ['upsert_lifestyle_idea', 'lifestyle_votes'] as const;
export type LifestyleAction = (typeof LIFESTYLE_ACTIONS)[number];

export const PLATFORMS = ['linkedin', 'instagram', 'tiktok', 'youtube', 'x'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const FORMATS = ['reel', 'video', 'carrossel', 'texto', 'foto'] as const;

const LIMITS = { title: 300, short: 200, text: 5_000, url: 2_048 };
const MAX_COUNT = 100_000_000_000;
const COUNTS = ['views', 'likes', 'comments', 'shares'] as const;

type Obj = Record<string, unknown>;

export type LifestyleIdea = {
  platform: Platform;
  post_key: string;
  post_url: string;
  title: string;
  author_name?: string;
  author_url?: string;
  format?: (typeof FORMATS)[number];
  hook?: string;
  views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  why_it_worked?: string;
  proposed_angle?: string;
  thumbnail_url?: string;
  published_at?: string;
};

export type LifestyleVoteRow = {
  id: string;
  platform: Platform;
  post_url: string;
  title: string;
  author_name: string | null;
  format: string | null;
  proposed_angle: string | null;
  vote: 'gostei' | 'nao_gostei' | null;
  vote_comment: string | null;
  voted_by: string | null;
  voted_at: string;
};

export type LifestyleDeps = {
  upsert(bot: string, idea: LifestyleIdea): Promise<{ id: string; result: 'created' | 'updated'; filled?: string[] }>;
  votes(since: string, limit: number): Promise<LifestyleVoteRow[]>;
  /** Copia a miniatura para o storage do hub (link de CDN de rede social expira) e devolve o link público. */
  storeThumb?(postKey: string, url: string): Promise<string>;
};

export type LifestyleResponse = { status: number; body: Record<string, unknown> };

class LifestyleError extends Error {}

const fail = (status: number, error: string): LifestyleResponse => ({ status, body: { ok: false, error } });

export function isLifestyleAction(action: unknown): action is LifestyleAction {
  return typeof action === 'string' && (LIFESTYLE_ACTIONS as readonly string[]).includes(action);
}

const hostIs = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

/**
 * Rede e chave do post a partir do link, para o mesmo post não duplicar mesmo
 * vindo em outro formato (reel/p, /posts/…-activity-…/feed/update/urn:li:activity:…).
 * Link curto (lnkd.in, vm.tiktok) e perfil não servem: o bot manda o link final do post.
 */
export function lifestylePostKey(raw: unknown): { platform: Platform; key: string; url: string } | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  const path = url.pathname;
  if (hostIs(host, 'instagram.com')) {
    const m = path.match(/\/(?:p|reels?|tv)\/([A-Za-z0-9_-]{5,40})/);
    return m ? { platform: 'instagram', key: `instagram:${m[1]}`, url: `https://www.instagram.com/p/${m[1]}/` } : null;
  }
  if (hostIs(host, 'linkedin.com')) {
    const m = `${path}`.match(/(?:activity|ugcPost|share)[-:](\d{15,25})/);
    return m ? { platform: 'linkedin', key: `linkedin:${m[1]}`, url: `https://${host}${path}` } : null;
  }
  if (hostIs(host, 'tiktok.com')) {
    const m = path.match(/\/video\/(\d{8,25})/);
    return m ? { platform: 'tiktok', key: `tiktok:${m[1]}`, url: `https://www.tiktok.com${path}` } : null;
  }
  if (hostIs(host, 'x.com') || hostIs(host, 'twitter.com')) {
    const m = path.match(/\/status\/(\d{5,25})/);
    return m ? { platform: 'x', key: `x:${m[1]}`, url: `https://x.com${path}` } : null;
  }
  const yt = youtubeVideoKey(raw);
  return yt ? { platform: 'youtube', key: `youtube:${yt}`, url: `https://www.youtube.com/watch?v=${yt}` } : null;
}

function text(obj: Obj, field: string, max: number, required = false): string | undefined {
  const value = obj[field];
  if (value === undefined || value === null) {
    if (required) throw new LifestyleError(`${field} é obrigatório`);
    return undefined;
  }
  if (typeof value !== 'string') throw new LifestyleError(`${field} deve ser texto`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new LifestyleError(`${field} é obrigatório`);
  if (trimmed.length > max) throw new LifestyleError(`${field} passa de ${max} caracteres`);
  return trimmed || undefined;
}

function count(obj: Obj, field: string): number | undefined {
  const value = obj[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_COUNT) {
    throw new LifestyleError(`${field} deve ser um inteiro ≥ 0`);
  }
  return value;
}

function httpsUrl(obj: Obj, field: string): string | undefined {
  const value = text(obj, field, LIMITS.url);
  if (value === undefined) return undefined;
  try {
    if (new URL(value).protocol === 'https:') return value;
  } catch { /* cai no erro abaixo */ }
  throw new LifestyleError(`${field} deve ser um link https`);
}

function isoDate(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  const d = typeof value === 'string' ? new Date(value) : null;
  if (!d || Number.isNaN(d.getTime())) throw new LifestyleError(`${field} deve ser uma data ISO`);
  return d.toISOString();
}

function parseIdea(raw: unknown): LifestyleIdea {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new LifestyleError('idea deve ser um objeto');
  const obj = raw as Obj;
  const post = lifestylePostKey(text(obj, 'post_url', LIMITS.url, true));
  if (!post) {
    throw new LifestyleError('post_url não é um link de post (Instagram /p/ ou /reel/, LinkedIn com activity, TikTok /video/, YouTube, X /status/). Link curto como lnkd.in não serve: mande o link final.');
  }
  const format = text(obj, 'format', LIMITS.short);
  if (format !== undefined && !(FORMATS as readonly string[]).includes(format)) {
    throw new LifestyleError(`format deve ser um destes: ${FORMATS.join(', ')}`);
  }
  const idea: LifestyleIdea = {
    platform: post.platform,
    post_key: post.key,
    post_url: post.url,
    title: text(obj, 'title', LIMITS.title, true)!,
  };
  const optional: Partial<LifestyleIdea> = {
    author_name: text(obj, 'author_name', LIMITS.short),
    author_url: httpsUrl(obj, 'author_url'),
    format: format as LifestyleIdea['format'],
    hook: text(obj, 'hook', LIMITS.text),
    why_it_worked: text(obj, 'why_it_worked', LIMITS.text),
    proposed_angle: text(obj, 'proposed_angle', LIMITS.text),
    thumbnail_url: httpsUrl(obj, 'thumbnail_url'),
    published_at: isoDate(obj.published_at, 'published_at'),
  };
  for (const field of COUNTS) optional[field] = count(obj, field);
  for (const [k, v] of Object.entries(optional)) if (v !== undefined) (idea as Record<string, unknown>)[k] = v;
  return idea;
}

function parseVotesQuery(body: Obj): { since: string; limit: number } {
  const since = isoDate(body.since, 'since') ?? '1970-01-01T00:00:00.000Z';
  let limit = 100;
  if (body.limit !== undefined) {
    if (typeof body.limit !== 'number' || !Number.isInteger(body.limit) || body.limit < 1 || body.limit > 500) {
      throw new LifestyleError('limit deve ser um inteiro de 1 a 500');
    }
    limit = body.limit;
  }
  return { since, limit };
}

export async function handleLifestyle(bot: string, body: Obj, deps: LifestyleDeps): Promise<LifestyleResponse> {
  try {
    if (body.action === 'lifestyle_votes') {
      const { since, limit } = parseVotesQuery(body);
      const rows = await deps.votes(since, limit);
      const summary = { gostei: 0, nao_gostei: 0, so_comentario: 0 };
      for (const r of rows) {
        if (r.vote === 'gostei') summary.gostei += 1;
        else if (r.vote === 'nao_gostei') summary.nao_gostei += 1;
        else summary.so_comentario += 1;
      }
      const next = rows.length ? rows[rows.length - 1].voted_at : null;
      return { status: 200, body: { ok: true, summary, votes: rows, next_since: next, has_more: rows.length === limit } };
    }
    const idea = parseIdea(body.idea);
    if (idea.thumbnail_url && deps.storeThumb) {
      try {
        idea.thumbnail_url = await deps.storeThumb(idea.post_key, idea.thumbnail_url);
      } catch (error) {
        console.warn('lifestyle thumb', idea.post_key, String((error as Error)?.message ?? error).slice(0, 200));
      }
    }
    const saved = await deps.upsert(bot, idea);
    return {
      status: saved.result === 'created' ? 201 : 200,
      body: { ok: true, idea: { id: saved.id, result: saved.result, filled: saved.filled ?? [], platform: idea.platform, post_key: idea.post_key } },
    };
  } catch (error) {
    if (error instanceof LifestyleError) return fail(400, error.message);
    const e = (error ?? {}) as { code?: string; message?: string };
    if (['22023', '22P02', '22007', '22008', '23514'].includes(e.code ?? '')) return fail(400, e.message || 'Ideia inválida');
    throw error;
  }
}
