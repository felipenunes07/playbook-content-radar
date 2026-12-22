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
  post_linkedin: 'Post LinkedIn',
  post_linkedin_fundo: 'Post fundo de funil',
  cheat_sheet: 'Cheat sheet',
  capa_youtube: 'Capas do YouTube',
};

/** Post transacional do LinkedIn: página própria (Transacional), decisão vai direto ao bot dono. */
export const LINKEDIN_KIND = 'post_linkedin';
/** Post de fundo de funil do LinkedIn: página própria (Fundo de funil), para trazer partner e marcar reunião. */
export const LINKEDIN_FUNNEL_KIND = 'post_linkedin_fundo';
/** Todo post de LinkedIn feito por bot: mesma tela de revisão, cada tipo na sua página. */
/** Bot do vídeo longo semanal com repositórios: página própria (Repositórios da Semana), fora da Revisão dos bots. */
export const REPOS_BOT = 'Repositórios da Semana';
/** Bot do curso de segundo cérebro: topo, meio e fundo de funil em post do LinkedIn, carrossel e roteiro. Página própria (Segundo Cérebro). */
export const SECOND_BRAIN_BOT = 'Segundo Cérebro';
/** Bots do Instagram da Playbook Lab: página própria (PlaybookLab), sem agendar daqui nem passar pela fila do Victor. */
export const PLAYBOOKLAB_BOTS = ['Reels Diagrama', 'Carrossel Noticia'];
export const isPlaybookLabBot = (bot) => PLAYBOOKLAB_BOTS.includes(bot ?? '');
/** Etapas do funil, na ordem: a etiqueta do cartão e o filtro da página Segundo Cérebro. */
export const FUNNEL_STAGES = [
  { key: 'topo', label: 'Topo' },
  { key: 'meio', label: 'Meio' },
  { key: 'fundo', label: 'Fundo' },
];
export const stageLabel = (stage) => FUNNEL_STAGES.find((s) => s.key === stage)?.label ?? null;
export const isLinkedinKind = (kind) => kind === LINKEDIN_KIND || kind === LINKEDIN_FUNNEL_KIND;
/** Cheat sheet / one-pager de vendas (página Cheat sheet): PDF ou imagem para baixar e postar; decisão vai direto ao bot dono. */
export const CHEAT_SHEET_KIND = 'cheat_sheet';
/** Capas do vídeo longo (página YouTube): o bot YouTube manda 5 capas e 5 títulos, em pares pela ordem. */
export const YOUTUBE_KIND = 'capa_youtube';
export const YOUTUBE_BOT = 'YouTube';

export const kindLabel = (kind) => KIND_LABELS[kind] || kind || 'Conteúdo';

// Ordem dos filtros de status na tela. A fila do Victor vem primeiro.
export const REVIEW_STATUSES = ['Aguardando Victor', 'Ajustar', 'Aprovado', 'Reprovado', 'Agendado', 'Published'];
export const QUEUE_STATUS = 'Aguardando Victor';
/** Aba "Ajuste feito": o bot refez depois do ajuste e espera o Victor (igual a RETURNED_QUEUE da função). Não é status. */
export const RETURNED_QUEUE = 'ajuste_feito';

export const STATUS_TONE = {
  'Aguardando Victor': 'waiting',
  Ajustar: 'adjust',
  Aprovado: 'approved',
  Reprovado: 'rejected',
  Agendado: 'scheduled',
  Published: 'published',
};

export const statusLabel = (status) => (status === 'Published' ? 'Publicado' : status);
/** Nome da aba: "Ajustar" é onde fica o que está com o bot refazendo, então a aba diz isso (Victor, 14/12/2026: não achava o post que mandou). */
export const tabLabel = (status) => (status === 'Ajustar' ? 'Com o bot' : statusLabel(status));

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
  if (decision === 'approve' && coverOptions(item.attachments).length && !cover) return `Escolha ${item.content_kind === LINKEDIN_FUNNEL_KIND ? 'a imagem' : isLinkedinKind(item.content_kind) ? 'o estilo' : 'a capa'} antes de aprovar.`;
  if (decision !== 'approve' && !String(comment || '').trim()) return 'Escreva o comentário.';
  return null;
}

/** Por que o texto não pode ser editado (ou null). Espelha edit_content_text. */
export function editBlock(item, user) {
  if (!canReview(user)) return `Só ${BOT_REVIEWERS.join(' ou ')} editam.`;
  if (!item || !DECIDABLE_STATUSES.includes(item.status)) return `Item ${statusLabel(item?.status)} não aceita edição.`;
  return null;
}

/** Monta o payload de `edit`: os dois campos sempre vão; vazio vira null. */
export function editPayload(item, draft, editor) {
  const clean = (v) => String(v ?? '').trim() || null;
  return { id: item.id, version: item.version, script: clean(draft.script), caption: clean(draft.caption), editor };
}

/** O rascunho mudou algo em relação ao que está salvo? */
export function draftChanged(item, draft) {
  const norm = (v) => String(v ?? '').trim();
  return norm(draft.script) !== norm(item?.script) || norm(draft.caption) !== norm(item?.caption);
}

/** Monta o payload de `review` exatamente como a Edge Function espera. */
/**
 * Roteiro que o Victor acabou de editar e ainda não aprovou: a tela sugere
 * aprovar, porque roteiro aprovado vai para a aba Gravação. Aprovar roteiro não
 * agenda nada e não trava a edição nem o envio da gravação.
 */
export function suggestApproveAfterEdit(item, user) {
  return Boolean(item) && item.content_kind === 'roteiro' && ['Aguardando Victor', 'Ajustar'].includes(item.status) && canReview(user);
}

export function reviewPayload(item, decision, comment, reviewer, cover = null) {
  const text = String(comment || '').trim();
  return { id: item.id, version: item.version, decision, comment: text || null, reviewer, ...(cover ? { cover_path: cover } : {}) };
}

// ─── pedidos a partir do roteiro ────────────────────────────────────────────

/** O que dá para pedir a partir de um roteiro, na ordem da tela (igual a DERIVATIVE_KINDS da função). */
export const DERIVATIVE_KINDS = ['post_tweet', 'reels_avatar'];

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

// ─── gravação do Victor ─────────────────────────────────────────────────────

/** A linha da gravação: o Victor sobe o vídeo e o Reels Editor edita (igual a RECORDING_KIND da função). */
export const RECORDING_KIND = 'reels_editado';
/** Aba "Gravação": roteiro aprovado sem o vídeo enviado (igual a RECORDING_QUEUE da função). Não é status. */
export const RECORDING_QUEUE = 'gravacao';
/** Aba "Edição": gravado esperando o Reels Editor e vídeo editado em revisão (igual a EDIT_QUEUE da função). */
export const EDIT_QUEUE = 'edicao';
/** Aba "Material": vídeo editado aprovado, com ou sem o material do Instagram Magnet (igual a MATERIAL_QUEUE da função). */
export const MATERIAL_QUEUE = 'material';
/** Ajuste de edição: print até 5 MB, PNG/JPG/WEBP (igual à função). */
export const NOTE_IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp'];
export const NOTE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

/** "1:05" ou "65" -> 65; vazio -> null; inválido -> undefined. */
export function parseVideoTime(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,3}):([0-5]\d)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  if (/^\d{1,5}$/.test(t)) return Number(t);
  return undefined;
}
export const formatVideoTime = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
/** Limite por arquivo do bucket bot-deliveries (plano free do Supabase). */
export const RECORDING_MAX_BYTES = 50 * 1024 * 1024;
const MB = 1024 * 1024;
const RECORDING_TYPES = { mp4: 'video/mp4', mov: 'video/quicktime' };

/** Tipo do vídeo: o que o navegador diz; sem ele (o Windows às vezes não sabe o do .mov), pela extensão. */
export function recordingMime(file) {
  if (file?.type === 'video/mp4' || file?.type === 'video/quicktime') return file.type;
  const ext = String(file?.name || '').toLowerCase().split('.').pop();
  return RECORDING_TYPES[ext] || null;
}

/** Por que este arquivo não sobe (ou null). Acima do limite, diz o que fazer. */
export function recordingProblem(file) {
  if (!recordingMime(file)) return 'O vídeo precisa ser MP4 ou MOV.';
  if (!file.size) return 'O arquivo está vazio.';
  if (file.size > RECORDING_MAX_BYTES) {
    return `O vídeo tem ${Math.ceil(file.size / MB)} MB e o limite de envio é ${RECORDING_MAX_BYTES / MB} MB. Suba no Google Drive e cole o link abaixo.`;
  }
  return null;
}

/** Monta o payload de `request_recording` exatamente como a Edge Function espera. */
export function recordingPayload(item, path, note, reviewer) {
  const text = String(note || '').trim();
  return { item_id: item.id, recording_path: path, comment: text || null, reviewer };
}

/**
 * Link de arquivo do Drive no formato padrão (…/file/d/<id>/view), ou null.
 * Mesma regra de driveFileUrl da Edge Function: aceita /file/d/<id>, open?id= e uc?id=.
 */
export function driveFileLink(raw) {
  if (typeof raw !== 'string') return null;
  let url;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com') return null;
  const id = url.pathname.match(/^\/file\/d\/([A-Za-z0-9_-]+)(\/[\w-]*)?$/)?.[1]
    ?? (/^\/(open|uc)$/.test(url.pathname) ? url.searchParams.get('id') : null);
  if (!id || !/^[A-Za-z0-9_-]{10,}$/.test(id)) return null;
  return `https://drive.google.com/file/d/${id}/view`;
}

/** Monta o payload de `request_recording_link` exatamente como a Edge Function espera. */
export function recordingLinkPayload(item, url, note, reviewer) {
  const text = String(note || '').trim();
  return { item_id: item.id, recording_url: url, comment: text || null, reviewer };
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

/** Mídia do post: a capa escolhida vira a primeira (card 1); as opções não escolhidas saem.
 *  Sem escolha, `suggestedPath` ocupa o card 1 marcada como sugestão (o post não fica sem capa na prévia). */
export function postMedia(list, coverPath, suggestedPath = null) {
  const cards = sortMedia(list).filter((a) => !isCoverOption(a));
  const options = coverOptions(list);
  const cover = coverPath ? options.find((a) => a.path === coverPath) : null;
  if (cover) return [{ ...cover, role: 'cover', order: -1 }, ...cards];
  const suggested = suggestedPath ? options.find((a) => a.path === suggestedPath) : null;
  return suggested ? [{ ...suggested, role: 'cover_suggestion', order: -1 }, ...cards] : cards;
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

/** Separa a mídia em blocos de prévia: vídeos, imagens (carrossel, GIF incluso), PDFs e links. */
export function groupMedia(list) {
  const media = sortMedia(list);
  return {
    videos: media.filter((a) => a.kind === 'video'),
    images: media.filter((a) => a.kind === 'image'),
    documents: media.filter((a) => a.kind === 'document'),
    links: media.filter((a) => a.kind === 'link'),
  };
}

/** "2,3 MB". Sem tamanho, null. */
export function fileSizeLabel(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n <= 0) return null;
  return `${(n / MB).toLocaleString('pt-BR', { maximumFractionDigits: 1 })} MB`;
}

export const mediaSrc = (a) => a?.signed_url || safeHref(a?.url) || null;

/**
 * Onde o feed do LinkedIn corta a copy e põe "…mais": depois da 3ª linha
 * (linha vazia conta) ou perto de 210 caracteres, o que vier antes. É o que a
 * pessoa lê antes de decidir abrir o post, então a prévia mostra esse corte.
 */
export function feedFold(text, { lines = 3, chars = 210 } = {}) {
  const full = String(text ?? '');
  let head = full.split('\n').slice(0, lines).join('\n');
  if (head.length > chars) {
    const cut = head.slice(0, chars + 1);
    const space = cut.lastIndexOf(' ');
    head = cut.slice(0, space > chars * 0.6 ? space : chars);
  }
  head = head.trimEnd();
  return { head, folded: full.trim().length > head.length };
}

/**
 * Link para baixar a mídia (o GIF do post do LinkedIn). O link assinado do
 * Supabase aceita download=<nome>, que faz o navegador salvar em vez de abrir;
 * link de fora fica como está.
 */
export function downloadHref(a, code = '') {
  const src = mediaSrc(a);
  if (!src || !src.includes('/storage/v1/object/sign/')) return src;
  const file = String(a.path || src.split('?')[0]).split('/').pop() || 'arquivo';
  const name = code ? `${code}-${file}` : file;
  return `${src}${src.includes('?') ? '&' : '?'}download=${encodeURIComponent(name)}`;
}

/**
 * Arquivos do one-pager (página Cheat sheet), na ordem: PDF e imagem com o
 * link da prévia (`src`) e o de baixar (`href`), e link de fora (planilha no
 * Google, por exemplo) só para abrir. Arquivo sem link fica de fora.
 */
export function onePagerFiles(list, code = '') {
  return sortMedia(list).flatMap((a) => {
    if (a.kind === 'document' || a.kind === 'image') {
      const src = mediaSrc(a);
      return src ? [{ a, type: a.kind === 'document' ? 'pdf' : 'image', label: a.kind === 'document' ? 'PDF' : 'Imagem', src, href: downloadHref(a, code) }] : [];
    }
    const href = a.kind === 'link' ? safeHref(a.url) : null;
    return href ? [{ a, type: 'link', label: hostLabel(href), src: href, href }] : [];
  });
}

/** A, B, C… (a 27ª opção vira 27). */
export const optionLetter = (i) => (i >= 0 && i < 26 ? String.fromCharCode(65 + i) : String(i + 1));

/** Opções de layout do cheat sheet: as imagens, na ordem (order 0 = A). */
export const sheetOptions = (list) => sortMedia(list).filter((a) => a.kind === 'image' && a.path);

/**
 * Frase que vai no comentário da decisão quando o Victor marca uma opção:
 * "Opção escolhida: C (de 5)." Uma imagem só, ou nada marcado: vazio.
 */
/** Os pares do YouTube: capa N (cover_option na ordem) com o título N (caption_options). */
export function youtubePairs(item) {
  const titles = (Array.isArray(item?.caption_options) ? item.caption_options : []).filter((t) => typeof t === 'string' && t.trim());
  return coverOptions(item?.attachments).map((cover, i) => ({ cover, title: titles[i] ?? titles[0] ?? item?.caption ?? '' }));
}

/** O que vai junto com a decisão: a capa escolhida e o título (que pode ser de outro par). */
export function youtubePickComment(item, coverPath, titleIndex) {
  if (item?.content_kind !== YOUTUBE_KIND) return '';
  const pairs = youtubePairs(item);
  const c = pairs.findIndex((p) => p.cover.path === coverPath);
  if (c < 0) return '';
  const t = Number.isInteger(titleIndex) && pairs[titleIndex] ? titleIndex : c;
  return `Capa ${c + 1} com o título ${t + 1}: "${pairs[t].title.trim()}"`;
}

export function sheetPickComment(list, path) {
  const options = sheetOptions(list);
  const i = options.findIndex((a) => a.path === path);
  return options.length > 1 && i >= 0 ? `Opção escolhida: ${optionLetter(i)} (de ${options.length}).` : '';
}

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
  // Quem fez a versão atual: o snapshot da anterior guarda quem a substituiu.
  const editedBy = BOT_REVIEWERS.includes(previous.created_by) ? previous.created_by : null;
  return { previousVersion: previous.version, currentVersion: item.version, fields, trigger: editedBy ? null : trigger, editedBy };
}

/**
 * Item em Ajustar: qual versão falta, o ajuste pedido e onde o bot está. A
 * prévia ainda é a versão que recebeu o ajuste, e isso precisa ficar escrito.
 */
export function waitingNotice(item, reviews, now = new Date()) {
  if (!item || item.status !== 'Ajustar' || item.progress?.status === 'bloqueado') return null;
  const bot = item.origin_bot || 'o bot';
  const v = item.version;
  const next = `v${v + 1}`;
  const asked = (reviews || [])
    .filter((r) => r.version === v && r.decision === 'adjust')
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0] || null;
  const p = item.progress;
  let state = `O ${bot} ainda não leu o ajuste.`;
  if (p?.status === 'em_producao') state = `O ${bot} começou a ${next} em ${formatDateTime(p.created_at)} e ainda não entregou.`;
  if (p?.status === 'recebido') state = `O ${bot} recebeu em ${formatDateTime(p.created_at)} e ainda não começou.`;
  const since = asked ? Date.parse(asked.created_at) : NaN;
  return {
    title: `Aguardando a ${next} do ${bot}`,
    request: asked ? `${asked.reviewer} pediu ajuste na v${v} em ${formatDateTime(asked.created_at)}: “${asked.comment}”` : null,
    state,
    preview: `A prévia abaixo ainda é a v${v}, a que recebeu o ajuste.`,
    days: Number.isNaN(since) ? null : Math.floor((now.getTime() - since) / 86_400_000),
  };
}

/** Mídia de cada versão para alternar a prévia: a atual primeiro. Vazio se não há anterior com mídia. */
export function versionMedia(item, versions) {
  if (!item || item.version <= 1) return [];
  const older = (versions || [])
    .filter((v) => v.version < item.version && v.snapshot?.attachments?.length)
    .sort((a, b) => b.version - a.version)
    .map((v) => ({ version: v.version, current: false, attachments: v.snapshot.attachments }));
  if (!older.length) return [];
  return [{ version: item.version, current: true, attachments: item.attachments || [] }, ...older];
}

// ─── post do LinkedIn: pontos na imagem e pedidos prontos ───────────────────

/** Onde o clique caiu na imagem, em % da largura e da altura (0 a 100). */
export function pinPoint(rect, clientX, clientY) {
  const pct = (pos, start, size) => (size > 0 ? Math.min(100, Math.max(0, Math.round(((pos - start) / size) * 100))) : 0);
  return { x: pct(clientX, rect.left, rect.width), y: pct(clientY, rect.top, rect.height) };
}

/** Os pontos marcados, em texto que o bot entende: onde fica cada um e o que mudar. `where` diz em qual imagem ("no estilo 2", "no GIF"). */
export function pinsComment(pins, where) {
  if (!pins?.length) return '';
  return [
    `Pontos marcados na imagem (${where}). A posição é em % da largura (x) e da altura (y), contando do canto de cima à esquerda:`,
    ...pins.map((p, i) => `${i + 1}. x ${p.x}%, y ${p.y}%: ${String(p.text || '').trim() || 'olhe este ponto'}`),
  ].join('\n');
}

/** Junta os pedaços de comentário que têm texto. */
export const joinComment = (...parts) => parts.map((p) => String(p || '').trim()).filter(Boolean).join('\n\n');

/**
 * Post de fundo de funil que veio só texto: o Victor escolhe quem faz a imagem
 * ou o GIF e pede (Felipe, 18/12). Tudo vai ao LinkedIn Fundo de Funil, que faz
 * no estilo pedido ou pede ao bot certo e anexa no mesmo post.
 */
export const MEDIA_MAKERS = [
  { key: 'fundo', label: 'Fundo de Funil', how: 'com as suas opções de sempre (estilo da referência, Jonas Castro, Impeccable e a do LinkedIn Transacional)' },
  { key: 'transacional', label: 'Transacional', how: 'feita pelo LinkedIn Transacional (peça a ele como nas opções extras e anexe aqui)' },
  { key: 'jonas', label: 'Jonas Castro', how: 'só no estilo Jonas Castro' },
  { key: 'impeccable', label: 'Impeccable', how: 'só no estilo Impeccable' },
  { key: 'segundo', label: 'Segundo Cérebro', how: 'no visual do Segundo Cérebro (Founders OS, com os mascotes e os quadros de C:\\Users\\Felipe\\Desktop\\founders-os-frontend\\sessoes\\instagram\\)' },
];
const makerHow = (key) => (MEDIA_MAKERS.find((m) => m.key === key) || MEDIA_MAKERS[0]).how;
export const askImagesComment = (key) => `Quero imagem neste post, ${makerHow(key)}. Mande como opções de estilo, com a mesma copy e o mesmo code.`;
export const askGifComment = (key) => `Quero este post com GIF animado, ${makerHow(key)}. Anime e mande o GIF (attach_file, order 0, sem role, replace true), com a mesma copy e o mesmo code.`;
export const VARIATIONS_COMMENT = 'Não gostei de nenhum estilo. Faça outras variações para este mesmo post, diferentes das que você mandou, e mande de novo como opções de estilo.';
export const gifComment = (n) => `Faça o GIF animado no estilo ${n}.`;

/**
 * O que a prévia do post do LinkedIn mostra: o GIF (ou outra mídia) se o bot já
 * mandou; senão o estilo escolhido; senão o primeiro estilo.
 */
export function linkedinMedia(attachments, chosenPath, viewStyle = false) {
  const cards = sortMedia(attachments).filter((a) => !isCoverOption(a));
  const options = coverOptions(attachments);
  const picked = options.find((a) => a.path === chosenPath);
  // Post que já tem GIF e ainda traz as opções: clicar numa opção mostra a opção.
  if (cards.length && !(viewStyle && picked)) return cards;
  const chosen = picked ?? options[0];
  return chosen ? [chosen] : [];
}

/**
 * As versões de um post para pôr lado a lado, da mais antiga para a atual, cada
 * uma com a legenda e a mídia que tinha. Entra versão que mudou só o texto. Sem
 * versão anterior guardada devolve vazio: não há o que comparar.
 */
export function versionPosts(item, versions) {
  if (!item || item.version <= 1) return [];
  const older = (versions || [])
    .filter((v) => v.version < item.version && v.snapshot && (v.snapshot.caption || v.snapshot.attachments?.length))
    .sort((a, b) => a.version - b.version)
    .map((v) => ({ version: v.version, current: false, caption: v.snapshot.caption ?? null, attachments: v.snapshot.attachments || [] }));
  if (!older.length) return [];
  return [...older, { version: item.version, current: true, caption: item.caption ?? null, attachments: item.attachments || [] }];
}

// ─── formatos ───────────────────────────────────────────────────────────────

export function formatDay(value) {
  if (!value) return null;
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).replace('.', '');
}

const SP = 'America/Sao_Paulo';

/** Quando o post vai ao ar: o agendamento do Zernio (em Brasília) ou, sem ele, o dia e a hora do hub. */
export function airSlot(card) {
  if (card?.scheduled_at) {
    const at = new Date(card.scheduled_at);
    if (!Number.isNaN(at.getTime())) {
      return {
        day: at.toLocaleDateString('en-CA', { timeZone: SP }),
        time: at.toLocaleTimeString('pt-BR', { timeZone: SP, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
      };
    }
  }
  if (card?.publish_date) return { day: card.publish_date, time: card.publish_time ? card.publish_time.slice(0, 5) : null };
  return null;
}

/** "qui, 11/12 às 11:00" */
export function airLabel(card) {
  const slot = airSlot(card);
  if (!slot) return null;
  const date = new Date(`${slot.day}T12:00:00`);
  const week = date.toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '');
  const dm = `${slot.day.slice(8, 10)}/${slot.day.slice(5, 7)}`;
  return slot.time ? `${week}, ${dm} às ${slot.time}` : `${week}, ${dm}`;
}

/** Semanas do mês (segunda a domingo); fora do mês fica null. month: 0 a 11. */
export function monthGrid(year, month) {
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(year, month, 1)).getUTCDay() + 6) % 7;
  const cells = [...Array(lead).fill(null)];
  for (let d = 1; d <= days; d += 1) cells.push(`${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  while (cells.length % 7) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7));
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

// ─── andamento, linha do tempo e novidades ──────────────────────────────────

export const PROGRESS_LABELS = { recebido: 'Bot recebeu', em_producao: 'Em produção', bloqueado: 'Bot travou' };

const hourOf = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
};

/** Título, detalhe e tom de um evento da linha do tempo (production-room, get). */
export function timelineLabel(event) {
  switch (event.kind) {
    case 'entregue':
      return { title: event.version === 1 ? 'Entregue (v1)' : `Nova versão pronta (v${event.version})`, detail: event.by, tone: 'info' };
    case 'decisao': {
      const title = { approve: 'Aprovado', adjust: 'Ajuste pedido', reject: 'Reprovado' }[event.decision] || event.decision;
      const tone = { approve: 'ok', adjust: 'warn', reject: 'bad' }[event.decision] || 'info';
      return { title: `${title} (v${event.version})`, detail: [event.by, event.text].filter(Boolean).join(': '), tone };
    }
    case 'andamento':
      return {
        title: PROGRESS_LABELS[event.status] || event.status,
        detail: [event.by, event.text].filter(Boolean).join(': '),
        tone: event.status === 'bloqueado' ? 'bad' : 'info',
      };
    case 'agendado':
      return { title: 'Agendado', detail: event.scheduled_at ? `para ${formatDateTime(event.scheduled_at)}` : null, tone: 'ok' };
    case 'publicado':
      return { title: 'Publicado', detail: null, url: safeHref(event.url), tone: 'ok' };
    default:
      return { title: event.kind, detail: null, tone: 'info' };
  }
}

/** O próximo passo que ainda não aconteceu, para o Victor saber com quem está. */
export function nextStep(item) {
  if (!item) return null;
  const bot = item.origin_bot || 'o bot';
  const progress = item.progress;
  if (progress?.status === 'bloqueado') return null; // o aviso de bloqueio já diz
  switch (item.status) {
    case 'Aguardando Victor': return 'Esperando sua decisão';
    case 'Ajustar':
      if (progress?.status === 'em_producao') return `${bot} está fazendo a v${item.version + 1}`;
      if (progress?.status === 'recebido') return `${bot} recebeu; falta começar a v${item.version + 1}`;
      return `Esperando ${bot} ler o ajuste`;
    case 'Aprovado':
      if (isLinkedinKind(item.content_kind)) return 'Pronto para agendar';
      if (item.content_kind === CHEAT_SHEET_KIND) return 'Pronto para baixar e postar';
      if (item.content_kind === YOUTUBE_KIND) return 'Pronto para subir no YouTube';
      return item.content_kind === 'roteiro' ? null : 'Esperando o Social Media agendar';
    case 'Agendado': return 'Esperando publicar';
    default: return null;
  }
}

/**
 * Aviso logo depois de aprovar, pedir ajuste ou reprovar: para quem foi e quando o bot vê.
 * `notified` vem da production-room: quem foi acordado na hora pela rotina de webhook.
 */
export function decisionToast(decision, item, when = new Date(), notified = null) {
  const code = item.code ? `${item.code} · ` : '';
  const bot = item.origin_bot || 'o bot';
  const at = hourOf(when);
  const now = (who) => notified?.[who] === true;
  // Bot que recebe a decisão direto, sem passar pelo Showrunner.
  if (isLinkedinKind(item.content_kind) || item.content_kind === CHEAT_SHEET_KIND || item.content_kind === YOUTUBE_KIND || bot === SECOND_BRAIN_BOT) {
    if (decision === 'approve' && item.content_kind === 'roteiro') {
      return `${code}Roteiro aprovado às ${at}. Saiu desta página e foi para a Gravação, na página Instagram.`;
    }
    if (decision === 'approve') {
      if (item.content_kind === YOUTUBE_KIND) return `${code}Aprovado às ${at}. Baixe a capa e copie o título aqui mesmo para subir no YouTube.`;
      return item.content_kind === CHEAT_SHEET_KIND
        ? `${code}Aprovado às ${at}. Baixe o arquivo aqui mesmo para postar ou mandar como lead magnet.`
        : `${code}Aprovado às ${at}. Agende em Publicação, ao lado do post: escolha a rede, o dia e a hora.`;
    }
    if (decision === 'adjust' && now(bot)) return `${code}Ajuste enviado às ${at}. O ${bot} foi avisado agora e vai refazer. Acompanhe na aba Com o bot; quando ele entregar, vai para a aba Ajuste feito.`;
    if (decision === 'reject' && now(bot)) return `${code}Reprovado às ${at}. O ${bot} foi avisado agora e guarda o motivo para os próximos.`;
  }
  // O vídeo longo do Repositórios da Semana: o dia é escolhido no hub e o bot também é avisado.
  if (bot === REPOS_BOT && item.content_kind === 'video_longo') {
    if (decision === 'approve') return `${code}Aprovado às ${at}. Agora escolha o dia e a hora em Publicação na comunidade, logo abaixo do vídeo.`;
    if (decision === 'adjust' && now(bot)) return `${code}Ajuste enviado às ${at}. O ${bot} foi avisado agora; quando ele entregar, volta para Aguardando Victor.`;
    if (decision === 'reject' && now(bot)) return `${code}Reprovado às ${at}. O ${bot} foi avisado agora e guarda o motivo para os próximos.`;
  }
  if (decision === 'adjust' && now('Showrunner')) {
    const who = bot === 'Showrunner' ? 'já vai refazer' : `passa para o ${bot} refazer`;
    return `${code}Ajuste enviado às ${at}. O Showrunner foi avisado agora e ${who}; a linha do tempo mostra quando ele pegar.`;
  }
  if (decision === 'reject' && now('Showrunner')) {
    return `${code}Reprovado às ${at}. O Showrunner foi avisado agora e guarda o motivo para os próximos.`;
  }
  if (decision === 'approve' && item.content_kind === RECORDING_KIND && notified && 'Social Media' in notified) {
    // Versão nova de um vídeo que já tinha material: o material continua valendo.
    const social = now('Social Media')
      ? 'O material continua o mesmo, e o Social Media foi avisado para montar a DM no Gaio e agendar.'
      : 'O material continua o mesmo, mas o Social Media não respondeu agora: use o bloco Material do vídeo.';
    return `${code}Aprovado às ${at}. ${social}`;
  }
  if (decision === 'approve' && item.content_kind === RECORDING_KIND) {
    const magnet = now('Instagram Magnet')
      ? 'O Instagram Magnet foi avisado e monta o material no Notion; depois o Social Media agenda.'
      : 'O Instagram Magnet não respondeu agora: use "Mandar de novo" no bloco Material do vídeo.';
    return `${code}Aprovado às ${at} e foi para a aba Material. ${magnet}`;
  }
  if (decision === 'approve' && item.content_kind !== 'roteiro' && now('Social Media')) {
    return `${code}Aprovado às ${at}. O Social Media foi avisado agora e vai agendar no Zernio.`;
  }
  if (decision === 'adjust') {
    return `${code}Ajuste enviado ao ${bot} às ${at}. Ele vê na próxima vez que ler as decisões; quando abrir, a linha do tempo mostra "Bot recebeu".`;
  }
  if (decision === 'reject') {
    return `${code}Reprovado às ${at}. O ${bot} vê na próxima vez que ler as decisões.`;
  }
  if (item.content_kind === 'roteiro' && bot !== 'Lead Magnet') {
    return `${code}Roteiro aprovado às ${at} e foi para a aba Gravação. Quando gravar, envie o vídeo no próprio roteiro.`;
  }
  if (item.content_kind === 'roteiro') {
    return `${code}Roteiro aprovado às ${at}. O ${bot} vê na próxima leitura das decisões. Para virar Reels ou carrossel, peça no próprio roteiro.`;
  }
  return `${code}Aprovado às ${at}. Vai para a lista de aprovados do Social Media agendar; o ${bot} também vê na próxima leitura.`;
}

export const NEWS_LABELS = {
  nova_versao: 'Nova versão para revisar',
  agendado: 'Agendado',
  publicado: 'Publicado',
  bloqueado: 'Bot travou',
};

/** Uma linha do sino de novidades. revision: versão nova de algo que já foi revisto. */
export function newsLine(row) {
  const revision = row.kind === 'nova_versao' && row.version > 1;
  const what = row.kind !== 'nova_versao' ? NEWS_LABELS[row.kind] || row.kind
    : revision ? `Versão ${row.version} pronta para revisar` : 'Novo para revisar';
  let detail = row.origin_bot || '';
  if (row.kind === 'agendado' && row.detail) detail = `para ${formatDateTime(row.detail)}`;
  if (row.kind === 'bloqueado' && row.detail) detail = `${row.origin_bot}: ${row.detail}`;
  // Os bots costumam pôr o code no título ("R03 - ..."): não repete.
  const prefix = row.code && !String(row.title || '').startsWith(row.code) ? `${row.code} · ` : '';
  return { what, detail, title: `${prefix}${row.title}`, revision };
}

/** Selo do cartão: o bot refez depois de um ajuste ou reprovação e a versão espera o Victor. */
export function returnedLabel(card) {
  const r = card?.returned;
  if (!r || card.version <= 1 || card.status !== QUEUE_STATUS) return null;
  return `${r.decision === 'adjust' ? 'Ajuste feito' : 'Refeito'} · v${card.version}`;
}

/**
 * Faixa no topo do item: de onde veio a versão atual. Só enquanto ninguém
 * decidiu sobre ela; depois o "O que mudou" continua mais abaixo.
 */
export function revisionNotice(item, diff, reviews, timeline = []) {
  if (!item || !diff || item.version <= 1) return null;
  if ((reviews || []).some((r) => r.version === item.version)) return null;
  const v = `Versão ${diff.currentVersion}`;
  if (diff.editedBy) return `${v}: ${diff.editedBy} reescreveu o texto da versão ${diff.previousVersion}.`;
  const t = diff.trigger;
  if (!t) {
    // Sem pedido do Victor: outro bot pode ter travado e pedido a mudança (ex.: o
    // Social Media recusou a legenda). O motivo vem do andamento da versão anterior.
    const before = (timeline || []).filter((e) => e.kind === 'andamento' && e.version === diff.previousVersion && e.text);
    const asked = before.filter((e) => e.by !== item.origin_bot && e.status === 'bloqueado').at(-1);
    const said = before.filter((e) => e.by === item.origin_bot).at(-1);
    if (asked) {
      return `${v}: o ${asked.by} pediu a mudança ("${asked.text}").${said ? ` O ${item.origin_bot} respondeu: "${said.text}"` : ''}`;
    }
    return said ? `${v}: o ${item.origin_bot} mandou uma versão nova ("${said.text}").` : `${v}: o ${item.origin_bot} mandou uma versão nova.`;
  }
  const when = formatDateTime(t.created_at);
  return t.decision === 'adjust'
    ? `${v} pronta: o ${item.origin_bot} refez depois do ajuste que ${t.reviewer} pediu em ${when}.`
    : `${v} pronta: o ${item.origin_bot} refez depois que ${t.reviewer} reprovou a versão ${diff.previousVersion} em ${when}.`;
}

const NEWS_WINDOW_MS = 7 * 24 * 3600_000;
export const newsSeenKey = (user) => `brq-news-seen:${user || 'visitante'}`;

/** Última visita às novidades. Na primeira vez, mostra os últimos 7 dias. */
export function readNewsSeen(user, now = Date.now()) {
  try {
    const saved = localStorage.getItem(newsSeenKey(user));
    if (saved && !Number.isNaN(Date.parse(saved))) return saved;
  } catch { /* sem storage */ }
  return new Date(now - NEWS_WINDOW_MS).toISOString();
}

export function writeNewsSeen(user, at) {
  try { localStorage.setItem(newsSeenKey(user), at); } catch { /* sem storage: vale só nesta aba */ }
}

/**
 * Onde está o material do Reels (bloco Material): pedido → preparando →
 * entregue → agendado, com a frase do momento. Um ajuste pedido depois da
 * entrega volta para "Preparando" até o Instagram Magnet entregar de novo.
 * Andamento do bot só conta se for depois do último pedido.
 */
export const SOCIAL_NUDGE_MS = 10 * 60_000;
// Eventos que acordam o Social Media: depois de cada um ele tem que responder.
const SOCIAL_WAKERS = ['agendar', 'dm_aprovada', 'dm_ajuste', 'editado'];

export function materialTrack({ status, scheduled_at = null, publishDate = null, material, events = [], progress = [], automation = null, ruleCheck = null, hubDm = null, scheduleProgress = [], now = Date.now() }) {
  const time = (v) => new Date(v).getTime();
  const asks = events.filter((e) => e.kind === 'pedido' || e.kind === 'ajuste');
  const lastAsk = asks.at(-1) ?? null;
  const delivered = Boolean(material) && (!lastAsk || time(material.delivered_at) >= time(lastAsk.created_at));
  const prog = lastAsk ? progress.filter((p) => time(p.created_at) >= time(lastAsk.created_at)).at(-1) ?? null : null;
  const scheduled = ['Agendado', 'Published', 'Publicado'].includes(status);
  const preparing = Boolean(lastAsk) && !delivered;

  // A DM no Gaio: o Social Media relata a regra; o Victor aprova; o bot liga.
  const dmLive = automation?.status === 'ligado';
  // Já agendado e o Direct não sairia: vale o que o hub leu no Gaio; sem leitura, o que o bot relatou.
  // O hub tentou ligar a DM aprovada e não conseguiu: avisa já, sem esperar agendar.
  const hubPending = hubDm === 'pendente';
  const dmProblem = hubPending && ruleCheck?.problem ? ruleCheck.problem : !(scheduled && material?.keyword) ? null
    : ruleCheck ? ruleCheck.problem : dmLive ? null : 'A regra do Gaio ainda não foi ligada.';
  const lastDm = events.filter((e) => e.kind === 'dm_aprovada' || e.kind === 'dm_ajuste' || e.kind === 'automacao').at(-1) ?? null;
  const dmApproved = Boolean(automation) && !dmLive && lastDm?.kind === 'dm_aprovada';
  // O Social Media só age depois que o time escolhe o dia no hub.
  const needsSlot = delivered && !scheduled && !publishDate;
  const MAGNET = 'Instagram Magnet';
  const SOCIAL = 'Social Media';
  const lastWake = delivered ? events.filter((e) => (SOCIAL_WAKERS.includes(e.kind) || (e.kind === 'automacao' && e.actor === 'Hub')) && time(e.created_at) >= time(material.delivered_at)).at(-1) ?? null : null;
  // Trava de antes do último aviso já foi resolvida por quem avisou: só a nova conta.
  const lastSaid = scheduleProgress.at(-1);
  const socialBlocked = delivered && !scheduled && lastSaid?.status === 'bloqueado'
    && (!lastWake || time(lastSaid.created_at) >= time(lastWake.created_at)) ? lastSaid : null;

  const steps = [
    { key: 'pedido', label: lastAsk?.kind === 'ajuste' && preparing ? 'Ajuste pedido' : 'Pedido', state: lastAsk || material ? 'done' : 'todo', at: lastAsk?.created_at ?? null, by: lastAsk?.actor ?? null },
    { key: 'preparando', label: 'Preparando', state: delivered ? 'done' : preparing ? (prog?.status === 'bloqueado' ? 'blocked' : 'now') : 'todo', at: prog?.created_at ?? null },
    { key: 'entregue', label: 'Entregue', state: delivered ? 'done' : 'todo', at: delivered ? material.delivered_at : null },
    { key: 'dia', label: 'Dia', state: !delivered ? 'todo' : needsSlot ? 'now' : 'done', at: null },
    {
      key: 'dm', label: 'DM no Gaio',
      state: dmProblem ? 'blocked' : !delivered ? 'todo' : dmLive || scheduled ? 'done' : needsSlot ? 'todo' : socialBlocked ? 'blocked' : 'now',
      at: dmLive ? automation.updated_at : null,
    },
    { key: 'agendado', label: 'Agendado', state: scheduled && delivered ? 'done' : delivered && dmLive && !needsSlot ? (socialBlocked ? 'blocked' : 'now') : 'todo', at: scheduled ? scheduled_at : null },
  ];

  // A vez do Social Media começa na entrega ou no último aviso a ele. Se ele não
  // disser nada (andamento ou DM relatada) em 10 min, o hub pede para cobrar.
  const socialSince = delivered ? Math.max(time(material.delivered_at), lastWake ? time(lastWake.created_at) : 0) : 0;
  const socialSaid = scheduleProgress.filter((p) => time(p.created_at) >= socialSince).at(-1) ?? null;
  const socialHeard = Boolean(socialSaid) || (automation && automation.reported_by !== 'Hub' && time(automation.updated_at) >= socialSince);
  const wakeFailed = lastWake?.notified === false;
  const socialStale = !socialHeard && now - socialSince >= SOCIAL_NUDGE_MS;
  const social = (text) => {
    if (wakeFailed) return { tone: 'warn', who: SOCIAL, text: 'O aviso não chegou ao Social Media. Cobre de novo.', nudge: true };
    if (socialStale) return { tone: 'warn', who: SOCIAL, text: 'O Social Media ainda não respondeu. Cobre de novo.', nudge: true };
    return { tone: 'busy', who: SOCIAL, text, detail: socialSaid?.message || null, nudge: false };
  };

  let headline;
  if (preparing && prog?.status === 'bloqueado') headline = { tone: 'blocked', who: MAGNET, text: `Travado: ${prog.message || 'o bot não disse o motivo'}` };
  else if (preparing && prog?.status === 'em_producao') headline = { tone: 'busy', who: MAGNET, text: 'O Instagram Magnet está montando o material.' };
  else if (preparing && prog?.status === 'recebido') headline = { tone: 'busy', who: MAGNET, text: 'O Instagram Magnet recebeu o pedido.' };
  else if (preparing && lastAsk.notified === false) headline = { tone: 'warn', who: MAGNET, text: 'O Instagram Magnet não respondeu ao pedido. Mande de novo.' };
  else if (preparing) headline = { tone: 'busy', who: MAGNET, text: 'Esperando o Instagram Magnet pegar o pedido.' };
  else if (dmProblem) headline = { tone: 'blocked', who: SOCIAL, text: `Quem comentar ${material.keyword} pode ficar sem o Direct. ${dmProblem}` };
  else if (delivered && scheduled) {
    const when = airLabel({ scheduled_at });
    headline = { tone: 'done', who: null, text: when ? `Agendado no Zernio: vai ao ar ${when}.` : 'Agendado no Zernio.' };
  }
  else if (needsSlot) headline = { tone: 'action', who: 'Victor', text: 'Sua vez: escolha o dia e a hora do Reels.' };
  else if (hubPending) headline = { tone: 'busy', who: 'Hub', text: 'DM aprovada. O hub está ligando a regra no Gaio; depois o Social Media agenda.' };
  else if (socialBlocked) headline = { tone: 'blocked', who: SOCIAL, text: `Social Media travou: ${socialBlocked.message || 'o bot não disse o motivo'}`, nudge: true };
  else if (delivered && dmLive) headline = social('DM ligada no Gaio. Falta o Social Media agendar.');
  else if (delivered && dmApproved) headline = social('DM aprovada. O Social Media liga a regra no Gaio e agenda.');
  else if (delivered && automation && lastDm?.kind === 'dm_ajuste') headline = social('O Social Media está mudando a DM.');
  else if (delivered && automation) headline = { tone: 'action', who: 'Victor', text: 'Sua vez: confira a DM do Gaio e aprove.' };
  else if (delivered) headline = social('O Social Media está montando a DM no Gaio.');
  else headline = { tone: 'idle', who: 'Victor', text: 'Ainda não foi pedido ao Instagram Magnet.' };
  return { steps, headline, delivered, preparing, dmApproved, dmProblem, hubPending, needsSlot, waitingSocial: headline.who === SOCIAL && headline.tone !== 'blocked' };
}

// Alinha duas listas (LCS), sem varrer o começo e o fim que já são iguais.
function alignTokens(a, b) {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA -= 1; endB -= 1; }
  const ma = a.slice(start, endA);
  const mb = b.slice(start, endB);
  const cols = mb.length + 1;
  const dp = new Uint32Array((ma.length + 1) * cols);
  for (let i = ma.length - 1; i >= 0; i -= 1) {
    for (let j = mb.length - 1; j >= 0; j -= 1) {
      dp[i * cols + j] = ma[i] === mb[j] ? dp[(i + 1) * cols + j + 1] + 1 : Math.max(dp[(i + 1) * cols + j], dp[i * cols + j + 1]);
    }
  }
  const ops = a.slice(0, start).map((t) => ['same', t]);
  let i = 0;
  let j = 0;
  while (i < ma.length || j < mb.length) {
    if (i < ma.length && j < mb.length && ma[i] === mb[j]) { ops.push(['same', ma[i]]); i += 1; j += 1; }
    else if (i < ma.length && (j >= mb.length || dp[(i + 1) * cols + j] >= dp[i * cols + j + 1])) { ops.push(['del', ma[i]]); i += 1; }
    else { ops.push(['add', mb[j]]); j += 1; }
  }
  for (const t of a.slice(endA)) ops.push(['same', t]);
  return ops;
}

// Dentro de uma linha que mudou: palavra por palavra. Até 2 palavras iguais
// soltas entre dois trechos mudados ("a", "e") contam como mudança, para a
// frase reescrita sair inteira e entrar inteira em vez de picotada.
function diffWords(before, after, push) {
  const ops = alignTokens(before.match(/\s+|\S+/g) ?? [], after.match(/\s+|\S+/g) ?? []);
  const runs = [];
  for (const [type, text] of ops) {
    const last = runs.at(-1);
    if (last && (last.type === 'same') === (type === 'same')) last.ops.push([type, text]);
    else runs.push({ type: type === 'same' ? 'same' : 'change', ops: [[type, text]] });
  }
  runs.forEach((r, k) => {
    if (r.type === 'same' && k > 0 && k < runs.length - 1 && r.ops.filter(([, t]) => /\S/.test(t)).length <= 2) r.type = 'change';
  });
  let del = '';
  let add = '';
  const flush = () => { push('del', del); push('add', add); del = ''; add = ''; };
  for (const r of runs) {
    if (r.type === 'same') { flush(); push('same', r.ops.map(([, t]) => t).join('')); continue; }
    for (const [type, text] of r.ops) {
      if (type !== 'add') del += text;
      if (type !== 'del') add += text;
    }
  }
  flush();
}

/**
 * Diferença entre duas versões de um texto, para mostrar a versão nova com as
 * mudanças marcadas no lugar: 'same' ficou igual, 'del' saiu, 'add' entrou.
 * Compara linha a linha; só a linha que mudou é detalhada palavra por palavra,
 * e uma mudança nunca atravessa uma linha que ficou igual.
 */
export function wordDiff(before, after) {
  const out = [];
  const push = (type, text) => {
    if (!text) return;
    const last = out.at(-1);
    if (last?.type === type) last.text += text;
    else out.push({ type, text });
  };
  const lines = (t) => String(t ?? '').split(/(?<=\n)/).filter(Boolean);
  const ops = alignTokens(lines(before), lines(after));
  let dels = [];
  let adds = [];
  const flush = () => {
    const pairs = Math.min(dels.length, adds.length);
    for (let k = 0; k < pairs; k += 1) diffWords(dels[k], adds[k], push);
    push('del', dels.slice(pairs).join(''));
    push('add', adds.slice(pairs).join(''));
    dels = [];
    adds = [];
  };
  for (const [type, text] of ops) {
    if (type === 'del') dels.push(text);
    else if (type === 'add') adds.push(text);
    else { flush(); push('same', text); }
  }
  flush();
  return out;
}

/**
 * Uma frase dizendo o que tira o item da fase atual e quem faz, conforme as
 * regras do servidor (queueOf e journeyOf em productionRoom.ts).
 */
export function phaseHint(item) {
  if (!item?.journey) return null;
  const { journey, status } = item;
  if (journey === 'roteiro') {
    if (status === 'Ajustar') return `O ${item.origin_bot || 'bot'} está refazendo o roteiro com o seu ajuste. Volta para você quando ele mandar a versão nova.`;
    return 'Aprovar leva para a Gravação. Pedir ajuste manda para a aba Ajustar até o bot refazer.';
  }
  if (journey === 'gravacao') return 'Vai para a Edição quando você subir o vídeo gravado (ou o link do Drive). O Reels Editor é avisado na hora.';
  if (journey === 'edicao') return 'O Reels Editor está editando o vídeo gravado. Quando ele entregar, o vídeo aparece aqui para você aprovar.';
  if (journey === 'video') {
    if (status === 'Ajustar') return 'O Reels Editor está refazendo com os seus ajustes. Volta para você quando ele mandar a versão nova.';
    if (status === 'Aprovado') return 'No Material: o Instagram Magnet monta a página do Notion, você escolhe o dia e o Social Media monta a DM no Gaio e agenda. Sai daqui quando for para Agendado.';
    if (status === 'Agendado') return 'Agendado. Sai daqui quando for publicado.';
    if (status === 'Aguardando Victor') return 'Aprovar leva para o Material. Pedir ajuste manda de volta ao Reels Editor. Voltar para Gravação descarta este vídeo e pede uma gravação nova.';
  }
  return null;
}
