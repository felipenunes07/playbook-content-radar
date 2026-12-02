// Limpeza dos mp4 do bucket bot-deliveries: 30 dias depois de o item ficar
// Published ou Reprovado. Autenticação: cabeçalho x-cron-key, conferido em
// tempo constante contra o segredo CLEANUP_CRON_KEY. Padrão dry_run=true (só
// lista); apagar exige {"dry_run": false}. Chamada pelo pg_cron (bloco em
// docs/production-inbox.md). Regras em ../_shared/productionCleanup.ts.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { adminClient } from '../_shared/server.ts';
import { BUCKET } from '../_shared/productionInbox.ts';
import { type CleanupCandidate, type CleanupDeps, handleCleanup } from '../_shared/productionCleanup.ts';

const LIST_PAGE = 1000;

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
