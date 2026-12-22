// Lógica pura da Edge Function production-room (tela de revisão do Victor na
// Sala de Produção). Sem Deno nem rede aqui: o index.ts injeta o banco e o
// storage em `RoomDeps`, e os testes do Vitest injetam versões falsas.
//
// Sem PIN e sem login (decisão do Felipe, 02/12): o navegador manda o perfil
// logado no app como `reviewer`, e ele precisa estar em REVIEWERS.

import {
  BUCKET, CONTENT_KINDS, type EditNoteForBot, FUNNEL_STAGES, isPlaybookLabBot, PLAYBOOKLAB_BOTS, MAX_UPLOAD_BYTES, noteTime, notesForBot, REPOS_BOT, SECOND_BRAIN_BOT, type SentNoteRow, type StoredObject, UPLOAD_URL_TTL_SECONDS,
  constantTimeEqual,
} from './productionInbox.ts';
import { ruleProblem, shouldAlert, type GaioRead, type RuleCheckRow, type RuleToCheck } from './gaioRule.ts';
import { PROTECTED_WORKFLOWS, type BuildResult, type RuleStage, type RuleToBuild } from './gaioWriter.ts';
export { type EditNoteForBot, noteTime, notesForBot, REPOS_BOT, SECOND_BRAIN_BOT, type SentNoteRow };
import {
  handleIdeaRequest,
  IDEA_REQUEST_ACTIONS,
  type IdeaRequestDeps,
  type IdeaWebhookPayload,
  isIdeaRequestAction,
} from './ideaRequests.ts';
import { handleReference, isReferenceAction, type ReferenceDeps, type ReferenceWebhookPayload } from './contentReferences.ts';
import { handleNewIdea, isNewIdeaAction, type NewIdeaDeps, type NewIdeaWebhookPayload } from './newIdeas.ts';
import { handleVideo, isReposVideo, isVideoAction, videoEvent, type VideoDeps } from './videoSchedule.ts';
import { handlePublication, isPublicationAction, type PublicationDeps, type PublicationContext } from './publications.ts';
import { handleMedia, isMediaAction, type MediaDeps, type MediaFeedRow, type MediaWebhookPayload } from './mediaStudio.ts';

export { BUCKET };

/** Espelho de BOT_REVIEWERS em src/teamConfig.js (um teste garante que são iguais). */
export const REVIEWERS = ['Victor', 'Felipe'] as const;

/** Mesma lista do CHECK de status da Fase 1. */
export const STATUSES = [
  'Not started', 'In progress', 'Em edição', 'Ready to publish', 'Programado',
  'Published', 'Cancelled',
  'Aguardando Victor', 'Aprovado', 'Ajustar', 'Reprovado', 'Agendado',
] as const;

export const DECISIONS = ['approve', 'adjust', 'reject'] as const;
export type Decision = typeof DECISIONS[number];

/**
 * O que o Victor pode pedir a partir de um roteiro, e o bot que monta cada um
 * (nomes do BOT_INBOX_KEYS). Espelho do CHECK e da RPC request_content_derivative
 * (migração 20261204120000); a prova em supabase/tests confere que batem.
 */
// Sem carrossel (Felipe, 04/12): a partir do roteiro o Victor pede só post tweet e
// Reels com avatar. O banco ainda aceita 'carrossel', mas nada oferece.
export const DERIVATIVE_BOTS = {
  post_tweet: 'Carrossel Twitter',
  reels_avatar: 'Reels Avatar',
} as const;
export type DerivativeKind = keyof typeof DERIVATIVE_BOTS;
export const DERIVATIVE_KINDS = Object.keys(DERIVATIVE_BOTS) as DerivativeKind[];

/**
 * O Victor grava o roteiro e sobe o vídeo no hub: vira pedido de Reels editado
 * para o Reels Editor, com o vídeo junto (recording_path). Não sai pelo
 * request_derivative: sem o vídeo não há o que editar (RPC
 * request_recording_edit, migração 20261207130000).
 */
export const RECORDING_KIND = 'reels_editado';

/**
 * Post transacional do LinkedIn (Felipe, 10/12/2026): o bot recebe o tema do
 * Felipe, escreve a copy e faz o GIF. Tem página própria no hub (Transacional),
 * então fica fora da lista e das contagens da Revisão dos bots, e a decisão
 * vai direto ao bot dono: nem Showrunner nem Social Media (que agenda o Instagram).
 */
export const LINKEDIN_KIND = 'post_linkedin';
/** Post de fundo de funil (página Fundo de funil): mesmas regras do transacional, página separada. */
export const LINKEDIN_FUNNEL_KIND = 'post_linkedin_fundo';
/** Cheat sheet / one-pager de vendas (página Cheat sheet, daily de 14/12/2026): PDF ou imagem para baixar. */
export const CHEAT_SHEET_KIND = 'cheat_sheet';
/** Capas do vídeo longo do YouTube (página YouTube, 21/12/2026): 5 capas (cover_option) e 5 títulos (caption_options), em pares pela ordem. */
export const YOUTUBE_COVER_KIND = 'capa_youtube';
/**
 * Tipos com página própria no hub: ficam fora da Revisão dos bots e a decisão
 * vai direto ao bot dono, sem Showrunner nem Social Media.
 */
const OWN_PAGE_KINDS: readonly (string | null | undefined)[] = [LINKEDIN_KIND, LINKEDIN_FUNNEL_KIND, CHEAT_SHEET_KIND, YOUTUBE_COVER_KIND];
const hasOwnPage = (row: { content_kind: string | null }) => OWN_PAGE_KINDS.includes(row.content_kind);
const isLinkedinPost = (row: { content_kind: string | null }) => row.content_kind === LINKEDIN_KIND || row.content_kind === LINKEDIN_FUNNEL_KIND;
/** Página PlaybookLab: Instagram da Playbook Lab, com os bots de PLAYBOOKLAB_BOTS. */
export const PLAYBOOKLAB_PAGE = 'playbooklab';
type PageRow = { content_kind: string | null; origin_bot?: string | null; status?: string };
/** Roteiro aprovado vai para a esteira dos vídeos (Gravação, Edição, Material) na página Instagram. */
const inVideoLine = (row: PageRow) => row.content_kind === 'roteiro' && row.status === 'Aprovado';
/**
 * A página do hub onde o item mora; null = Instagram (Revisão dos bots). O Segundo Cérebro
 * vem antes do LinkedIn: o post do LinkedIn dele mora na página dele.
 */
const pageOf = (row: PageRow) => (row.origin_bot === SECOND_BRAIN_BOT && !inVideoLine(row) ? SECOND_BRAIN_BOT
  : isPlaybookLabBot(row.origin_bot) ? PLAYBOOKLAB_PAGE
  : hasOwnPage(row) ? row.content_kind
  : row.origin_bot === REPOS_BOT ? REPOS_BOT : null);
export const RECORDING_BOT = 'Reels Editor';
/** Tipo do vídeo -> extensão do path. O bucket bot-deliveries aceita os dois. */
/**
 * Fila "Gravação" da Revisão: roteiro aprovado que ainda não teve o vídeo
 * enviado ao Reels Editor. Não é status: o roteiro continua Aprovado e sai
 * da fila quando a gravação é enviada. Lead Magnet é roteiro mas não se grava.
 */
export const RECORDING_QUEUE = 'gravacao';
const NOT_RECORDED_BOTS = ['Lead Magnet'];
export function needsRecording(row: { id: string; status: string; content_kind: string | null; origin_bot: string | null }, recorded: Set<string>) {
  return row.content_kind === 'roteiro' && row.status === 'Aprovado' && !NOT_RECORDED_BOTS.includes(row.origin_bot ?? '') && !recorded.has(row.id);
}

/**
 * Etapa do conteúdo gravado, para o card mostrar a continuação:
 * roteiro (Victor ainda revisa) -> gravacao (aprovado, falta gravar) ->
 * edicao (gravado, com o Reels Editor) -> video (o vídeo editado chegou).
 * No banco são dois itens (roteiro e reels_editado ligados por parent_id);
 * na Revisão é um conteúdo só: o roteiro que já virou vídeo sai das listas.
 */
export type Journey = 'roteiro' | 'gravacao' | 'edicao' | 'video';
const JOURNEY_ROTEIRO_STATUSES = ['Aguardando Victor', 'Ajustar', 'Aprovado'];
export function journeyOf(row: { id: string; status: string; content_kind: string | null; origin_bot: string | null; parent_id?: string | null }, recorded: Set<string>): Journey | null {
  if (row.content_kind === RECORDING_KIND) return row.parent_id ? 'video' : null;
  if (row.content_kind !== 'roteiro' || NOT_RECORDED_BOTS.includes(row.origin_bot ?? '')) return null;
  if (!JOURNEY_ROTEIRO_STATUSES.includes(row.status)) return null;
  if (row.status !== 'Aprovado') return 'roteiro';
  return recorded.has(row.id) ? 'edicao' : 'gravacao';
}
/** Uma volta para a Gravação (content_recording_resets): a versão do vídeo editado que já existia. */
export type ResetRow = { source_item_id: string; video_version: number | null; reset_at: string };
/**
 * Um card por conteúdo gravado:
 * - continued: roteiros cujo vídeo editado vale (o card é o do vídeo);
 * - hidden: o que sai das listas (esses roteiros e o vídeo antigo de quem voltou para a Gravação);
 * - recorded: roteiros que não estão na fila de Gravação (pedido aberto ao Reels Editor, ou vídeo que vale).
 * Depois de "Voltar para Gravação" o vídeo só vale de novo quando o Reels Editor
 * entrega uma versão mais nova que a guardada na volta.
 */
export function recordingView(rows: FacetRow[], requested: Iterable<string>, resets: ResetRow[] = []) {
  const lastReset = new Map<string, ResetRow>();
  for (const r of resets) {
    const prev = lastReset.get(r.source_item_id);
    if (!prev || r.reset_at > prev.reset_at) lastReset.set(r.source_item_id, r);
  }
  const continued = new Set<string>();
  const hidden = new Set<string>();
  for (const v of rows) {
    if (v.content_kind !== RECORDING_KIND || !v.parent_id || !v.id) continue;
    const reset = lastReset.get(v.parent_id);
    if (!reset || (v.version ?? 1) > (reset.video_version ?? 0)) {
      continued.add(v.parent_id);
      hidden.add(v.parent_id);
    } else {
      hidden.add(v.id);
    }
  }
  return { recorded: new Set([...requested, ...continued]), continued, hidden };
}

/**
 * Aba Edição: o roteiro gravado esperando o Reels Editor e o vídeo editado que
 * o Victor está revisando ou pediu ajuste. Como a Gravação, não é status: quem
 * está numa fila sai das abas de status (cada conteúdo numa etapa só).
 */
export const EDIT_QUEUE = 'edicao';
const EDIT_STATUSES = ['Aguardando Victor', 'Ajustar'];
/**
 * Aba Material: vídeo editado aprovado. O Instagram Magnet monta no Notion o
 * material de quem comenta; só com ele pronto o Social Media agenda.
 */
export const MATERIAL_QUEUE = 'material';
/**
 * Aba "Ajuste feito" (Felipe, 18/12/2026): o que o bot refez depois de um ajuste
 * ou reprovação e espera o Victor. O status é Aguardando Victor; a aba só separa,
 * e Aguardando Victor fica com o que é novo.
 */
export const RETURNED_QUEUE = 'ajuste_feito';
const QUEUE_STATUS = 'Aguardando Victor';
export const MATERIAL_BOT = 'Instagram Magnet';
export const MATERIAL_EVENT = 'material_para_criar';
/** Pedido de ajuste no material já entregue (vai com o comentário e o link atual). */
export const MATERIAL_ADJUST_EVENT = 'material_para_ajustar';
const MAX_KEYWORD = 60;
/** Uma linha de content_material_events: o histórico do material. */
export type MaterialEventRow = {
  kind: 'pedido' | 'ajuste' | 'entregue' | 'editado' | 'agendar' | 'automacao' | 'dm_aprovada' | 'dm_ajuste';
  actor: string;
  comment: string | null;
  notion_url: string | null;
  keyword: string | null;
  notified: boolean | null;
  /** Por que o aviso ao bot não chegou. */
  notify_error?: string | null;
  created_at: string;
};
export type NewMaterialEvent = {
  item_id: string; kind: 'pedido' | 'ajuste' | 'agendar' | 'dm_aprovada' | 'dm_ajuste' | 'automacao'; actor: string; comment: string | null; keyword?: string; notified: boolean;
  /** Por que o aviso ao bot não chegou (null quando chegou). */
  notify_error: string | null;
};

/** A regra "comenta PALAVRA" do vídeo como o Social Media montou no Gaio (content_dm_automations). */
export type AutomationRow = {
  tool: string; workflow_id: string | null; keyword: string; dm_text: string; button_label: string | null; button_url: string;
  comment_reply: string | null; scope: 'post' | 'qualquer_post'; status: 'rascunho' | 'ligado' | 'desligado';
  reported_by: string; updated_at: string;
};
export const DM_APPROVED_EVENT = 'dm_aprovada';
export const DM_ADJUST_EVENT = 'dm_para_ajustar';
/** A conferência no Gaio achou a regra desligada ou errada (check_dm_rules). */
export const DM_RULE_PROBLEM_EVENT = 'regra_dm_com_problema';
/** O hub ligou a regra aprovada no Gaio e conferiu: o Social Media já pode agendar. */
export const DM_RULE_LIVE_EVENT = 'regra_dm_ligada';
/** A DM como o Victor aprovou (content_dm_approvals). Só existe quando quem liga a regra é o hub. */
export type NewApproval = {
  item_id: string; keyword: string; dm_text: string; button_label: string | null; button_url: string;
  comment_reply: string | null; approved_by: string; approved_at: string;
};
export type ApprovalRow = NewApproval & { rule_stage: RuleStage | null; revoked_at: string | null };
export type DmAutopilot = { enabled: boolean; updated_by: string | null; updated_at: string };
/** O que o hub usa para ligar a regra sozinho. Ausente sem o segredo GAIO_API_KEY. */
export type DmBuilder = {
  autopilot(): Promise<DmAutopilot>;
  setAutopilot(enabled: boolean, by: string): Promise<DmAutopilot>;
  getApproval(itemId: string): Promise<ApprovalRow | null>;
  saveApproval(approval: NewApproval): Promise<void>;
  /** Pediu ajuste: o hub para de mexer nessa regra até uma nova aprovação. */
  revokeApproval(itemId: string): Promise<void>;
  /** Desligou o piloto: devolve ao bot o que ainda não estava pronto. */
  releaseApprovals(): Promise<ApprovalRow[]>;
  rulesToBuild(): Promise<RuleToBuild[]>;
  build(rule: RuleToBuild, now: number): Promise<BuildResult>;
  /** Grava que a regra está no ar. false = a aprovação mudou no meio; a próxima rodada refaz. */
  saveLive(rule: RuleToBuild, workflowId: string, stage: RuleStage): Promise<boolean>;
};
export type MaterialRow = { notion_url: string; keyword: string | null; version: number; delivered_at: string; delivered_by: string };
export type MaterialPayload = {
  type: typeof MATERIAL_EVENT;
  timestamp: string;
  event: typeof MATERIAL_EVENT;
  item_id: string;
  code: string | null;
  title: string;
  /** Roteiro aprovado (o texto do vídeo, com o CTA e a palavra-chave). */
  roteiro: string | null;
  legenda: string | null;
  /** Links do roteiro e do vídeo (referência, repositórios), sem repetir. */
  links: Array<{ url: string; label?: string }>;
  reviewer: string;
};
type Queue = typeof RECORDING_QUEUE | typeof EDIT_QUEUE | typeof MATERIAL_QUEUE | typeof RETURNED_QUEUE;
export function queueOf(row: { id?: string; status: string; content_kind: string | null; origin_bot: string | null }, recorded: Set<string>): Queue | null {
  // Reels da Playbook Lab não passa por Edição nem Material: fica no status dele.
  if (isPlaybookLabBot(row.origin_bot)) return null;
  if (row.content_kind === RECORDING_KIND) {
    if (EDIT_STATUSES.includes(row.status)) return EDIT_QUEUE;
    return row.status === 'Aprovado' ? MATERIAL_QUEUE : null;
  }
  if (row.content_kind !== 'roteiro' || row.status !== 'Aprovado' || NOT_RECORDED_BOTS.includes(row.origin_bot ?? '')) return null;
  return row.id && recorded.has(row.id) ? EDIT_QUEUE : RECORDING_QUEUE;
}

/** Ajustes de edição: print no bucket, em edit-notes/<item>/. */
const NOTE_MIMES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp' };
export const MAX_NOTE_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_NOTE = 1_000;
const MAX_DM_TEXT = 1_000;
const MAX_DM_REPLY = 500;
const notePathOf = (itemId: string) => new RegExp(`^edit-notes/${itemId}/[0-9a-f-]{36}\\.(png|jpg|webp)$`);
export type EditNoteRow = {
  id: string; version: number; at_seconds: number | null; comment: string; author: string; image_path: string | null; created_at: string;
};
export type NewEditNote = { item_id: string; version: number; at_seconds: number | null; comment: string; image_path: string | null; author: string };

const RECORDING_MIMES: Record<string, string> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' };
const MB = 1024 * 1024;

export const SIGNED_URL_TTL_SECONDS = 60 * 60;
export const LIST_LIMIT = 200;
/** Novidades: no máximo isto por leitura, mais novas primeiro. */
export const NEWS_LIMIT = 50;
export const MAX_BODY_CHARS = 32 * 1024;
const MAX_COMMENT = 5_000;
const MAX_TEXT = 12_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class RoomError extends Error {
  constructor(message: string, readonly status = 400, readonly code?: string) {
    super(message);
    this.name = 'RoomError';
  }
}

// ─── entrada ────────────────────────────────────────────────────────────────

export type ListFilters = {
  status?: string;
  content_kind?: string;
  origin_bot?: string;
  platform?: string;
  queue?: Queue;
  /** Etapa do funil (página Segundo Cérebro). Filtrada aqui, não no banco. */
  funnel_stage?: string;
  /** Página com vários bots (ex.: playbooklab). */
  page?: string;
  /** Bots da página; preenchido a partir de `page`, nunca pelo navegador. */
  origin_bots?: readonly string[];
};

export type ReviewInput = {
  id: string;
  version: number;
  decision: Decision;
  comment: string | null;
  reviewer: string;
  /** Capa escolhida (path de um anexo role = cover_option), ou null. */
  cover_path: string | null;
};

export type DerivativeInput = {
  /** O roteiro de origem. */
  item_id: string;
  target_kind: DerivativeKind;
  comment: string | null;
  reviewer: string;
};

export type NotifyInput = { request_id: string; reviewer: string };
export type RecordingUploadInput = { item_id: string; mime: string; size: number; reviewer: string };
export type RecordingInput = { item_id: string; recording_path: string; comment: string | null; reviewer: string };
/** Vídeo acima do limite do Storage: o Victor cola o link do arquivo no Drive. */
export type RecordingLinkInput = { item_id: string; recording_url: string; comment: string | null; reviewer: string };
export type ResetInput = { item_id: string; reviewer: string };
/** O que reset_recording devolve (a linha do histórico + code e título do roteiro). */
export type ResetResult = {
  source_item_id: string;
  code: string | null;
  title?: string | null;
  request_id: string | null;
  video_item_id?: string | null;
  video_version?: number | null;
  reset_by?: string;
  reset_at?: string;
};
/** Aviso ao Reels Editor: o pedido de edição saiu, o Victor vai gravar de novo. */
export const RESET_EVENT = 'gravacao_cancelada';
export type ResetWebhookPayload = {
  type: typeof RESET_EVENT;
  event: typeof RESET_EVENT;
  timestamp: string;
  request_id: string;
  code: string | null;
  title: string | null;
  reset_by: string;
};
/** Aviso ao Social Media: o vídeo aprovado voltou para a Edição, não agende. */
export const REOPEN_EVENT = 'voltou_para_edicao';
export type ReopenWebhookPayload = {
  type: typeof REOPEN_EVENT;
  event: typeof REOPEN_EVENT;
  timestamp: string;
  item_id: string;
  code: string | null;
  title: string;
  version: number;
  reopened_by: string;
};
export type EditInput = {
  id: string;
  version: number;
  script: string | null;
  caption: string | null;
  editor: string;
};

export type RoomRequest =
  | { action: 'list'; filters: ListFilters }
  | { action: 'get'; id: string }
  | ({ action: 'review' } & ReviewInput)
  | ({ action: 'request_derivative' } & DerivativeInput)
  | ({ action: 'notify_request' } & NotifyInput)
  | ({ action: 'recording_upload' } & RecordingUploadInput)
  | ({ action: 'request_recording' } & RecordingInput)
  | ({ action: 'request_recording_link' } & RecordingLinkInput)
  | ({ action: 'reset_recording' } & ResetInput)
  | { action: 'reopen_edit'; id: string; reviewer: string }
  | { action: 'request_material'; id: string; reviewer: string }
  | { action: 'adjust_material'; id: string; reviewer: string; comment: string }
  | { action: 'approve_dm'; id: string; reviewer: string; dm_text?: string; comment_reply?: string | null }
  | { action: 'adjust_dm'; id: string; reviewer: string; comment: string }
  | { action: 'set_dm_autopilot'; enabled: boolean; reviewer: string }
  | { action: 'request_schedule'; id: string; reviewer: string }
  | { action: 'set_publish_slot'; id: string; reviewer: string; publish_date: string; publish_time: string }
  | { action: 'cancel_publish_slot'; id: string; reviewer: string }
  | ({ action: 'set_result' } & ResultInput)
  | ({ action: 'mark_published' } & MarkPublishedInput)
  | { action: 'unmark_published'; id: string; reviewer: string }
  | { action: 'edit_material'; id: string; reviewer: string; notion_url: string; keyword: string | null }
  | { action: 'add_edit_note'; item_id: string; version: number; at_seconds: number | null; comment: string; image_path: string | null; reviewer: string }
  | { action: 'edit_note_upload'; item_id: string; mime: string; size: number; reviewer: string }
  | { action: 'delete_edit_note'; note_id: string; reviewer: string }
  | { action: 'send_edit_notes'; id: string; version: number; reviewer: string }
  | { action: 'news'; since: string }
  | ({ action: 'edit' } & EditInput);

const ACTIONS = ['list', 'get', 'review', 'request_derivative', 'notify_request', 'recording_upload', 'request_recording', 'request_recording_link', 'reset_recording', 'reopen_edit', 'request_material', 'adjust_material', 'edit_material', 'request_schedule', 'set_publish_slot', 'cancel_publish_slot', 'approve_dm', 'adjust_dm', 'set_dm_autopilot', 'add_edit_note', 'edit_note_upload', 'delete_edit_note', 'send_edit_notes', 'news', 'edit', 'set_result', 'mark_published', 'unmark_published'];
const FIELDS: Record<string, string[]> = {
  list: ['status', 'content_kind', 'origin_bot', 'platform', 'queue', 'funnel_stage', 'page'],
  get: ['id'],
  review: ['id', 'version', 'decision', 'comment', 'reviewer', 'cover_path'],
  request_derivative: ['item_id', 'target_kind', 'comment', 'reviewer'],
  notify_request: ['request_id', 'reviewer'],
  recording_upload: ['item_id', 'mime', 'size', 'reviewer'],
  request_recording: ['item_id', 'recording_path', 'comment', 'reviewer'],
  request_recording_link: ['item_id', 'recording_url', 'comment', 'reviewer'],
  reset_recording: ['item_id', 'reviewer'],
  reopen_edit: ['id', 'reviewer'],
  request_material: ['id', 'reviewer'],
  adjust_material: ['id', 'reviewer', 'comment'],
  approve_dm: ['id', 'reviewer', 'dm_text', 'comment_reply'],
  adjust_dm: ['id', 'reviewer', 'comment'],
  set_dm_autopilot: ['enabled', 'reviewer'],
  request_schedule: ['id', 'reviewer'],
  set_publish_slot: ['id', 'reviewer', 'publish_date', 'publish_time'],
  cancel_publish_slot: ['id', 'reviewer'],
  edit_material: ['id', 'reviewer', 'notion_url', 'keyword'],
  add_edit_note: ['item_id', 'version', 'at_seconds', 'comment', 'image_path', 'reviewer'],
  edit_note_upload: ['item_id', 'mime', 'size', 'reviewer'],
  delete_edit_note: ['note_id', 'reviewer'],
  send_edit_notes: ['id', 'version', 'reviewer'],
  news: ['since'],
  edit: ['id', 'version', 'script', 'caption', 'editor'],
  set_result: ['id', 'reviewer', 'conversations_opened', 'published_url'],
  mark_published: ['id', 'reviewer', 'published_url'],
  unmark_published: ['id', 'reviewer'],
};

/** Resultado do post, anotado depois de publicar: conversas abertas e link. */
export type ResultInput = { id: string; reviewer: string; conversations_opened: number | null; published_url: string | null };
/** Já publiquei: o Victor postou fora do hub e cola o link (19/12/2026). */
export type MarkPublishedInput = { id: string; reviewer: string; published_url: string };
export const MAX_CONVERSATIONS = 10_000;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v);

function uuid(value: unknown, field = 'id'): string {
  if (typeof value !== 'string' || !UUID.test(value)) throw new RoomError(`${field} deve ser um uuid`);
  return value.toLowerCase();
}

function optionalComment(body: Obj): string | null {
  if (body.comment === undefined || body.comment === null) return null;
  if (typeof body.comment !== 'string') throw new RoomError('comment deve ser texto');
  if (body.comment.length > MAX_COMMENT) throw new RoomError(`comment passa de ${MAX_COMMENT} caracteres`);
  return body.comment.trim() || null;
}

/** Só quem decide pode pedir (mesma regra, mesma mensagem). */
function reviewerOf(body: Obj): string {
  const reviewer = body.reviewer;
  if (typeof reviewer !== 'string' || !(REVIEWERS as readonly string[]).includes(reviewer)) {
    throw new RoomError(`reviewer deve ser um destes: ${REVIEWERS.join(', ')}`, 403);
  }
  return reviewer;
}

/** Filtro opcional: ausente, null ou "" = sem filtro. */
function filter(body: Obj, field: string, max: number, allowed?: readonly string[]): string | undefined {
  const value = body[field];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new RoomError(`${field} deve ser texto`);
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > max) throw new RoomError(`${field} inválido`);
  if (allowed && !allowed.includes(trimmed)) throw new RoomError(`${field} deve ser um destes: ${allowed.join(', ')}`);
  return trimmed;
}

function currentVersion(value: unknown): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 1_000_000) {
    throw new RoomError('version deve ser o número inteiro da versão que você está vendo');
  }
  return value;
}

/** Texto editado: obrigatório no corpo; vazio ou só espaço vira null (apaga). */
function text(body: Obj, field: string): string | null {
  const value = body[field];
  if (value === null) return null;
  if (typeof value !== 'string') throw new RoomError(`${field} deve ser texto ou null`);
  if (value.length > MAX_TEXT) throw new RoomError(`${field} passa de ${MAX_TEXT} caracteres`);
  return value.trim() || null;
}

export function parseRoomRequest(body: unknown): RoomRequest {
  if (!isObj(body)) throw new RoomError('O corpo precisa ser um objeto JSON');
  const action = body.action;
  if (typeof action !== 'string' || !ACTIONS.includes(action)) {
    throw new RoomError(`Ação desconhecida. Use uma destas: ${[...ACTIONS, ...IDEA_REQUEST_ACTIONS].join(', ')}`);
  }
  const extra = Object.keys(body).filter((k) => k !== 'action' && !FIELDS[action].includes(k));
  if (extra.length) throw new RoomError(`Campo não aceito em ${action}: ${extra.join(', ')}`);

  if (action === 'list') {
    const filters: ListFilters = {};
    const status = filter(body, 'status', 40, STATUSES);
    const kind = filter(body, 'content_kind', 40, CONTENT_KINDS);
    const bot = filter(body, 'origin_bot', 60);
    const platform = filter(body, 'platform', 40);
    const queue = filter(body, 'queue', 20, [RECORDING_QUEUE, EDIT_QUEUE, MATERIAL_QUEUE, RETURNED_QUEUE]);
    const stage = filter(body, 'funnel_stage', 10, FUNNEL_STAGES);
    const page = filter(body, 'page', 20, [PLAYBOOKLAB_PAGE]);
    if (page) Object.assign(filters, { page, origin_bots: PLAYBOOKLAB_BOTS });
    if (queue) filters.queue = queue as Queue;
    if (stage) filters.funnel_stage = stage;
    if (status) filters.status = status;
    if (kind) filters.content_kind = kind;
    if (bot) filters.origin_bot = bot;
    if (platform) filters.platform = platform;
    return { action, filters };
  }

  if (action === 'get') return { action, id: uuid(body.id) };

  if (action === 'news') {
    const since = body.since;
    if (typeof since !== 'string' || since.length > 40 || Number.isNaN(Date.parse(since))) {
      throw new RoomError('since deve ser uma data ISO (ex.: 2026-12-05T10:00:00Z)');
    }
    return { action, since: new Date(since).toISOString() };
  }

  if (action === 'request_derivative') {
    const itemId = uuid(body.item_id, 'item_id');
    const kind = body.target_kind;
    if (typeof kind !== 'string' || !(DERIVATIVE_KINDS as string[]).includes(kind)) {
      throw new RoomError(`target_kind deve ser um destes: ${DERIVATIVE_KINDS.join(', ')}`);
    }
    const comment = optionalComment(body);
    return { action, item_id: itemId, target_kind: kind as DerivativeKind, comment, reviewer: reviewerOf(body) };
  }

  if (action === 'notify_request') {
    return { action, request_id: uuid(body.request_id, 'request_id'), reviewer: reviewerOf(body) };
  }

  if (action === 'recording_upload') {
    const itemId = uuid(body.item_id, 'item_id');
    const mime = body.mime;
    if (typeof mime !== 'string' || !RECORDING_MIMES[mime]) {
      throw new RoomError('O vídeo precisa ser MP4 ou MOV (mime video/mp4 ou video/quicktime)');
    }
    const size = body.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) {
      throw new RoomError('size deve ser o tamanho do vídeo em bytes');
    }
    const reviewer = reviewerOf(body);
    if (size > MAX_UPLOAD_BYTES) throw new RoomError(tooLarge(size), 413, 'too_large');
    return { action, item_id: itemId, mime, size, reviewer };
  }

  if (action === 'request_recording') {
    const itemId = uuid(body.item_id, 'item_id');
    const path = body.recording_path;
    if (typeof path !== 'string' || !recordingPathOf(itemId).test(path)) {
      throw new RoomError('recording_path deve ser o path devolvido por recording_upload para este roteiro');
    }
    const comment = optionalComment(body);
    return { action, item_id: itemId, recording_path: path, comment, reviewer: reviewerOf(body) };
  }

  if (action === 'add_edit_note') {
    const itemId = uuid(body.item_id, 'item_id');
    const version = currentVersion(body.version);
    const at = body.at_seconds;
    if (at !== undefined && at !== null && (typeof at !== 'number' || !Number.isInteger(at) || at < 0 || at > 24 * 3600)) {
      throw new RoomError('at_seconds deve ser o segundo do vídeo (inteiro, 0 ou mais)');
    }
    const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
    if (!comment) throw new RoomError('Escreva o ajuste');
    if (comment.length > MAX_NOTE) throw new RoomError(`O ajuste passa de ${MAX_NOTE} caracteres`);
    const image = body.image_path;
    if (image !== undefined && image !== null && (typeof image !== 'string' || !notePathOf(itemId).test(image))) {
      throw new RoomError('image_path deve ser o path devolvido por edit_note_upload para este vídeo');
    }
    return { action, item_id: itemId, version, at_seconds: typeof at === 'number' ? at : null, comment, image_path: (image as string) ?? null, reviewer: reviewerOf(body) };
  }

  if (action === 'edit_note_upload') {
    const itemId = uuid(body.item_id, 'item_id');
    const mime = body.mime;
    if (typeof mime !== 'string' || !NOTE_MIMES[mime]) throw new RoomError('O print precisa ser PNG, JPG ou WEBP');
    const size = body.size;
    if (typeof size !== 'number' || !Number.isInteger(size) || size < 1) throw new RoomError('size deve ser o tamanho do print em bytes');
    const reviewer = reviewerOf(body);
    if (size > MAX_NOTE_IMAGE_BYTES) throw new RoomError(`O print tem ${Math.ceil(size / MB)} MB e o limite é ${MAX_NOTE_IMAGE_BYTES / MB} MB`, 413, 'too_large');
    return { action, item_id: itemId, mime, size, reviewer };
  }

  if (action === 'delete_edit_note') {
    return { action, note_id: uuid(body.note_id, 'note_id'), reviewer: reviewerOf(body) };
  }

  if (action === 'send_edit_notes') {
    return { action, id: uuid(body.id), version: currentVersion(body.version), reviewer: reviewerOf(body) };
  }

  if (action === 'reopen_edit' || action === 'request_material' || action === 'request_schedule' || action === 'cancel_publish_slot') {
    return { action, id: uuid(body.id), reviewer: reviewerOf(body) };
  }

  // Dia e hora do post, escolhidos no hub: o Social Media agenda neles.
  if (action === 'set_publish_slot') {
    const date = typeof body.publish_date === 'string' ? body.publish_date.trim() : '';
    const day = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T12:00:00Z`) : null;
    if (!day || Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== date) throw new RoomError('Escolha o dia de publicação');
    const time = typeof body.publish_time === 'string' ? body.publish_time.trim() : '';
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new RoomError('Escolha a hora de publicação (HH:MM)');
    return { action, id: uuid(body.id), reviewer: reviewerOf(body), publish_date: date, publish_time: time };
  }

  // Resultado do post (fundo de funil): quantas conversas abriu e o link publicado.
  if (action === 'set_result') {
    const n = body.conversations_opened;
    if (n !== null && n !== undefined && (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n > MAX_CONVERSATIONS)) {
      throw new RoomError(`conversations_opened deve ser um número inteiro de 0 a ${MAX_CONVERSATIONS}`);
    }
    const raw = typeof body.published_url === 'string' ? body.published_url.trim() : '';
    if (body.published_url !== undefined && body.published_url !== null && typeof body.published_url !== 'string') {
      throw new RoomError('published_url deve ser texto');
    }
    if (raw && (!/^https:\/\/\S+$/.test(raw) || raw.length > 2000)) throw new RoomError('O link publicado precisa começar com https://');
    return { action, id: uuid(body.id), reviewer: reviewerOf(body), conversations_opened: (n as number | null | undefined) ?? null, published_url: raw || null };
  }

  // Já publiquei: postou direto no LinkedIn; o link é obrigatório.
  if (action === 'mark_published') {
    if (typeof body.published_url !== 'string') throw new RoomError('Cole o link do post publicado');
    const url = body.published_url.trim();
    if (!/^https:\/\/[^/\s?#]+\S*$/.test(url) || url.length > 2000) throw new RoomError('O link publicado precisa começar com https://');
    return { action, id: uuid(body.id), reviewer: reviewerOf(body), published_url: url };
  }

  // Desfazer o Já publiquei: volta para a etapa de antes.
  if (action === 'unmark_published') return { action, id: uuid(body.id), reviewer: reviewerOf(body) };

  // Aprovar a DM, com o texto que o Victor editou no hub se veio.
  if (action === 'approve_dm') {
    const base = { action, id: uuid(body.id), reviewer: reviewerOf(body) } as const;
    if (body.dm_text === undefined) return base;
    const dm_text = typeof body.dm_text === 'string' ? body.dm_text.trim() : '';
    if (!dm_text) throw new RoomError('Escreva a mensagem da DM');
    if (dm_text.length > MAX_DM_TEXT) throw new RoomError(`A DM passa de ${MAX_DM_TEXT} caracteres`);
    const reply = typeof body.comment_reply === 'string' ? body.comment_reply.trim() : '';
    if (reply.length > MAX_DM_REPLY) throw new RoomError(`A resposta ao comentário passa de ${MAX_DM_REPLY} caracteres`);
    return { ...base, dm_text, comment_reply: reply || null };
  }

  if (action === 'set_dm_autopilot') {
    if (typeof body.enabled !== 'boolean') throw new RoomError('enabled precisa ser true ou false');
    return { action, enabled: body.enabled, reviewer: reviewerOf(body) };
  }

  if (action === 'adjust_dm') {
    const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
    if (!comment) throw new RoomError('Escreva o que mudar na mensagem');
    if (comment.length > MAX_NOTE) throw new RoomError(`O pedido passa de ${MAX_NOTE} caracteres`);
    return { action, id: uuid(body.id), reviewer: reviewerOf(body), comment };
  }

  if (action === 'adjust_material') {
    const comment = typeof body.comment === 'string' ? body.comment.trim() : '';
    if (!comment) throw new RoomError('Escreva o que mudar no material');
    if (comment.length > MAX_NOTE) throw new RoomError(`O ajuste passa de ${MAX_NOTE} caracteres`);
    return { action, id: uuid(body.id), reviewer: reviewerOf(body), comment };
  }

  if (action === 'edit_material') {
    const url = typeof body.notion_url === 'string' ? body.notion_url.trim() : '';
    if (!/^https:\/\/\S+$/.test(url)) throw new RoomError('O link do Notion deve começar com https://');
    const kw = body.keyword;
    if (kw !== undefined && kw !== null && typeof kw !== 'string') throw new RoomError('keyword deve ser texto ou null');
    const keyword = typeof kw === 'string' ? kw.trim() || null : null;
    if (keyword && keyword.length > MAX_KEYWORD) throw new RoomError(`A palavra-chave passa de ${MAX_KEYWORD} caracteres`);
    return { action, id: uuid(body.id), reviewer: reviewerOf(body), notion_url: url, keyword };
  }

  if (action === 'reset_recording') {
    return { action, item_id: uuid(body.item_id, 'item_id'), reviewer: reviewerOf(body) };
  }

  if (action === 'request_recording_link') {
    const itemId = uuid(body.item_id, 'item_id');
    const url = driveFileUrl(body.recording_url);
    if (!url) {
      throw new RoomError('recording_url deve ser o link de um arquivo do Google Drive (Compartilhar → Copiar link), com acesso "Qualquer pessoa com o link"');
    }
    const comment = optionalComment(body);
    return { action, item_id: itemId, recording_url: url, comment, reviewer: reviewerOf(body) };
  }

  // review e edit
  const id = uuid(body.id);
  const version = currentVersion(body.version);
  if (action === 'edit') {
    const editor = body.editor;
    if (typeof editor !== 'string' || !(REVIEWERS as readonly string[]).includes(editor)) {
      throw new RoomError(`editor deve ser um destes: ${REVIEWERS.join(', ')}`, 403);
    }
    return { action, id, version, script: text(body, 'script'), caption: text(body, 'caption'), editor };
  }

  // review
  const decision = body.decision;
  if (typeof decision !== 'string' || !(DECISIONS as readonly string[]).includes(decision)) {
    throw new RoomError(`decision deve ser uma destas: ${DECISIONS.join(', ')}`);
  }
  const comment = optionalComment(body);
  if (decision !== 'approve' && !comment) {
    throw new RoomError('Comentário obrigatório para pedir ajuste ou reprovar');
  }
  const reviewer = reviewerOf(body);
  let coverPath: string | null = null;
  if (body.cover_path !== undefined && body.cover_path !== null && body.cover_path !== '') {
    if (typeof body.cover_path !== 'string' || body.cover_path.length > 300 || !/^items\/[\w./-]+$/.test(body.cover_path)) {
      throw new RoomError('cover_path deve ser o path de uma das opções de capa');
    }
    coverPath = body.cover_path;
  }
  return { action: 'review', id, version, decision: decision as Decision, comment, reviewer, cover_path: coverPath };
}

function tooLarge(bytes: number): string {
  return `O vídeo tem ${Math.ceil(bytes / MB)} MB e o limite é ${MAX_UPLOAD_BYTES / MB} MB. Exporte em 1080p ou corte o vídeo e envie de novo.`;
}

/** Path que recording_upload gera para este roteiro: recordings/<roteiro>/<uuid>.<mp4|mov>. */
function recordingPathOf(itemId: string): RegExp {
  return new RegExp(`^recordings/${itemId}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(mp4|mov)$`);
}

/**
 * Link de arquivo do Drive no formato padrão (…/file/d/<id>/view), ou null.
 * Aceita /file/d/<id>, open?id= e uc?id=; recusa pasta e outro host.
 */
export function driveFileUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  let url: URL;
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

const recordingMime = (path: string) => (path.endsWith('.mov') ? 'video/quicktime' : 'video/mp4');

// ─── formato dos dados ──────────────────────────────────────────────────────

export type Attachment = {
  kind?: string;
  provider?: string;
  url?: string | null;
  path?: string | null;
  cover_url?: string | null;
  order?: number;
  [key: string]: unknown;
};

export type ItemRow = {
  id: string;
  code: string | null;
  content_kind: string | null;
  /** Etapa do funil que o bot marcou (topo, meio, fundo). */
  funnel_stage?: string | null;
  origin_bot: string | null;
  title: string;
  status: string;
  platform: string | null;
  version: number;
  publish_date: string | null;
  /** Hora do post (HH:MM, Brasília), escolhida no hub junto com o dia. */
  publish_time?: string | null;
  created_at: string;
  updated_at?: string | null;
  parent_id: string | null;
  attachments: Attachment[] | null;
  cover_path?: string | null;
  script?: string | null;
  caption?: string | null;
  source_links?: unknown[] | null;
  inspiration?: unknown[] | null;
  scheduled_at?: string | null;
  published_url?: string | null;
  published_by_hand_from?: string | null;
  status_changed_at?: string | null;
  caption_options?: unknown[] | null;
  /** Rótulos do bot (fundo de funil): {angulo, modelo, pedido}. */
  meta?: Record<string, unknown> | null;
  /** Conversas/reuniões que o post abriu, anotado no hub. */
  conversations_opened?: number | null;
};

export type VersionRow = { version: number; snapshot: Record<string, unknown>; created_by: string | null; created_at: string };
export type ReviewRow = { id: string; version: number; decision: string; comment: string | null; reviewer: string; created_at: string };
/** Andamento que o bot marcou (content_item_progress, ação set_progress da inbox). */
export type ProgressRow = {
  item_id: string;
  version: number;
  bot: string;
  status: 'recebido' | 'em_producao' | 'bloqueado';
  message: string | null;
  created_at: string;
};
/** Uma linha de v_content_news. */
export type NewsRow = {
  item_id: string;
  code: string | null;
  content_kind: string | null;
  origin_bot: string | null;
  title: string;
  kind: 'nova_versao' | 'agendado' | 'publicado' | 'bloqueado';
  version: number;
  at: string;
  detail: string | null;
};
/** Uma linha de content_production_requests (created só vem da RPC). */
export type RequestRow = {
  id: string;
  source_item_id: string;
  target_kind: string;
  target_bot: string;
  comment: string | null;
  requested_by: string;
  created_at: string;
  /** Só no pedido de Reels editado: o vídeo que o Victor subiu. */
  recording_path?: string | null;
  /** Ou, para vídeo grande demais para o Storage: o link do Drive. */
  recording_url?: string | null;
  created?: boolean;
};
export type FacetRow = { id?: string; status: string; content_kind: string | null; origin_bot: string | null; platform: string | null; parent_id?: string | null; version?: number | null; funnel_stage?: string | null };

/** Colunas da lista: sem links; script e caption só viram o trecho do cartão. */
export const LIST_COLUMNS =
  'id, code, content_kind, origin_bot, title, status, platform, version, publish_date, publish_time, scheduled_at, created_at, updated_at, parent_id, attachments, cover_path, script, caption, inspiration, funnel_stage';
export const DETAIL_COLUMNS =
  `${LIST_COLUMNS}, source_links, published_url, status_changed_at, caption_options, meta, conversations_opened, published_by_hand_from`;

const EXCERPT_MAX = 240;

/** Começo do roteiro (ou da legenda) para a capa do cartão na grade. */
export function excerpt(item: Pick<ItemRow, 'script' | 'caption'>): string | null {
  const text = [item.script, item.caption].map((t) => (t ?? '').replace(/\s+/g, ' ').trim()).find(Boolean);
  if (!text) return null;
  return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX).trimEnd()}…` : text;
}

export function sortedAttachments(list: unknown): Attachment[] {
  if (!Array.isArray(list)) return [];
  return list
    .filter(isObj)
    .map((a, i) => ({ a: a as Attachment, i }))
    .sort((x, y) => (Number(x.a.order ?? 0) - Number(y.a.order ?? 0)) || x.i - y.i)
    .map(({ a }) => a);
}

const isStored = (a: Attachment) => a.provider === 'storage' && typeof a.path === 'string' && a.path.length > 0;

export const isCoverOption = (a: Attachment) => a.role === 'cover_option';

/** Capa escolhida, se ainda for uma das opções de capa do item. */
export function chosenCoverPath(item: Pick<ItemRow, 'attachments' | 'cover_path'>): string | null {
  const path = item.cover_path;
  if (!path) return null;
  return sortedAttachments(item.attachments).some((a) => isCoverOption(a) && a.path === path) ? path : null;
}

/**
 * O que a capa do cartão precisa: um path para assinar, ou uma cover_url pronta.
 * Ordem: capa escolhida, primeira imagem dos cards, cover_url de um link, primeira opção de capa.
 */
export function coverSource(item: Pick<ItemRow, 'attachments' | 'cover_path'>): { path: string } | { url: string } | null {
  const chosen = chosenCoverPath(item);
  if (chosen) return { path: chosen };
  const all = sortedAttachments(item.attachments);
  const atts = all.filter((a) => !isCoverOption(a));
  const image = atts.find((a) => a.kind === 'image' && isStored(a));
  if (image) return { path: image.path as string };
  const option = all.find((a) => isCoverOption(a) && isStored(a));
  if (option && !atts.some((a) => typeof a.cover_url === 'string')) return { path: option.path as string };
  const withCover = atts.find((a) => typeof a.cover_url === 'string' && /^https?:\/\//.test(a.cover_url));
  return withCover ? { url: withCover.cover_url as string } : null;
}

export function mediaKind(atts: Attachment[]): 'video' | 'document' | 'carousel' | 'image' | 'link' | 'none' {
  if (!atts.length) return 'none';
  if (atts.some((a) => a.kind === 'video')) return 'video';
  // PDF (o material do lead magnet): as imagens que vêm junto são apoio.
  if (atts.some((a) => a.kind === 'document')) return 'document';
  const images = atts.filter((a) => a.kind === 'image').length;
  if (images > 1) return 'carousel';
  if (images === 1) return 'image';
  return 'link';
}

const later = (a: string, b: string) => Date.parse(a) - Date.parse(b);

/**
 * Andamento que vale agora: o último que o bot marcou na versão atual, depois
 * da última decisão do Victor nessa versão. Versão nova ou decisão nova zera.
 */
export function currentProgress(
  item: Pick<ItemRow, 'version'>,
  progress: ProgressRow[],
  reviews: Array<Pick<ReviewRow, 'version' | 'created_at'>>,
) {
  const lastReview = reviews.filter((r) => r.version === item.version).map((r) => r.created_at).sort(later).at(-1);
  const row = progress
    .filter((p) => p.version === item.version && (!lastReview || later(p.created_at, lastReview) > 0))
    .sort((a, b) => later(a.created_at, b.created_at))
    .at(-1);
  return row ? { status: row.status, message: row.message, bot: row.bot, version: row.version, created_at: row.created_at } : null;
}

export type ListReview = { item_id: string; version: number; created_at: string; decision?: string; reviewer?: string };

/**
 * A versão atual voltou de um ajuste ou reprovação na anterior e ninguém
 * decidiu sobre ela ainda: o cartão da fila avisa que o bot refez.
 */
export function returnedFrom(item: Pick<ItemRow, 'version'>, reviews: ListReview[]) {
  if (item.version <= 1 || reviews.some((r) => r.version === item.version)) return null;
  const last = reviews.filter((r) => r.version === item.version - 1).sort((a, b) => later(a.created_at, b.created_at)).at(-1);
  if (!last?.decision || last.decision === 'approve') return null;
  return { from_version: last.version, decision: last.decision, reviewer: last.reviewer ?? null, at: last.created_at };
}

export type TimelineEvent = {
  kind: 'entregue' | 'decisao' | 'andamento' | 'agendado' | 'publicado';
  at: string | null;
  version: number;
  by: string | null;
  decision?: string;
  status?: string;
  text?: string | null;
  url?: string | null;
  scheduled_at?: string | null;
};

/**
 * Linha do tempo do item, da mais antiga para a mais nova: cada versão
 * entregue, cada decisão, cada andamento do bot e, no fim, agendado/publicado.
 * A versão N chegou quando a foto da N-1 foi gravada (content_item_versions).
 */
export function timelineOf(item: ItemRow, versions: VersionRow[], reviews: ReviewRow[], progress: ProgressRow[]): TimelineEvent[] {
  const dated: TimelineEvent[] = [
    { kind: 'entregue', at: item.created_at, version: 1, by: item.origin_bot },
    ...versions.map((v): TimelineEvent => ({ kind: 'entregue', at: v.created_at, version: v.version + 1, by: item.origin_bot })),
    ...reviews.map((r): TimelineEvent => ({ kind: 'decisao', at: r.created_at, version: r.version, by: r.reviewer, decision: r.decision, text: r.comment })),
    ...progress.map((p): TimelineEvent => ({ kind: 'andamento', at: p.created_at, version: p.version, by: p.bot, status: p.status, text: p.message })),
  ];
  dated.sort((a, b) => later(a.at!, b.at!));

  // Agendado e publicado são o estado atual: vêm sempre por último.
  const changedAt = item.status_changed_at ?? null;
  if (item.status === 'Agendado' || (item.status === 'Published' && item.scheduled_at)) {
    dated.push({
      kind: 'agendado', at: item.status === 'Agendado' ? changedAt : null, version: item.version, by: null,
      scheduled_at: item.scheduled_at ?? null,
    });
  }
  if (item.status === 'Published') {
    dated.push({ kind: 'publicado', at: changedAt, version: item.version, by: null, url: item.published_url ?? null });
  }
  return dated;
}

export function toCard(item: ItemRow, coverUrl: string | null, reviewCount: number) {
  const all = sortedAttachments(item.attachments);
  const atts = all.filter((a) => !isCoverOption(a));
  return {
    id: item.id,
    code: item.code,
    content_kind: item.content_kind,
    origin_bot: item.origin_bot,
    title: item.title,
    status: item.status,
    platform: item.platform,
    version: item.version,
    publish_date: item.publish_date,
    // O calendário do Agendado e o "vai ao ar" do cartão.
    publish_time: item.publish_time ?? null,
    scheduled_at: item.scheduled_at ?? null,
    created_at: item.created_at,
    updated_at: item.updated_at ?? null,
    parent_id: item.parent_id,
    funnel_stage: item.funnel_stage ?? null,
    media_kind: mediaKind(atts),
    media_count: atts.length,
    cover_option_count: all.length - atts.length,
    cover_path: chosenCoverPath(item),
    cover_url: coverUrl,
    excerpt: excerpt(item),
    review_count: reviewCount,
  };
}

/** Assina cada mídia do bucket. Mídia que não assinou fica com signed_url null. */
export function withSignedUrls(list: unknown, signed: Record<string, string>) {
  return sortedAttachments(list).map((a) => (isStored(a) ? { ...a, signed_url: signed[a.path as string] ?? null } : a));
}

export function summarizeFacets(allRows: FacetRow[], recorded: Set<string> = new Set(), hidden: Set<string> = recordingView(allRows, []).hidden) {
  const rows = allRows.filter((r) => !(r.id && hidden.has(r.id)));
  const counts: Record<string, number> = {};
  const bots = new Set<string>();
  const platforms = new Set<string>();
  const kinds = new Set<string>();
  let toRecord = 0;
  let inEdit = 0;
  let inMaterial = 0;
  for (const row of rows) {
    const queue = queueOf(row, recorded);
    if (queue === RECORDING_QUEUE) toRecord += 1;
    else if (queue === EDIT_QUEUE) inEdit += 1;
    else if (queue === MATERIAL_QUEUE) inMaterial += 1;
    else counts[row.status] = (counts[row.status] ?? 0) + 1;
    if (row.origin_bot) bots.add(row.origin_bot);
    if (row.platform) platforms.add(row.platform);
    if (row.content_kind) kinds.add(row.content_kind);
  }
  const sort = (s: Set<string>) => [...s].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  return { counts, total: rows.length, to_record: toRecord, in_edit: inEdit, in_material: inMaterial, origin_bots: sort(bots), platforms: sort(platforms), content_kinds: sort(kinds) };
}

// ─── aviso ao bot (rotina de webhook) ───────────────────────────────────────

/**
 * Rotina de webhook de um bot: um POST nessa URL acorda o bot com o corpo JSON.
 * O OpenBot recusa pedido sem assinatura válida: cada POST vai assinado com o
 * segredo de assinatura da rotina (ver signWebhook). O segredo nunca é enviado
 * e não sai daqui (nem na resposta, nem no log).
 */
export type BotWebhook = { url: string; secret: string };
/** Nome do bot (o mesmo do BOT_INBOX_KEYS) -> rotina. */
export type BotWebhooks = Record<string, BotWebhook>;

/** A plataforma dos bots: até 20 s, uma tentativa, sem nova tentativa. O OpenBot chega a levar 5 s ou mais para responder. */
export const WEBHOOK_TIMEOUT_MS = 20_000;
/**
 * Até 3 tentativas quando o OpenBot responde 429/5xx ou a rede cai (R10,
 * 14/12/2026: a rotina do Reels Editor respondeu 503 e o aviso se perdeu).
 * Espera 3 s e depois 8 s entre elas. Recusa (4xx) e timeout não repetem.
 */
export const WEBHOOK_ATTEMPTS = 3;
export const WEBHOOK_RETRY_DELAYS_MS = [3000, 8000];
export const WEBHOOK_EVENT = 'pedido_do_roteiro';
export const DECISION_EVENT = 'decisao_do_victor';
export const APPROVED_EVENT = 'aprovado_para_agendar';
/** Acorda a cada decisão: refaz o roteiro dele e repassa o ajuste ao bot dono do item. */
export const DECISION_BOT = 'Showrunner';
/** Acorda quando o Victor aprova um post: agenda no Zernio. */
export const SCHEDULING_BOT = 'Social Media';
/** Só texto: aprovado, não vai para o Instagram. */
const NOT_POSTED_KINDS = ['roteiro'];
/**
 * O Victor agenda pelo hub (bloco Publicação, via Zernio), sem o Social Media.
 * Avisar o bot também fazia o post sair duas vezes (Felipe, 14/12/2026).
 */
const HUB_SCHEDULED_KINDS = ['carrossel', 'post_tweet'];

/** Corpo do aviso, pequeno de propósito: o roteiro inteiro o bot lê na ação `requests`. */
export type WebhookPayload = {
  // type e timestamp: convenção do Standard Webhooks (o OpenBot filtra eventos pelo type).
  type: typeof WEBHOOK_EVENT;
  timestamp: string;
  event: typeof WEBHOOK_EVENT;
  request_id: string;
  code: string | null;
  target_kind: string;
  title: string;
  comment: string | null;
  requested_by: string;
};

/** Aviso de decisão: o bot lê o resto (versão inteira, capa, mídia) pela production-inbox. */
export type DecisionPayload = {
  type: typeof DECISION_EVENT;
  timestamp: string;
  event: typeof DECISION_EVENT;
  item_id: string;
  code: string | null;
  content_kind: string | null;
  origin_bot: string | null;
  title: string;
  version: number;
  decision: Decision;
  comment: string | null;
  reviewer: string;
  /** Ajustes de edição mandados juntos: minuto, comentário e print (link assinado por 1 h). */
  notes?: EditNoteForBot[];
  /** Post do LinkedIn: estilo que o Victor escolheu (path da opção) e o número dela, ou null. */
  cover_path?: string | null;
  style_option?: number | null;
};

export type ApprovedPayload = {
  type: typeof APPROVED_EVENT;
  timestamp: string;
  event: typeof APPROVED_EVENT;
  item_id: string;
  code: string | null;
  content_kind: string | null;
  title: string;
  version: number;
  publish_date: string | null;
  cover_path: string | null;
};

type BotEvent = WebhookPayload | DecisionPayload | ApprovedPayload | MaterialPayload;

const SECRET_PREFIX = 'whsec_';

/** Bytes da chave HMAC: com prefixo whsec_, o resto em base64; sem prefixo, o texto UTF-8. */
function signingKey(secret: string): Uint8Array {
  if (!secret.startsWith(SECRET_PREFIX)) return new TextEncoder().encode(secret);
  return Uint8Array.from(atob(secret.slice(SECRET_PREFIX.length)), (c) => c.charCodeAt(0));
}

function validSecret(secret: string): boolean {
  try {
    return signingKey(secret).length > 0;
  } catch {
    return false;
  }
}

/**
 * Cabeçalhos de assinatura do aviso. ÚNICO lugar que sabe o esquema: para
 * trocar (outro cabeçalho, outro algoritmo), mude só esta função e o teste
 * dela. Esquema atual: Standard Webhooks (o mais comum; ainda falta conferir
 * na tela da rotina do OpenBot):
 *   webhook-id: id único do envio
 *   webhook-timestamp: segundos Unix
 *   webhook-signature: v1,<base64 do HMAC-SHA256 de "{id}.{timestamp}.{corpo}">
 * `rawBody` tem que ser exatamente o texto enviado no POST.
 */
export async function signWebhook(rawBody: string, secret: string, timestampMs: number, id: string): Promise<Record<string, string>> {
  const timestamp = String(Math.floor(timestampMs / 1000));
  const key = await crypto.subtle.importKey('raw', signingKey(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${rawBody}`)));
  return {
    'webhook-id': id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${btoa(String.fromCharCode(...mac))}`,
  };
}

/**
 * Lê o segredo BOT_WEBHOOKS ({"<bot>": {"url", "secret"}}). Ausente = nenhum
 * bot é avisado na hora. JSON inválido, ou entrada sem url https e secret
 * válido, = sem aviso para aquele bot, com um aviso no log (só o nome do bot).
 * Nunca lança: o pedido não falha por isso.
 */
export function parseBotWebhooks(raw: string | undefined | null, warn: (message: string) => void, name = 'BOT_WEBHOOKS'): BotWebhooks {
  if (!raw || !raw.trim()) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    warn(`production-room: ${name} não é um JSON válido; os bots dele não serão avisados na hora`);
    return {};
  }
  if (!isObj(parsed)) {
    warn(`production-room: ${name} precisa ser um objeto {"<bot>": {"url", "secret"}}; os bots dele não serão avisados na hora`);
    return {};
  }
  const out: BotWebhooks = {};
  for (const [bot, entry] of Object.entries(parsed)) {
    const url = isObj(entry) ? entry.url : undefined;
    const secret = isObj(entry) && typeof entry.secret === 'string' ? entry.secret.trim() : '';
    if (typeof url !== 'string' || !/^https:\/\/\S+$/.test(url) || !secret || !validSecret(secret)) {
      warn(`production-room: ${name} de "${bot}" precisa de url https e secret; esse bot não será avisado na hora`);
      continue;
    }
    out[bot] = { url, secret };
  }
  return out;
}

/**
 * Junta as rotinas de todos os segredos BOT_WEBHOOKS e BOT_WEBHOOKS_<bot>.
 * Um segredo por bot deixa trocar a rotina de um sem reescrever (nem ler) as
 * dos outros. No mesmo bot, o BOT_WEBHOOKS_* ganha do BOT_WEBHOOKS.
 */
export function botWebhooksFromEnv(env: Record<string, string | undefined>, warn: (message: string) => void): BotWebhooks {
  const perBot = Object.keys(env).filter((k) => k.startsWith('BOT_WEBHOOKS_')).sort();
  return Object.assign({}, ...['BOT_WEBHOOKS', ...perBot].map((name) => parseBotWebhooks(env[name], warn, name)));
}

export function webhookPayload(request: RequestRow, roteiro: Pick<ItemRow, 'code' | 'title'>): WebhookPayload {
  return {
    type: WEBHOOK_EVENT,
    timestamp: new Date().toISOString(),
    event: WEBHOOK_EVENT,
    request_id: request.id,
    code: roteiro.code,
    target_kind: request.target_kind,
    title: roteiro.title,
    comment: request.comment,
    requested_by: request.requested_by,
  };
}

/**
 * Acorda o bot pela rotina de webhook. true só com resposta 2xx. Sem rotina,
 * resposta de erro, rede fora ou mais de 20 s: false, e o bot vê o pedido na
 * próxima consulta de `requests`. Nunca lança.
 */
type AnyBotPayload = BotEvent | IdeaWebhookPayload | ReferenceWebhookPayload | NewIdeaWebhookPayload | ResetWebhookPayload | ReopenWebhookPayload | MediaWebhookPayload;

/** Avisa o bot. false = não chegou (o motivo vai para o log). */
export async function notifyBot(deps: RoomDeps, bot: string, payload: AnyBotPayload): Promise<boolean> {
  return (await notifyBotWhy(deps, bot, payload)).ok;
}

/** Como notifyBot, mas diz por que o aviso não chegou (o hub grava no histórico do material). */
export async function notifyBotWhy(
  deps: RoomDeps, bot: string, payload: AnyBotPayload, deliveryId = `msg_${crypto.randomUUID()}`,
): Promise<{ ok: boolean; reason: string | null; transient?: boolean }> {
  const hook = deps.webhooks[bot];
  if (!hook) {
    deps.warn(`production-room: sem rotina de webhook para "${bot}" no BOT_WEBHOOKS; o bot vê na próxima consulta`);
    return { ok: false, reason: 'O hub não tem a rotina de webhook deste bot' };
  }
  // Assina exatamente o texto que vai no corpo.
  const body = JSON.stringify(payload);
  let signature: Record<string, string>;
  try {
    signature = await signWebhook(body, hook.secret, Date.now(), deliveryId);
  } catch (error) {
    deps.warn(`production-room: não consegui assinar o aviso para "${bot}" (${(error as Error)?.name || 'erro'}); o bot vê na próxima consulta`);
    return { ok: false, reason: 'O segredo da rotina deste bot está errado no hub' };
  }
  let last: { ok: false; reason: string; log: string; retry: boolean; transient: boolean } | null = null;
  for (let attempt = 1; attempt <= WEBHOOK_ATTEMPTS; attempt++) {
    if (attempt > 1) await (deps.sleep ?? sleep)(WEBHOOK_RETRY_DELAYS_MS[attempt - 2]);
    const result = await postOnce(deps, hook.url, body, signature);
    if (result.ok) return { ok: true, reason: null };
    last = result;
    if (!result.retry) break;
  }
  const tries = last!.retry ? ` (${WEBHOOK_ATTEMPTS} tentativas)` : '';
  deps.warn(`production-room: ${last!.log.replace('{bot}', `"${bot}"`)}${tries}; o bot vê na próxima consulta`);
  return { ok: false, reason: last!.reason, transient: last!.transient };
}

/** Erro passageiro do OpenBot (fora do ar, sobrecarregado): vale tentar de novo. */
const RETRY_STATUS = (status: number) => status === 429 || status >= 500;

/** Um POST na rotina. `retry`: vale tentar de novo. Timeout não repete: o bot pode ter recebido. */
async function postOnce(deps: RoomDeps, url: string, body: string, signature: Record<string, string>) {
  // Os 20 s contam só o POST.
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new Error('timeout'));
    }, WEBHOOK_TIMEOUT_MS);
  });
  try {
    const res = await Promise.race([
      deps.postWebhook(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...signature },
        body,
        signal: controller.signal,
      }),
      timeout,
    ]);
    if (res.status >= 200 && res.status < 300) return { ok: true as const };
    // O motivo da recusa vem no corpo da resposta (texto do OpenBot, não tem o nosso segredo).
    const detail = res.detail ? `: ${res.detail.slice(0, 300)}` : '';
    return {
      ok: false as const,
      retry: RETRY_STATUS(res.status),
      transient: RETRY_STATUS(res.status),
      log: `a rotina de {bot} respondeu HTTP ${res.status}${detail}`,
      reason: `HTTP ${res.status}${detail}`.slice(0, 300),
    };
  } catch (error) {
    // Só o tipo do erro: a mensagem do fetch pode trazer a URL da rotina.
    const aborted = controller.signal.aborted;
    const name = (error as Error)?.name || 'erro';
    return {
      ok: false as const,
      retry: !aborted,
      // Sem resposta: só vale repetir mais tarde com o mesmo número de aviso.
      transient: true,
      log: aborted ? `o aviso para {bot} passou de ${WEBHOOK_TIMEOUT_MS / 1000} s` : `o aviso para {bot} falhou (${name})`,
      reason: aborted ? `O bot não respondeu em ${WEBHOOK_TIMEOUT_MS / 1000} s` : `Falha de rede (${name})`,
    };
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// ─── execução ───────────────────────────────────────────────────────────────

/**
 * Opções de copy depois que o time edita ou escolhe a copy: a que ficou no post
 * vira a opção 1 (Felipe, 18/12/2026). Escolheu uma opção: ela sobe. Editou o
 * texto de uma opção: o texto novo entra no lugar dela, em primeiro. Editou um
 * texto que não era opção: entra em primeiro. Devolve null quando nada muda.
 */
export function optionsAfterEdit(options: unknown, before: string | null, after: string | null): string[] | null {
  const list = Array.isArray(options) ? options.filter((o): o is string => typeof o === 'string' && o.trim() !== '') : [];
  const text = (after ?? '').trim();
  if (list.length < 2 || !text) return null;
  const norm = (t: string | null) => (t ?? '').trim();
  const at = list.findIndex((o) => norm(o) === text);
  let next: string[];
  if (at >= 0) next = [list[at], ...list.filter((_, i) => i !== at)];
  else {
    const old = list.findIndex((o) => norm(o) === norm(before));
    const rest = old >= 0 ? list.filter((_, i) => i !== old) : list;
    next = [after as string, ...rest].slice(0, 5);
  }
  return next.every((o, i) => o === list[i]) && next.length === list.length ? null : next;
}

export type RoomDeps = {
  /** Itens com origin_bot preenchido, filtrados, mais recentes primeiro, até `limit`. */
  listItems(filters: ListFilters, limit: number): Promise<ItemRow[]>;
  /** Roteiros que já tiveram a gravação enviada (pedido reels_editado) ou já têm o Reels editado entregue. */
  recordedItemIds(): Promise<string[]>;
  /** Histórico de "Voltar para Gravação" (content_recording_resets). */
  recordingResets?(): Promise<ResetRow[]>;
  /** reset_recording: guarda o pedido de edição no histórico e apaga o pedido. */
  resetRecording?(input: ResetInput): Promise<ResetResult>;
  /** Vídeos que já têm material (content_materials). */
  materialItemIds?(): Promise<string[]>;
  /** Nome e foto dos criadores de referência (reference_creators) por @. */
  creatorsByHandle?(handles: string[]): Promise<CreatorRow[]>;
  getMaterial?(itemId: string): Promise<MaterialRow | null>;
  /** Histórico do material (content_material_events), do mais antigo ao mais novo. */
  getMaterialEvents?(itemId: string): Promise<MaterialEventRow[]>;
  /** A regra do Gaio relatada pelo Social Media (null = ainda não relatou). */
  getAutomation?(itemId: string): Promise<AutomationRow | null>;
  /** Última conferência da regra no Gaio (null = ainda não conferida). */
  getRuleCheck?(itemId: string): Promise<RuleCheckRow | null>;
  /** Reels com palavra-chave agendados ou recém-publicados (RPC dm_rules_to_check). */
  rulesToCheck?(): Promise<RuleToCheck[]>;
  /** Lê a regra no Gaio. Ausente sem o segredo GAIO_API_KEY. */
  readGaioRule?(workflowId: string): Promise<GaioRead>;
  saveRuleCheck?(row: { item_id: string; problem: string | null; checked_at: string; alerted_at: string | null }): Promise<void>;
  dmBuilder?: DmBuilder;
  /** Continua depois da resposta (EdgeRuntime.waitUntil). */
  background?(work: Promise<unknown>): void;
  /** Grava um pedido ou ajuste no histórico do material. */
  addMaterialEvent?(event: NewMaterialEvent): Promise<void>;
  /** edit_material: o Victor troca o link e a palavra-chave (RPC edit_material). */
  editMaterial?(input: { id: string; reviewer: string; notion_url: string; keyword: string | null }): Promise<MaterialRow>;
  /** set_publish_slot: grava o dia e a hora do post aprovado (RPC set_publish_slot). */
  setPublishSlot?(input: { id: string; reviewer: string; publish_date: string; publish_time: string }): Promise<ItemRow>;
  /** set_result: conversas abertas e link publicado (RPC set_content_result). */
  setResult?(input: ResultInput): Promise<ItemRow>;
  /** mark_published: postou fora do hub, vai para Publicado (RPC mark_content_published). */
  markPublished?(input: MarkPublishedInput): Promise<ItemRow>;
  /** unmark_published: desfaz o Já publiquei (RPC unmark_content_published). */
  unmarkPublished?(input: { id: string; reviewer: string }): Promise<ItemRow>;
  /** cancel_publish_slot: apaga o dia e tira de Agendado (RPC clear_publish_slot). */
  clearPublishSlot?(input: { id: string; reviewer: string }): Promise<ItemRow>;
  /** reopen_edit: vídeo editado Aprovado volta para Aguardando Victor. */
  reopenEdit?(input: { id: string; reviewer: string }): Promise<ItemRow>;
  /** Ajustes de edição ainda não mandados da versão. */
  getEditNotes?(itemId: string, version: number): Promise<EditNoteRow[]>;
  addEditNote?(note: NewEditNote): Promise<EditNoteRow>;
  /** Apaga só ajuste ainda não mandado; false se não achou. */
  deleteEditNote?(noteId: string): Promise<boolean>;
  /** send_edit_notes: o item depois do ajuste, o comentário montado e a review gravada. */
  sendEditNotes?(input: { id: string; version: number; reviewer: string }): Promise<{ item: ItemRow; comment: string; review_id: string | null }>;
  /** Ajustes mandados nestas reviews (para o aviso ao bot). */
  sentEditNotes?(reviewIds: string[]): Promise<SentNoteRow[]>;
  /** id/status/tipo/bot/plataforma de todos os itens de bot (para contagens e filtros). */
  facetRows(): Promise<FacetRow[]>;
  /** Uma linha por review dos itens pedidos. */
  reviewItemIds(itemIds: string[]): Promise<ListReview[]>;
  getItem(id: string): Promise<ItemRow | null>;
  getChildren(parentId: string): Promise<ItemRow[]>;
  getVersions(itemId: string): Promise<VersionRow[]>;
  getReviews(itemId: string): Promise<ReviewRow[]>;
  /** Andamento marcado pelos bots nestes itens (content_item_progress). */
  getProgress(itemIds: string[]): Promise<ProgressRow[]>;
  /** v_content_news com at > since, mais novas primeiro, até `limit`. */
  news(since: string, limit: number): Promise<NewsRow[]>;
  /** path -> URL assinada (paths que falharem ficam de fora). */
  signUrls(paths: string[], ttlSeconds: number): Promise<Record<string, string>>;
  /** Chama public.review_content_item. Erro do banco sobe com `code` do Postgres. */
  reviewItem(input: ReviewInput): Promise<ItemRow>;
  /** Pedidos feitos a partir deste roteiro. */
  getRequests(sourceItemId: string): Promise<RequestRow[]>;
  /** Chama public.request_content_derivative (idempotente). Erro do banco sobe com `code`. */
  requestDerivative(input: DerivativeInput): Promise<RequestRow & { created: boolean }>;
  /** Um pedido pelo id (select simples em content_production_requests), ou null. */
  getRequest(id: string): Promise<RequestRow | null>;
  /** Rotinas de webhook dos bots (segredo BOT_WEBHOOKS, já lido). */
  webhooks: BotWebhooks;
  /** POST na rotina (o fetch, no index.ts). Só o status importa. */
  postWebhook(url: string, init: { method: 'POST'; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<{ status: number; detail?: string }>;
  /** Segredo CLEANUP_CRON_KEY: só o pg_cron chama nudge_stuck. */
  cronKey?: string;
  /** Ids dos pedidos parados (RPC stuck_production_requests), até `limit`. */
  stuckRequests?(limit: number): Promise<string[]>;
  /** Anota uma tentativa de aviso de pedido parado (content_request_nudges). */
  logNudge?(requestId: string, ok: boolean, reason: string | null): Promise<void>;
  /** Espera entre tentativas do aviso (teste passa uma que não espera). */
  sleep?(ms: number): Promise<void>;
  /** Log de aviso. Nunca recebe o segredo nem a URL da rotina. */
  warn(message: string): void;
  /** Chama public.edit_content_text. Erro do banco sobe com `code` do Postgres. */
  editText(input: EditInput): Promise<ItemRow>;
  /** Pedidos a partir de uma ideia curtida (quadro Lead Magnet): ideaRequests.ts. */
  ideaRequests?: IdeaRequestDeps;
  /** Referências de conteúdo mandadas à mão para o Showrunner: contentReferences.ts. */
  references?: ReferenceDeps;
  /** Ideia do zero que o Victor escreve ou fala para o bot da página: newIdeas.ts. */
  newIdeas?: NewIdeaDeps;
  /** Agendamento pelo hub direto no Zernio: publications.ts. */
  publications?: PublicationDeps;
  /** Página Mídia (pedir mídia a qualquer bot, biblioteca): mediaStudio.ts. */
  media?: MediaDeps;
  /** O pedido de mídia como o bot vê (v_media_request_feed), para o aviso. */
  mediaFeedRow?(requestId: string): Promise<MediaFeedRow | null>;
  /** Agendar o vídeo longo do Repositórios da Semana: videoSchedule.ts. */
  videos?: VideoDeps;
  /** Cliente e contas do Zernio; sem a chave, o agendamento responde 503. */
  zernio?: Pick<PublicationContext, 'zernio' | 'accounts'>;
  /** Link de upload assinado no bucket, para o navegador fazer o PUT do vídeo direto. */
  createSignedUploadUrl(path: string): Promise<{ signedUrl: string; token: string }>;
  /** Tamanho e tipo de um arquivo do bucket, ou null se ele não está lá. */
  statObject(path: string): Promise<StoredObject | null>;
  /** Chama public.request_recording_edit (idempotente). Erro do banco sobe com `code`. */
  requestRecording(input: RecordingInput): Promise<RequestRow & { created: boolean }>;
  /** Chama public.request_recording_link (idempotente). Erro do banco sobe com `code`. */
  requestRecordingLink(input: RecordingLinkInput): Promise<RequestRow & { created: boolean }>;
};

export type RoomResponse = { status: number; body: Record<string, unknown> };

const fail = (status: number, error: string, code?: string): RoomResponse => ({
  status,
  body: { ok: false, error, ...(code ? { code } : {}) },
});

/** Traduz erro do Postgres (errcode da RPC) em status HTTP. */
export function reviewErrorToResponse(error: unknown, fallback = 'Erro interno ao gravar a decisão'): RoomResponse {
  const e = (error ?? {}) as { code?: string; message?: string };
  const message = e.message || 'Erro no banco';
  switch (e.code) {
    case 'PV409': return fail(409, message, 'version_conflict');
    case '55000': return fail(409, message, 'status_locked');
    case 'P0002': return fail(404, message, 'not_found');
    case '42501': return fail(403, message, 'not_bot_item');
    case '22023': case '23514': case '22P02': return fail(400, message, 'invalid');
    default: return fail(500, fallback);
  }
}

export type CreatorRow = { handle: string; nome: string | null; foto_url: string | null };

// O @ de quem postou cada referência, na ordem, como o Showrunner mandou.
const handlesOf = (inspiration: unknown): string[] => (Array.isArray(inspiration) ? inspiration : [])
  .map((e) => (isObj(e) && typeof e.creator === 'string' ? e.creator.trim().replace(/^@/, '').toLowerCase() : ''));

async function creatorsFor(deps: RoomDeps, handles: string[]) {
  const wanted = [...new Set(handles.filter(Boolean))];
  const rows = wanted.length && deps.creatorsByHandle ? await deps.creatorsByHandle(wanted) : [];
  return (handle: string): CreatorRow | null => {
    if (!handle) return null;
    const r = rows.find((c) => c.handle.toLowerCase() === handle);
    return { handle, nome: r?.nome ?? null, foto_url: r?.foto_url ?? null };
  };
}

/** Aguardando Victor conta só o novo; o que voltou do ajuste conta em returned. */
function withReturned(facets: ReturnType<typeof summarizeFacets>, returned: number) {
  const counts = { ...facets.counts };
  if (returned) counts[QUEUE_STATUS] = Math.max(0, (counts[QUEUE_STATUS] ?? 0) - returned);
  return { ...facets, counts, returned };
}

async function list(deps: RoomDeps, filters: ListFilters): Promise<RoomResponse> {
  const { queue, funnel_stage: stage, page: pageKey, ...plain } = filters;
  const { status: _status, ...anyStatus } = plain;
  const query = queue === RECORDING_QUEUE ? { ...plain, status: 'Aprovado', content_kind: 'roteiro' }
    : queue === MATERIAL_QUEUE ? { ...plain, status: 'Aprovado', content_kind: RECORDING_KIND }
    : queue === EDIT_QUEUE ? anyStatus
    : queue === RETURNED_QUEUE ? { ...plain, status: QUEUE_STATUS } : plain;
  const [listed, allFacets, recordedIds, resets, materialIds] = await Promise.all([
    deps.listItems(query, LIST_LIMIT), deps.facetRows(), deps.recordedItemIds(), deps.recordingResets ? deps.recordingResets() : [],
    deps.materialItemIds ? deps.materialItemIds() : [],
  ]);
  const withMaterial = new Set(materialIds);
  // Transacional, Fundo de funil, Repositórios da Semana e Revisão dos bots não se
  // misturam: cada página vê só o que é dela, e a Revisão dos bots, o resto.
  const page = pageKey ?? pageOf({ content_kind: plain.content_kind ?? null, origin_bot: plain.origin_bot });
  const onPage = (r: PageRow & { funnel_stage?: string | null }) => pageOf(r) === page && (!stage || r.funnel_stage === stage);
  const facets = allFacets.filter(onPage);
  const view = recordingView(facets, recordedIds, resets);
  const recorded = view.recorded;
  // Quem voltou do ajuste: Aguardando Victor da página, versão 2 em diante, sem fila de vídeo.
  const backCandidates = facets.filter((r) => r.id && r.status === QUEUE_STATUS && (r.version ?? 1) > 1 && !view.hidden.has(r.id) && !queueOf(r, recorded));
  const backReviews = backCandidates.length ? await deps.reviewItemIds(backCandidates.map((r) => r.id as string)) : [];
  const returnedIds = new Set(backCandidates
    .filter((r) => returnedFrom({ version: r.version ?? 1 }, backReviews.filter((v) => v.item_id === r.id)))
    .map((r) => r.id as string));
  // Fila: só quem está nela. Aba de status: sem quem está numa fila. Todos: tudo.
  const items = listed
    .filter((item) => !view.hidden.has(item.id) && onPage(item))
    .filter((item) => (queue === RETURNED_QUEUE ? returnedIds.has(item.id)
      : queue ? queueOf(item, recorded) === queue
      : !plain.status || (!queueOf(item, recorded) && !(plain.status === QUEUE_STATUS && returnedIds.has(item.id)))));
  const ids = items.map((i) => i.id);
  const [reviews, progress] = ids.length
    ? await Promise.all([deps.reviewItemIds(ids), deps.getProgress(ids)])
    : [[], []];
  const reviewCount: Record<string, number> = {};
  for (const r of reviews) reviewCount[r.item_id] = (reviewCount[r.item_id] ?? 0) + 1;
  const of = <T extends { item_id: string }>(rows: T[], id: string) => rows.filter((r) => r.item_id === id);

  const covers = items.map(coverSource);
  const paths = covers.flatMap((c) => (c && 'path' in c ? [c.path] : []));
  const mainHandle = (item: ItemRow) => handlesOf(item.inspiration).find(Boolean) ?? '';
  const [signed, creatorOf] = await Promise.all([
    paths.length ? deps.signUrls([...new Set(paths)], SIGNED_URL_TTL_SECONDS) : Promise.resolve({} as Record<string, string>),
    creatorsFor(deps, items.map(mainHandle)),
  ]);

  return {
    status: 200,
    body: {
      ok: true,
      items: items.map((item, i) => {
        const c = covers[i];
        const cover = !c ? null : 'path' in c ? signed[c.path] ?? null : c.url;
        return {
          ...toCard(item, cover, reviewCount[item.id] ?? 0),
          journey: journeyOf(item, recorded),
          ...(queueOf(item, recorded) === MATERIAL_QUEUE ? { material_ready: withMaterial.has(item.id) } : {}),
          progress: currentProgress(item, of(progress, item.id), of(reviews, item.id)),
          returned: returnedFrom(item, of(reviews, item.id)),
          creator: creatorOf(mainHandle(item)),
        };
      }),
      facets: withReturned(summarizeFacets(facets, recorded, view.hidden), returnedIds.size),
      limit: LIST_LIMIT,
    },
  };
}

const requestSummary = (r: RequestRow) => ({
  id: r.id,
  target_kind: r.target_kind,
  target_bot: r.target_bot,
  comment: r.comment,
  requested_by: r.requested_by,
  created_at: r.created_at,
  ...(r.recording_path ? { recording_path: r.recording_path } : {}),
  ...(r.recording_url ? { recording_url: r.recording_url } : {}),
});

/**
 * Para cada tipo que dá para pedir: o pedido (se houver) e a entrega (se o bot
 * já mandou). A entrega é o filho de mesmo code e content_kind: o upsert_item
 * do bot liga ao roteiro pelo code (parent_id). Fora de roteiro, lista vazia.
 */
export function derivativesOf(item: ItemRow, children: ItemRow[], requests: RequestRow[], signed: Record<string, string> = {}) {
  if (item.content_kind !== 'roteiro' || !item.code) return [];
  const line = (kind: string, bot: string) => {
    const request = requests.find((r) => r.target_kind === kind);
    const delivered = children.find((c) => c.content_kind === kind && c.code === item.code);
    return {
      target_kind: kind,
      target_bot: bot,
      request: request ? requestSummary(request) : null,
      delivered: delivered ? toCard(delivered, null, 0) : null,
    };
  };
  // A gravação do Victor: a linha leva o vídeo que ele subiu, para assistir.
  const recording = line(RECORDING_KIND, RECORDING_BOT);
  const path = recording.request?.recording_path;
  const drive = recording.request?.recording_url;
  return [
    ...DERIVATIVE_KINDS.map((kind) => line(kind, DERIVATIVE_BOTS[kind])),
    {
      ...recording,
      recording: path ? { path, url: signed[path] ?? null } : drive ? { url: drive, drive: true } : null,
    },
  ];
}

async function get(deps: RoomDeps, id: string): Promise<RoomResponse> {
  const item = await deps.getItem(id);
  if (!item || !item.origin_bot) return fail(404, 'Conteúdo não encontrado', 'not_found');

  const [versions, reviews, progress, children, parent, requests, resets, notes, material, materialEvents, automation, ruleCheck, autopilot, approval, videoSchedule] = await Promise.all([
    deps.getVersions(id),
    deps.getReviews(id),
    deps.getProgress([id]),
    deps.getChildren(id),
    item.parent_id ? deps.getItem(item.parent_id) : Promise.resolve(null),
    item.content_kind === 'roteiro' ? deps.getRequests(id) : Promise.resolve([] as RequestRow[]),
    item.content_kind === 'roteiro' && deps.recordingResets
      ? deps.recordingResets().then((rows) => rows.filter((r) => r.source_item_id === id))
      : Promise.resolve([] as ResetRow[]),
    item.content_kind === RECORDING_KIND && deps.getEditNotes ? deps.getEditNotes(id, item.version) : Promise.resolve([] as EditNoteRow[]),
    item.content_kind === RECORDING_KIND && deps.getMaterial ? deps.getMaterial(id) : Promise.resolve(null),
    item.content_kind === RECORDING_KIND && deps.getMaterialEvents ? deps.getMaterialEvents(id) : Promise.resolve([] as MaterialEventRow[]),
    item.content_kind === RECORDING_KIND && deps.getAutomation ? deps.getAutomation(id) : Promise.resolve(null),
    item.content_kind === RECORDING_KIND && deps.getRuleCheck ? deps.getRuleCheck(id) : Promise.resolve(null),
    item.content_kind === RECORDING_KIND && deps.dmBuilder ? deps.dmBuilder.autopilot() : Promise.resolve(null),
    item.content_kind === RECORDING_KIND && deps.dmBuilder ? deps.dmBuilder.getApproval(id) : Promise.resolve(null),
    isReposVideo(item) && deps.videos ? deps.videos.get(id) : Promise.resolve(null),
  ]);

  const paths = new Set<string>();
  const collect = (atts: unknown) => sortedAttachments(atts).forEach((a) => isStored(a) && paths.add(a.path as string));
  collect(item.attachments);
  versions.forEach((v) => collect(v.snapshot?.attachments));
  requests.forEach((r) => r.recording_path && paths.add(r.recording_path));
  notes.forEach((n) => n.image_path && paths.add(n.image_path));
  // O Reels editado herda a referência do roteiro de onde veio.
  const ownHandles = handlesOf(item.inspiration);
  const handles = ownHandles.some(Boolean) ? ownHandles : handlesOf(parent?.inspiration);
  const [signed, creatorOf] = await Promise.all([
    paths.size ? deps.signUrls([...paths], SIGNED_URL_TTL_SECONDS) : Promise.resolve({} as Record<string, string>),
    creatorsFor(deps, handles),
  ]);
  const inspiration = (Array.isArray(item.inspiration) ? item.inspiration : []).map((e, i) => {
    const c = creatorOf(ownHandles[i] ?? '');
    return isObj(e) && c ? { ...e, creator: c.handle, creator_nome: c.nome, creator_foto: c.foto_url } : e;
  });

  const reviewCount = reviews.length;
  return {
    status: 200,
    body: {
      ok: true,
      item: {
        ...toCard(item, null, reviewCount),
        script: item.script ?? null,
        caption: item.caption ?? null,
        caption_options: Array.isArray(item.caption_options) ? item.caption_options : [],
        source_links: Array.isArray(item.source_links) ? item.source_links : [],
        inspiration,
        creator: creatorOf(handles.find(Boolean) ?? ''),
        scheduled_at: item.scheduled_at ?? null,
        publish_time: item.publish_time ?? null,
        published_url: item.published_url ?? null,
        // Marcado como publicado à mão no hub: dá para desfazer.
        published_by_hand: item.status === 'Published' && Boolean(item.published_by_hand_from),
        meta: isObj(item.meta) ? item.meta : {},
        conversations_opened: typeof item.conversations_opened === 'number' ? item.conversations_opened : null,
        attachments: withSignedUrls(item.attachments, signed),
        progress: currentProgress(item, progress, reviews),
        ...(isReposVideo(item) && deps.videos ? { video_schedule: videoSchedule } : {}),
        ...(item.content_kind === RECORDING_KIND ? {
          material,
          automation,
          rule_check: ruleCheck,
          // null = o hub não tem a chave do Gaio; quem liga a regra é o Social Media.
          dm_autopilot: autopilot,
          // Quem cuida desta regra é o hub? pendente = aprovada, ainda não ligada (ou trocando o texto).
          dm_hub: approval && autopilot?.enabled && !approval.revoked_at ? (approval.rule_stage ? 'ligada' : 'pendente') : null,
          material_events: materialEvents,
          material_progress: progress
            .filter((p) => p.bot === MATERIAL_BOT)
            .sort((a, b) => later(a.created_at, b.created_at))
            .map((p) => ({ status: p.status, message: p.message, created_at: p.created_at })),
          schedule_progress: progress
            .filter((p) => p.bot === SCHEDULING_BOT)
            .sort((a, b) => later(a.created_at, b.created_at))
            .map((p) => ({ status: p.status, message: p.message, created_at: p.created_at })),
        } : {}),
        journey: journeyOf(item, recordingView(
          [item, ...children],
          requests.some((r) => r.target_kind === RECORDING_KIND) ? [item.id] : [],
          resets,
        ).recorded),
      },
      timeline: timelineOf(item, versions, reviews, progress),
      versions: [...versions]
        .sort((a, b) => b.version - a.version)
        .map((v) => ({
          version: v.version,
          created_by: v.created_by,
          created_at: v.created_at,
          snapshot: { ...v.snapshot, attachments: withSignedUrls(v.snapshot?.attachments, signed) },
        })),
      reviews: [...reviews].sort((a, b) => b.created_at.localeCompare(a.created_at)),
      parent: parent ? { ...toCard(parent, null, 0), script: parent.script ?? null } : null,
      children: children.map((c) => toCard(c, null, 0)),
      derivatives: derivativesOf(item, children, requests, signed),
      edit_notes: notes.map((n) => ({
        id: n.id, version: n.version, at_seconds: n.at_seconds, at: noteTime(n.at_seconds), comment: n.comment, author: n.author,
        created_at: n.created_at, image_url: n.image_path ? signed[n.image_path] ?? null : null,
      })),
      signed_url_ttl: SIGNED_URL_TTL_SECONDS,
    },
  };
}

async function addEditNote(deps: RoomDeps, input: Extract<RoomRequest, { action: 'add_edit_note' }>): Promise<RoomResponse> {
  if (!deps.addEditNote) return fail(501, 'Ajustes de edição ainda não estão ligados');
  const item = await deps.getItem(input.item_id);
  if (!item || !item.origin_bot) return fail(404, 'Vídeo não encontrado', 'not_found');
  if (item.content_kind !== RECORDING_KIND) return fail(400, 'Ajuste de edição é no vídeo editado', 'invalid');
  if (item.version !== input.version) return fail(409, `O bot mandou a versão ${item.version} enquanto você comentava. Recarregue e veja a versão nova.`, 'version_conflict');
  if (item.status !== 'Aguardando Victor') return fail(409, 'Este vídeo não está esperando revisão: os ajustes já foram mandados ou ele já foi decidido.', 'status_locked');
  const note = await deps.addEditNote({
    item_id: item.id, version: input.version, at_seconds: input.at_seconds, comment: input.comment, image_path: input.image_path, author: input.reviewer,
  });
  return { status: 201, body: { ok: true, note } };
}

async function editNoteUpload(deps: RoomDeps, input: Extract<RoomRequest, { action: 'edit_note_upload' }>): Promise<RoomResponse> {
  const item = await deps.getItem(input.item_id);
  if (!item || !item.origin_bot) return fail(404, 'Vídeo não encontrado', 'not_found');
  if (item.content_kind !== RECORDING_KIND) return fail(400, 'Print de ajuste é no vídeo editado', 'invalid');
  const path = `edit-notes/${item.id}/${crypto.randomUUID()}.${NOTE_MIMES[input.mime]}`;
  const signed = await deps.createSignedUploadUrl(path);
  return {
    status: 200,
    body: {
      ok: true, path, upload_url: signed.signedUrl, token: signed.token, method: 'PUT',
      headers: { 'content-type': input.mime }, expires_in: UPLOAD_URL_TTL_SECONDS, max_bytes: MAX_NOTE_IMAGE_BYTES,
    },
  };
}

/** Manda os ajustes juntos: um pedido de ajuste, e o Showrunner recebe cada ajuste com o print. */
async function sendEditNotes(deps: RoomDeps, input: Extract<RoomRequest, { action: 'send_edit_notes' }>): Promise<RoomResponse> {
  if (!deps.sendEditNotes) return fail(501, 'Ajustes de edição ainda não estão ligados');
  let sent: { item: ItemRow; comment: string; review_id: string | null };
  try {
    sent = await deps.sendEditNotes({ id: input.id, version: input.version, reviewer: input.reviewer });
  } catch (error) {
    return reviewErrorToResponse(error, 'Não consegui mandar os ajustes');
  }
  const rows = sent.review_id && deps.sentEditNotes ? await deps.sentEditNotes([sent.review_id]) : [];
  const paths = rows.flatMap((n) => (n.image_path ? [n.image_path] : []));
  const signed = paths.length ? await deps.signUrls(paths, SIGNED_URL_TTL_SECONDS) : {};
  const notes = rows.map((n) => notesForBot(n, signed));
  const review: ReviewInput = { id: input.id, version: input.version, decision: 'adjust', comment: sent.comment, reviewer: input.reviewer, cover_path: null };
  const ok = await notifyBot(deps, DECISION_BOT, { ...decisionPayload(sent.item, review), notes });
  return { status: 200, body: { ok: true, item: toCard(sent.item, null, 0), notified: { [DECISION_BOT]: ok }, sent: notes.length } };
}

function decisionPayload(item: ItemRow, input: ReviewInput): DecisionPayload {
  return {
    type: DECISION_EVENT,
    timestamp: new Date().toISOString(),
    event: DECISION_EVENT,
    item_id: item.id,
    code: item.code,
    content_kind: item.content_kind,
    origin_bot: item.origin_bot,
    title: item.title,
    version: input.version,
    decision: input.decision,
    comment: input.comment,
    reviewer: input.reviewer,
  };
}

/** Resposta de uma ação que avisa um bot: o motivo só vem quando o aviso não chegou. */
function notifiedBody(sent: { ok: boolean; reason: string | null }) {
  return sent.ok ? { ok: true, notified: true } : { ok: true, notified: false, notify_error: sent.reason };
}

/** Aviso ao Social Media: Reels aprovado com o material pronto para agendar. */
/** Aviso ao Social Media de que o time cancelou o agendamento no hub. */
const CANCEL_EVENT = 'cancelar_agendamento';

function materialReadyPayload(item: ItemRow, material: MaterialRow): ApprovedPayload {
  return {
    type: APPROVED_EVENT, event: APPROVED_EVENT, timestamp: new Date().toISOString(), item_id: item.id, code: item.code,
    content_kind: item.content_kind, title: item.title, version: item.version, publish_date: item.publish_date,
    publish_time: item.publish_time ?? null,
    cover_path: item.cover_path ?? null, notion_url: material.notion_url, keyword: material.keyword,
  } as unknown as ApprovedPayload;
}

/** O histórico do material nunca derruba a ação: falhou, só avisa no log. */
async function logMaterial(deps: RoomDeps, event: NewMaterialEvent) {
  if (!deps.addMaterialEvent) return;
  try {
    await deps.addMaterialEvent(event);
  } catch (error) {
    deps.warn(`production-room: não consegui gravar o ${event.kind} do material (${(error as Error)?.name || 'erro'})`);
  }
}

/** Vídeo do Reels que pode receber material: vídeo editado Aprovado ou Agendado. */
function materialItemError(item: ItemRow | null, allowScheduled: boolean): RoomResponse | null {
  if (!item || !item.origin_bot) return fail(404, 'Vídeo não encontrado', 'not_found');
  if (item.content_kind !== RECORDING_KIND) return fail(400, 'Material é do vídeo editado', 'invalid');
  const ok = allowScheduled ? ['Aprovado', 'Agendado'] : ['Aprovado'];
  if (!ok.includes(item.status)) return fail(409, `O vídeo está ${item.status}: o material vem depois da aprovação`, 'status_locked');
  return null;
}

async function materialPayload(deps: RoomDeps, item: ItemRow, reviewer: string): Promise<MaterialPayload> {
  // A lista não traz links: relê o vídeo e o roteiro de onde ele veio.
  const [full, parent] = await Promise.all([
    deps.getItem(item.id).catch(() => null),
    item.parent_id ? deps.getItem(item.parent_id).catch(() => null) : Promise.resolve(null),
  ]);
  const video = full ?? item;
  const links: Array<{ url: string; label?: string }> = [];
  for (const raw of [...(parent?.source_links ?? []), ...(video.source_links ?? [])]) {
    const link = raw as { url?: unknown; label?: unknown };
    if (typeof link?.url !== 'string' || links.some((l) => l.url === link.url)) continue;
    links.push(typeof link.label === 'string' ? { url: link.url, label: link.label } : { url: link.url });
  }
  return {
    type: MATERIAL_EVENT,
    timestamp: new Date().toISOString(),
    event: MATERIAL_EVENT,
    item_id: item.id,
    code: item.code,
    title: item.title,
    roteiro: parent?.script ?? video.script ?? null,
    legenda: video.caption ?? null,
    links,
    reviewer,
  };
}

/** Estilo escolhido num post do LinkedIn: o path da opção e a posição dela (1, 2, 3…) na ordem em que o bot mandou. */
function chosenStyle(item: ItemRow): { cover_path: string | null; style_option: number | null } {
  const path = chosenCoverPath(item);
  const index = path ? sortedAttachments(item.attachments).filter(isCoverOption).findIndex((a) => a.path === path) : -1;
  return { cover_path: path, style_option: index < 0 ? null : index + 1 };
}

function approvedPayload(item: ItemRow, input: ReviewInput): ApprovedPayload {
  return {
    type: APPROVED_EVENT,
    timestamp: new Date().toISOString(),
    event: APPROVED_EVENT,
    item_id: item.id,
    code: item.code,
    content_kind: item.content_kind,
    title: item.title,
    version: input.version,
    publish_date: item.publish_date,
    cover_path: input.cover_path ?? item.cover_path ?? null,
  };
}

/**
 * Grava a decisão e acorda, ao mesmo tempo, o Showrunner (toda decisão) e o
 * Social Media (Reels aprovado; carrossel e post tweet o Victor agenda pelo hub). Aviso que falha não desfaz a decisão: o bot
 * vê na próxima leitura do feed. `notified` diz quem foi avisado.
 */
async function review(deps: RoomDeps, input: ReviewInput): Promise<RoomResponse> {
  let saved: ItemRow;
  try {
    saved = await deps.reviewItem(input);
  } catch (error) {
    return reviewErrorToResponse(error);
  }
  // Página própria (por tipo, ou PlaybookLab por bot): a decisão vai só para o bot dono.
  if (hasOwnPage(saved) || isPlaybookLabBot(saved.origin_bot)) {
    const owner = saved.origin_bot;
    const payload = isLinkedinPost(saved) ? { ...decisionPayload(saved, input), ...chosenStyle(saved) } : decisionPayload(saved, input);
    const notified = owner ? { [owner]: await notifyBot(deps, owner, payload) } : {};
    return { status: 200, body: { ok: true, item: toCard(saved, null, 0), notified } };
  }
  // O Segundo Cérebro refaz o próprio conteúdo: a decisão vai para ele, não para o Showrunner.
  const decider = saved.origin_bot === SECOND_BRAIN_BOT ? SECOND_BRAIN_BOT : DECISION_BOT;
  const events: Array<[string, BotEvent]> = [[decider, decisionPayload(saved, input)]];
  // Versão nova de um vídeo que já tem material (ex.: só a legenda mudou): o
  // material continua valendo, então o Social Media segue para a DM e o agendamento.
  const material = input.decision === 'approve' && saved.content_kind === RECORDING_KIND && deps.getMaterial
    ? await deps.getMaterial(saved.id).catch(() => null)
    : null;
  if (material) {
    events.push([SCHEDULING_BOT, materialReadyPayload(saved, material) as unknown as BotEvent]);
  } else if (input.decision === 'approve' && saved.content_kind === RECORDING_KIND) {
    // Vídeo do Reels: antes de agendar, o Instagram Magnet monta o material.
    events.push([MATERIAL_BOT, await materialPayload(deps, saved, input.reviewer)]);
  } else if (
    input.decision === 'approve' &&
    !NOT_POSTED_KINDS.includes(saved.content_kind ?? '') &&
    !HUB_SCHEDULED_KINDS.includes(saved.content_kind ?? '') &&
    saved.origin_bot !== REPOS_BOT
  ) {
    // Repositórios da Semana fica de fora: quem posta na comunidade é o bot dele.
    // Carrossel e post tweet também: o Victor agenda pelo hub.
    events.push([SCHEDULING_BOT, approvedPayload(saved, input)]);
  }
  // Vídeo do Repositórios da Semana: o bot também sabe na hora do ajuste e da reprovação.
  if (isReposVideo(saved) && input.decision !== 'approve') {
    events.push([REPOS_BOT, videoEvent(input.decision === 'adjust' ? 'ajuste_pedido' : 'reprovado', saved, { comment: input.comment ?? null }) as unknown as BotEvent]);
  }
  const results = await Promise.all(events.map(([bot, payload]) => notifyBotWhy(deps, bot, payload)));
  const notified = Object.fromEntries(events.map(([bot], i) => [bot, results[i].ok]));
  const magnet = events.findIndex(([bot]) => bot === MATERIAL_BOT);
  if (magnet >= 0) {
    await logMaterial(deps, { item_id: saved.id, kind: 'pedido', actor: input.reviewer, comment: null, notified: results[magnet].ok, notify_error: results[magnet].reason });
  }
  const social = material ? events.findIndex(([bot]) => bot === SCHEDULING_BOT) : -1;
  if (social >= 0) {
    await logMaterial(deps, { item_id: saved.id, kind: 'agendar', actor: input.reviewer, comment: null, notified: results[social].ok, notify_error: results[social].reason });
  }
  return { status: 200, body: { ok: true, item: toCard(saved, null, 0), notified } };
}

async function save(write: () => Promise<ItemRow>, failMessage?: string): Promise<RoomResponse> {
  let saved: ItemRow;
  try {
    saved = await write();
  } catch (error) {
    return reviewErrorToResponse(error, failMessage);
  }
  return { status: 200, body: { ok: true, item: toCard(saved, null, 0) } };
}

/**
 * Grava o pedido e, se ele é novo, acorda o bot. Pedir de novo o mesmo tipo
 * não é erro: devolve o pedido que já existe, sem avisar de novo.
 */
async function saveRequest(deps: RoomDeps, itemId: string, write: () => Promise<RequestRow & { created: boolean }>): Promise<RoomResponse> {
  let saved: RequestRow & { created: boolean };
  try {
    saved = await write();
  } catch (error) {
    return reviewErrorToResponse(error, 'Erro interno ao gravar o pedido');
  }
  let notified = false;
  if (saved.created) {
    try {
      const roteiro = await deps.getItem(itemId);
      if (roteiro) notified = await notifyBot(deps, saved.target_bot, webhookPayload(saved, roteiro));
    } catch {
      deps.warn('production-room: não consegui ler o roteiro para avisar o bot; o pedido ficou gravado');
    }
  }
  return {
    status: saved.created ? 201 : 200,
    body: { ok: true, created: saved.created, notified, request: requestSummary(saved) },
  };
}

/** Link para o navegador subir o vídeo gravado direto no bucket (sem passar pela função). */
async function recordingUpload(deps: RoomDeps, input: RecordingUploadInput): Promise<RoomResponse> {
  const item = await deps.getItem(input.item_id);
  if (!item || !item.origin_bot) return fail(404, 'Roteiro não encontrado', 'not_found');
  if (item.content_kind !== 'roteiro' || !item.code) {
    return fail(400, 'A gravação vai num roteiro com code', 'invalid');
  }
  const path = `recordings/${item.id}/${crypto.randomUUID()}.${RECORDING_MIMES[input.mime]}`;
  const signed = await deps.createSignedUploadUrl(path);
  return {
    status: 200,
    body: {
      ok: true,
      path,
      upload_url: signed.signedUrl,
      token: signed.token,
      method: 'PUT',
      headers: { 'content-type': input.mime },
      expires_in: UPLOAD_URL_TTL_SECONDS,
      max_bytes: MAX_UPLOAD_BYTES,
    },
  };
}

/** Depois do PUT: confere que o vídeo chegou e vira pedido para o Reels Editor. */
async function requestRecording(deps: RoomDeps, input: RecordingInput): Promise<RoomResponse> {
  const stored = await deps.statObject(input.recording_path);
  if (!stored) return fail(404, 'O vídeo não chegou no hub. Envie de novo.', 'missing_upload');
  if (stored.size > MAX_UPLOAD_BYTES) return fail(413, tooLarge(stored.size), 'too_large');
  if (stored.mime && stored.mime !== recordingMime(input.recording_path)) {
    return fail(400, `O vídeo foi enviado como ${stored.mime}; envie de novo como MP4 ou MOV.`, 'invalid');
  }
  return await saveRequest(deps, input.item_id, () => deps.requestRecording(input));
}

/**
 * Avisa o bot de novo sobre um pedido ainda não entregue (pedido de antes das
 * rotinas de webhook, ou o aviso da hora falhou). Entregue = existe filho do
 * roteiro com o mesmo code e o content_kind pedido, igual ao "Já criado" da tela.
 */
function cronKeyOk(body: Obj, deps: RoomDeps): boolean {
  const given = typeof body.cron_key === 'string' ? body.cron_key : '';
  return Boolean(deps.cronKey && given && constantTimeEqual(given, deps.cronKey));
}

/** Pedidos parados avisados por rodada do cron. */
export const NUDGE_LIMIT = 10;

/**
 * Avisa de novo o bot de cada pedido parado (sem entrega e sem andamento do bot
 * há horas; a regra de quem está parado é a função stuck_production_requests).
 * Anota cada tentativa em content_request_nudges, para não insistir sem fim.
 */
async function nudgeStuck(body: Obj, deps: RoomDeps): Promise<RoomResponse> {
  if (!cronKeyOk(body, deps)) return fail(401, 'Chave do cron inválida', 'unauthorized');
  if (!deps.stuckRequests || !deps.logNudge) return fail(501, 'O aviso de pedido parado ainda não está ligado');
  const ids = await deps.stuckRequests(NUDGE_LIMIT);
  const nudged: Array<{ request_id: string; bot: string; ok: boolean }> = [];
  for (const id of ids) {
    const request = await deps.getRequest(id);
    const roteiro = request ? await deps.getItem(request.source_item_id) : null;
    if (!request || !roteiro) continue;
    const sent = await notifyBotWhy(deps, request.target_bot, webhookPayload(request, roteiro));
    await deps.logNudge(id, sent.ok, sent.reason);
    nudged.push({ request_id: id, bot: request.target_bot, ok: sent.ok });
  }
  return { status: 200, body: { ok: true, nudged } };
}

/** Guarda a conferência (o hub mostra) e avisa o Social Media se for hora. */
async function saveDmCheck(deps: RoomDeps, rule: RuleToCheck, problem: string | null): Promise<boolean> {
  const now = new Date();
  let alerted = false;
  if (problem && shouldAlert(rule, problem, now.getTime())) {
    alerted = await notifyBot(deps, SCHEDULING_BOT, dmRuleEvent(DM_RULE_PROBLEM_EVENT, rule, { problem }));
  }
  // Aviso que não chegou não conta: com alerted_at vazio, a próxima rodada tenta de novo.
  const keep = problem && problem === rule.problem ? rule.alerted_at : null;
  await deps.saveRuleCheck!({ item_id: rule.item_id, problem, checked_at: now.toISOString(), alerted_at: alerted ? now.toISOString() : keep });
  return alerted;
}

const dmRuleEvent = (event: string, rule: RuleToCheck, extra: Obj) => ({
  type: event, event, timestamp: new Date().toISOString(),
  item_id: rule.item_id, code: rule.code, title: rule.title, scheduled_at: rule.scheduled_at || null,
  tool: 'Gaio', workflow_id: rule.workflow_id, keyword: rule.keyword, ...extra,
} as unknown as ApprovedPayload);

/**
 * Liga no Gaio as DMs aprovadas e, com o Reels no ar, limita a regra a ele.
 * Uma regra com erro não para as outras. Devolve o que aconteceu com cada uma.
 */
async function buildDmRules(deps: RoomDeps) {
  const built: Array<{ item_id: string; code: string; result: string; problem: string | null }> = [];
  if (!deps.dmBuilder || !deps.saveRuleCheck) return built;
  for (const rule of await deps.dmBuilder.rulesToBuild()) {
    try {
      const result = await deps.dmBuilder.build(rule, Date.now());
      const id = 'workflow_id' in result && result.workflow_id ? result.workflow_id : rule.workflow_id;
      const row: RuleToCheck = { ...rule, scheduled_at: rule.scheduled_at ?? '', workflow_id: id };
      if (result.kind === 'problem') await saveDmCheck(deps, row, result.problem);
      if (result.kind === 'ready' && await deps.dmBuilder.saveLive(rule, result.workflow_id, result.stage)) {
        await saveDmCheck(deps, row, null);
        if (!rule.rule_stage) {
          const sent = await notifyBotWhy(deps, SCHEDULING_BOT, dmRuleEvent(DM_RULE_LIVE_EVENT, row, { scope: result.stage }));
          await logMaterial(deps, { item_id: rule.item_id, kind: 'automacao', actor: 'Hub', comment: 'ligado', keyword: rule.keyword, notified: sent.ok, notify_error: sent.reason });
        }
      }
      built.push({ item_id: rule.item_id, code: rule.code, result: result.kind, problem: result.kind === 'problem' ? result.problem : null });
    } catch (error) {
      deps.warn(`production-room: não consegui ligar a regra do ${rule.code} (${(error as Error)?.name || 'erro'})`);
      built.push({ item_id: rule.item_id, code: rule.code, result: 'retry', problem: null });
    }
  }
  return built;
}

/**
 * Primeiro liga as DMs aprovadas (com o piloto ligado); depois confere no Gaio
 * a regra de cada Reels agendado ou recém-publicado e avisa o Social Media
 * quando o Direct não sairia.
 */
async function checkDmRules(body: Obj, deps: RoomDeps): Promise<RoomResponse> {
  const given = typeof body.cron_key === 'string' ? body.cron_key : '';
  if (!deps.cronKey || !given || !constantTimeEqual(given, deps.cronKey)) return fail(401, 'Chave do cron inválida', 'unauthorized');
  if (!deps.rulesToCheck || !deps.readGaioRule || !deps.saveRuleCheck) return fail(501, 'A conferência do Gaio ainda não está ligada (falta GAIO_API_KEY)');
  const built = await buildDmRules(deps);
  // O motivo de quem tentou ligar diz mais que "está desligada".
  const failed = new Set(built.filter((b) => b.problem).map((b) => b.item_id));
  const checked: Array<{ code: string | null; problem: string | null; alerted: boolean }> = [];
  let skipped = 0;
  for (const rule of await deps.rulesToCheck()) {
    if (failed.has(rule.item_id)) continue;
    const read = rule.workflow_id ? await deps.readGaioRule(rule.workflow_id) : null;
    // Gaio fora do ar: não apaga a última conferência; a próxima rodada tenta de novo.
    if (read && !read.ok && read.reason === 'unavailable') { skipped += 1; continue; }
    const problem = ruleProblem(rule, read, Date.now());
    checked.push({ code: rule.code, problem, alerted: await saveDmCheck(deps, rule, problem) });
  }
  return { status: 200, body: { ok: true, built: built.map(({ item_id: _id, ...b }) => b), checked, skipped } };
}

/** Desligar devolve ao Social Media, com o texto aprovado, o que o hub ainda não terminou. */
async function setDmAutopilot(deps: RoomDeps, enabled: boolean, reviewer: string): Promise<RoomResponse> {
  if (!deps.dmBuilder) return fail(501, 'O hub ainda não tem a chave do Gaio');
  const autopilot = await deps.dmBuilder.setAutopilot(enabled, reviewer);
  const returned: string[] = [];
  let notified = true;
  if (!enabled) {
    for (const approval of await deps.dmBuilder.releaseApprovals()) {
      const [item, rule] = await Promise.all([deps.getItem(approval.item_id), deps.getAutomation?.(approval.item_id) ?? null]);
      if (!item || !rule) continue;
      const sent = await notifyBotWhy(deps, SCHEDULING_BOT, dmPayload(DM_APPROVED_EVENT, item, { ...rule, ...approvedText(approval) },
        { approved_by: approval.approved_by, hub_liga_regra: false }));
      notified = notified && sent.ok;
      returned.push(item.code ?? item.id);
    }
  }
  return { status: 200, body: { ok: true, dm_autopilot: autopilot, returned, notified } };
}

const approvedText = (a: Pick<AutomationRow, 'keyword' | 'dm_text' | 'button_label' | 'button_url' | 'comment_reply'>) => ({
  keyword: a.keyword, dm_text: a.dm_text, button_label: a.button_label, button_url: a.button_url, comment_reply: a.comment_reply,
});

const dmPayload = (event: string, item: ItemRow, rule: AutomationRow, extra: Obj) => ({
  type: event, event, timestamp: new Date().toISOString(), item_id: item.id, code: item.code,
  content_kind: item.content_kind, title: item.title, version: item.version,
  publish_date: item.publish_date, publish_time: item.publish_time ?? null,
  tool: rule.tool, workflow_id: rule.workflow_id, ...approvedText(rule), scope: rule.scope, ...extra,
} as unknown as ApprovedPayload);

async function notifyRequest(deps: RoomDeps, input: NotifyInput): Promise<RoomResponse> {
  const request = await deps.getRequest(input.request_id);
  if (!request) return fail(404, 'Pedido não encontrado', 'not_found');
  const roteiro = await deps.getItem(request.source_item_id);
  if (!roteiro) return fail(404, 'Roteiro do pedido não encontrado', 'not_found');
  const children = await deps.getChildren(roteiro.id);
  if (children.some((c) => c.content_kind === request.target_kind && c.code === roteiro.code)) {
    return fail(409, 'Este pedido já foi entregue; não precisa avisar o bot.', 'delivered');
  }
  const notified = await notifyBot(deps, request.target_bot, webhookPayload(request, roteiro));
  return { status: 200, body: { ok: true, notified } };
}

export async function handleRoom(input: { method: string; body: string }, deps: RoomDeps): Promise<RoomResponse> {
  if (input.method !== 'POST') return fail(405, 'Use POST');
  if (input.body.length > MAX_BODY_CHARS) return fail(413, 'Corpo grande demais');

  let req: RoomRequest;
  try {
    let body: unknown;
    try {
      body = JSON.parse(input.body);
    } catch {
      throw new RoomError('O corpo não é um JSON válido');
    }
    // Pedido a partir de uma ideia (quadro Lead Magnet): à parte, em ideaRequests.ts.
    if (isObj(body) && isIdeaRequestAction(body.action)) {
      return await handleIdeaRequest(body, deps.ideaRequests, {
        reviewers: REVIEWERS,
        notify: (bot, payload) => notifyBot(deps, bot, payload),
        warn: deps.warn,
      });
    }
    // Referência de conteúdo (página Referências): à parte, em contentReferences.ts.
    if (isObj(body) && isReferenceAction(body.action)) {
      return await handleReference(body, deps.references, {
        reviewers: REVIEWERS,
        notify: (bot, payload) => notifyBot(deps, bot, payload),
        warn: deps.warn,
      });
    }
    // Pedido parado: só o pg_cron chama, com a chave dele.
    if (isObj(body) && body.action === 'nudge_stuck') return await nudgeStuck(body, deps);
    // Regra do Gaio: também só o pg_cron.
    if (isObj(body) && body.action === 'check_dm_rules') return await checkDmRules(body, deps);
    // Nova ideia (Transacional, Fundo de funil, Revisão dos bots): à parte, em newIdeas.ts.
    if (isObj(body) && isNewIdeaAction(body.action)) {
      return await handleNewIdea(body, deps.newIdeas, {
        reviewers: REVIEWERS,
        notify: (bot, payload) => notifyBot(deps, bot, payload),
        warn: deps.warn,
      });
    }
    // Vídeo longo do Repositórios da Semana: à parte, em videoSchedule.ts.
    if (isObj(body) && isVideoAction(body.action)) {
      return await handleVideo(body, deps.videos, {
        reviewers: REVIEWERS,
        notify: (bot, payload, deliveryId) => notifyBotWhy(deps, bot, payload as unknown as BotEvent, deliveryId),
        cron: cronKeyOk(body, deps),
        onError: reviewErrorToResponse,
      });
    }
    // Página Mídia: à parte, em mediaStudio.ts.
    if (isObj(body) && isMediaAction(body.action)) {
      return await handleMedia(body, deps.media, {
        reviewers: REVIEWERS,
        notify: (bot, payload) => notifyBot(deps, bot, payload),
        feedRow: deps.mediaFeedRow,
        warn: deps.warn,
      });
    }
    // Agendamento pelo hub no Zernio, sem bot: à parte, em publications.ts.
    if (isObj(body) && isPublicationAction(body.action)) {
      return await handlePublication(body, deps.publications, {
        reviewers: REVIEWERS,
        zernio: deps.zernio?.zernio,
        accounts: deps.zernio?.accounts ?? { linkedin: '', instagram: '' },
        warn: deps.warn,
      });
    }
    req = parseRoomRequest(body);
  } catch (error) {
    if (error instanceof RoomError) return fail(error.status, error.message, error.code);
    throw error;
  }

  switch (req.action) {
    case 'list': return await list(deps, req.filters);
    case 'get': return await get(deps, req.id);
    case 'review': {
      const { action: _action, ...rest } = req;
      return await review(deps, rest);
    }
    case 'edit': {
      const { action: _action, ...rest } = req;
      return await save(() => deps.editText(rest), 'Erro interno ao salvar o texto');
    }
    case 'request_derivative': {
      const { action: _action, ...rest } = req;
      return await saveRequest(deps, rest.item_id, () => deps.requestDerivative(rest));
    }
    case 'recording_upload': {
      const { action: _action, ...rest } = req;
      return await recordingUpload(deps, rest);
    }
    case 'request_recording': {
      const { action: _action, ...rest } = req;
      return await requestRecording(deps, rest);
    }
    case 'request_recording_link': {
      const { action: _action, ...rest } = req;
      return await saveRequest(deps, rest.item_id, () => deps.requestRecordingLink(rest));
    }
    case 'add_edit_note': return await addEditNote(deps, req);
    case 'edit_note_upload': return await editNoteUpload(deps, req);
    case 'delete_edit_note': {
      if (!deps.deleteEditNote) return fail(501, 'Ajustes de edição ainda não estão ligados');
      const ok = await deps.deleteEditNote(req.note_id);
      return ok ? { status: 200, body: { ok: true } } : fail(404, 'Ajuste não encontrado ou já mandado', 'not_found');
    }
    case 'send_edit_notes': return await sendEditNotes(deps, req);
    case 'reset_recording': {
      if (!deps.resetRecording) return fail(501, 'Voltar para Gravação ainda não está ligado');
      let reset: ResetResult;
      try {
        reset = await deps.resetRecording({ item_id: req.item_id, reviewer: req.reviewer });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui voltar o roteiro para a Gravação');
      }
      const notified = reset.request_id
        ? await notifyBot(deps, RECORDING_BOT, {
          type: RESET_EVENT, event: RESET_EVENT, timestamp: new Date().toISOString(),
          request_id: reset.request_id, code: reset.code, title: reset.title ?? null, reset_by: req.reviewer,
        })
        : false;
      return { status: 200, body: { ok: true, notified, reset } };
    }
    case 'request_material': {
      const item = await deps.getItem(req.id);
      const bad = materialItemError(item, false);
      if (bad) return bad;
      const sent = await notifyBotWhy(deps, MATERIAL_BOT, await materialPayload(deps, item!, req.reviewer));
      await logMaterial(deps, { item_id: item!.id, kind: 'pedido', actor: req.reviewer, comment: null, notified: sent.ok, notify_error: sent.reason });
      return { status: 200, body: notifiedBody(sent) };
    }
    case 'approve_dm':
    case 'adjust_dm': {
      const item = await deps.getItem(req.id);
      const bad = materialItemError(item, true);
      if (bad) return bad;
      const rule = deps.getAutomation ? await deps.getAutomation(item!.id) : null;
      if (!rule) return fail(409, 'O Social Media ainda não montou a regra do Gaio deste vídeo', 'no_automation');
      const approve = req.action === 'approve_dm';
      // Texto editado no hub: o Social Media troca no Gaio exatamente por este antes de ligar.
      const edited = req.action === 'approve_dm' && req.dm_text !== undefined ? { dm_text: req.dm_text, comment_reply: req.comment_reply ?? null } : null;
      const comment = req.action === 'adjust_dm' ? req.comment : edited?.dm_text ?? null;
      const event = approve ? DM_APPROVED_EVENT : DM_ADJUST_EVENT;
      const builder = deps.dmBuilder;
      const final = { ...rule, ...edited };
      // Uma regra, um dono: com o piloto ligado quem mexe no Gaio é o hub, e o bot só agenda.
      let hub = false;
      if (approve && builder && /^gaio$/i.test(rule.tool) && !PROTECTED_WORKFLOWS.includes(rule.workflow_id ?? '') && (await builder.autopilot()).enabled) {
        await builder.saveApproval({ item_id: item!.id, ...approvedText(final), approved_by: req.reviewer, approved_at: new Date().toISOString() });
        hub = true;
      }
      if (!approve && builder && await builder.getApproval(item!.id)) {
        await builder.revokeApproval(item!.id);
        await deps.saveRuleCheck?.({ item_id: item!.id, problem: null, checked_at: new Date().toISOString(), alerted_at: null });
      }
      const sent = await notifyBotWhy(deps, SCHEDULING_BOT, dmPayload(event, item!, final, approve
        ? { approved_by: req.reviewer, hub_liga_regra: hub, ...(edited ? { edited_by_victor: true } : {}) }
        : { comment, asked_by: req.reviewer }));
      await logMaterial(deps, { item_id: item!.id, kind: approve ? 'dm_aprovada' : 'dm_ajuste', actor: req.reviewer, comment, notified: sent.ok, notify_error: sent.reason });
      // Não espera o cron: o Reels pode estar perto de ir ao ar.
      if (hub) deps.background?.(buildDmRules(deps).catch(() => undefined));
      return { status: 200, body: { ...notifiedBody(sent), hub_liga_regra: hub } };
    }
    case 'set_dm_autopilot': return await setDmAutopilot(deps, req.enabled, req.reviewer);
    case 'adjust_material': {
      const item = await deps.getItem(req.id);
      const bad = materialItemError(item, true);
      if (bad) return bad;
      const current = deps.getMaterial ? await deps.getMaterial(item!.id) : null;
      const payload = {
        ...(await materialPayload(deps, item!, req.reviewer)),
        type: MATERIAL_ADJUST_EVENT, event: MATERIAL_ADJUST_EVENT,
        comment: req.comment, notion_url: current?.notion_url ?? null, keyword: current?.keyword ?? null,
      };
      const sent = await notifyBotWhy(deps, MATERIAL_BOT, payload as unknown as MaterialPayload);
      await logMaterial(deps, { item_id: item!.id, kind: 'ajuste', actor: req.reviewer, comment: req.comment, notified: sent.ok, notify_error: sent.reason });
      return { status: 200, body: notifiedBody(sent) };
    }
    case 'edit_material': {
      if (!deps.editMaterial) return fail(501, 'Editar o material ainda não está ligado');
      let material: MaterialRow;
      try {
        material = await deps.editMaterial({ id: req.id, reviewer: req.reviewer, notion_url: req.notion_url, keyword: req.keyword });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui salvar o material');
      }
      // Material novo: o Social Media agenda com ele (mesmo aviso da entrega do bot).
      const item = await deps.getItem(req.id).catch(() => null);
      const notified = item ? await notifyBot(deps, SCHEDULING_BOT, materialReadyPayload(item, material)) : false;
      return { status: 200, body: { ok: true, notified, material } };
    }
    case 'set_publish_slot': {
      if (!deps.setPublishSlot) return fail(501, 'Escolher o dia pelo hub ainda não está ligado');
      // Já agendado: o Social Media precisa tirar o agendamento antigo do Zernio.
      const before = await deps.getItem(req.id).catch(() => null);
      const replaces = before?.status === 'Agendado' ? { reagendar: true, scheduled_before: before.scheduled_at ?? null } : {};
      let item: ItemRow;
      try {
        item = await deps.setPublishSlot({ id: req.id, reviewer: req.reviewer, publish_date: req.publish_date, publish_time: req.publish_time });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui salvar o dia');
      }
      const slot = { publish_date: item.publish_date, publish_time: item.publish_time ?? null };
      // Com o dia escolhido o Social Media começa: monta a DM ou, com ela ligada,
      // agenda. Sem material ainda, o dia fica guardado para quando ele chegar.
      const material = deps.getMaterial ? await deps.getMaterial(item.id) : null;
      if (!material) return { status: 200, body: { ok: true, ...slot } };
      const sent = await notifyBotWhy(deps, SCHEDULING_BOT, { ...materialReadyPayload(item, material), ...replaces } as ApprovedPayload);
      await logMaterial(deps, { item_id: item.id, kind: 'agendar', actor: req.reviewer, comment: `${req.publish_date} ${req.publish_time}`, notified: sent.ok, notify_error: sent.reason });
      return { status: 200, body: { ...notifiedBody(sent), ...slot } };
    }
    case 'set_result': {
      if (!deps.setResult) return fail(501, 'Anotar o resultado pelo hub ainda não está ligado');
      let item: ItemRow;
      try {
        item = await deps.setResult({ id: req.id, reviewer: req.reviewer, conversations_opened: req.conversations_opened, published_url: req.published_url });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui salvar o resultado');
      }
      return { status: 200, body: { ok: true, conversations_opened: item.conversations_opened ?? null, published_url: item.published_url ?? null } };
    }
    case 'mark_published': {
      if (!deps.markPublished) return fail(501, 'Marcar como publicado pelo hub ainda não está ligado');
      let item: ItemRow;
      try {
        item = await deps.markPublished({ id: req.id, reviewer: req.reviewer, published_url: req.published_url });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui marcar como publicado');
      }
      return { status: 200, body: { ok: true, status: item.status, published_url: item.published_url ?? null } };
    }
    case 'unmark_published': {
      if (!deps.unmarkPublished) return fail(501, 'Desfazer o publicado pelo hub ainda não está ligado');
      let item: ItemRow;
      try {
        item = await deps.unmarkPublished({ id: req.id, reviewer: req.reviewer });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui desfazer');
      }
      return { status: 200, body: { ok: true, status: item.status } };
    }
    case 'cancel_publish_slot': {
      if (!deps.clearPublishSlot) return fail(501, 'Cancelar o agendamento pelo hub ainda não está ligado');
      const before = await deps.getItem(req.id).catch(() => null);
      let item: ItemRow;
      try {
        item = await deps.clearPublishSlot({ id: req.id, reviewer: req.reviewer });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui cancelar o agendamento');
      }
      const slot = { publish_date: null, publish_time: null };
      // Sem material o Social Media ainda não fez nada: não há o que apagar.
      const material = deps.getMaterial ? await deps.getMaterial(item.id) : null;
      if (!material) return { status: 200, body: { ok: true, ...slot } };
      const sent = await notifyBotWhy(deps, SCHEDULING_BOT, {
        type: CANCEL_EVENT, event: CANCEL_EVENT, timestamp: new Date().toISOString(), item_id: item.id, code: item.code,
        content_kind: item.content_kind, title: item.title, scheduled_before: before?.scheduled_at ?? null,
      } as unknown as ApprovedPayload);
      await logMaterial(deps, { item_id: item.id, kind: 'agendar', actor: req.reviewer, comment: 'cancelado', notified: sent.ok, notify_error: sent.reason });
      return { status: 200, body: { ...notifiedBody(sent), ...slot } };
    }
    case 'request_schedule': {
      const item = await deps.getItem(req.id);
      const bad = materialItemError(item, false);
      if (bad) return bad;
      const material = deps.getMaterial ? await deps.getMaterial(item!.id) : null;
      if (!material) return fail(409, 'Este vídeo ainda não tem material: o Social Media agenda depois da entrega', 'no_material');
      const sent = await notifyBotWhy(deps, SCHEDULING_BOT, materialReadyPayload(item!, material));
      await logMaterial(deps, { item_id: item!.id, kind: 'agendar', actor: req.reviewer, comment: null, notified: sent.ok, notify_error: sent.reason });
      return { status: 200, body: notifiedBody(sent) };
    }
    case 'reopen_edit': {
      if (!deps.reopenEdit) return fail(501, 'Voltar para Edição ainda não está ligado');
      let item: ItemRow;
      try {
        item = await deps.reopenEdit({ id: req.id, reviewer: req.reviewer });
      } catch (error) {
        return reviewErrorToResponse(error, 'Não consegui voltar o vídeo para a Edição');
      }
      const notified = await notifyBot(deps, SCHEDULING_BOT, {
        type: REOPEN_EVENT, event: REOPEN_EVENT, timestamp: new Date().toISOString(),
        item_id: item.id, code: item.code, title: item.title, version: item.version, reopened_by: req.reviewer,
      });
      return { status: 200, body: { ok: true, notified, item: toCard(item, null, 0) } };
    }
    case 'notify_request': {
      const { action: _action, ...rest } = req;
      return await notifyRequest(deps, rest);
    }
    case 'news': {
      const items = await deps.news(req.since, NEWS_LIMIT);
      return { status: 200, body: { ok: true, items, limit: NEWS_LIMIT } };
    }
  }
}
