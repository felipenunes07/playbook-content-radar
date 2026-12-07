// Limpeza dos mp4 do bucket bot-deliveries: 30 dias depois de o item ficar
// Published ou Reprovado. Também o vídeo que o Victor gravou (recordings/),
// 30 dias depois de o Reels editado do roteiro ficar Published ou Reprovado. Autenticação: cabeçalho x-cron-key, conferido em
// tempo constante contra o segredo CLEANUP_CRON_KEY. Padrão dry_run=true (só
// lista); apagar exige {"dry_run": false}. Chamada pelo pg_cron (bloco em
// docs/production-inbox.md). Regras em ../_shared/productionCleanup.ts.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { adminClient } from '../_shared/server.ts';
import { BUCKET } from '../_shared/productionInbox.ts';
import { type CleanupCandidate, type CleanupDeps, handleCleanup, type RecordingOwner } from '../_shared/productionCleanup.ts';

const LIST_PAGE = 1000;
/** Ids por consulta .in(): a lista vai na URL do PostgREST. */
const IN_CHUNK = 100;

type RoteiroRow = { id: string; code: string | null };
type PedidoRow = { source_item_id: string; recording_path: string | null };
type EditRow = { code: string; status: string; status_changed_at: string };

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function deps(): CleanupDeps {
  const client = adminClient();
  const storage = client.storage.from(BUCKET);
  return {
    cronKey: Deno.env.get('CLEANUP_CRON_KEY'),
    now: () => new Date(),
    async candidates(cutoffIso, limit) {
      const { data, error } = await client.rpc('production_cleanup_candidates', { p_cutoff: cutoffIso, p_limit: limit });
      if (error) throw error;
      return (data ?? []) as CleanupCandidate[];
    },
    async listFolder(prefix) {
      const { data, error } = await storage.list(prefix, { limit: LIST_PAGE });
      if (error) throw new Error(`Não foi possível listar ${prefix}: ${error.message}`);
      // Página cheia: pode ter mais arquivos, e um mp4 fora da lista seria
      // marcado como apagado sem ter sido. Melhor parar.
      if ((data ?? []).length >= LIST_PAGE) throw new Error(`${prefix} tem ${LIST_PAGE}+ arquivos; limpeza parada`);
      return (data ?? [])
        .filter((f) => f.id) // pasta vem sem id
        .map((f) => ({
          name: f.name,
          mime: (f.metadata?.mimetype as string | undefined) ?? null,
          size: Number(f.metadata?.size ?? 0),
          created_at: f.created_at ?? null,
        }));
    },
    async listSubfolders(prefix) {
      const { data, error } = await storage.list(prefix, { limit: LIST_PAGE });
      if (error) throw new Error(`Não foi possível listar ${prefix}: ${error.message}`);
      if ((data ?? []).length >= LIST_PAGE) throw new Error(`${prefix} tem ${LIST_PAGE}+ pastas; limpeza parada`);
      return (data ?? []).filter((f) => !f.id).map((f) => f.name);
    },
    async recordingOwners(ids) {
      const owners: RecordingOwner[] = [];
      for (let i = 0; i < ids.length; i += IN_CHUNK) {
        const chunk = ids.slice(i, i + IN_CHUNK);
        const [roteiros, pedidos] = await Promise.all([
          client.from('content_production_items').select('id, code').in('id', chunk),
          client.from('content_production_requests').select('source_item_id, recording_path')
            .eq('target_kind', 'reels_editado').in('source_item_id', chunk),
        ]);
        if (roteiros.error) throw roteiros.error;
        if (pedidos.error) throw pedidos.error;
        const rows = (roteiros.data ?? []) as RoteiroRow[];
        const codes = [...new Set(rows.flatMap((r) => (r.code ? [r.code] : [])))];
        let edits: EditRow[] = [];
        if (codes.length) {
          const res = await client.from('content_production_items').select('code, status, status_changed_at')
            .eq('content_kind', 'reels_editado').in('code', codes);
          if (res.error) throw res.error;
          edits = (res.data ?? []) as EditRow[];
        }
        const requests = (pedidos.data ?? []) as PedidoRow[];
        for (const r of rows) {
          owners.push({
            roteiro_id: r.id,
            code: r.code,
            recording_path: requests.find((q) => q.source_item_id === r.id)?.recording_path ?? null,
            edits: edits.filter((e) => r.code && e.code === r.code).map((e) => ({ status: e.status, status_changed_at: e.status_changed_at })),
          });
        }
      }
      return owners;
    },
    async removeObjects(paths) {
      const { error } = await storage.remove(paths);
      if (error) throw new Error(`Não foi possível apagar: ${error.message}`);
    },
    async markDeleted(itemId, paths, status, deletedAtIso) {
      const { data, error } = await client.rpc('production_mark_media_deleted', {
        p_item_id: itemId, p_paths: paths, p_status: status, p_deleted_at: deletedAtIso,
      });
      if (error) throw error;
      return Number(data ?? 0);
    },
  };
}

Deno.serve(async (request) => {
  try {
    const result = await handleCleanup(
      { method: request.method, cronKey: request.headers.get('x-cron-key'), body: await request.text() },
      deps(),
    );
    const b = result.body as { dry_run?: boolean; files_count?: number; bytes?: number };
    if (result.status >= 500) console.error('production-cleanup:', JSON.stringify(result.body));
    else if (result.status === 200) console.log(`production-cleanup: dry_run=${b.dry_run} arquivos=${b.files_count} bytes=${b.bytes}`);
    return respond(result.status, result.body);
  } catch (error) {
    console.error('production-cleanup erro inesperado:', error);
    return respond(500, { ok: false, error: 'Erro interno' });
  }
});
