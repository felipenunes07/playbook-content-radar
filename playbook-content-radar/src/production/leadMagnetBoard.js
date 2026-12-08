// Regras puras do quadro Lead Magnet (IdeaProductionWorkspace). Sem React aqui,
// para testar sem DOM.
//
// A pauta tem dois caminhos até ficar pronta: à mão, no estúdio (stageOf, que já
// existia), ou pelo bot Lead Magnet (o pedido e a entrega vêm de idea_requests
// da production-room). boardStage junta os dois numa coluna só.

export const BOT_NAME = 'Lead Magnet';

export const hasMaterial = (idea) => Boolean(idea.finalPostText || idea.finalImageUrl);
const inProduction = (idea) => idea.computedStatus === 'em_producao' || hasMaterial(idea) || idea.scheduledAt;

/** Etapa da produção à mão: queue | production | review | scheduled. */
export const stageOf = (idea) => {
  if (idea.scheduledAt) return 'scheduled';
  if (idea.manualStatus === 'fila') return 'queue';
  // O status operacional explícito tem prioridade sobre a existência de rascunho.
  // Salvar uma copy durante a produção não significa que Victor já deve revisá-la.
  if (idea.computedStatus === 'em_producao' || idea.manualStatus === 'em_producao') return 'production';
  if (hasMaterial(idea)) return 'review';
  if (inProduction(idea)) return 'production';
  return 'queue';
};

export const STAGES = [
  { id: 'queue', label: 'Curtidas', empty: 'As ideias que o Victor curtir aparecem aqui.' },
  { id: 'production', label: 'Em produção', empty: 'Nada sendo produzido agora.' },
  { id: 'review', label: 'Para revisar', empty: 'Nada esperando revisão.' },
  { id: 'done', label: 'Aprovadas', empty: 'O que for aprovado ou programado aparece aqui.' },
];
export const STAGE_BY_ID = Object.fromEntries(STAGES.map((stage) => [stage.id, stage]));

// Onde fica a pauta conforme o status da entrega do bot (content_production_items.status).
// Reprovado volta para Curtidas: a nossa versão não serviu, a ideia continua valendo.
const DELIVERY_STAGE = {
  'Aguardando Victor': 'review',
  Ajustar: 'production',
  Aprovado: 'done',
  Agendado: 'done',
  Published: 'done',
  Reprovado: 'queue',
};

/** Coluna da pauta no quadro. Programada vale mais que tudo; depois a entrega do bot; depois o pedido; depois a produção à mão. */
export function boardStage(idea, request) {
  const manual = stageOf(idea);
  if (manual === 'scheduled') return 'done';
  if (request?.delivered) return DELIVERY_STAGE[request.delivered.status] || 'review';
  if (request) return 'production';
  return manual;
}

/** Pautas programadas não se descartam por aqui: sairiam do quadro e continuariam no calendário. */
export const canArchive = (idea) => stageOf(idea) !== 'scheduled';

const dayLabel = (value, month = 'long') => {
  if (!value) return '';
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T12:00:00`) : new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString('pt-BR', { day: '2-digit', month }).replace('.', '');
};

export const requestDay = (value) => dayLabel(value, 'short');

/**
 * O que o card diz sobre o andamento: `text` e `tone` (bot | warn | ok | bad |
 * null). Sem tom é só uma linha discreta; com tom vira a etiqueta do card.
 * Pauta só curtida não diz nada: a coluna já diz.
 */
export function cardStatus(idea, request) {
  if (idea.scheduledAt) return { text: `Programado · ${dayLabel(idea.scheduledAt)}`, tone: 'ok' };
  const delivered = request?.delivered;
  if (delivered) {
    switch (delivered.status) {
      case 'Aguardando Victor': return { text: 'Bot entregou', tone: 'bot' };
      case 'Ajustar': return { text: 'Bot ajustando', tone: 'warn' };
      case 'Reprovado': return { text: 'Entrega reprovada', tone: 'bad' };
      default: return { text: 'Entrega aprovada', tone: 'ok' };
    }
  }
  if (request) return { text: 'Bot produzindo', tone: 'warn' };
  const manual = stageOf(idea);
  if (manual === 'production') return { text: hasMaterial(idea) ? 'Material em andamento' : 'Sem pedido ao bot', tone: null };
  if (manual === 'review') return { text: 'Pronto para revisar', tone: null };
  return null;
}

/** Resumo do topo: uma frase com o que pede atenção primeiro. */
export function boardSummary(counts) {
  const part = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  const bits = [
    part(counts.queue, 'curtida', 'curtidas'),
    part(counts.production, 'em produção', 'em produção'),
    part(counts.review, 'para revisar', 'para revisar'),
  ];
  if (counts.done) bits.push(part(counts.done, 'aprovada', 'aprovadas'));
  return bits.join(' · ');
}

export function priorityOf(idea) {
  const consensus = idea.victorVote === 'like' ? 40 : 20;
  const priority = idea.initialPriority === 'Alta' ? 20 : idea.initialPriority === 'Média' ? 10 : 0;
  const detail = idea.playbookAngle ? 8 : 0;
  return consensus + priority + detail;
}
