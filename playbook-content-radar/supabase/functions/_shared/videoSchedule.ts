// Agendar o vídeo longo do Repositórios da Semana pelo hub: a pessoa escolhe dia
// e hora, e na hora marcada o hub manda UM aviso para a rotina do bot, que
// publica na comunidade. As regras (quem pode, uma vez só, desistir) ficam no
// banco: migração 20261218210000_agendar_video_longo.sql.

import { REPOS_BOT } from './productionInbox.ts';

type Obj = Record<string, unknown>;
type Response = { status: number; body: Obj };

export const VIDEO_KIND = 'video_longo';
export const isReposVideo = (item: { origin_bot?: string | null; content_kind?: string | null }) =>
  item.origin_bot === REPOS_BOT && item.content_kind === VIDEO_KIND;

/** O aviso que vai sair. delivery_id se repete em toda tentativa do mesmo agendamento. */
export type VideoNotice = { item_id: string; code: string; scheduled_at: string; delivery_id: string };
export type VideoScheduleRow = {
  scheduled_at: string; created_by: string; attempts: number;
  sent_at: string | null; failed_at: string | null; last_error: string | null;
};
type SavedItem = { status: string; scheduled_at?: string | null };

export interface VideoDeps {
  get(itemId: string): Promise<VideoScheduleRow | null>;
  schedule(itemId: string, by: string, when: string): Promise<SavedItem>;
  cancel(itemId: string, by: string): Promise<SavedItem>;
  claimDue(): Promise<VideoNotice[]>;
  retry(itemId: string, by: string): Promise<VideoNotice>;
  saveNotice(deliveryId: string, ok: boolean, error: string | null, final: boolean): Promise<void>;
}

export type VideoContext = {
  reviewers: readonly string[];
  notify(bot: string, payload: Obj, deliveryId: string): Promise<{ ok: boolean; reason: string | null; transient?: boolean }>;
  /** Já conferido pela production-room: a chave do cron veio certa. */
  cron: boolean;
  onError(error: unknown, fallback: string): Response;
};

const FIELDS = {
  schedule_video: ['id', 'reviewer', 'date', 'time'],
  cancel_video_schedule: ['id', 'reviewer'],
  retry_video_notice: ['id', 'reviewer'],
  fire_video_schedules: ['cron_key'],
} as const;
type VideoAction = keyof typeof FIELDS;
export const isVideoAction = (action: unknown): action is VideoAction => typeof action === 'string' && Object.hasOwn(FIELDS, action);

const fail = (status: number, error: string, code = 'invalid'): Response => ({ status, body: { ok: false, error, code } });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Dia e hora de Brasília (sem horário de verão desde 2019) em ISO, ou null se a data não existe. */
export function brasiliaIso(date: unknown, time: unknown): string | null {
  if (typeof date !== 'string' || typeof time !== 'string') return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return null;
  const day = new Date(`${date}T12:00:00Z`);
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) return null;
  return `${date}T${time}:00-03:00`;
}

/** O mesmo instante, escrito no fuso de Brasília. */
export const inBrasilia = (iso: string) =>
  `${new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 19)}-03:00`;

export function videoEvent(event: 'publicar_agora' | 'ajuste_pedido' | 'reprovado', item: { code: string | null }, extra: Obj): Obj {
  return { type: event, event, timestamp: new Date().toISOString(), code: item.code, content_kind: VIDEO_KIND, ...extra };
}

async function send(notice: VideoNotice, deps: VideoDeps, ctx: VideoContext) {
  const payload = videoEvent('publicar_agora', notice, { scheduled_at: inBrasilia(notice.scheduled_at), comment: null });
  const sent = await ctx.notify(REPOS_BOT, payload, notice.delivery_id);
  await deps.saveNotice(notice.delivery_id, sent.ok, sent.reason, !sent.transient);
  return sent;
}

export async function handleVideo(body: Obj, deps: VideoDeps | undefined, ctx: VideoContext): Promise<Response> {
  const action = body.action as VideoAction;
  if (action === 'fire_video_schedules' && !ctx.cron) return fail(401, 'Chave do cron inválida', 'unauthorized');
  if (!deps) return fail(501, 'Agendar o vídeo pelo hub ainda não está ligado');
  const extra = Object.keys(body).filter((k) => k !== 'action' && !(FIELDS[action] as readonly string[]).includes(k));
  if (extra.length) return fail(400, `Campo não aceito em ${action}: ${extra.join(', ')}`);

  if (action === 'fire_video_schedules') {
    const notices = await deps.claimDue();
    // Um aviso com erro não segura os outros.
    const fired = await Promise.all(notices.map(async (n) => {
      try {
        return { code: n.code, ok: (await send(n, deps, ctx)).ok };
      } catch {
        return { code: n.code, ok: false };
      }
    }));
    return { status: 200, body: { ok: true, fired } };
  }

  const id = typeof body.id === 'string' ? body.id : '';
  const by = typeof body.reviewer === 'string' ? body.reviewer : '';
  if (!UUID.test(id)) return fail(400, 'id inválido');
  if (!ctx.reviewers.includes(by)) return fail(400, `reviewer deve ser ${ctx.reviewers.join(' ou ')}`);
  try {
    if (action === 'retry_video_notice') {
      const sent = await send(await deps.retry(id, by), deps, ctx);
      return { status: 200, body: { ok: true, notified: sent.ok, ...(sent.ok ? {} : { notify_error: sent.reason }) } };
    }
    if (action === 'cancel_video_schedule') {
      const item = await deps.cancel(id, by);
      return { status: 200, body: { ok: true, status: item.status, scheduled_at: null } };
    }
    const when = brasiliaIso(body.date, body.time);
    if (!when) return fail(400, 'Escolha o dia e a hora da publicação');
    if (new Date(when).getTime() <= Date.now()) return fail(400, 'Escolha um horário que ainda não passou');
    const item = await deps.schedule(id, by, when);
    return { status: 200, body: { ok: true, status: item.status, scheduled_at: item.scheduled_at ?? when } };
  } catch (error) {
    return ctx.onError(error, 'Não consegui mudar o agendamento');
  }
}
