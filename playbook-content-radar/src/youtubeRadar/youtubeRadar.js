// Radar Conteúdo YouTube: ideias de vídeo que o bot Radar de Conteúdo manda
// (tabela youtube_video_ideas) e o voto do Victor. O app só vota, comenta e
// arquiva; quem cria é o bot, pela production-inbox.

export const TABLE = 'youtube_video_ideas';

export const FILTERS = [
  { id: 'pending', label: 'Para votar', match: (i) => i.status === 'ativa' && !i.vote },
  { id: 'gostei', label: 'Gostei', match: (i) => i.status === 'ativa' && i.vote === 'gostei' },
  { id: 'nao_gostei', label: 'Não gostei', match: (i) => i.status === 'ativa' && i.vote === 'nao_gostei' },
  { id: 'archived', label: 'Arquivadas', match: (i) => i.status === 'arquivada' },
];

const compact = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const day = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' });

export const formatViews = (n) => (n == null ? null : `${compact.format(Number(n))} views`);
export const formatFactor = (f) => (f == null ? null : `${decimal.format(Number(f))}x a média do canal`);
export const formatDay = (iso) => (iso ? day.format(new Date(iso)) : '');

export function createYoutubeRadarApi(client) {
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
