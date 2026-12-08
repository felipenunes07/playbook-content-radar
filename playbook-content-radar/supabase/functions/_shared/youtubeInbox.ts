// Radar Conteúdo YouTube: o bot Radar de Conteúdo manda ideias de vídeo e lê os
// votos do Victor. Entra pela production-inbox (mesma chave x-bot-key) e grava na
// tabela youtube_video_ideas. Lógica pura: o index.ts injeta o banco em `YoutubeDeps`.
// Documentação para o bot: docs/production-inbox.md, "Radar Conteúdo YouTube".

export const YOUTUBE_ACTIONS = ['upsert_youtube_idea', 'youtube_votes'] as const;
export type YoutubeAction = (typeof YOUTUBE_ACTIONS)[number];

const LIMITS = { title: 300, short: 200, text: 5_000, url: 2_048 };
const MAX_COUNT = 100_000_000_000;
const MAX_FACTOR = 100_000;
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be', 'www.youtu.be'];

type Obj = Record<string, unknown>;

export type YoutubeIdea = {
  video_key: string;
  video_url: string;
  title: string;
  channel_name?: string;
  channel_url?: string;
  views?: number;
  channel_avg_views?: number;
  outlier_factor?: number;
  proposed_angle?: string;
  why_it_worked?: string;
  thumbnail_url: string;
  published_at?: string;
};

export type YoutubeVoteRow = {
  id: string;
  video_url: string;
  title: string;
  channel_name: string | null;
  views: number | null;
  outlier_factor: number | null;
  proposed_angle: string | null;
  vote: 'gostei' | 'nao_gostei' | null;
  vote_comment: string | null;
  voted_by: string | null;
  voted_at: string;
};

export type YoutubeDeps = {
  upsert(bot: string, idea: YoutubeIdea): Promise<{ id: string; result: 'created' | 'updated'; filled?: string[] }>;
  votes(since: string, limit: number): Promise<YoutubeVoteRow[]>;
};

export type YoutubeResponse = { status: number; body: Record<string, unknown> };

class YoutubeError extends Error {}

const fail = (status: number, error: string): YoutubeResponse => ({ status, body: { ok: false, error } });

export function isYoutubeAction(action: unknown): action is YoutubeAction {
  return typeof action === 'string' && (YOUTUBE_ACTIONS as readonly string[]).includes(action);
}

/** Id do vídeo (11 caracteres) a partir do link: watch?v=, youtu.be/, /shorts/, /live/, /embed/. */
export function youtubeVideoKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.includes(host)) return null;
  const parts = url.pathname.split('/').filter(Boolean);
  let id: string | null | undefined;
  if (host.endsWith('youtu.be')) id = parts[0];
  else if (parts[0] === 'watch') id = url.searchParams.get('v');
  else if (['shorts', 'live', 'embed', 'v'].includes(parts[0])) id = parts[1];
  return id && VIDEO_ID.test(id) ? id : null;
}

function text(obj: Obj, field: string, max: number, required = false): string | undefined {
  const value = obj[field];
  if (value === undefined || value === null) {
    if (required) throw new YoutubeError(`${field} é obrigatório`);
    return undefined;
  }
  if (typeof value !== 'string') throw new YoutubeError(`${field} deve ser texto`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new YoutubeError(`${field} é obrigatório`);
  if (trimmed.length > max) throw new YoutubeError(`${field} passa de ${max} caracteres`);
  return trimmed || undefined;
}

function count(obj: Obj, field: string): number | undefined {
  const value = obj[field];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > MAX_COUNT) {
    throw new YoutubeError(`${field} deve ser um inteiro ≥ 0`);
  }
  return value;
}

function httpsUrl(obj: Obj, field: string): string | undefined {
  const value = text(obj, field, LIMITS.url);
  if (value === undefined) return undefined;
  try {
    if (new URL(value).protocol === 'https:') return value;
  } catch { /* cai no erro abaixo */ }
  throw new YoutubeError(`${field} deve ser um link https`);
}

function parseIdea(raw: unknown): YoutubeIdea {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new YoutubeError('idea deve ser um objeto');
  const obj = raw as Obj;
  const videoUrl = text(obj, 'video_url', LIMITS.url, true)!;
  const key = youtubeVideoKey(videoUrl);
  if (!key) throw new YoutubeError('video_url não é um link de vídeo do YouTube (watch?v=, youtu.be, shorts)');
  const views = count(obj, 'views');
  const avg = count(obj, 'channel_avg_views');
  let factor: number | undefined;
  if (obj.outlier_factor !== undefined && obj.outlier_factor !== null) {
    const f = obj.outlier_factor;
    if (typeof f !== 'number' || !Number.isFinite(f) || f < 0 || f > MAX_FACTOR) {
      throw new YoutubeError('outlier_factor deve ser um número ≥ 0');
    }
    factor = Math.round(f * 100) / 100;
  } else if (views !== undefined && avg) {
    factor = Math.round((views / avg) * 100) / 100;
  }
  let publishedAt: string | undefined;
  if (obj.published_at !== undefined && obj.published_at !== null) {
    const d = typeof obj.published_at === 'string' ? new Date(obj.published_at) : null;
    if (!d || Number.isNaN(d.getTime())) throw new YoutubeError('published_at deve ser uma data ISO');
    publishedAt = d.toISOString();
  }
  const idea: YoutubeIdea = {
    video_key: key,
    video_url: `https://www.youtube.com/watch?v=${key}`,
    title: text(obj, 'title', LIMITS.title, true)!,
    thumbnail_url: httpsUrl(obj, 'thumbnail_url') ?? `https://i.ytimg.com/vi/${key}/hqdefault.jpg`,
  };
  const optional: Partial<YoutubeIdea> = {
    channel_name: text(obj, 'channel_name', LIMITS.short),
    channel_url: httpsUrl(obj, 'channel_url'),
    views,
    channel_avg_views: avg,
    outlier_factor: factor,
    proposed_angle: text(obj, 'proposed_angle', LIMITS.text),
    why_it_worked: text(obj, 'why_it_worked', LIMITS.text),
    published_at: publishedAt,
  };
  for (const [k, v] of Object.entries(optional)) if (v !== undefined) (idea as Record<string, unknown>)[k] = v;
  return idea;
}

function parseVotesQuery(body: Obj): { since: string; limit: number } {
  let since = '1970-01-01T00:00:00.000Z';
  if (body.since !== undefined && body.since !== null) {
    const d = typeof body.since === 'string' ? new Date(body.since) : null;
    if (!d || Number.isNaN(d.getTime())) throw new YoutubeError('since deve ser uma data ISO');
    since = d.toISOString();
  }
  let limit = 100;
  if (body.limit !== undefined) {
    if (typeof body.limit !== 'number' || !Number.isInteger(body.limit) || body.limit < 1 || body.limit > 500) {
      throw new YoutubeError('limit deve ser um inteiro de 1 a 500');
    }
    limit = body.limit;
  }
  return { since, limit };
}

export async function handleYoutube(bot: string, body: Obj, deps: YoutubeDeps): Promise<YoutubeResponse> {
  try {
    if (body.action === 'youtube_votes') {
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
    const saved = await deps.upsert(bot, idea);
    return {
      status: saved.result === 'created' ? 201 : 200,
      body: {
        ok: true,
        idea: { id: saved.id, result: saved.result, filled: saved.filled ?? [], video_key: idea.video_key, outlier_factor: idea.outlier_factor ?? null },
      },
    };
  } catch (error) {
    if (error instanceof YoutubeError) return fail(400, error.message);
    const e = (error ?? {}) as { code?: string; message?: string };
    if (['22023', '22P02', '22007', '22008', '23514'].includes(e.code ?? '')) return fail(400, e.message || 'Ideia inválida');
    throw error;
  }
}
