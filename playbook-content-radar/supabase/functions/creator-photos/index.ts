// Busca a foto do Instagram dos criadores de referência que estão sem foto (ou
// com foto de mais de 30 dias) e guarda uma cópia no bucket creator-photos.
// A tela Criadores de referência chama ao abrir; sem ninguém pendente, sai sem
// chamar a Bright Data. Regras em ../_shared/creatorPhotos.ts.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { bdScrape } from '../_shared/brightdata.ts';
import { type CreatorRow, type PhotoDeps, refreshPhotos } from '../_shared/creatorPhotos.ts';
import { adminClient, corsHeaders } from '../_shared/server.ts';

/** Dataset "Instagram — Profiles" da Bright Data. */
const BD_IG_PROFILE_DATASET = 'gd_l1vikfch901nx3by4';
/** O worker morre em ~150 s no plano free: a Bright Data tem até 110 s. */
const BUDGET_MS = 110_000;
const BUCKET = 'creator-photos';

function deps(): PhotoDeps {
  const client = adminClient();
  const apiKey = Deno.env.get('BRIGHTDATA_API_KEY');
  return {
    async candidates() {
      const { data, error } = await client.from('reference_creators')
        .select('id, handle, ativo, foto_url, foto_atualizada_em')
        .eq('ativo', true).not('handle', 'is', null);
      if (error) throw error;
      return (data ?? []) as CreatorRow[];
    },
    async scrape(urls) {
      if (!apiKey) throw new Error('BRIGHTDATA_API_KEY não configurada');
      return await bdScrape(Deno.env.get('BRIGHTDATA_IG_PROFILE_DATASET') || BD_IG_PROFILE_DATASET, urls, apiKey, Date.now() + BUDGET_MS);
    },
    async download(url) {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) throw new Error(`foto ${res.status} ${type}`);
      return { bytes: new Uint8Array(await res.arrayBuffer()), type };
    },
    async upload(handle, bytes, type) {
      const path = `${handle}.jpg`;
      const { error } = await client.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: true });
      if (error) throw error;
      return client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    },
    async save(id, patch) {
      const { error } = await client.from('reference_creators').update(patch).eq('id', id);
      if (error) throw error;
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return Response.json({ ok: false, error: 'Use POST' }, { status: 405, headers: corsHeaders });
  try {
    return Response.json({ ok: true, ...(await refreshPhotos(deps())) }, { headers: corsHeaders });
  } catch (error) {
    console.error('creator-photos', error);
    return Response.json({ ok: false, error: String((error as Error)?.message ?? error).slice(0, 300) }, { status: 500, headers: corsHeaders });
  }
});
