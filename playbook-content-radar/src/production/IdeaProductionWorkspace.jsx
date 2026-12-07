import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive, ArrowLeft, Bot, CalendarDays, CheckCircle2, ExternalLink, FilePenLine, Search, Sparkles, X,
} from 'lucide-react';
import { BOT_REVIEWERS } from '../teamConfig.js';
import './ideaProduction.css';
import './productionBoard.css';

// Sala de produção em colunas (pedido do Felipe, 06/12/2026): uma coluna por
// etapa, cards pequenos com a ação principal e o descartar no próprio card, e o
// detalhe da referência só quando clica. Descartar arquiva a pauta
// (manualStatus 'arquivada'): some daqui e da votação, fica em Listagem >
// Arquivadas, e o "Desfazer" devolve o status que ela tinha.
//
// Pedir ao bot (fase 2): quem revisa os bots (BOT_REVIEWERS) pede ao bot Lead
// Magnet a nossa versão da pauta. A pauta vai para "Em produção" e o card mostra
// o bot fazendo; quando o bot entrega, o card leva para a Revisão dos bots.
// Sem `ideaApi` (modo demonstração) o quadro funciona como antes.

const BOT_NAME = 'Lead Magnet';

const dateLabel = (value) => {
  if (!value) return 'Sem data';
  const date = new Date(`${value}T12:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'long' });
};

const isLiked = (idea) => idea.victorVote === 'like';
const isArchived = (idea) => idea.manualStatus === 'arquivada';
const hasMaterial = (idea) => Boolean(idea.finalPostText || idea.finalImageUrl);
const inProduction = (idea) => idea.computedStatus === 'em_producao' || hasMaterial(idea) || idea.scheduledAt;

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

const STAGES = [
  { id: 'queue', label: 'Fila', icon: Sparkles, empty: 'As ideias que o Victor curtir aparecem aqui.' },
  { id: 'production', label: 'Em produção', icon: FilePenLine, empty: 'Nada sendo produzido agora.' },
  { id: 'review', label: 'Revisão', icon: CheckCircle2, empty: 'Nada esperando revisão.' },
  { id: 'scheduled', label: 'Programado', icon: CalendarDays, empty: 'Nada programado.' },
];
const STAGE_BY_ID = Object.fromEntries(STAGES.map((stage) => [stage.id, stage]));

// Pautas programadas não se descartam por aqui: sairiam do quadro e
// continuariam no calendário.
const canArchive = (stage) => stage !== 'scheduled';

function priorityOf(idea) {
  const consensus = idea.victorVote === 'like' ? 40 : 20;
  const priority = idea.initialPriority === 'Alta' ? 20 : idea.initialPriority === 'Média' ? 10 : 0;
  const detail = idea.playbookAngle ? 8 : 0;
  return consensus + priority + detail;
}

const requestDate = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
};

function cardNote(idea, stage, request) {
  if (request?.delivered) return 'Bot entregou · esperando revisão';
  if (request) return `Com o bot ${BOT_NAME}`;
  if (stage === 'queue') return idea.sourceAuthor ? `Victor gostou · ${idea.sourceAuthor}` : 'Victor gostou';
  if (stage === 'production') return hasMaterial(idea) ? 'Material em andamento' : 'No estúdio';
  if (stage === 'review') return 'Pronto para revisar';
  return dateLabel(idea.scheduledAt);
}

function BoardCard({ idea, stage, request, primary, onOpen, onArchive }) {
  const titleId = `pqb-card-title-${idea.id}`;
  const PrimaryIcon = primary?.icon;
  return (
    <article className="pqb-card" aria-labelledby={titleId}>
      <button type="button" className="pqb-card-open" onClick={() => onOpen(idea)}>
        <span className="pqb-thumb">
          {idea.imageUrl ? <img src={idea.imageUrl} alt="" /> : <span>{(idea.category || 'P').slice(0, 1)}</span>}
        </span>
        <span className="pqb-card-text">
          {idea.category && <span className="pqb-card-eyebrow">{idea.category}</span>}
          <strong id={titleId}>{idea.title}</strong>
          <small className={request ? 'pqb-card-bot' : undefined}>{cardNote(idea, stage, request)}</small>
        </span>
      </button>
      {(primary || canArchive(stage)) && (
        <div className="pqb-card-actions">
          {primary && (
            <button type="button" className="pqb-card-primary" disabled={primary.busy} onClick={() => primary.run(idea)}>
              <PrimaryIcon size={13} /> {primary.busy ? 'Pedindo…' : primary.label}
            </button>
          )}
          {canArchive(stage) && (
            <button type="button" className="pqb-card-discard" aria-label="Descartar" title="Descartar (vai para Arquivadas)" onClick={() => onArchive(idea)}>
              <X size={15} />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

function BotBlock({ request, canAsk, busy, onAsk, onOpenBotReview }) {
  const [note, setNote] = useState('');
  if (request) {
    const delivered = request.delivered;
    return (
      <section className="pqb-detail-block pqb-bot-block">
        <span><Bot size={12} /> Bot {BOT_NAME}</span>
        {delivered ? (
          <>
            <p>O bot entregou <strong>{delivered.title || 'o material'}</strong>. Está na Revisão dos bots{delivered.status ? ` (${delivered.status})` : ''}.</p>
            {onOpenBotReview && (
              <button type="button" className="pqb-btn pqb-btn-primary" onClick={onOpenBotReview}>
                <CheckCircle2 size={14} /> Revisar entrega
              </button>
            )}
          </>
        ) : (
          <p>Pedido ao bot {BOT_NAME} por <strong>{request.requested_by}</strong>{request.created_at ? ` em ${requestDate(request.created_at)}` : ''}. A entrega aparece na Revisão dos bots.</p>
        )}
        {request.comment && <p className="pqb-bot-note">“{request.comment}”</p>}
      </section>
    );
  }
  if (!canAsk) return null;
  return (
    <section className="pqb-detail-block pqb-bot-block">
      <span><Bot size={12} /> Bot {BOT_NAME}</span>
      <p>O bot faz a nossa versão deste lead magnet e entrega na Revisão dos bots.</p>
      <label className="pqb-bot-field">
        Observação para o bot
        <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Opcional: o que mudar, para quem, qual formato" />
      </label>
      <button type="button" className="pqb-btn pqb-btn-primary" disabled={busy} onClick={() => onAsk(note)}>
        <Bot size={14} /> {busy ? 'Pedindo…' : `Pedir ao bot ${BOT_NAME}`}
      </button>
    </section>
  );
}

function IdeaDetail({ idea, stage, actions, onClose, onArchive, bot }) {
  const closeRef = useRef(null);
  const meta = STAGE_BY_ID[stage];
  const StageIcon = meta.icon;

  useEffect(() => { closeRef.current?.focus(); }, [idea.id]);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="pqb-detail-layer" onMouseDown={onClose}>
      <aside className="pqb-detail" role="dialog" aria-modal="true" aria-labelledby="pqb-detail-title" onMouseDown={(event) => event.stopPropagation()}>
        <header className="pqb-detail-head">
          <span className={`pqb-stage ${stage}`}><StageIcon size={12} /> {meta.label}</span>
          <button ref={closeRef} type="button" className="pqb-icon-btn" aria-label="Fechar" onClick={onClose}><X size={17} /></button>
        </header>

        <div className="pqb-detail-body">
          <h2 id="pqb-detail-title">{idea.title}</h2>
          <p className="pqb-source">
            Referência de <strong>{idea.sourceAuthor || 'autor não identificado'}</strong>
            {idea.linkedinUrl && <a href={idea.linkedinUrl} target="_blank" rel="noreferrer">Ver original <ExternalLink size={12} /></a>}
          </p>
          {idea.imageUrl && <img className="pqb-detail-image" src={idea.imageUrl} alt="Imagem do post original" />}
          <p className="pqb-detail-summary">{idea.summary || 'Esta referência ainda não tem resumo. Abra o original para ler o post inteiro.'}</p>

          {idea.playbookAngle && (
            <section className="pqb-detail-block">
              <span>Ângulo editorial</span>
              <p>{idea.playbookAngle}</p>
            </section>
          )}
          {hasMaterial(idea) && (
            <section className="pqb-detail-block">
              <span>Material produzido</span>
              {idea.finalPostText && <p>{idea.finalPostText}</p>}
              {idea.finalImageUrl && <img src={idea.finalImageUrl} alt="Criativo do post" />}
            </section>
          )}
          {stage !== 'scheduled' && <BotBlock {...bot} />}
        </div>

        <footer className="pqb-detail-actions">
          {actions.map((action) => {
            const Icon = action.icon;
            return (
              <button key={action.label} type="button" className={action.primary ? 'pqb-btn pqb-btn-primary' : 'pqb-btn'} onClick={() => action.run(idea)}>
                <Icon size={14} /> {action.label}
              </button>
            );
          })}
          {canArchive(stage) && (
            <button type="button" className="pqb-btn pqb-btn-discard" onClick={() => onArchive(idea)}>
              <Archive size={14} /> Descartar
            </button>
          )}
        </footer>
      </aside>
    </div>
  );
}

export default function IdeaProductionWorkspace({ ideas, currentUser, updateState, onOpenStudio, onSchedule, ideaApi = null, onOpenBotReview = null }) {
  const [query, setQuery] = useState('');
  const [detailId, setDetailId] = useState(null);
  const [archived, setArchived] = useState(null);
  // Pedidos ao bot por id da ideia (com a entrega, quando houver).
  const [requests, setRequests] = useState({});
  const [asking, setAsking] = useState(null);
  const [requestError, setRequestError] = useState(null);
  const canAskBot = Boolean(ideaApi) && BOT_REVIEWERS.includes(currentUser);

  useEffect(() => {
    if (!ideaApi) return undefined;
    let alive = true;
    ideaApi.list()
      .then((data) => { if (alive) setRequests(Object.fromEntries((data?.items || []).map((r) => [r.idea_id, r]))); })
      // Sem a lista de pedidos o quadro continua funcionando; só não mostra o bot.
      .catch(() => {});
    return () => { alive = false; };
  }, [ideaApi]);

  const likedIdeas = useMemo(
    () => ideas.filter((idea) => isLiked(idea) && !isArchived(idea)).sort((a, b) => priorityOf(b) - priorityOf(a)),
    [ideas],
  );
  const grouped = useMemo(() => {
    const needle = query.toLowerCase().trim();
    const groups = Object.fromEntries(STAGES.map((stage) => [stage.id, []]));
    for (const idea of likedIdeas) {
      const haystack = `${idea.title} ${idea.sourceAuthor} ${idea.category}`.toLowerCase();
      if (!needle || haystack.includes(needle)) groups[stageOf(idea)].push(idea);
    }
    return groups;
  }, [likedIdeas, query]);

  // O aviso de desfazer some sozinho depois de alguns segundos.
  useEffect(() => {
    if (!archived) return undefined;
    const timer = setTimeout(() => setArchived(null), 6000);
    return () => clearTimeout(timer);
  }, [archived]);

  const setManualStatus = (id, manualStatus) => updateState((previous) => ({
    ...previous,
    ideas: previous.ideas.map((item) => item.id === id ? { ...item, manualStatus } : item),
  }));

  const closeDetail = () => setDetailId(null);

  const archive = (idea) => {
    // null (e não undefined): o sync com o Supabase ignora campo undefined.
    setArchived({ id: idea.id, previous: idea.manualStatus ?? null });
    setManualStatus(idea.id, 'arquivada');
    if (detailId === idea.id) closeDetail();
  };

  const undoArchive = () => {
    setManualStatus(archived.id, archived.previous);
    setArchived(null);
  };

  const produce = (idea) => {
    setManualStatus(idea.id, 'em_producao');
    closeDetail();
    onOpenStudio({ ...idea, manualStatus: 'em_producao', computedStatus: 'em_producao' });
  };
  const askBot = async (idea, note = null) => {
    if (asking) return;
    setAsking(idea.id);
    setRequestError(null);
    try {
      const data = await ideaApi.request({ ideaId: idea.id, comment: note?.trim() || null, reviewer: currentUser });
      setRequests((previous) => ({ ...previous, [idea.id]: data.request }));
      if (stageOf(idea) === 'queue') setManualStatus(idea.id, 'em_producao');
    } catch (error) {
      setRequestError(error?.message || 'Não consegui pedir ao bot. Tente de novo.');
    } finally {
      setAsking(null);
    }
  };
  const openBotReview = onOpenBotReview ? () => { closeDetail(); onOpenBotReview(); } : null;
  const openStudio = (idea) => { closeDetail(); onOpenStudio(idea); };
  const sendToReview = (idea) => { setManualStatus(idea.id, 'aprovado'); closeDetail(); };
  const returnToQueue = (idea) => { setManualStatus(idea.id, 'fila'); closeDetail(); };
  const schedule = (idea) => { closeDetail(); onSchedule(idea); };

  const primaryFor = (stage, idea) => {
    const request = idea ? requests[idea.id] : null;
    if (stage !== 'scheduled' && request?.delivered && openBotReview) {
      return { label: 'Revisar entrega', icon: CheckCircle2, run: openBotReview };
    }
    if (stage === 'queue' && canAskBot && !request) {
      return { label: 'Pedir ao bot', icon: Bot, run: (item) => askBot(item), busy: asking === idea?.id };
    }
    return ({
      queue: { label: 'Produzir', icon: Sparkles, run: produce },
      production: { label: 'Abrir estúdio', icon: FilePenLine, run: openStudio },
      review: { label: 'Revisar', icon: CheckCircle2, run: openStudio },
    })[stage] || null;
  };

  const detailActionsFor = (idea, stage) => {
    if (stage === 'queue') {
      return canAskBot
        ? [{ label: 'Produzir eu mesmo', icon: Sparkles, run: produce }]
        : [{ label: 'Produzir', icon: Sparkles, run: produce, primary: true }];
    }
    if (stage === 'scheduled') return [{ label: 'Abrir material', icon: FilePenLine, run: openStudio, primary: true }];
    return [
      { ...primaryFor(stage), primary: true },
      ...(stage === 'production' && hasMaterial(idea) ? [{ label: 'Enviar para revisão', icon: CheckCircle2, run: sendToReview }] : []),
      { label: 'Programar', icon: CalendarDays, run: schedule },
      { label: 'Voltar para a fila', icon: ArrowLeft, run: returnToQueue },
    ];
  };

  const detailIdea = likedIdeas.find((idea) => idea.id === detailId) || null;
  const detailStage = detailIdea ? stageOf(detailIdea) : null;

  const counts = Object.fromEntries(STAGES.map((stage) => [stage.id, likedIdeas.filter((idea) => stageOf(idea) === stage.id).length]));
  const nextMessage = counts.review
    ? `${counts.review} ${counts.review === 1 ? 'material espera' : 'materiais esperam'} a revisão do Victor`
    : counts.production
      ? `${counts.production} ${counts.production === 1 ? 'pauta está' : 'pautas estão'} em produção`
      : `${counts.queue} ideias curtidas aguardam seleção`;

  return (
    <section className="idea-production-workspace pqb-workspace">
      <header className="ipw-command-header">
        <div>
          <span className="ipw-eyebrow">Lead Magnet</span>
          <h1>Do radar ao post publicado</h1>
          <p>{nextMessage}. Clique num card para ver a referência; o × descarta o que você não quer mais.</p>
        </div>
        <div className="ipw-user-mode"><span>{currentUser === 'Victor' ? 'Revisando como' : 'Produzindo como'}</span><strong>{currentUser}</strong></div>
      </header>

      {requestError && (
        <p className="pqb-error" role="alert">
          {requestError}
          <button type="button" className="pqb-icon-btn" aria-label="Fechar aviso" onClick={() => setRequestError(null)}><X size={14} /></button>
        </p>
      )}

      <div className="pqb-toolbar">
        <label className="pqb-search">
          <Search size={14} />
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar pauta, autor ou tema" />
        </label>
      </div>

      <div className="pqb-board">
        {STAGES.map((stage) => {
          const Icon = stage.icon;
          const items = grouped[stage.id];
          return (
            <section key={stage.id} className={`pqb-column ${stage.id}`} aria-labelledby={`pqb-col-${stage.id}`}>
              <h2 id={`pqb-col-${stage.id}`} className="pqb-column-head">
                <Icon size={14} /> {stage.label} <span className="pqb-count">{items.length}</span>
              </h2>
              <div className="pqb-column-body">
                {items.length ? items.map((idea) => (
                  <BoardCard
                    key={idea.id}
                    idea={idea}
                    stage={stage.id}
                    request={requests[idea.id] || null}
                    primary={primaryFor(stage.id, idea)}
                    onOpen={(item) => setDetailId(item.id)}
                    onArchive={archive}
                  />
                )) : <p className="pqb-column-empty">{query ? 'Nada com essa busca.' : stage.empty}</p>}
              </div>
            </section>
          );
        })}
      </div>

      {detailIdea && (
        <IdeaDetail
          idea={detailIdea}
          stage={detailStage}
          actions={detailActionsFor(detailIdea, detailStage)}
          onClose={closeDetail}
          onArchive={archive}
          bot={{
            request: requests[detailIdea.id] || null,
            canAsk: canAskBot,
            busy: asking === detailIdea.id,
            onAsk: (note) => askBot(detailIdea, note),
            onOpenBotReview: openBotReview,
          }}
        />
      )}

      {archived && (
        <div className="pqb-undo" role="status">
          <Archive size={14} />
          <span>Pauta arquivada</span>
          <button type="button" onClick={undoArchive}>Desfazer</button>
        </div>
      )}
    </section>
  );
}
