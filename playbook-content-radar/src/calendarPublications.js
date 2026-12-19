// Calendário Editorial: o que foi agendado pelo hub no Zernio e o que o Social
// Media agendou (view v_calendar_publications), o que foi agendado direto no
// app do Zernio (zernio_scheduled) e, ao lado, o que a coleta trouxe.
// Dia e hora sempre em Brasília.

import { chosenCover, coverOptions, isLinkedinKind, linkedinMedia, mediaSrc, postMedia } from './production/botReview.js';

export const KIND_LABELS = {
  post_linkedin: 'Transacional',
  post_linkedin_fundo: 'Fundo de funil',
  carrossel: 'Carrossel',
  post_tweet: 'Post tweet',
  reels_editado: 'Reels',
  reels_avatar: 'Reels avatar',
  video_longo: 'Vídeo longo',
};

const TZ = 'America/Sao_Paulo';
// A view põe em Instagram tudo o que o Social Media agendou e não é LinkedIn.
// O Repositórios da Semana (código RS-) só sai no hub da comunidade na Whop.
const networkOf = (r) => (/^RS-/i.test(r.code || '') ? 'comunidade' : r.network);
const dayKeyOf = (iso) => new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
const timeOf = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
const minuteOf = (iso) => Math.floor(new Date(iso).getTime() / 60000);
// Negrito do markdown (**x**, __x__) não aparece no LinkedIn nem no cartão.
const firstLine = (text) => ((text || '').split('\n').map((l) => l.trim()).find(Boolean) || '').replace(/\*\*|__/g, '').trim();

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
        platform: networkOf(r),
        status: r.status,
        source: r.source || 'hub',
        title: firstLine(r.caption) || r.title,
        text: r.caption || r.title || '',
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

/**
 * Agendados do hub (calendarEntries), o que a coleta trouxe e as pautas com
 * data → um formato só, usado pelo cartão do dia, pela lista do dia e pelo
 * detalhe. Ordem: dia, depois horário; pauta (sem horário) fecha o dia.
 */
export function calendarItems(hubEntries, collected, ideas) {
  const hub = (hubEntries || []).map((e) => ({ ...e, origin: e.source, source: 'hub', metrics: null }));
  const coletados = (collected || [])
    .filter((p) => p.published_at && !Number.isNaN(new Date(p.published_at).getTime()))
    .map((p) => ({
      key: p.key,
      source: 'coletado',
      platform: p.platform,
      status: 'publicado',
      title: p.title,
      text: p.text || p.title || '',
      at: p.published_at,
      time: timeOf(p.published_at),
      dayKey: dayKeyOf(p.published_at),
      url: p.url,
      owner: p.owner_name,
      media: p.media || null,
      mediaType: p.mediaType || null,
      metrics: { likes: p.likes ?? null, comments: p.comments ?? null, shares: p.shares ?? null, views: p.views ?? null, engagement: p.engagement_total ?? null },
    }));
  const pautas = (ideas || [])
    .filter((i) => i.scheduledAt)
    .map((i) => ({
      key: `idea-${i.id}`,
      source: 'pauta',
      platform: 'linkedin',
      status: 'agendado',
      title: i.title,
      text: i.finalPostText || i.fullText || i.summary || '',
      at: null,
      time: '',
      dayKey: i.scheduledAt,
      owner: i.scheduledAssignee || null,
      media: i.finalImageUrl || i.imageUrl || null,
      metrics: null,
      idea: i,
    }));
  const order = (x) => `${x.dayKey} ${x.time || '99:99'}`;
  return [...hub, ...coletados, ...pautas].sort((a, b) => order(a).localeCompare(order(b)));
}

/**
 * Mídia da prévia: do item da produção (agendado pelo hub, com a capa escolhida
 * no lugar das opções), da coleta (imagem/vídeo do post, capa do YouTube) ou da
 * pauta. Só imagem e vídeo com endereço; link e documento ficam de fora.
 */
export function previewMedia(item, productionItem = null) {
  if (productionItem) {
    const att = productionItem.attachments || [];
    const list = isLinkedinKind(productionItem.content_kind)
      ? linkedinMedia(att, productionItem.cover_path)
      : postMedia(att, chosenCover(productionItem), coverOptions(att)[0]?.path);
    return list
      .filter((a) => a.kind === 'image' || a.kind === 'video')
      .map((a) => ({ kind: a.kind, src: mediaSrc(a) }))
      .filter((m) => m.src);
  }
  if (!item.media) return [];
  return [{ kind: /video/i.test(item.mediaType || '') ? 'video' : 'image', src: item.media }];
}
