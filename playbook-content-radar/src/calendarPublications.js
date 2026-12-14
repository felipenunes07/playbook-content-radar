// Calendário Editorial: o que foi agendado pelo hub no Zernio e o que o Social
// Media agendou (view v_calendar_publications), o que foi agendado direto no
// app do Zernio (zernio_scheduled) e, ao lado, o que a coleta trouxe.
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
const minuteOf = (iso) => Math.floor(new Date(iso).getTime() / 60000);
const firstLine = (text) => (text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';

/**
 * Linhas da view e agendados do Zernio → entradas do calendário. Publicado que
 * a coleta já trouxe (mesma rede, mesmo dia) fica só como coletado, com as
 * métricas. Agendado do Zernio na mesma rede e no mesmo minuto de uma linha da
 * view é o mesmo post (o item não guarda o id do Zernio), e fica a da view.
 */
export function calendarEntries(rows, collected, zernioPosts = []) {
  const known = new Set((rows || []).map((r) => `${r.network}|${minuteOf(r.scheduled_for)}`));
  const fromZernio = (zernioPosts || [])
    .filter((p) => !known.has(`${p.network}|${minuteOf(p.scheduled_for)}`))
    .map((p) => ({ ...p, key: `zernio-${p.id}`, item_id: null, status: 'agendado', source: 'zernio', title: 'Post do Zernio', content_kind: 'Zernio' }));
  const seen = new Set((collected || []).filter((p) => p.published_at).map((p) => `${p.platform}|${dayKeyOf(p.published_at)}`));
  return [...(rows || []), ...fromZernio]
    .map((r) => {
      const at = r.status === 'publicado' && r.published_at ? r.published_at : r.scheduled_for;
      return {
        key: r.key || `pub-${r.id}`,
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
