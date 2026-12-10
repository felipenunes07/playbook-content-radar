// Busca a foto dos perfis salvos nas Referências do LinkedIn que estão sem foto
// (ou com foto de mais de 30 dias) e guarda uma cópia no bucket creator-photos,
// pasta linkedin/. A página de Referências chama ao abrir; sem ninguém pendente,
// sai sem chamar a Bright Data. Regras em ../_shared/linkedinRefPhotos.ts.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { BD_COMPANY_DATASET, BD_PROFILE_DATASET, bdScrape } from '../_shared/brightdata.ts';
import { type RefPhotoDeps, type RefRow, refreshRefPhotos } from '../_shared/linkedinRefPhotos.ts';
import { adminClient, corsHeaders } from '../_shared/server.ts';

/** O worker morre em ~150 s no plano free: as duas buscas juntas têm até 110 s. */
const BUDGET_MS = 110_000;
const BUCKET = 'creator-photos';

function deps(): RefPhotoDeps {
  const client = adminClient();
  const apiKey = Deno.env.get('BRIGHTDATA_API_KEY');
  const deadline = Date.now() + BUDGET_MS;
  return {
    async candidates() {
      const { data, error } = await client.from('linkedin_references')
        .select('id, url, tipo, ativo, foto_url, foto_atualizada_em')
        .eq('ativo', true).eq('tipo', 'perfil');
      if (error) throw error;
      return (data ?? []) as RefRow[];
    },
    async scrape(kind, urls) {
      if (!apiKey) throw new Error('BRIGHTDATA_API_KEY não configurada');
      return await bdScrape(kind === 'in' ? BD_PROFILE_DATASET : BD_COMPANY_DATASET, urls, apiKey, deadline);
    },
    async download(url) {
      const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !type.startsWith('image/')) throw new Error(`foto ${res.status} ${type}`);
      return { bytes: new Uint8Array(await res.arrayBuffer()), type };
    },
    async upload(key, bytes, type) {
      const path = `linkedin/${key}.jpg`;
      const { error } = await client.storage.from(BUCKET).upload(path, bytes, { contentType: type, upsert: true });
      if (error) throw error;
      return client.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
    },
    async save(id, patch) {
      const { error } = await client.from('linkedin_references').update(patch).eq('id', id);
      if (error) throw error;
    },
  };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return Response.json({ ok: false, error: 'Use POST' }, { status: 405, headers: corsHeaders });
  try {
    return Response.json({ ok: true, ...(await refreshRefPhotos(deps())) }, { headers: corsHeaders });
  } catch (error) {
    console.error('linkedin-ref-photos', error);
    return Response.json({ ok: false, error: String((error as Error)?.message ?? error).slice(0, 300) }, { status: 500, headers: corsHeaders });
  }
});
