// Lógica pura da Edge Function production-cleanup. Sem Deno nem rede aqui: o
// index.ts injeta banco e storage em `CleanupDeps`; os testes injetam falsos.
//
// Regra aprovada pelo Felipe: 30 dias depois de o item ficar Published ou
// Reprovado, os mp4 dele saem do bucket bot-deliveries. O anexo continua na
// lista com deleted_at, e o link do post (published_url) continua no item.
// Imagens (carrossel, capa) ficam.
//
// Vídeo que o Victor gravou e subiu no hub (recordings/<id do roteiro>/): sai
// 30 dias depois de o Reels editado daquele roteiro (mesmo code) ficar
// Published ou Reprovado, o mesmo relógio dos mp4. Enquanto não houver Reels
// editado entregue, ou ele estiver em revisão, o vídeo fica. Arquivo da pasta
// que não é o vídeo do pedido (envio que caiu antes de virar pedido) sai
// depois de 24 horas.
import { constantTimeEqual } from './productionInbox.ts';

export const CLEANUP_AFTER_DAYS = 30;
export const CLEANUP_DEFAULT_LIMIT = 50;
export const CLEANUP_MAX_LIMIT = 100;
/** Pastas v1..vN listadas por item; acima disso é dado estranho, não varre. */
export const MAX_VERSION_FOLDERS = 50;
export const RECORDINGS_PREFIX = 'recordings';
/** Sobra de envio em recordings/ sai depois disso. O link de envio vale 2 horas. */
export const ORPHAN_AFTER_HOURS = 24;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DONE = new Set(['Published', 'Reprovado']);

export type CleanupCandidate = {
  id: string;
  code: string | null;
  content_kind: string | null;
  status: string;
  version: number;
  status_changed_at: string;
  attachments: unknown[];
};

/** Roteiro dono de uma pasta recordings/<id>. */
export type RecordingOwner = {
  roteiro_id: string;
  code: string | null;
  /** Vídeo do pedido de Reels editado; null quando não há pedido. */
  recording_path: string | null;
  /** Reels editado entregues com o code do roteiro. */
  edits: Array<{ status: string; status_changed_at: string }>;
};

/** Objeto do bucket como a Storage API lista (só arquivos, sem pastas). */
export type StoredFile = { name: string; mime: string | null; size: number; created_at: string | null };

export type CleanupDeps = {
  /** Segredo CLEANUP_CRON_KEY. */
  cronKey: string | undefined | null;
  now(): Date;
  /** public.production_cleanup_candidates */
  candidates(cutoffIso: string, limit: number): Promise<CleanupCandidate[]>;
  /** Arquivos dentro de uma pasta do bucket (ex.: items/<id>/v1). */
  listFolder(prefix: string): Promise<StoredFile[]>;
  /** Nomes das pastas logo abaixo do prefixo (ex.: os ids em recordings/). */
  listSubfolders(prefix: string): Promise<string[]>;
  /** Pedido e Reels editado de cada roteiro; roteiro que não existe não volta. */
  recordingOwners(roteiroIds: string[]): Promise<RecordingOwner[]>;
  removeObjects(paths: string[]): Promise<void>;
  /** public.production_mark_media_deleted. Devolve quantos anexos marcou. */
  markDeleted(itemId: string, paths: string[], status: string, deletedAtIso: string): Promise<number>;
};

export type CleanupResponse = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string): CleanupResponse => ({ status, body: { ok: false, error } });

type Attachment = Record<string, unknown>;
const isObj = (v: unknown): v is Attachment => !!v && typeof v === 'object' && !Array.isArray(v);

/** mp4 do bucket ainda não apagados, na lista de anexos atual. */
export function liveMp4Paths(attachments: unknown[]): string[] {
  return attachments
    .filter(isObj)
    .filter((a) => a.provider === 'storage' && a.mime === 'video/mp4' && typeof a.path === 'string' && !a.deleted_at)
    .map((a) => a.path as string);
}

/** Há Reels editado com o code do roteiro, e todos estão Published ou Reprovado desde antes do corte. */
function editDone(owner: RecordingOwner | undefined, cutoffMs: number): boolean {
  const edits = owner?.edits ?? [];
  return edits.length > 0 && edits.every((e) => DONE.has(e.status) && Date.parse(e.status_changed_at) < cutoffMs);
}

type RecordingFile = { path: string; size: number; reason: 'entregue' | 'sobra' };

async function sweepRecordings(deps: CleanupDeps, dryRun: boolean, nowMs: number, cutoffMs: number) {
  const entries: Array<Record<string, unknown>> = [];
  const result = { entries, files: 0, bytes: 0, errors: 0 };
  const folders = (await deps.listSubfolders(RECORDINGS_PREFIX)).filter((f) => UUID.test(f));
  if (!folders.length) return result;
  const owners = new Map((await deps.recordingOwners(folders)).map((o) => [o.roteiro_id, o]));
  const orphanBefore = nowMs - ORPHAN_AFTER_HOURS * HOUR_MS;

  for (const id of folders) {
    const owner = owners.get(id);
    const prefix = `${RECORDINGS_PREFIX}/${id}`;
    try {
      const files: RecordingFile[] = [];
      for (const f of await deps.listFolder(prefix)) {
        const path = `${prefix}/${f.name}`;
        if (path === owner?.recording_path) {
          if (editDone(owner, cutoffMs)) files.push({ path, size: f.size, reason: 'entregue' });
        } else {
          const created = f.created_at ? Date.parse(f.created_at) : NaN;
          if (created < orphanBefore) files.push({ path, size: f.size, reason: 'sobra' });
        }
      }
      if (!files.length) continue;
      if (!dryRun) await deps.removeObjects(files.map((f) => f.path));
      result.files += files.length;
      result.bytes += files.reduce((sum, f) => sum + f.size, 0);
      entries.push({ roteiro_id: id, code: owner?.code ?? null, files });
    } catch (error) {
      result.errors += 1;
      entries.push({ roteiro_id: id, code: owner?.code ?? null, error: (error as Error).message ?? String(error) });
    }
  }
  return result;
}

function parseBody(raw: string): { dryRun: boolean; limit: number } {
  if (!raw.trim()) return { dryRun: true, limit: CLEANUP_DEFAULT_LIMIT };
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new Error('O corpo não é um JSON válido');
  }
  if (!isObj(body)) throw new Error('O corpo precisa ser um objeto JSON');
  if (body.dry_run !== undefined && typeof body.dry_run !== 'boolean') throw new Error('dry_run deve ser true ou false');
  const limit = body.limit ?? CLEANUP_DEFAULT_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > CLEANUP_MAX_LIMIT) {
    throw new Error(`limit deve ser um inteiro entre 1 e ${CLEANUP_MAX_LIMIT}`);
  }
  // Padrão é só listar: apagar exige dry_run:false explícito.
  return { dryRun: body.dry_run !== false, limit };
}

export async function handleCleanup(
  input: { method: string; cronKey: string | null; body: string },
  deps: CleanupDeps,
): Promise<CleanupResponse> {
  if (!deps.cronKey || deps.cronKey.length < 24) {
    return fail(500, 'CLEANUP_CRON_KEY não configurado (mínimo 24 caracteres)');
  }
  if (input.method !== 'POST') return fail(405, 'Use POST');
  const given = input.cronKey ?? '';
  if (!given || !constantTimeEqual(given, deps.cronKey)) return fail(401, 'Chave ausente ou inválida (cabeçalho x-cron-key)');

  let opts: { dryRun: boolean; limit: number };
  try {
    opts = parseBody(input.body);
  } catch (error) {
    return fail(400, (error as Error).message);
  }

  const now = deps.now();
  const cutoff = new Date(now.getTime() - CLEANUP_AFTER_DAYS * DAY_MS).toISOString();
  const candidates = await deps.candidates(cutoff, opts.limit);

  const items = [];
  let filesCount = 0;
  let bytes = 0;
  let errors = 0;

  for (const item of candidates) {
    const changedAt = Date.parse(item.status_changed_at);
    const versions = Math.min(Math.max(item.version, 1), MAX_VERSION_FOLDERS);
    const files: Array<{ path: string; size: number }> = [];
    const kept = new Set<string>();
    try {
      // Todas as versões: o mp4 da v1 continua no bucket depois que a v2 troca
      // a lista de anexos, e só a pasta mostra ele.
      for (let v = 1; v <= versions; v += 1) {
        const prefix = `items/${item.id}/v${v}`;
        for (const f of await deps.listFolder(prefix)) {
          if (f.mime !== 'video/mp4') continue;
          const path = `${prefix}/${f.name}`;
          // Só o que já existia quando o item entrou em Published/Reprovado:
          // um bot refazendo um item Reprovado pode estar subindo arquivo novo
          // nesta mesma pasta.
          const created = f.created_at ? Date.parse(f.created_at) : NaN;
          if (created <= changedAt) files.push({ path, size: f.size });
          else kept.add(path);
        }
      }

      // Marca o anexo cujo mp4 vai ser apagado agora, ou que já não está no
      // bucket (apagado numa rodada que caiu antes de marcar).
      const toMark = liveMp4Paths(item.attachments ?? []).filter((p) => !kept.has(p));

      let marked = 0;
      if (!opts.dryRun) {
        if (files.length) await deps.removeObjects(files.map((f) => f.path));
        if (toMark.length) marked = await deps.markDeleted(item.id, toMark, item.status, now.toISOString());
      }
      filesCount += files.length;
      bytes += files.reduce((sum, f) => sum + f.size, 0);
      items.push({
        id: item.id,
        code: item.code,
        content_kind: item.content_kind,
        status: item.status,
        status_changed_at: item.status_changed_at,
        files,
        attachments_to_mark: toMark,
        ...(opts.dryRun ? {} : { attachments_marked: marked }),
      });
    } catch (error) {
      errors += 1;
      items.push({ id: item.id, code: item.code, content_kind: item.content_kind, error: (error as Error).message ?? String(error) });
    }
  }

  let recordings: Array<Record<string, unknown>>;
  try {
    const swept = await sweepRecordings(deps, opts.dryRun, now.getTime(), Date.parse(cutoff));
    recordings = swept.entries;
    filesCount += swept.files;
    bytes += swept.bytes;
    errors += swept.errors;
  } catch (error) {
    errors += 1;
    recordings = [{ error: (error as Error).message ?? String(error) }];
  }

  return {
    status: errors ? 500 : 200,
    body: {
      ok: errors === 0,
      dry_run: opts.dryRun,
      cutoff,
      items,
      recordings,
      files_count: filesCount,
      bytes,
      ...(errors ? { errors } : {}),
    },
  };
}
