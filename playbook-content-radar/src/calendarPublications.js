// Calendário Editorial: o que foi agendado pelo hub no Zernio e o que o Social
// Media agendou (view v_calendar_publications), ao lado do que a coleta trouxe.
// Dia e hora sempre em Brasília.

export const KIND_LABELS = {
  post_linkedin: 'Transacional',
  post_linkedin_fundo: 'Fundo de funil',
  carrossel: 'Carrossel',
  post_tweet: 'Post tweet',
  reels_editado: 'Reels',
  reels_avatar: 'Reels avatar',
};

const TZ = 'America/Sao_Paulo';
const dayKeyOf = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const timeOf = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const firstLine = (text) => (text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';

/**
 * Linhas da view → entradas do calendário. Publicado que a coleta já trouxe
 * (mesma rede, mesmo dia) fica só como coletado, com as métricas.
 */
export function calendarEntries(rows, collected) {
  const seen = new Set((collected || []).filter((p) => p.published_at).map((p) => `${p.platform}|${dayKeyOf(p.published_at)}`));
  return (rows || [])
    .map((r) => {
      const at = r.status === 'publicado' && r.published_at ? r.published_at : r.scheduled_for;
      return {
        key: `pub-${r.id}`,
        itemId: r.item_id,
        platform: r.network,
        status: r.status,
        source: r.source || 'hub',
        title: firstLine(r.caption) || r.title,
        code: r.code,
        kind: KIND_LABELS[r.content_kind] || r.content_kind,
        at,
        time: timeOf(at),
        dayKey: dayKeyOf(at),
        url: r.post_url,
        error: r.error,
      };
    })
    .filter((e) => !(e.status === 'publicado' && seen.has(`${e.platform}|${e.dayKey}`)))
    .sort((a, b) => new Date(a.at) - new Date(b.at));
}
