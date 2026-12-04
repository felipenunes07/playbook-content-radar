// Regras puras da tela de revisão dos conteúdos dos bots (BotReviewQueue).
// Sem React aqui, para testar sem DOM.
import { BOT_REVIEWERS } from '../teamConfig.js';

export const KIND_LABELS = {
  roteiro: 'Roteiro',
  reels_editado: 'Reels editado',
  reels_avatar: 'Reels com avatar',
  carrossel: 'Carrossel',
  post_tweet: 'Post tweet',
  video_longo: 'Vídeo longo',
};

export const kindLabel = (kind) => KIND_LABELS[kind] || kind || 'Conteúdo';

// Ordem dos filtros de status na tela. A fila do Victor vem primeiro.
export const REVIEW_STATUSES = ['Aguardando Victor', 'Ajustar', 'Aprovado', 'Reprovado', 'Agendado', 'Published'];
export const QUEUE_STATUS = 'Aguardando Victor';

export const STATUS_TONE = {
  'Aguardando Victor': 'waiting',
  Ajustar: 'adjust',
  Aprovado: 'approved',
  Reprovado: 'rejected',
  Agendado: 'scheduled',
  Published: 'published',
};

export const statusLabel = (status) => (status === 'Published' ? 'Publicado' : status);

export const DECISION_LABELS = {
  approve: 'Aprovou',
  adjust: 'Pediu ajuste',
  reject: 'Reprovou',
};

/** Status em que a decisão ainda vale (igual à RPC review_content_item). */
export const DECIDABLE_STATUSES = ['Aguardando Victor', 'Ajustar', 'Aprovado'];

export function canReview(user) {
  return BOT_REVIEWERS.includes(user);
}

/**
 * Por que o botão não pode ser usado (ou null). Espelha as regras da RPC.
 * `cover`: path da capa escolhida na tela (default: a já gravada no item).
 */
export function decisionBlock(item, decision, comment, user, cover = chosenCover(item)) {
  if (!canReview(user)) return `Só ${BOT_REVIEWERS.join(' ou ')} decidem.`;
  if (!item || !DECIDABLE_STATUSES.includes(item.status)) return `Item ${statusLabel(item?.status)} não aceita decisão.`;
  if (decision === 'approve' && item.status === 'Aprovado') return 'Já está aprovado.';
  if (decision === 'approve' && coverOptions(item.attachments).length && !cover) return 'Escolha a capa antes de aprovar.';
  if (decision !== 'approve' && !String(comment || '').trim()) return 'Escreva o comentário.';
  return null;
}

/** Monta o payload de `review` exatamente como a Edge Function espera. */
export function reviewPayload(item, decision, comment, reviewer, cover = null) {
  const text = String(comment || '').trim();
  return { id: item.id, version: item.version, decision, comment: text || null, reviewer, ...(cover ? { cover_path: cover } : {}) };
}

// ─── pedidos a partir do roteiro ────────────────────────────────────────────

/** O que dá para pedir a partir de um roteiro, na ordem da tela (igual a DERIVATIVE_KINDS da função). */
export const DERIVATIVE_KINDS = ['carrossel', 'reels_avatar', 'post_tweet'];

/**
 * Estado de um tipo no bloco "Criar a partir deste roteiro". A entrega vale
 * mais que o pedido: se o bot já mandou, mostra o item, com ou sem pedido.
 */
export function derivativeState(entry) {
  if (entry?.delivered) return 'delivered';
  if (entry?.request) return 'requested';
  return 'free';
}

/** Por que não dá para pedir (ou null). Mesma regra da decisão: só BOT_REVIEWERS. */
export function requestBlock(user) {
  return canReview(user) ? null : `Só ${BOT_REVIEWERS.join(' ou ')} pedem.`;
}

/** Monta o payload de `request_derivative` exatamente como a Edge Function espera. */
export function derivativePayload(item, kind, note, reviewer) {
  const text = String(note || '').trim();
  return { item_id: item.id, target_kind: kind, comment: text || null, reviewer };
}

// ─── capas ──────────────────────────────────────────────────────────────────

export const isCoverOption = (a) => a?.role === 'cover_option';

/** Opções de capa que o bot mandou, na ordem. */
export const coverOptions = (list) => sortMedia(list).filter(isCoverOption);

/** Capa gravada no item, se ainda for uma das opções da versão atual. */
export function chosenCover(item) {
  const path = item?.cover_path;
  return path && coverOptions(item.attachments).some((a) => a.path === path) ? path : null;
}

/** Mídia do post: a capa escolhida vira a primeira (card 1); as opções não escolhidas saem. */
export function postMedia(list, coverPath) {
  const cards = sortMedia(list).filter((a) => !isCoverOption(a));
  const cover = coverPath ? coverOptions(list).find((a) => a.path === coverPath) : null;
  return cover ? [{ ...cover, role: 'cover', order: -1 }, ...cards] : cards;
}

// ─── links e mídia ──────────────────────────────────────────────────────────

/** Só deixa passar http(s); qualquer outra coisa vira null (sem javascript:). */
export function safeHref(value) {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value.trim());
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

const YT_ID = /^[A-Za-z0-9_-]{6,}$/;

export function youtubeId(raw) {
  const href = safeHref(raw);
  if (!href) return null;
  const url = new URL(href);
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.slice(1).split('/')[0];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else id = url.pathname.match(/^\/(?:shorts|embed)\/([^/]+)/)?.[1] ?? null;
  }
  return id && YT_ID.test(id) ? id : null;
}

export function driveId(raw) {
  const href = safeHref(raw);
  if (!href) return null;
  const url = new URL(href);
  if (url.hostname.toLowerCase() !== 'drive.google.com') return null;
  return url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]{10,})/)?.[1] ?? null;
}

/** URL do iframe: YouTube sem cookies e Drive em /preview. */
export function embedUrl(attachment) {
  const yt = youtubeId(attachment?.url);
  if (yt) return `https://www.youtube-nocookie.com/embed/${yt}`;
  const drive = driveId(attachment?.url);
  if (drive) return `https://drive.google.com/file/d/${drive}/preview`;
  return null;
}

/**
 * Player do vídeo de referência: YouTube (sem cookies), Reel/post do Instagram
 * (/embed) e TikTok. Outros links ficam só como link.
 */
export function referenceEmbed(raw) {
  const href = safeHref(raw);
  if (!href) return null;
  const yt = youtubeId(href);
  if (yt) return { src: `https://www.youtube-nocookie.com/embed/${yt}`, vertical: /\/shorts\//.test(href), provider: 'YouTube' };
  const url = new URL(href);
  const host = url.hostname.toLowerCase().replace(/^www\.|^m\./, '');
  if (host === 'instagram.com') {
    const m = url.pathname.match(/^\/(?:[\w.]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]{2,})/);
    if (m) return { src: `https://www.instagram.com/${m[1] === 'reels' ? 'reel' : m[1]}/${m[2]}/embed/`, vertical: true, provider: 'Instagram' };
  }
  if (host === 'tiktok.com') {
    const m = url.pathname.match(/\/video\/(\d{8,})/);
    if (m) return { src: `https://www.tiktok.com/embed/v2/${m[1]}`, vertical: true, provider: 'TikTok' };
  }
  return null;
}

/** Miniatura pública do vídeo de referência (só o YouTube tem uma sem login). */
export function referenceThumb(raw) {
  const yt = youtubeId(raw);
  return yt ? `https://i.ytimg.com/vi/${yt}/mqdefault.jpg` : null;
}

export const isVerticalLink = (attachment, kind) =>
  /\/shorts\//.test(String(attachment?.url || '')) || String(kind || '').startsWith('reels');

export function sortMedia(list) {
  return (Array.isArray(list) ? list : [])
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (Number(x.a.order ?? 0) - Number(y.a.order ?? 0)) || x.i - y.i)
    .map(({ a }) => a);
}

/** Separa a mídia em blocos de prévia: vídeos, imagens (carrossel) e links. */
export function groupMedia(list) {
  const media = sortMedia(list);
  return {
    videos: media.filter((a) => a.kind === 'video'),
    images: media.filter((a) => a.kind === 'image'),
    links: media.filter((a) => a.kind === 'link'),
  };
}

export const mediaSrc = (a) => a?.signed_url || safeHref(a?.url) || null;

// ─── "o que mudou" ──────────────────────────────────────────────────────────

const mediaKey = (list) => JSON.stringify(sortMedia(list).map((a) => a.path || a.url || ''));
const linksKey = (list) => JSON.stringify((Array.isArray(list) ? list : []).map((l) => l?.url || ''));

/**
 * Compara a versão anterior (snapshot) com a atual e devolve só o que mudou,
 * junto com o comentário do Victor que pediu a mudança.
 */
export function versionDiff(item, versions, reviews) {
  if (!item || item.version <= 1) return null;
  const previous = (versions || []).find((v) => v.version === item.version - 1);
  if (!previous) return null;
  const before = previous.snapshot || {};
  const fields = [];
  const push = (key, label, a, b) => fields.push({ key, label, before: a, after: b });
  if ((before.title ?? '') !== (item.title ?? '')) push('title', 'Título', before.title, item.title);
  if ((before.script ?? '') !== (item.script ?? '')) push('script', 'Roteiro', before.script, item.script);
  if ((before.caption ?? '') !== (item.caption ?? '')) push('caption', 'Legenda', before.caption, item.caption);
  if ((before.publish_date ?? null) !== (item.publish_date ?? null)) push('publish_date', 'Data sugerida', before.publish_date, item.publish_date);
  if (mediaKey(before.attachments) !== mediaKey(item.attachments)) push('attachments', 'Mídia', sortMedia(before.attachments), sortMedia(item.attachments));
  if (linksKey(before.source_links) !== linksKey(item.source_links)) push('source_links', 'Fontes', before.source_links, item.source_links);
  const trigger = (reviews || [])
    .filter((r) => r.version === previous.version && r.decision !== 'approve')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
  return { previousVersion: previous.version, currentVersion: item.version, fields, trigger };
}

// ─── formatos ───────────────────────────────────────────────────────────────

export function formatDay(value) {
  if (!value) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
}

export function formatDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value || '');
  return date.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

export function formatViews(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return `${new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 }).format(value)} views`;
}

export function hostLabel(href) {
  try {
    return new URL(href).hostname.replace(/^www\./, '');
  } catch {
    return href;
  }
}
