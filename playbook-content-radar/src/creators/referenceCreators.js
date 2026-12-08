// Criadores de referência: quem os bots acompanham no Instagram (tabela
// public.reference_creators). A rotina do Showrunner lê os ativos todo dia.

// Caminhos do Instagram que não são perfil (post, reel, story...).
const NOT_PROFILE = new Set(['p', 'reel', 'reels', 'tv', 'stories', 'explore', 'accounts', 'direct', 'about', 'developer', 'legal']);
const HANDLE = /^[a-z0-9._]{1,30}$/;

/**
 * Tira o handle do que a pessoa colou: "@fulano", "fulano",
 * "instagram.com/fulano" ou o link inteiro com ?igsh=... Devolve null se não der.
 */
export function parseCreatorHandle(input) {
  let text = String(input ?? '').trim();
  if (!text) return null;
  const link = text.match(/^(?:https?:\/\/)?(?:[a-z]+\.)?instagram\.com\/([^/?#\s]+)/i);
  if (link) {
    text = link[1];
    if (NOT_PROFILE.has(text.toLowerCase())) return null;
  } else if (/[/\s]/.test(text)) {
    return null;
  }
  const handle = text.replace(/^@/, '').toLowerCase();
  return HANDLE.test(handle) ? handle : null;
}

export const profileUrl = (handle) => `https://www.instagram.com/${handle}/`;

/** Ativos primeiro; dentro de cada grupo, por nome (ou handle). */
export function sortCreators(rows) {
  const label = (row) => (row.nome || row.handle || '').toLowerCase();
  return [...rows].sort((a, b) => (Number(b.ativo) - Number(a.ativo)) || label(a).localeCompare(label(b)));
}

const COLUMNS = 'id, handle, url, nome, plataforma, idioma, observacao, ativo, adicionado_por, created_at, foto_url';

export function createReferenceCreatorsApi(client) {
  const table = () => client.from('reference_creators');
  const one = async (query) => {
    const { data, error } = await query.select(COLUMNS).single();
    if (error) throw error;
    return data;
  };
  return {
    list: async () => {
      const { data, error } = await table().select(COLUMNS);
      if (error) throw error;
      return sortCreators(data || []);
    },
    add: ({ handle, nome, idioma, adicionadoPor }) => one(table().insert({
      handle, url: profileUrl(handle), nome: nome || null, idioma: idioma || null, adicionado_por: adicionadoPor || null,
    })),
    update: (id, patch) => one(table().update(patch).eq('id', id)),
    /** Pede à função creator-photos as fotos que faltam. Devolve { saved }. */
    refreshPhotos: async () => {
      const { data, error } = await client.functions.invoke('creator-photos', { body: {} });
      if (error) throw error;
      return data || { saved: 0 };
    },
  };
}
