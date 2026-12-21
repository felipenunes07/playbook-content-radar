// Radar Lifestyle: posts de lifestyle que viralizaram, trazidos pelo bot Radar
// Lifestyle (tabela lifestyle_video_ideas) como ideia de vídeo, e o voto do Victor.
// O app só vota, comenta e arquiva; quem cria é o bot, pela production-inbox.

export const TABLE = 'lifestyle_video_ideas';

export const FILTERS = [
  { id: 'pending', label: 'Para votar', match: (i) => i.status === 'ativa' && !i.vote },
  { id: 'gostei', label: 'Gostei', match: (i) => i.status === 'ativa' && i.vote === 'gostei' },
  { id: 'nao_gostei', label: 'Não gostei', match: (i) => i.status === 'ativa' && i.vote === 'nao_gostei' },
  { id: 'all', label: 'Todas', match: (i) => i.status === 'ativa' },
  { id: 'archived', label: 'Arquivadas', match: (i) => i.status === 'arquivada' },
];

export const PLATFORM_LABELS = { linkedin: 'LinkedIn', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube', x: 'X' };
export const FORMAT_LABELS = { reel: 'Reel', video: 'Vídeo', carrossel: 'Carrossel', texto: 'Texto', foto: 'Foto' };

/** Reações somadas (curtidas + comentários + compartilhamentos): compara post de rede diferente melhor que um número só. */
export const engagement = (i) => {
  const parts = [i.likes, i.comments, i.shares].filter((n) => n != null).map(Number);
  return parts.length ? parts.reduce((a, b) => a + b, 0) : null;
};

const num = (v) => (v == null ? -1 : Number(v));
export const SORTS = [
  { id: 'engajamento', label: 'Mais engajamento', compare: (a, b) => num(engagement(b)) - num(engagement(a)) },
  { id: 'views', label: 'Mais views', compare: (a, b) => num(b.views) - num(a.views) },
  { id: 'recentes', label: 'Chegaram por último', compare: (a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')) },
];

const fold = (text) => String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Busca sem acento e sem caixa em título, autor, gancho e ângulo. */
export function matchesSearch(idea, query) {
  const q = fold(query).trim();
  if (!q) return true;
  return [idea.title, idea.author_name, idea.hook, idea.proposed_angle].some((field) => fold(field).includes(q));
}

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export const formatCount = (n) => (n == null ? null : compact.format(Number(n)));
export const formatDay = (iso) => (iso ? day.format(new Date(iso)) : '');

export function createLifestyleRadarApi(client) {
  const table = () => client.from(TABLE);
  const one = async (query) => {
    const { data, error } = await query.select('*').single();
    if (error) throw error;
    return data;
  };
  return {
    async list() {
      const { data, error } = await table().select('*').order('created_at', { ascending: false }).limit(500);
      if (error) throw error;
      return data ?? [];
    },
    vote: (id, vote, votedBy) => one(table().update({ vote, voted_by: votedBy || null }).eq('id', id)),
    comment: (id, comment, votedBy) => one(table().update({ vote_comment: comment, voted_by: votedBy || null }).eq('id', id)),
    setStatus: (id, status) => one(table().update({ status }).eq('id', id)),
  };
}
