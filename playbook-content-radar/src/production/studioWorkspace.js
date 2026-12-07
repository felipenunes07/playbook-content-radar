// Regras puras do Estúdio (CollaborativeStudioModal): o formato do workspace
// gravado em idea_development_workspaces e o que a tela decide a partir dele.
// Sem React aqui, para testar sem DOM.

import { stageOf } from './leadMagnetBoard.js';

export const WORKSPACE_TABLE = 'idea_development_workspaces';
export const PRODUCTION_STATUS = 'em_producao';
// Nome herdado: no manualStatus, 'aprovado' com material pronto é "para o Victor revisar".
export const REVIEW_STATUS = 'aprovado';

const DEFAULT_TALLY = 'https://tally.so/';
const BLANK_DELIVERY = { tallyUrl: DEFAULT_TALLY, notionMaterialUrl: '', coverUrl: '', coverPath: '', materials: [] };

export const uid = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
export const nowIso = () => new Date().toISOString();

export function blankWorkspace(idea, user) {
  return {
    copy_variants: [{ id: uid(), title: 'Versão principal', text: idea.finalPostText || '', status: 'draft', updatedBy: user, updatedAt: nowIso() }],
    selected_copy_id: null,
    attachments: [],
    source_materials: [],
    canvas_blocks: [],
    feedback: [],
    brief: { objective: '', audience: '', coreMessage: '', cta: '', notes: '', delivery: { ...BLANK_DELIVERY } },
    reference_links: [],
    creative_variants: [],
    selected_creative_id: null,
    approvals: [],
  };
}

// ─── o post: versões do texto e imagem ──────────────────────────────────────

export const copiesOf = (workspace) => workspace.copy_variants || [];

/** A versão que vai para o post: a escolhida; sem escolha, a primeira. */
export function selectedCopy(workspace) {
  const copies = copiesOf(workspace);
  return copies.find((item) => item.id === workspace.selected_copy_id) || copies[0] || null;
}

export const creativesOf = (workspace) => workspace.creative_variants || [];

/** A imagem do post. Sem escolha é post só de texto: não cai na primeira imagem. */
export function selectedCreative(workspace) {
  return creativesOf(workspace).find((item) => item.id === workspace.selected_creative_id) || null;
}

/** Versão nova: parte do texto que está na tela, para ajustar sem perder a anterior. */
export function newVersion(workspace, user) {
  const copies = copiesOf(workspace);
  return { id: uid(), title: `Versão ${copies.length + 1}`, text: selectedCopy(workspace)?.text || '', status: 'draft', updatedBy: user, updatedAt: nowIso() };
}

// ─── material, apoio e aprovação ────────────────────────────────────────────

export const deliveryOf = (workspace) => ({ ...BLANK_DELIVERY, ...(workspace.brief?.delivery || {}) });

/** O Tally nasce com o endereço genérico; só conta quando alguém pôs o formulário de verdade. */
export const hasRealTally = (delivery) => Boolean(delivery.tallyUrl) && delivery.tallyUrl.replace(/\/$/, '') !== 'https://tally.so';

export function deliveryCount(workspace) {
  const delivery = deliveryOf(workspace);
  return delivery.materials.length + (delivery.notionMaterialUrl ? 1 : 0) + (hasRealTally(delivery) ? 1 : 0) + (delivery.coverUrl ? 1 : 0);
}

export const linkUrl = (link) => (typeof link === 'string' ? link : (link?.url || link?.href || ''));

/** Anotações do canvas antigo: só o texto. O canvas saiu da tela, o que foi escrito continua aparecendo. */
export const notesOf = (workspace) => (workspace.canvas_blocks || []).filter((block) => block.type !== 'image' && block.content);

export function supportCount(workspace) {
  return (workspace.attachments?.length || 0) + (workspace.source_materials?.length || 0) + (workspace.reference_links?.length || 0) + notesOf(workspace).length;
}

export const approvalOf = (workspace) => (workspace.approvals || []).slice().reverse().find((item) => item.decision === 'approved') || null;

// ─── etapa da pauta ─────────────────────────────────────────────────────────

/** Status com que o estúdio abre: pauta que já está para revisar continua lá; o resto está em produção. */
export const initialStatus = (idea) => (stageOf(idea) === 'review' ? REVIEW_STATUS : PRODUCTION_STATUS);

/** Etapa que o estúdio mostra: scheduled | approved | review | production. */
export function studioStage(idea, workspace, status) {
  if (idea.scheduledAt) return 'scheduled';
  const hasText = Boolean(selectedCopy(workspace)?.text?.trim());
  if (status === REVIEW_STATUS && hasText) return approvalOf(workspace) ? 'approved' : 'review';
  return 'production';
}

// ─── gravação e IA ──────────────────────────────────────────────────────────

/** Linha gravada no banco. Leva todos os campos, inclusive os que a tela não edita, para não apagar nada. */
export function toPayload(idea, workspace, user, at = nowIso()) {
  const copies = copiesOf(workspace);
  return {
    idea_id: idea.id,
    copy_variants: copies,
    selected_copy_id: selectedCopy(workspace)?.id || null,
    attachments: workspace.attachments || [],
    source_materials: workspace.source_materials || [],
    canvas_blocks: workspace.canvas_blocks || [],
    feedback: workspace.feedback || [],
    brief: workspace.brief || {},
    reference_links: workspace.reference_links || [],
    creative_variants: creativesOf(workspace),
    selected_creative_id: workspace.selected_creative_id || null,
    approvals: workspace.approvals || [],
    updated_by: user,
    updated_at: at,
  };
}

/** Corpo do pedido à generate-linkedin-copy: a referência e tudo o que foi juntado na pauta. */
export function aiRequestBody(idea, workspace) {
  const delivery = deliveryOf(workspace);
  const sourceMaterials = [
    ...(workspace.source_materials || []),
    ...(workspace.attachments || []),
    ...delivery.materials,
    ...(idea.imageUrl ? [{ name: 'Imagem do post original', type: 'image/jpeg', url: idea.imageUrl }] : []),
    ...(delivery.coverUrl ? [{ name: 'Capa da entrega', type: 'image/jpeg', url: delivery.coverUrl }] : []),
    ...creativesOf(workspace).map((creative) => ({ name: creative.title || 'Criativo', type: 'image/jpeg', url: creative.imageUrl, extractedText: creative.description || '' })),
  ];
  const contextUrls = [
    delivery.notionMaterialUrl,
    hasRealTally(delivery) ? delivery.tallyUrl : '',
    ...(workspace.reference_links || []).map(linkUrl),
  ].filter(Boolean);
  const brief = workspace.brief || {};
  const workspaceContext = [
    brief.objective, brief.audience, brief.coreMessage, brief.cta, brief.notes,
    ...(workspace.canvas_blocks || []).map((block) => block.content),
    ...creativesOf(workspace).map((creative) => `${creative.title || 'Criativo'}: ${creative.description || ''}`),
  ].filter(Boolean).join('\n\n');
  return {
    idea: { title: idea.title, summary: idea.summary, playbookAngle: idea.playbookAngle, linkedinUrl: idea.linkedinUrl, imageUrl: idea.imageUrl },
    sourceMaterials,
    contextUrls,
    workspaceContext,
  };
}

/** Quantos materiais a IA lê além do post de referência. */
export const aiExtraSources = (workspace) => supportCount(workspace) + deliveryCount(workspace) + creativesOf(workspace).length;

// ─── formatos ───────────────────────────────────────────────────────────────

export const humanSize = (bytes = 0) => (bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

export const shortDate = (value) => (value
  ? new Date(value).toLocaleString('pt-BR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
  : '');

export const safeFileName = (name) => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]+/g, '-');
