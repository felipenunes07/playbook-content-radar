// Aprendizados para os bots: o que o Victor (e o Felipe) aprovaram, pediram
// para ajustar, reprovaram e reescreveram na Revisão dos bots, e as ideias que
// o Victor votou (Gostei / Não gostei). Entra pela production-inbox (ação
// lessons, mesma x-bot-key). O bot lê antes de criar e ao refazer um ajuste.
// Só leitura: nada aqui muda dado.

export const LESSONS_ACTION = 'lessons';
export const LESSONS_DEFAULT_DAYS = 90;
export const LESSONS_MAX_DAYS = 365;
export const LESSONS_DEFAULT_LIMIT = 15;
export const LESSONS_MAX_LIMIT = 50;
/** Quantas linhas lê de cada fonte para o resumo (as listas mostram só `limit`). */
export const LESSONS_SCAN = 300;
/** Dono do conteúdo: os votos dele nas ideias contam como gosto. */
export const CONTENT_OWNER = 'Victor';

const MAX_COMMENT = 500;
const MAX_HOOK = 200;
const MAX_TEXT = 1200;
const MAX_SUMMARY = 300;

/** Uma decisão (v_content_review_feed), mais nova primeiro. */
export type LessonDecisionRow = {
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
};

/** Uma versão substituída por alguém do time (v_content_text_rewrites). */
export type RewriteRow = {
  item_id: string;
  version: number;
  editor: string;
  created_at: string;
  code: string | null;
  content_kind: string | null;
  origin_bot: string | null;
  title: string;
  before_script: string | null;
  after_script: string | null;
  before_caption: string | null;
  after_caption: string | null;
};

/** Um voto numa ideia de post, com a ideia. */
export type IdeaVoteRow = {
  vote: 'like' | 'maybe' | 'dislike';
  comment: string | null;
  created_at: string;
  title: string;
  summary: string | null;
  playbook_angle: string | null;
  category: string | null;
};

export type LessonDeps = {
  /** Decisões com created_at > since, mais novas primeiro. originBot null = todos os bots. */
  decisions(since: string, originBot: string | null, limit: number): Promise<LessonDecisionRow[]>;
  /** Texto atual (script, caption) destes itens. */
  itemTexts(ids: string[]): Promise<Array<{ id: string; script: string | null; caption: string | null }>>;
  /** Versões que alguém DO TIME substituiu (edição na revisão), created_at > since, mais novas primeiro. */
  rewrites(since: string, originBot: string | null, limit: number): Promise<RewriteRow[]>;
  /** Votos do `voter` com created_at > since, mais novos primeiro. */
  ideaVotes(voter: string, since: string, limit: number): Promise<IdeaVoteRow[]>;
  /** Gostei / Não gostei da biblioteca da página Mídia, do bot (null = todos), mais novos primeiro. */
  mediaFeedback?(makerBot: string | null, since: string, limit: number): Promise<MediaFeedbackRow[]>;
};

export type MediaFeedbackRow = {
  path: string; maker_bot: string | null; verdict: 'gostei' | 'nao_gostei'; comment: string | null; reviewer: string; updated_at: string;
  code: string | null; content_kind: string | null; title: string | null;
};

type Scope = { bot: string } | { all: true } | { own: true };
type Response = { status: number; body: Record<string, unknown> };

const fail = (error: string): Response => ({ status: 400, body: { ok: false, error } });

const clip = (value: string | null | undefined, max: number): string | null => {
  if (value === null || value === undefined) return null;
  const text = value.trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
};

/** Primeira linha com texto, sem o rótulo "GANCHO (0-3s):" e sem as aspas. */
export function hookOf(script: string | null | undefined, caption: string | null | undefined): string | null {
  const first = [script, caption]
    .map((t) => (t ?? '').split('\n').map((l) => l.trim()).find(Boolean))
    .find(Boolean);
  if (!first) return null;
  const clean = first.replace(/^(gancho|hook)\s*(\([^)]*\))?\s*:\s*/i, '').replace(/^["'“«]+|["'”»]+$/g, '');
  return clip(clean, MAX_HOOK);
}

const changed = (before: string | null, after: string | null) =>
  (before ?? '') === (after ?? '') ? null : { before: clip(before, MAX_TEXT), after: clip(after, MAX_TEXT) };

function parse(body: Record<string, unknown>): { days: number; limit: number; scope: Scope } | string {
  const intIn = (field: string, min: number, max: number, fallback: number): number | string => {
    const v = body[field];
    if (v === undefined || v === null) return fallback;
    return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : `${field} deve ser um número inteiro entre ${min} e ${max}`;
  };
  const days = intIn('days', 1, LESSONS_MAX_DAYS, LESSONS_DEFAULT_DAYS);
  if (typeof days === 'string') return days;
  const limit = intIn('limit', 1, LESSONS_MAX_LIMIT, LESSONS_DEFAULT_LIMIT);
  if (typeof limit === 'string') return limit;
  if (body.all !== undefined && body.all !== null && typeof body.all !== 'boolean') return 'all deve ser true ou false';
  const bot = body.bot;
  if (bot !== undefined && bot !== null && (typeof bot !== 'string' || !bot.trim() || bot.length > 60)) return 'bot deve ser o nome de um bot';
  if (typeof bot === 'string' && body.all === true) return 'Use bot ou all, não os dois';
  const scope: Scope = typeof bot === 'string' ? { bot: bot.trim() } : body.all === true ? { all: true } : { own: true };
  return { days, limit, scope };
}

/**
 * Sem `bot`/`all`: só os itens do próprio bot da chave. `all: true`: todos os
 * bots (o Showrunner, que repassa os ajustes). Os votos nas ideias valem para
 * todos: são o gosto do Victor por assunto.
 */
export async function handleLessons(caller: string, body: Record<string, unknown>, deps: LessonDeps, now: Date): Promise<Response> {
  const req = parse(body);
  if (typeof req === 'string') return fail(req);
  const originBot = 'bot' in req.scope ? req.scope.bot : 'all' in req.scope ? null : caller;
  const since = new Date(now.getTime() - req.days * 86_400_000).toISOString();

  const [decisions, rewrites, votes, mediaFb] = await Promise.all([
    deps.decisions(since, originBot, LESSONS_SCAN),
    deps.rewrites(since, originBot, LESSONS_SCAN),
    deps.ideaVotes(CONTENT_OWNER, since, LESSONS_SCAN),
    deps.mediaFeedback ? deps.mediaFeedback(originBot, since, LESSONS_SCAN) : Promise.resolve([] as MediaFeedbackRow[]),
  ]);

  const approved = decisions.filter((d) => d.decision === 'approve');
  // Um item aprovado de novo (depois de editar) conta uma vez: vale a aprovação mais nova.
  const seen = new Set<string>();
  const liked = approved.filter((d) => !seen.has(d.item_id) && seen.add(d.item_id)).slice(0, req.limit);
  const texts = liked.length ? await deps.itemTexts(liked.map((d) => d.item_id)) : [];
  const textOf = new Map(texts.map((t) => [t.id, t]));
  const adjusted = decisions.filter((d) => d.decision === 'adjust');
  const rejected = decisions.filter((d) => d.decision === 'reject');
  const likedIdeas = votes.filter((v) => v.vote === 'like');
  const dislikedIdeas = votes.filter((v) => v.vote === 'dislike');
  const item = (d: { code: string | null; content_kind: string | null; origin_bot: string | null; title: string }) =>
    ({ code: d.code, content_kind: d.content_kind, origin_bot: d.origin_bot, title: d.title });
  const idea = (v: IdeaVoteRow) => ({
    title: v.title, summary: clip(v.summary, MAX_SUMMARY), angle: v.playbook_angle, category: v.category,
    comment: clip(v.comment, MAX_COMMENT), at: v.created_at,
  });
  const rewriteList = rewrites
    .map((r) => ({ ...item(r), editor: r.editor, at: r.created_at, script: changed(r.before_script, r.after_script), caption: changed(r.before_caption, r.after_caption) }))
    .filter((r) => r.script || r.caption);

  return {
    status: 200,
    body: {
      ok: true,
      scope: originBot ?? 'todos',
      since,
      summary: {
        decisions: decisions.length,
        approved: approved.length,
        approved_first_try: approved.filter((d) => d.version === 1).length,
        adjusted: adjusted.length,
        rejected: rejected.length,
        rewrites: rewriteList.length,
        ideas_liked: likedIdeas.length,
        ideas_disliked: dislikedIdeas.length,
      },
      liked: liked.map((d) => {
        const t = textOf.get(d.item_id);
        return { ...item(d), hook: hookOf(t?.script, t?.caption), approved_version: d.version, reviewer: d.reviewer, at: d.created_at };
      }),
      adjust_comments: adjusted.slice(0, req.limit).map((d) => ({
        ...item(d), version: d.version, comment: clip(d.comment, MAX_COMMENT), reviewer: d.reviewer, at: d.created_at,
      })),
      rejected: rejected.slice(0, req.limit).map((d) => ({ ...item(d), comment: clip(d.comment, MAX_COMMENT), reviewer: d.reviewer, at: d.created_at })),
      rewrites: rewriteList.slice(0, req.limit),
      ideas: { liked: likedIdeas.slice(0, req.limit).map(idea), disliked: dislikedIdeas.slice(0, req.limit).map(idea) },
      ...(deps.mediaFeedback ? {
        media_feedback: mediaFb.slice(0, req.limit).map((f) => ({
          code: f.code, content_kind: f.content_kind, title: f.title, maker_bot: f.maker_bot, path: f.path,
          verdict: f.verdict, comment: clip(f.comment, MAX_COMMENT), reviewer: f.reviewer, at: f.updated_at,
        })),
      } : {}),
    },
  };
}
