import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive, ArrowLeft, Bot, CalendarDays, CheckCircle2, Eye, FilePenLine, Search, Sparkles, X,
} from 'lucide-react';
import { BOT_REVIEWERS } from '../teamConfig.js';
import {
  STAGES, boardStage, boardSummary, canArchive, cardStatus, hasMaterial, priorityOf, stageOf,
} from './leadMagnetBoard.js';
import LeadMagnetPauta from './LeadMagnetPauta.jsx';
import './ideaProduction.css';
import './productionBoard.css';

// Quadro Lead Magnet (pedidos do Felipe, 06 e 07/12/2026): uma coluna por etapa,
// card com a capa do post e uma ação só, e o × descarta. Descartar arquiva a
// pauta (manualStatus 'arquivada'): some daqui e da votação, fica em Listagem >
// Arquivadas, e o "Desfazer" devolve o status que ela tinha.
//
// Clicar num card abre a pauta numa tela só (LeadMagnetPauta): a referência e o
// que foi feito com ela. Quem revisa os bots (BOT_REVIEWERS) pede ao bot Lead
// Magnet a nossa versão; a entrega do bot aparece na própria pauta, com aprovar,
// pedir ajuste e reprovar. As regras das colunas ficam em leadMagnetBoard.js.
// Sem `ideaApi` (modo demonstração) o quadro funciona só com a produção à mão.

const isLiked = (idea) => idea.victorVote === 'like';
const isArchived = (idea) => idea.manualStatus === 'arquivada';

function Cover({ idea }) {
  // Imagem do LinkedIn expira; quando não carrega, o card fica só com o texto.
  const [failed, setFailed] = useState(false);
  if (!idea.imageUrl || failed) return null;
  return (
    <span className="pqb-cover">
      <img src={idea.imageUrl} alt="" loading="lazy" onError={() => setFailed(true)} />
    </span>
  );
}

function BoardCard({ idea, status, primary, secondary, archivable, onOpen, onArchive }) {
  const titleId = `pqb-card-title-${idea.id}`;
  const PrimaryIcon = primary?.icon;
  return (
    <article className="pqb-card" aria-labelledby={titleId}>
      <button type="button" className="pqb-card-open" onClick={() => onOpen(idea)}>
        <Cover idea={idea} />
        <span className="pqb-card-text">
          {idea.category && <span className="pqb-card-eyebrow">{idea.category}</span>}
          <strong id={titleId}>{idea.title}</strong>
          {idea.sourceAuthor && <small>{idea.sourceAuthor}</small>}
          {status && (status.tone
            ? <span className={`pqb-tag ${status.tone}`}>{status.text}</span>
            : <small className="pqb-card-note">{status.text}</small>)}
        </span>
      </button>
      {(primary || secondary || archivable) && (
        <div className="pqb-card-actions">
          {primary && (
            <button type="button" className={primary.solid ? 'pqb-card-primary is-solid' : 'pqb-card-primary'} disabled={primary.busy} onClick={() => primary.run(idea)}>
              <PrimaryIcon size={13} /> {primary.busy ? 'Pedindo…' : primary.label}
            </button>
          )}
          {secondary && (
            <button type="button" className="pqb-card-secondary" onClick={() => secondary.run(idea)}>
              {secondary.label}
            </button>
          )}
          {archivable && (
            <button type="button" className="pqb-card-discard" aria-label="Descartar" title="Descartar (vai para Arquivadas)" onClick={() => onArchive(idea)}>
              <X size={15} />
            </button>
          )}
        </div>
      )}
    </article>
  );
}

export default function IdeaProductionWorkspace({ ideas, currentUser, updateState, onOpenStudio, onSchedule, ideaApi = null, roomApi = null }) {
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
  const stageById = useMemo(
    () => Object.fromEntries(likedIdeas.map((idea) => [idea.id, boardStage(idea, requests[idea.id])])),
    [likedIdeas, requests],
  );
  const grouped = useMemo(() => {
    const needle = query.toLowerCase().trim();
    const groups = Object.fromEntries(STAGES.map((stage) => [stage.id, []]));
    for (const idea of likedIdeas) {
      const haystack = `${idea.title} ${idea.sourceAuthor} ${idea.category}`.toLowerCase();
      if (!needle || haystack.includes(needle)) groups[stageById[idea.id]].push(idea);
    }
    return groups;
  }, [likedIdeas, stageById, query]);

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
    } catch (error) {
      setRequestError(error?.message || 'Não consegui pedir ao bot. Tente de novo.');
    } finally {
      setAsking(null);
    }
  };
  // A decisão gravada na pauta muda a coluna na hora, sem reler os pedidos.
  const setDeliveryStatus = (ideaId, status) => setRequests((previous) => {
    const current = previous[ideaId];
    if (!current?.delivered) return previous;
    return { ...previous, [ideaId]: { ...current, delivered: { ...current.delivered, status } } };
  });
  const openPauta = (idea) => setDetailId(idea.id);
  const openStudio = (idea) => { closeDetail(); onOpenStudio(idea); };
  const sendToReview = (idea) => { setManualStatus(idea.id, 'aprovado'); closeDetail(); };
  const returnToQueue = (idea) => { setManualStatus(idea.id, 'fila'); closeDetail(); };
  const schedule = (idea) => { closeDetail(); onSchedule(idea); };

  /** A ação do card: uma só, a que faz a pauta andar. Com o bot trabalhando não há o que clicar. */
  const primaryFor = (idea) => {
    const request = requests[idea.id];
    const manual = stageOf(idea);
    if (manual === 'scheduled') return null;
    if (request?.delivered) {
      const stage = stageById[idea.id];
      if (stage === 'done') return { label: 'Programar', icon: CalendarDays, run: schedule };
      if (stage === 'production') return null;
      return { label: 'Ver entrega', icon: Eye, run: openPauta, solid: stage === 'review' };
    }
    if (request) return null;
    if (manual === 'queue') {
      return canAskBot
        ? { label: 'Pedir ao bot', icon: Bot, run: (item) => askBot(item), busy: asking === idea.id }
        : { label: 'Produzir', icon: Sparkles, run: produce };
    }
    if (manual === 'production') return { label: 'Abrir estúdio', icon: FilePenLine, run: openStudio };
    return { label: 'Revisar', icon: CheckCircle2, run: openStudio };
  };

  /** Em Curtidas, com o bot à mão: produzir à mão continua a um clique. */
  const secondaryFor = (idea) => (
    canAskBot && !requests[idea.id] && stageOf(idea) === 'queue' ? { label: 'Produzir eu mesmo', run: produce } : null
  );

  /** O que dá para fazer com a pauta aberta, fora a decisão sobre a entrega do bot. */
  const pautaActionsFor = (idea) => {
    const request = requests[idea.id];
    const manual = stageOf(idea);
    if (manual === 'scheduled') return [{ label: 'Abrir material', icon: FilePenLine, run: openStudio, primary: true }];
    const approved = Boolean(request?.delivered) && stageById[idea.id] === 'done';
    if (manual === 'queue') {
      const withBot = canAskBot || Boolean(request);
      return [
        ...(approved ? [{ label: 'Programar', icon: CalendarDays, run: schedule, primary: true }] : []),
        { label: withBot ? 'Produzir eu mesmo' : 'Produzir', icon: Sparkles, run: produce, primary: !withBot },
      ];
    }
    return [
      { label: manual === 'review' ? 'Revisar no estúdio' : 'Abrir estúdio', icon: FilePenLine, run: openStudio, primary: !request },
      ...(manual === 'production' && hasMaterial(idea) ? [{ label: 'Enviar para revisão', icon: CheckCircle2, run: sendToReview }] : []),
      { label: 'Programar', icon: CalendarDays, run: schedule, primary: approved },
      { label: 'Voltar para Curtidas', icon: ArrowLeft, run: returnToQueue },
    ];
  };

  const detailIdea = likedIdeas.find((idea) => idea.id === detailId) || null;
  const counts = Object.fromEntries(STAGES.map((stage) => [stage.id, likedIdeas.filter((idea) => stageById[idea.id] === stage.id).length]));

  return (
    <section className="idea-production-workspace pqb-workspace">
      {requestError && (
        <p className="pqb-error" role="alert">
          {requestError}
          <button type="button" className="pqb-icon-btn" aria-label="Fechar aviso" onClick={() => setRequestError(null)}><X size={14} /></button>
        </p>
      )}

      {detailIdea ? (
        <LeadMagnetPauta
          key={detailIdea.id}
          idea={detailIdea}
          stage={stageById[detailIdea.id]}
          request={requests[detailIdea.id] || null}
          currentUser={currentUser}
          canAskBot={canAskBot}
          asking={asking === detailIdea.id}
          onAskBot={(note) => askBot(detailIdea, note)}
          roomApi={roomApi}
          actions={pautaActionsFor(detailIdea)}
          archivable={canArchive(detailIdea)}
          onBack={closeDetail}
          onArchive={archive}
          onDeliveryStatus={(status) => setDeliveryStatus(detailIdea.id, status)}
        />
      ) : (
        <>
          <header className="pqb-head">
            <div className="pqb-head-title">
              <h1>Lead Magnet</h1>
              <p>{boardSummary(counts)}</p>
            </div>
            <div className="pqb-head-tools">
              <label className="pqb-search">
                <Search size={14} />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Buscar pauta, autor ou tema" />
              </label>
              <span className="pqb-who">{currentUser === 'Victor' ? 'Revisando como' : 'Produzindo como'} <strong>{currentUser}</strong></span>
            </div>
          </header>

          <div className="pqb-board">
            {STAGES.map((stage) => {
              const items = grouped[stage.id];
              return (
                <section key={stage.id} className={`pqb-column ${stage.id}`} aria-labelledby={`pqb-col-${stage.id}`}>
                  <h2 id={`pqb-col-${stage.id}`} className="pqb-column-head">
                    <span className="pqb-dot" aria-hidden="true" /> {stage.label} <span className="pqb-count">{items.length}</span>
                  </h2>
                  <div className="pqb-column-body">
                    {items.length ? items.map((idea) => (
                      <BoardCard
                        key={idea.id}
                        idea={idea}
                        status={cardStatus(idea, requests[idea.id])}
                        primary={primaryFor(idea)}
                        secondary={secondaryFor(idea)}
                        archivable={canArchive(idea)}
                        onOpen={openPauta}
                        onArchive={archive}
                      />
                    )) : <p className="pqb-column-empty">{query ? 'Nada com essa busca.' : stage.empty}</p>}
                  </div>
                </section>
              );
            })}
          </div>
        </>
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
