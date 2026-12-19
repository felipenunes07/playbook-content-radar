// Referências do LinkedIn da página Transacional (tabela public.linkedin_references).
// O time salva o perfil de quem vale acompanhar ou um post específico; toda
// semana o bot do post transacional lê os ativos e traz ideias adaptadas.

const PROFILE = /^\/(in|company)\/([^/?#\s]+)/i;
const POST = /^\/posts\/[^/?#\s]+/i;
const FEED_UPDATE = /^\/feed\/update\/(urn:li:(?:activity|share|ugcPost):\d+)/i;

/**
 * Lê o que a pessoa colou e devolve `{ url, tipo }` com o link limpo
 * (sem query nem rastreio), ou null se não for perfil, empresa ou post do LinkedIn.
 */
export function parseLinkedinLink(input) {
  const text = String(input ?? '').trim();
  const match = text.match(/^(?:https?:\/\/)?(?:[a-z]{2,3}\.|www\.)?linkedin\.com(\/[^\s]*)$/i);
  if (!match) return null;
  const path = match[1].split(/[?#]/)[0];
  const profile = path.match(PROFILE);
  if (profile) return { url: `https://www.linkedin.com/${profile[1].toLowerCase()}/${decodeURIComponent(profile[2]).toLowerCase()}/`, tipo: 'perfil' };
  const post = path.match(POST);
  if (post) return { url: `https://www.linkedin.com${post[0]}`, tipo: 'post' };
  const update = path.match(FEED_UPDATE);
  if (update) return { url: `https://www.linkedin.com/feed/update/${update[1]}/`, tipo: 'post' };
  return null;
}

/** Ativas primeiro; dentro de cada grupo, as mais novas em cima. */
export function sortReferences(rows) {
  return [...rows].sort((a, b) => (Number(b.ativo) - Number(a.ativo)) || String(b.created_at).localeCompare(String(a.created_at)));
}

/** Rótulo curto do link: o perfil (in/fulano) ou o autor do post (fulano). */
export function referenceLabel(ref) {
  const path = String(ref.url || '').replace('https://www.linkedin.com/', '');
  if (ref.tipo === 'perfil') return path.replace(/\/$/, '');
  const author = path.match(/^posts\/([^_]+)_/);
  return author ? `post de ${author[1]}` : 'post';
}

/** Iniciais para o círculo da referência: do nome, ou do endereço do perfil quando não há nome. */
export function referenceInitials(ref) {
  const source = String(ref.nome || '').trim() || referenceLabel(ref).replace(/^(in|company)\//, '').replace(/^post de /, '');
  const words = source.split(/[\s\-_.]+/).filter(Boolean);
  if (!words.length) return '?';
  const letters = words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words.at(-1)[0];
  return letters.toUpperCase();
}

const COLUMNS = 'id, url, tipo, nome, observacao, ativo, adicionado_por, created_at, foto_url';
const blank = (value) => (String(value ?? '').trim() || null);

/** pagina: 'transacional' (Post LinkedIn) ou 'fundo' (LinkedIn Fundo de Funil); cada bot lê as da sua página. */
export function createLinkedinReferencesApi(client, pagina = 'transacional') {
  const table = () => client.from('linkedin_references');
  const one = async (query) => {
    const { data, error } = await query.select(COLUMNS).single();
    if (error?.code === '23505') throw new Error('Esse link já está salvo.');
    if (error) throw error;
    return data;
  };
  return {
    list: async () => {
      const { data, error } = await table().select(COLUMNS).eq('pagina', pagina);
      if (error) throw error;
      return sortReferences(data || []);
    },
    add: async ({ link, nome, observacao, adicionadoPor }) => {
      const parsed = parseLinkedinLink(link);
      if (!parsed) throw new Error('Cole o link do LinkedIn de um perfil (linkedin.com/in/…), de uma empresa ou de um post.');
      return one(table().insert({ ...parsed, nome: blank(nome), observacao: blank(observacao), adicionado_por: adicionadoPor || null, pagina }));
    },
    update: (id, patch) => one(table().update(patch).eq('id', id)),
    /** Pede à função linkedin-ref-photos as fotos que faltam. Devolve { saved }. */
    refreshPhotos: async () => {
      const { data, error } = await client.functions.invoke('linkedin-ref-photos', { body: {} });
      if (error) throw error;
      return data || { saved: 0 };
    },
  };
}
