// Confere no Gaio a regra "comenta PALAVRA" de cada Reels agendado. Só leitura:
// GET /v1/workflows/{id}, escopo workflows:read (https://gaio.social/developers).

/** O que a conferência usa da resposta de GET /v1/workflows/{id}. */
export type GaioWorkflow = {
  status: string;
  has_unpublished_changes: boolean;
  trigger: { events: string[]; match: string; keywords: string[]; posts: Array<{ type: string; id: string }> | null };
};
/** denied = chave recusada (vencida, sem escopo); unavailable = falha passageira, tenta na próxima. */
export type GaioRead = { ok: true; workflow: GaioWorkflow } | { ok: false; reason: 'not_found' | 'denied' | 'unavailable' };

/** Uma linha de dm_rules_to_check. */
export type RuleToCheck = {
  item_id: string; code: string | null; title: string; scheduled_at: string; keyword: string;
  workflow_id: string | null; problem: string | null; alerted_at: string | null;
};
export type RuleCheckRow = { problem: string | null; checked_at: string };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const HOUR = 3600_000;

/** O que impede o Direct de sair quando alguém comentar a palavra (null = regra certa). */
export function ruleProblem(rule: RuleToCheck, read: GaioRead | null, now: number): string | null {
  if (!read) return 'O vídeo não tem regra do Gaio relatada ao hub.';
  if (!read.ok) {
    return read.reason === 'not_found'
      ? 'A regra relatada ao hub não existe mais no Gaio.'
      : 'O Gaio recusou a chave do hub: não dá para conferir a regra. Pode ser chave vencida ou sem o escopo workflows:read.';
  }
  const { status, trigger, has_unpublished_changes: pending } = read.workflow;
  if (status !== 'published') return 'A regra está desligada no Gaio.';
  if (!trigger.events.includes('comment')) return 'A regra não começa por comentário.';
  const wanted = rule.keyword.trim().toLowerCase();
  if (trigger.match !== 'any' && !trigger.keywords.some((k) => k.trim().toLowerCase() === wanted)) {
    return `A regra não responde à palavra ${rule.keyword}.`;
  }
  // Antes de ir ao ar o post ainda não existe: limite a post só pode ser de outro.
  if (Date.parse(rule.scheduled_at) > now && trigger.posts?.some((p) => p.type === 'feed')) {
    return 'A regra está limitada a outro post, e este Reels ainda não foi ao ar.';
  }
  if (pending) return 'A regra tem mudança salva que não foi publicada: o que está no ar pode ser diferente.';
  return null;
}

/**
 * Avisa na hora quando o problema é novo; depois, a cada 6 h, e a cada rodada de
 * 1 h antes a 2 h depois de ir ao ar. Passados 3 dias, só o hub continua mostrando.
 */
export function shouldAlert(rule: RuleToCheck, problem: string, now: number): boolean {
  const air = Date.parse(rule.scheduled_at);
  if (now > air + 72 * HOUR) return false;
  if (rule.problem !== problem || !rule.alerted_at) return true;
  if (now >= air - HOUR && now <= air + 2 * HOUR) return true;
  return now - Date.parse(rule.alerted_at) >= 6 * HOUR;
}

/** Lê uma regra no Gaio. A chave só vai no cabeçalho e nunca volta em erro. */
export async function readGaioWorkflow(id: string, key: string, fetcher: typeof fetch = fetch): Promise<GaioRead> {
  if (!UUID.test(id)) return { ok: false, reason: 'not_found' };
  try {
    const res = await fetcher(`https://api.gaio.social/v1/workflows/${id}`, {
      headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      if (res.status === 404) return { ok: false, reason: 'not_found' };
      return { ok: false, reason: res.status === 401 || res.status === 403 ? 'denied' : 'unavailable' };
    }
    const workflow = await res.json() as GaioWorkflow;
    if (typeof workflow?.status !== 'string' || !Array.isArray(workflow.trigger?.events) || !Array.isArray(workflow.trigger?.keywords)) {
      return { ok: false, reason: 'unavailable' };
    }
    return { ok: true, workflow };
  } catch {
    return { ok: false, reason: 'unavailable' };
  }
}
