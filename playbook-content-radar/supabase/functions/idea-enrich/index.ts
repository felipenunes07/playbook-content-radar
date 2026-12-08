// Ideias do Garimpo com o post inteiro, pela Bright Data (dataset de posts do
// LinkedIn). Chamada pelo pg_cron a cada 2 minutos com o cabeçalho x-cron-key
// (segredo CLEANUP_CRON_KEY, o mesmo da limpeza). {"dry_run": true} só mostra o
// que mudaria. Regras em ../_shared/ideaEnrich.ts.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { bdScrape } from '../_shared/brightdata.ts';
import { type EnrichDeps, type EnrichIdea, handleEnrich } from '../_shared/ideaEnrich.ts';
import { adminClient } from '../_shared/server.ts';

/** Dataset "LinkedIn posts — collect by URL" da Bright Data. */
const BD_POST_DATASET = 'gd_lyy3tktm25m4avu764';
/** O worker morre em ~150 s no plano free: a Bright Data tem até 110 s. */
const BUDGET_MS = 110_000;

function deps(): EnrichDeps {
  const client = adminClient();
  const apiKey = Deno.env.get('BRIGHTDATA_API_KEY');
  return {
    cronKey: Deno.env.get('CLEANUP_CRON_KEY'),
    async candidates(limit) {
      const { data, error } = await client.rpc('ideas_to_enrich', { p_limit: limit });
      if (error) throw error;
      return (data ?? []) as EnrichIdea[];
    },
    async scrape(urls) {
      if (!apiKey) throw new Error('BRIGHTDATA_API_KEY não configurada');
      return await bdScrape(Deno.env.get('BRIGHTDATA_POST_DATASET') || BD_POST_DATASET, urls, apiKey, Date.now() + BUDGET_MS);
    },
    async save(row) {
      const { error } = await client.rpc('idea_enrich_save', {
        p_id: row.id, p_found: row.found, p_changes: row.found ? row.changes : null,
      });
      if (error) throw error;
    },
  };
}

Deno.serve(async (req) => {
  if (req.method !== 'POST') return Response.json({ ok: false, error: 'Use POST' }, { status: 405 });
  const body = await req.json().catch(() => ({}));
  try {
    const res = await handleEnrich(req.headers.get('x-cron-key'), body && typeof body === 'object' ? body : {}, deps());
    return Response.json(res.body, { status: res.status });
  } catch (error) {
    console.error('idea-enrich', error);
    return Response.json({ ok: false, error: String((error as Error)?.message ?? error).slice(0, 300) }, { status: 500 });
  }
});
