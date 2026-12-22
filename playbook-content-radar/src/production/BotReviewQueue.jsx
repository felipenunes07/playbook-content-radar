// "Revisão dos bots": tela própria no menu lateral (view 'bot-review'), no
// mesmo padrão visual da Sala de produção (classes ipw-* de ideaProduction.css).
// Lê e decide só pela Edge Function production-room (via `api`), nunca direto
// do banco. Sem PIN e sem login: a decisão grava o perfil logado no app, que
// precisa estar em BOT_REVIEWERS (src/teamConfig.js).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, AlignLeft, ArrowRightCircle, CalendarDays, Check, CheckCircle2, ChevronLeft, ChevronRight, Clapperboard, ClipboardList, Clock3,
  ExternalLink, FileText, GitCompare, History, Hourglass, Image as ImageIcon, Images, Layers, LayoutGrid, Link2, List, Loader2, PenLine, PlayCircle,
  Bell, BellRing, Bookmark, Bot, Copy, Download, Globe2, MessageSquare, Repeat2, ThumbsUp, Gift, Hand, Maximize2, Plus, MapPin, Paperclip, RefreshCw, RotateCcw, Save, Scissors, Send, Trash2, Sparkles, Upload, User, X, XCircle, MonitorPlay,
} from 'lucide-react';
import './ideaProduction.css';
import './botReviewQueue.css';
import {
  airLabel, airSlot, monthGrid, DECIDABLE_STATUSES, DECISION_LABELS, EDIT_QUEUE, MATERIAL_QUEUE, NOTE_IMAGE_MAX_BYTES, NOTE_IMAGE_MIMES, formatVideoTime, materialTrack, phaseHint, wordDiff, parseVideoTime, RECORDING_QUEUE, suggestApproveAfterEdit, KIND_LABELS, QUEUE_STATUS, REVIEW_STATUSES, STATUS_TONE,
  canReview, chosenCover, coverOptions, decisionBlock, derivativePayload, derivativeState, draftChanged, editBlock, editPayload, embedUrl, formatDateTime, fileSizeLabel, formatDay, formatViews, groupMedia, hostLabel,
  isVerticalLink, kindLabel, mediaSrc, postMedia, referenceEmbed, referenceThumb, requestBlock, reviewPayload, safeHref, sortMedia, statusLabel, tabLabel, versionDiff, versionMedia, waitingNotice,
  PROGRESS_LABELS, RECORDING_KIND, RECORDING_MAX_BYTES, driveFileLink, recordingLinkPayload, recordingMime, recordingPayload, recordingProblem, decisionToast, newsLine, nextStep, readNewsSeen, timelineLabel, writeNewsSeen,
  returnedLabel, RETURNED_QUEUE, revisionNotice, LINKEDIN_KIND, LINKEDIN_FUNNEL_KIND, CHEAT_SHEET_KIND, YOUTUBE_KIND, youtubePickComment, onePagerFiles, optionLetter, sheetOptions, sheetPickComment, REPOS_BOT, SECOND_BRAIN_BOT, isPlaybookLabBot, FUNNEL_STAGES, stageLabel, isLinkedinKind, downloadHref, feedFold, versionPosts, linkedinMedia, isCoverOption, pinPoint, pinsComment, joinComment, VARIATIONS_COMMENT, MEDIA_MAKERS, askImagesComment, askGifComment, gifComment,
} from './botReview.js';
import DownloadButton from './DownloadButton.jsx';
import { BOT_REVIEWERS } from '../teamConfig.js';
import { botAvatar } from './botAvatars.js';
import LinkedinIcon from '../LinkedinIcon.jsx';
import LinkedinReferences from './LinkedinReferences.jsx';
import NewIdeaPanel, { NEW_IDEA_TARGETS, useIdeaSavedCount } from './NewIdeaPanel.jsx';
import YoutubeCovers from './YoutubeCovers.jsx';
import PublishScheduler, { publishableKind } from './PublishScheduler.jsx';
import MarkPublished, { canMarkPublished } from './MarkPublished.jsx';
import { MediaRequests } from './MediaStudio.jsx';
import VideoSchedule, { schedulesVideo } from './VideoSchedule.jsx';
import victorPhoto from '../assets/victor.png';

const KIND_ICON = {
  roteiro: FileText,
  reels_editado: Clapperboard,
  reels_avatar: Clapperboard,
  carrossel: Images,
  post_tweet: FileText,
  video_longo: PlayCircle,
  post_linkedin: LinkedinIcon,
  post_linkedin_fundo: LinkedinIcon,
  cheat_sheet: ClipboardList,
  capa_youtube: MonitorPlay,
};

const STATUS_ICON = {
  'Aguardando Victor': Clock3,
  Ajustar: PenLine,
  Aprovado: CheckCircle2,
  Reprovado: XCircle,
  Agendado: CalendarDays,
  Published: Send,
};

function StatusText({ status }) {
  const Icon = STATUS_ICON[status] || Clock3;
  return <span className={`brq-status is-${STATUS_TONE[status] || 'other'}`}><Icon size={11} /> {statusLabel(status)}</span>;
}

function mediaHint(card) {
  if (card.media_kind === 'video') return 'Vídeo';
  if (card.media_kind === 'carousel') return `${card.media_count} imagens`;
  if (card.media_kind === 'image') return 'Imagem';
  if (card.media_kind === 'link') return 'Link';
  if (card.media_kind === 'document') return 'PDF';
  return 'Só texto';
}

// Andamento que o bot marcou na versão atual. Bloqueado chama atenção.
function ProgressBadge({ progress, status }) {
  // Com o bot e sem andamento marcado: o pedido está na fila dele.
  if (!progress) return status === 'Ajustar' ? <span className="brq-progress is-fila">Na fila do bot</span> : null;
  const blocked = progress.status === 'bloqueado';
  // Agendado ou publicado: andamento antigo não diz mais nada. Só trava aparece.
  if (!blocked && ['Agendado', 'Published'].includes(status)) return null;
  return (
    <span className={`brq-progress is-${progress.status}`} title={progress.message || undefined}>
      {blocked && <AlertTriangle size={11} />} {blocked && progress.bot ? `${progress.bot} travou` : PROGRESS_LABELS[progress.status] || progress.status}
      {blocked && progress.message ? <span className="brq-progress-why">: {progress.message}</span> : null}
    </span>
  );
}

// Agendado: quando vai ao ar, no lugar do "sem data".
function AirLine({ card }) {
  const when = card.status === 'Agendado' ? airLabel(card) : null;
  return when ? <span className="brq-air"><CalendarDays size={12} /> Vai ao ar {when}</span> : null;
}

// Roteiro e vídeo editado são um conteúdo só: a faixa mostra a etapa
// (journey vem do servidor; o roteiro que já virou vídeo nem aparece na lista).
// Spans com role, não <ol>: a faixa fica dentro do botão do card.
const FINISHED_STATUSES = ['Aprovado', 'Agendado', 'Published'];
function journeySteps(journey, status, materialReady) {
  const done = (label) => ({ label, state: 'done' });
  const now = (label) => ({ label, state: 'now' });
  const todo = (label) => ({ label, state: 'todo' });
  switch (journey) {
    case 'roteiro': return [now('Roteiro'), todo('Gravação'), todo('Edição')];
    case 'gravacao': return [done('Roteiro'), now('Gravação'), todo('Edição')];
    case 'edicao': return [done('Roteiro'), done('Gravado'), now('Edição')];
    case 'video':
      // Aprovado: a etapa agora é o material do Instagram Magnet.
      if (status === 'Aprovado') return [done('Roteiro'), done('Gravado'), done('Vídeo editado'), materialReady ? done('Material') : now('Material')];
      return [done('Roteiro'), done('Gravado'), FINISHED_STATUSES.includes(status) ? done('Vídeo editado') : now('Vídeo editado')];
    default: return null;
  }
}
function Journey({ journey, status, materialReady }) {
  const steps = journeySteps(journey, status, materialReady);
  if (!steps) return null;
  return (
    <span className="brq-journey" role="list" aria-label="Etapas do conteúdo">
      {steps.map((st) => (
        <span key={st.label} role="listitem" className={`is-${st.state}`} aria-current={st.state === 'now' ? 'step' : undefined}>{st.label}</span>
      ))}
    </span>
  );
}

// O bot refez depois de um ajuste ou reprovação e a versão espera o Victor.
function ReturnedBadge({ card }) {
  const label = returnedLabel(card);
  return label ? <span className="brq-returned"><GitCompare size={11} aria-hidden="true" /> {label}</span> : null;
}

// Foto do bot (a mesma do OpenBot). Sem foto conhecida, um ícone neutro.
export function BotAvatar({ name, size = 28 }) {
  const src = botAvatar(name);
  return (
    <span className={`brq-bot-avatar ${src ? '' : 'is-empty'}`} style={{ width: size, height: size }} title={name || undefined}>
      {src ? <img src={src} alt="" /> : <Bot size={Math.round(size * 0.55)} aria-hidden="true" />}
    </span>
  );
}

// Criador do post de referência de onde a ideia saiu (reference_creators).
// Sem foto cadastrada, a inicial no lugar.
function CreatorFace({ creator, size = 18, alt }) {
  const label = creator.nome || `@${creator.handle}`;
  const style = { width: size, height: size };
  return creator.foto_url
    ? <img className="brq-creator-face" src={creator.foto_url} alt={alt ?? `Referência: ${label}`} style={style} loading="lazy" />
    : <span className="brq-creator-face is-empty" style={{ ...style, fontSize: Math.round(size * 0.5) }} aria-hidden="true">{(creator.nome || creator.handle).charAt(0).toUpperCase()}</span>;
}

function CreatorChip({ creator }) {
  if (!creator?.handle) return null;
  const label = creator.nome || `@${creator.handle}`;
  return (
    <span className="brq-creator" title={`Ideia tirada de um post de ${label}`}>
      <CreatorFace creator={creator} />
      <span>{label}</span>
    </span>
  );
}

// Gancho = primeira frase, sem o rótulo "GANCHO (0-3s):" nem as aspas; o resto vira o "continua" mais apagado.
function splitHook(text) {
  const t = String(text || '').trim().replace(/^(gancho|hook)\s*(\([^)]*\))?\s*:\s*/i, '');
  const m = t.match(/^(.{20,170}?[.!?…]["'”»)]*)(\s|$)/s);
  const raw = m ? m[1] : (t.length > 150 ? `${t.slice(0, 150).trimEnd()}…` : t);
  const hook = raw.replace(/^["'“«]+|["'”»]+$/g, '');
  return { hook, rest: t.slice(raw.length).trim() };
}

// Capa de conteúdo só de texto na grade: o gancho em destaque e o bot que escreveu.
function ScriptCover({ card }) {
  const { hook, rest } = splitHook(card.excerpt);
  return (
    <span className="brq-script-cover">
      <span className="brq-script-top"><BotAvatar name={card.origin_bot} size={26} /><small>{kindLabel(card.content_kind)}</small></span>
      <span className="brq-script-hook">{hook}</span>
      {rest && <span className="brq-script-rest">{rest}</span>}
    </span>
  );
}

// Etapa do funil que o bot marcou (página Segundo Cérebro). Sem etapa, nada.
function StageTag({ stage }) {
  const label = stageLabel(stage);
  return label ? <span className={`brq-stage-tag is-${stage}`}>{label} de funil</span> : null;
}

// showStatus: só na aba Todos; numa aba de status todos os itens teriam o mesmo rótulo.
function BotCard({ card, selected, onOpen, showStatus }) {
  const Icon = KIND_ICON[card.content_kind] || FileText;
  return (
    <button type="button" className={`ipw-work-item ${selected ? 'is-selected' : ''}`} onClick={() => onOpen(card.id)}>
      <span className="ipw-work-thumb">
        {card.cover_url ? <img src={card.cover_url} alt="" loading="lazy" />
          : botAvatar(card.origin_bot) ? <img className="is-bot" src={botAvatar(card.origin_bot)} alt="" /> : <Icon size={18} />}
      </span>
      <span className="ipw-work-copy">
        <span className="ipw-work-meta"><span>{card.code ? `${card.code} · ` : ''}{kindLabel(card.content_kind)}</span><CreatorChip creator={card.creator} /><StageTag stage={card.funnel_stage} />{showStatus && <StatusText status={card.status} />}</span>
        <strong>{card.title}</strong>
        <Journey journey={card.journey} status={card.status} materialReady={card.material_ready} />
        {isLinkedinKind(card.content_kind) ? (
          <small className="brq-card-hook">{(card.excerpt || '').split('\n')[0] || `v${card.version}`}</small>
        ) : (
        <small>
          {card.origin_bot} · {card.publish_date ? `para ${formatDay(card.publish_date)}` : 'sem data'} · v{card.version} · {mediaHint(card)}
          {card.review_count > 0 && ` · ${card.review_count} ${card.review_count === 1 ? 'revisão' : 'revisões'}`}
        </small>
        )}
        <AirLine card={card} />
        <ReturnedBadge card={card} />
        <ProgressBadge progress={card.progress} status={card.status} />
      </span>
      <ChevronRight size={16} className="ipw-chevron" />
    </button>
  );
}

// Cartão da grade: a capa é a mídia (ou o começo do roteiro), como a biblioteca
// do Content Lab. Clicar abre o mesmo detalhe da lista, num modal.
function GridCard({ card, onOpen }) {
  const Icon = KIND_ICON[card.content_kind] || FileText;
  const hasMedia = card.media_kind && card.media_kind !== 'none';
  return (
    <li>
      <button type="button" className="brq-grid-card" onClick={() => onOpen(card.id)}>
        <span className={`brq-grid-cover ${card.cover_url ? 'has-image' : card.excerpt ? 'has-text' : ''}${card.content_kind === 'video_longo' ? ' is-wide' : ''}`}>
          {card.cover_url ? <img src={card.cover_url} alt={`Capa de ${card.title}`} loading="lazy" />
            : card.excerpt ? <ScriptCover card={card} />
              : <Icon size={26} />}
          {hasMedia && <span className="brq-grid-badge">{mediaHint(card)}</span>}
        </span>
        <span className="brq-grid-body">
          <span className="brq-grid-meta"><span>{card.code ? `${card.code} · ` : ''}{kindLabel(card.content_kind)} · v{card.version}</span><CreatorChip creator={card.creator} /><StageTag stage={card.funnel_stage} /></span>
          <strong>{card.title}</strong>
          <Journey journey={card.journey} status={card.status} materialReady={card.material_ready} />
          <span className="brq-grid-foot"><span className="brq-grid-bot"><BotAvatar name={card.origin_bot} size={18} /><span>{card.origin_bot}</span></span><StatusText status={card.status} /></span>
          <AirLine card={card} />
          <ReturnedBadge card={card} />
          <ProgressBadge progress={card.progress} status={card.status} />
        </span>
      </button>
    </li>
  );
}

// Agendado em calendário: cada post no dia em que vai ao ar (Brasília).
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEKDAYS = ['seg', 'ter', 'qua', 'qui', 'sex', 'sáb', 'dom'];

function ScheduleCalendar({ items, onOpen }) {
  const placed = items.map((c) => ({ card: c, slot: airSlot(c) }));
  const byDay = {};
  for (const p of placed) if (p.slot) (byDay[p.slot.day] ||= []).push(p);
  for (const list of Object.values(byDay)) list.sort((a, b) => (a.slot.time || '').localeCompare(b.slot.time || ''));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const first = Object.keys(byDay).filter((d) => d >= today).sort()[0] || today;
  const [month, setMonth] = useState(() => ({ y: Number(first.slice(0, 4)), m: Number(first.slice(5, 7)) - 1 }));
  const move = (delta) => setMonth(({ y, m }) => ({ y: m + delta < 0 ? y - 1 : m + delta > 11 ? y + 1 : y, m: (m + delta + 12) % 12 }));
  const title = `${MONTHS[month.m]} de ${month.y}`;
  const heading = title[0].toUpperCase() + title.slice(1);
  const undated = placed.filter((p) => !p.slot);
  return (
    <div className="brq-cal">
      <div className="brq-cal-head">
        <button type="button" className="brq-cal-nav" onClick={() => move(-1)} aria-label="Mês anterior"><ChevronLeft size={16} /></button>
        <strong>{heading}</strong>
        <button type="button" className="brq-cal-nav" onClick={() => move(1)} aria-label="Próximo mês"><ChevronRight size={16} /></button>
      </div>
      <div className="brq-cal-grid" role="grid" aria-label={`Calendário de ${title}`}>
        <div className="brq-cal-week is-head" role="row">
          {WEEKDAYS.map((w) => <span key={w} role="columnheader">{w}</span>)}
        </div>
        {monthGrid(month.y, month.m).map((week, i) => (
          <div className="brq-cal-week" role="row" key={i}>
            {week.map((day, j) => (day ? (
              <div key={day} role="gridcell" aria-label={`${Number(day.slice(8))} de ${MONTHS[month.m]}`}
                className={`brq-cal-day${day === today ? ' is-today' : ''}${day < today ? ' is-past' : ''}`}>
                <span className="brq-cal-num">{Number(day.slice(8))}</span>
                {(byDay[day] || []).map(({ card, slot }) => (
                  <button type="button" key={card.id} className="brq-cal-post" onClick={() => onOpen(card.id)}
                    aria-label={`${card.code || ''} ${card.title} ${slot.time || ''}`.trim()} title={card.title}>
                    {card.cover_url ? <img src={card.cover_url} alt="" /> : <span className="brq-cal-post-ph" />}
                    <span className="brq-cal-post-text"><strong>{slot.time || 'sem hora'}</strong><small>{card.code} · {card.title}</small></span>
                  </button>
                ))}
              </div>
            ) : <div key={`v${j}`} role="gridcell" aria-label="" className="brq-cal-day is-out" />))}
          </div>
        ))}
      </div>
      {undated.length > 0 && (
        <p className="brq-cal-undated">Sem dia: {undated.map((p) => <button type="button" key={p.card.id} className="brq-mat-link-btn" onClick={() => onOpen(p.card.id)}>{p.card.code || p.card.title}</button>)}</p>
      )}
    </div>
  );
}

function GridModal({ title, onClose, children }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus?.();
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = overflow; };
  }, [onClose]);
  return (
    <div className="brq-modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="brq-modal" role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <button type="button" className="brq-modal-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        {children}
      </div>
    </div>
  );
}

// ─── prévia ─────────────────────────────────────────────────────────────────

function Missing({ label = 'Arquivo indisponível. Recarregue para gerar um link novo.' }) {
  return <div className="brq-missing"><AlertTriangle size={16} /> {label}</div>;
}

// Imagem grande em tela cheia. Esc fecha só ela (não o modal da grade embaixo).
// `caption(i)` troca a legenda e `action(i)` põe um botão embaixo da imagem.
function Lightbox({ images, start, onClose, caption = null, action = null }) {
  const [index, setIndex] = useState(start);
  const total = images.length;
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); onClose(); }
      if (e.key === 'ArrowRight') setIndex((n) => Math.min(total - 1, n + 1));
      if (e.key === 'ArrowLeft') setIndex((n) => Math.max(0, n - 1));
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, total]);
  const img = images[index];
  const src = mediaSrc(img);
  const label = caption ? caption(index) : `Imagem ${index + 1} de ${total}`;
  return (
    <div className="brq-lightbox" role="dialog" aria-modal="true" aria-label={label}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <button type="button" className="brq-lightbox-close" onClick={onClose} aria-label="Fechar imagem"><X size={20} /></button>
      <span className="brq-lightbox-download"><DownloadButton file={img} /></span>
      {total > 1 && <button type="button" className="brq-lightbox-nav is-prev" onClick={() => setIndex(index - 1)} disabled={index === 0} aria-label="Imagem anterior"><ChevronLeft size={24} /></button>}
      <figure>
        {src ? <img src={src} alt={label} /> : <Missing />}
        <figcaption>{caption ? label : <>{img?.role === 'cover' ? 'Capa · ' : ''}{index + 1}/{total}</>}</figcaption>
        {action?.(index)}
      </figure>
      {total > 1 && <button type="button" className="brq-lightbox-nav is-next" onClick={() => setIndex(index + 1)} disabled={index === total - 1} aria-label="Próxima imagem"><ChevronRight size={24} /></button>}
    </div>
  );
}

export function Carousel({ images }) {
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(null);
  const closeZoom = useCallback(() => setZoom(null), []);
  const trackRef = useRef(null);
  const total = images.length;

  const go = (next) => {
    const target = Math.max(0, Math.min(total - 1, next));
    setIndex(target);
    const el = trackRef.current;
    if (el && typeof el.scrollTo === 'function') el.scrollTo({ left: target * el.clientWidth, behavior: 'smooth' });
  };

  const onScroll = () => {
    const el = trackRef.current;
    if (!el || !el.clientWidth) return;
    const current = Math.round(el.scrollLeft / el.clientWidth);
    if (current !== index) setIndex(Math.max(0, Math.min(total - 1, current)));
  };

  return (
    <div className="brq-carousel" aria-roledescription="carrossel" aria-label={`Carrossel com ${total} imagens`}>
      <div className="brq-carousel-track" ref={trackRef} onScroll={onScroll} tabIndex={0}
        onKeyDown={(e) => { if (e.key === 'ArrowRight') go(index + 1); if (e.key === 'ArrowLeft') go(index - 1); }}>
        {images.map((img, i) => {
          const src = mediaSrc(img);
          return (
            <figure className="brq-slide" key={img.path || img.url || i}>
              {src ? (
                <button type="button" className="brq-slide-zoom" onClick={() => setZoom(i)} aria-label={`Ver imagem ${i + 1} em tela cheia`}>
                  <img src={src} alt={`Imagem ${i + 1} de ${total}`} loading={i < 2 ? 'eager' : 'lazy'} draggable={false} />
                  <span className="brq-slide-zoom-hint" aria-hidden="true"><Maximize2 size={14} /></span>
                </button>
              ) : <Missing />}
              {src && <DownloadButton file={img} compact className="dlb-over" label={`Baixar a imagem ${i + 1}`} />}
              {img.role === 'cover' && <span className="brq-slide-tag" data-testid="cover-tag"><Check size={12} /> Capa</span>}
              {img.role === 'cover_suggestion' && <span className="brq-slide-tag is-suggestion" data-testid="cover-tag">Sugestão · escolha a capa embaixo</span>}
            </figure>
          );
        })}
      </div>
      {total > 1 && (
        <div className="brq-carousel-bar">
          <button type="button" className="ipw-secondary-action" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Imagem anterior"><ChevronLeft size={16} /></button>
          <div className="brq-dots">{images.map((_, i) => <button type="button" key={i} className={i === index ? 'is-active' : ''} onClick={() => go(i)} aria-label={`Ir para imagem ${i + 1}`} />)}</div>
          <span className="brq-counter" aria-live="polite" data-testid="carousel-counter">{index + 1}/{total}</span>
          <button type="button" className="ipw-secondary-action" onClick={() => go(index + 1)} disabled={index === total - 1} aria-label="Próxima imagem"><ChevronRight size={16} /></button>
        </div>
      )}
      {total <= 1 && <span className="brq-counter" data-testid="carousel-counter">1/1</span>}
      {zoom !== null && <Lightbox images={images} start={zoom} onClose={closeZoom} />}
    </div>
  );
}

function VideoPlayer({ attachment, compact = false, poster = null }) {
  const src = mediaSrc(attachment);
  if (!src) return <Missing />;
  const video = (
    <video className={`brq-video ${compact ? 'is-compact' : ''}`} src={src} controls playsInline preload={compact ? 'none' : 'metadata'}
      poster={poster || undefined} data-testid="bot-video" />
  );
  if (compact) return video;
  return <div className="brq-video-wrap">{video}<DownloadButton file={attachment} /></div>;
}

function LinkEmbed({ attachment, kind, title }) {
  const src = embedUrl(attachment);
  const href = safeHref(attachment.url);
  if (!src) {
    return href ? <a className="ipw-inline-link" href={href} target="_blank" rel="noreferrer noopener"><Link2 size={13} /> Abrir vídeo ({hostLabel(href)})</a> : <Missing label="Link inválido." />;
  }
  return (
    <div className={`brq-embed ${isVerticalLink(attachment, kind) ? 'is-vertical' : ''}`}>
      <iframe src={src} title={`Prévia: ${title}`} loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      {href && <a className="ipw-inline-link" href={href} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} /> Abrir em {hostLabel(href)}</a>}
    </div>
  );
}

function DocumentPreview({ documents }) {
  return (
    <section className="brq-documents" aria-label="PDF entregue pelo bot">
      {documents.map((d, i) => {
        const src = mediaSrc(d);
        const size = fileSizeLabel(d.size);
        return (
          <div key={d.path || i} className="brq-document">
            {src ? <iframe src={src} title={`PDF ${i + 1}`} loading="lazy" /> : <Missing />}
            <div className="brq-document-bar">
              <span><FileText size={13} /> PDF {documents.length > 1 ? i + 1 : ''}{size && <small>{size}</small>}</span>
              {src && <a href={src} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} /> Abrir o PDF</a>}
            </div>
          </div>
        );
      })}
    </section>
  );
}

// Cheat sheet: o one-pager inteiro (PDF na altura de uma página A4, imagem sem
// corte), cada arquivo com Baixar. É o que o Victor imprime e rabisca.
// Com várias imagens, cada uma é uma opção de layout (A, B, C… na ordem): ficam
// lado a lado, um clique abre grande e dá para marcar a escolhida (pedido do
// Felipe em 15/12). Com imagem, o PDF vira só link de baixar (era a mesma
// opção repetida).
function OnePagerPreview({ attachments, code, picked = null, onPick = null }) {
  const [zoom, setZoom] = useState(null);
  const closeZoom = useCallback(() => setZoom(null), []);
  const all = onePagerFiles(attachments, code);
  if (!all.length) return <Notice tone="warn">O bot ainda não enviou o arquivo.</Notice>;
  const images = all.filter((f) => f.type === 'image');
  const pdfLinks = images.length > 0;
  const files = pdfLinks ? all.filter((f) => f.type !== 'pdf') : all;
  const pdfs = pdfLinks ? all.filter((f) => f.type === 'pdf') : [];
  const count = (type) => all.filter((f) => f.type === type).length;
  const nth = (f) => (count(f.type) > 1 ? ` ${all.filter((g) => g.type === f.type).indexOf(f) + 1}` : '');
  const many = images.length > 1;
  const pickButton = (f, i, big = false) => {
    if (!onPick) return null;
    const on = picked === f.a.path;
    return (
      <button type="button" className={`lft-btn${on ? ' is-primary' : ''}${big ? ' csh-pick-big' : ''}`} aria-pressed={on}
        onClick={() => onPick(on ? null : f.a.path)} aria-label={on ? `Desmarcar a opção ${optionLetter(i)}` : `Escolher a opção ${optionLetter(i)}`}>
        {on ? <><Check size={14} /> Escolhida</> : 'Escolher'}
      </button>
    );
  };
  return (
    <section className="csh-preview" aria-label="One-pager">
      {many && (
        <p className="csh-grid-hint">
          <strong>{images.length} opções de layout</strong> · clique numa para ver grande{onPick ? ' e marque a escolhida' : ''}
        </p>
      )}
      {many && (
        <div className="csh-grid" role="list" aria-label="Opções de layout">
          {images.map((f, i) => {
            const on = picked === f.a.path;
            return (
              <figure key={f.a.path || f.src} role="listitem" className={`csh-option${on ? ' is-selected' : ''}`}>
                <button type="button" className="csh-thumb" onClick={() => setZoom(i)} aria-label={`Ver a opção ${optionLetter(i)} grande`}>
                  <img src={f.src} alt={`Opção ${optionLetter(i)}`} loading="lazy" />
                  <span className="csh-letter" aria-hidden="true">{optionLetter(i)}</span>
                </button>
                <figcaption className="csh-option-bar">
                  {pickButton(f, i)}
                  {f.href && <a href={f.href} download target="_blank" rel="noreferrer" aria-label={`Baixar a opção ${optionLetter(i)}`} title="Baixar"><Download size={14} /></a>}
                </figcaption>
              </figure>
            );
          })}
        </div>
      )}
      {many && zoom !== null && (
        <Lightbox images={images.map((f) => f.a)} start={zoom} onClose={closeZoom}
          caption={(i) => `Opção ${optionLetter(i)} de ${images.length}${picked === images[i].a.path ? ' · escolhida' : ''}`}
          action={(i) => pickButton(images[i], i, true)} />
      )}
      {files.filter((f) => !(many && f.type === 'image')).map((f, i) => {
        if (f.type === 'link') {
          return (
            <a key={f.src} className="csh-link" href={f.src} target="_blank" rel="noreferrer noopener">
              <Link2 size={14} /> Abrir o arquivo em {f.label} <ExternalLink size={12} />
            </a>
          );
        }
        const size = fileSizeLabel(f.a.size);
        const name = f.type === 'pdf' ? `o PDF${nth(f)}` : `a imagem${nth(f)}`;
        return (
          <figure key={f.a.path || f.src || i} className={`csh-file is-${f.type}`}>
            {f.type === 'pdf'
              ? <iframe src={`${f.src}#view=FitH&navpanes=0`} title={`PDF do one-pager${nth(f)}`} loading="lazy" />
              : <img src={f.src} alt={`Imagem do one-pager${nth(f)}`} loading="lazy" />}
            <figcaption className="csh-file-bar">
              <span className="csh-pill">{f.type === 'pdf' ? <FileText size={12} /> : <ImageIcon size={12} />} {f.label}{nth(f)}{size && <small>{size}</small>}</span>
              <span className="csh-file-actions">
                <a href={f.src} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} /> Abrir</a>
                {f.href && <a className="lft-btn is-primary" href={f.href} download target="_blank" rel="noreferrer"><Download size={14} /> Baixar {name}</a>}
              </span>
            </figcaption>
          </figure>
        );
      })}
      {pdfs.map((f) => (
        f.href && (
          <a key={f.a.path || f.src} className="csh-link" href={f.href} download target="_blank" rel="noreferrer">
            <FileText size={14} /> Baixar o PDF{nth(f)}{fileSizeLabel(f.a.size) && <small>{fileSizeLabel(f.a.size)}</small>} <Download size={12} />
          </a>
        )
      ))}
    </section>
  );
}

export function MediaPreview({ attachments, kind, title }) {
  const { videos, images: allImages, documents, links } = groupMedia(attachments);
  // Reels: a capa aparece no próprio vídeo, antes do play, e não como imagem solta.
  const cover = videos.length ? allImages.find((a) => a.role === 'cover' || a.role === 'cover_suggestion') : null;
  const images = cover ? allImages.filter((a) => a !== cover) : allImages;
  if (!videos.length && !images.length && !documents.length && !links.length) {
    return <div className="ipw-original-copy">{kind === 'roteiro' ? 'Roteiro: sem mídia, só texto.' : 'O bot ainda não enviou a mídia.'}</div>;
  }
  return (
    <div className="brq-preview">
      {videos.map((v, i) => <VideoPlayer key={v.path || i} attachment={v} poster={i === 0 ? mediaSrc(cover) : null} />)}
      {images.length > 0 && <Carousel key={images[0]?.path || images[0]?.url} images={images} />}
      {documents.length > 0 && <DocumentPreview documents={documents} />}
      {links.map((l, i) => <LinkEmbed key={l.url || i} attachment={l} kind={kind} title={title} />)}
    </div>
  );
}

function MiniMedia({ list }) {
  const media = sortMedia(list);
  if (!media.length) return <p className="brq-muted">Sem mídia</p>;
  return (
    <div className="brq-mini-media">
      {media.map((a, i) => {
        const src = mediaSrc(a);
        if (a.kind === 'video') return <VideoPlayer key={i} attachment={a} compact />;
        if (a.kind === 'image') return src ? <img key={i} src={src} alt={`Imagem ${i + 1}`} loading="lazy" /> : <Missing key={i} />;
        if (a.kind === 'document') return src ? <a key={i} href={src} target="_blank" rel="noreferrer noopener">PDF</a> : <Missing key={i} />;
        const href = safeHref(a.url);
        return href ? <a key={i} href={href} target="_blank" rel="noreferrer noopener">{hostLabel(href)}</a> : null;
      })}
    </div>
  );
}

function DiffValue({ field, value }) {
  if (field === 'attachments') return <MiniMedia list={value} />;
  if (field === 'publish_date') return <p>{formatDay(value) || 'Sem data'}</p>;
  if (field === 'source_links') {
    const links = Array.isArray(value) ? value : [];
    return links.length ? <ul>{links.map((l, i) => <li key={i}>{l.label || hostLabel(l.url)}</li>)}</ul> : <p className="brq-muted">Sem fontes</p>;
  }
  return value ? <p className="brq-pre">{value}</p> : <p className="brq-muted">Vazio</p>;
}

// Texto da versão atual com as mudanças marcadas no lugar: o que ficou igual
// sem marca, o que saiu riscado em vermelho e o que entrou em verde.
const TEXT_FIELDS = ['title', 'script', 'caption'];
// O mesmo texto em duas colunas: a versão anterior inteira com o que saiu
// marcado, e a atual inteira com o que entrou marcado. Para ler cada uma de
// ponta a ponta, sem o riscado no meio.
function TextSideBySide({ label, parts, previousVersion, currentVersion, onClose }) {
  useOverlayKeys(onClose);
  const before = `Antes · v${previousVersion}`;
  const after = `Agora · v${currentVersion}`;
  return (
    <div className="brq-overlay" role="dialog" aria-modal="true" aria-label={`${label} lado a lado`}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="brq-overlay-panel is-wide">
        <header className="brq-overlay-head">
          <div><strong>{label} lado a lado</strong><small>v{previousVersion} × v{currentVersion}</small></div>
          <button type="button" className="brq-overlay-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>
        <div className="brq-sidebyside">
          <section className="is-before" aria-label={before}>
            <small>{before}</small>
            <p className="brq-pre">{parts.filter((p) => p.type !== 'add').map((p, i) => (p.type === 'del' ? <del key={i}>{p.text}</del> : <span key={i}>{p.text}</span>))}</p>
          </section>
          <section className="is-after" aria-label={after}>
            <small>{after}</small>
            <p className="brq-pre">{parts.filter((p) => p.type !== 'del').map((p, i) => (p.type === 'add' ? <ins key={i}>{p.text}</ins> : <span key={i}>{p.text}</span>))}</p>
          </section>
        </div>
      </div>
    </div>
  );
}

function TextDiff({ before, after, label = 'Texto', previousVersion, currentVersion }) {
  const [side, setSide] = useState(false);
  const parts = wordDiff(before, after);
  const changes = parts.filter((p, i) => p.type !== 'same' && !(p.type === 'add' && parts[i - 1]?.type === 'del')).length;
  return (
    <>
    <div className="brq-textdiff">
      <div className="brq-textdiff-head">
        <span>{changes === 1 ? '1 trecho mudou' : `${changes} trechos mudaram`}</span>
        <span className="brq-textdiff-legend"><del>saiu</del><ins>entrou</ins></span>
        {previousVersion != null && (
          <button type="button" className="brq-textdiff-side" onClick={() => setSide(true)} aria-label={`Ver ${label} lado a lado`}>
            <GitCompare size={12} /> Lado a lado
          </button>
        )}
      </div>
      <p className="brq-pre">
        {parts.map((p, i) => (p.type === 'same' ? <span key={i}>{p.text}</span> : p.type === 'add' ? <ins key={i}>{p.text}</ins> : <del key={i}>{p.text}</del>))}
      </p>
    </div>
    {side && <TextSideBySide label={label} parts={parts} previousVersion={previousVersion} currentVersion={currentVersion} onClose={() => setSide(false)} />}
    </>
  );
}

function WhatChanged({ diff, sectionRef }) {
  if (!diff) return null;
  return (
    <section ref={sectionRef} className="ipw-angle-block brq-diff" aria-label="O que mudou">
      <span><GitCompare size={12} /> O que mudou da versão {diff.previousVersion} para a {diff.currentVersion}</span>
      {diff.editedBy && <p className="brq-edited-by"><PenLine size={12} /> {diff.editedBy} reescreveu o texto da versão {diff.previousVersion}.</p>}
      {diff.trigger && (
        <blockquote className="brq-trigger">
          <small>{diff.trigger.reviewer} {DECISION_LABELS[diff.trigger.decision]?.toLowerCase()} na versão {diff.previousVersion}:</small>
          “{diff.trigger.comment}”
        </blockquote>
      )}
      {diff.fields.length ? diff.fields.map((f) => (
        <div className="brq-diff-row" key={f.key}>
          <h4>{f.label}</h4>
          {TEXT_FIELDS.includes(f.key) ? <TextDiff before={f.before} after={f.after} label={f.label} previousVersion={diff.previousVersion} currentVersion={diff.currentVersion} /> : (
            <div className="brq-diff-cols">
              <div className="is-before"><small>Antes · v{diff.previousVersion}</small><DiffValue field={f.key} value={f.before} /></div>
              <div className="is-after"><small>Agora · v{diff.currentVersion}</small><DiffValue field={f.key} value={f.after} /></div>
            </div>
          )}
        </div>
      )) : <p className="brq-muted">{diff.editedBy ? 'Sem mudança de texto.' : 'O bot reenviou sem mudar texto nem mídia.'}</p>}
    </section>
  );
}

// ─── capa e referência ──────────────────────────────────────────────────────

// Fecha uma janela por cima com Esc sem fechar o modal da grade que está embaixo.
// `canClose` falso segura o Esc (texto não salvo não some com uma tecla).
function useOverlayKeys(onClose, canClose = true, extra) {
  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') { e.stopPropagation(); if (canClose) onClose(); return; }
      extra?.(e);
    };
    window.addEventListener('keydown', onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; };
  }, [onClose, canClose, extra]);
}

// Item em Ajustar: a versão que falta e que a prévia ainda é a antiga.
function WaitingNote({ notice }) {
  if (!notice) return null;
  return (
    <div className="brq-waiting-note" data-testid="waiting-note">
      <Hourglass size={15} aria-hidden="true" />
      <div>
        <strong>{notice.title}{notice.days >= 1 ? ` · há ${notice.days} ${notice.days === 1 ? 'dia' : 'dias'}` : ''}</strong>
        {notice.request && <p>{notice.request}</p>}
        <p>{notice.state} {notice.preview}</p>
      </div>
    </div>
  );
}

// As versões do mesmo conteúdo lado a lado, a mais antiga à esquerda.
function VersionCompare({ versions, kind, title, onClose }) {
  useOverlayKeys(onClose);
  const ordered = [...versions].sort((a, b) => a.version - b.version);
  return (
    <div className="brq-overlay" role="dialog" aria-modal="true" aria-label="Comparar versões"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="brq-overlay-panel is-wide">
        <header className="brq-overlay-head">
          <div><strong>Comparar versões</strong><small>{ordered.map((v) => `v${v.version}`).join(' × ')}</small></div>
          <button type="button" className="brq-overlay-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>
        <div className="brq-version-grid">
          {ordered.map((v) => (
            <section key={v.version} className={`brq-version-col ${v.current ? 'is-current' : ''}`} aria-label={`Versão ${v.version}`}>
              <strong>v{v.version}{v.current ? ' · atual' : ' · anterior'}</strong>
              <MediaPreview attachments={v.attachments} kind={kind} title={title} />
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

// Todas as opções grandes, lado a lado, para comparar a frase e a imagem de
// cada uma sem rolar a prévia. Um clique escolhe e fecha.
function CoverCompare({ options, chosen, onPick, onClose, what = 'capa' }) {
  useOverlayKeys(onClose);
  return (
    <div className="brq-overlay" role="dialog" aria-modal="true" aria-label={what === 'capa' ? 'Comparar capas' : 'Comparar estilos'}
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="brq-overlay-panel is-wide">
        <header className="brq-overlay-head">
          <div><strong>{what === 'capa' ? 'Escolha a capa' : 'Escolha o estilo'}</strong><small>{options.length} opções · clique na que você mais gostou</small></div>
          <button type="button" className="brq-overlay-close" onClick={onClose} aria-label="Fechar comparação"><X size={18} /></button>
        </header>
        <div className="brq-compare-grid">
          {options.map((opt, i) => {
            const src = mediaSrc(opt);
            const isOn = i === chosen;
            return (
              <span key={opt.path || i} className="brq-dl-cell">
              <button type="button" className={`brq-compare-card ${isOn ? 'is-selected' : ''}`}
                onClick={() => onPick(opt.path)} aria-label={`Usar a opção ${i + 1} como ${what}`} aria-pressed={isOn}>
                <span className="brq-compare-img">{src ? <img src={src} alt="" /> : <Missing label="Imagem indisponível" />}</span>
                <span className="brq-compare-foot">
                  <span>Opção {i + 1}</span>
                  <span className="brq-compare-cta">{isOn ? <><Check size={14} /> Escolhida</> : 'Usar esta'}</span>
                </span>
              </button>
              {src && <DownloadButton file={opt} compact className="dlb-over" label={`Baixar a opção ${i + 1} grande`} />}
              </span>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Capa: miniaturas embaixo da prévia (pedido do Felipe em 07/12: o conteúdo
// vem primeiro). Um clique escolhe; a escolhida vira o card 1 do carrossel ou a
// imagem do Reels antes do play. "Ver todas" abre as opções grandes lado a lado.
export function CoverPicker({ options, selected, onSelect, disabled, what = 'capa', children = null, tools = null }) {
  const [comparing, setComparing] = useState(false);
  const closeCompare = useCallback(() => setComparing(false), []);
  if (!options.length) return null;
  const chosen = options.findIndex((o) => o.path === selected);
  const total = options.length;
  const name = what === 'capa' ? 'Capa' : what === 'imagem' ? 'Imagem' : 'Estilo';
  return (
    <section className={`brq-cover${what === 'capa' ? '' : ' is-style'}`} aria-label={`${name} do post`}>
      <div className="brq-cover-head">
        <div className="brq-cover-title">
          <strong><ImageIcon size={14} /> {name}</strong>
          <span className={chosen >= 0 ? 'is-chosen' : 'is-pending'}>{chosen >= 0 ? `Opção ${chosen + 1} de ${total}` : `Escolha uma das ${total} opções`}</span>
        </div>
        <div className="brq-cover-tools">
          {tools}
          {chosen >= 0 && <button type="button" className="brq-cover-link" onClick={() => onSelect(null)} disabled={disabled}>Desfazer escolha</button>}
          <button type="button" className="brq-cover-link" onClick={() => setComparing(true)} disabled={disabled}><LayoutGrid size={14} /> Ver todas</button>
        </div>
      </div>
      <div className="brq-cover-thumbs">
        {options.map((o, i) => {
          const src = mediaSrc(o);
          const on = i === chosen;
          return (
            <span key={o.path || i} className="brq-dl-cell">
              <button type="button" className={`brq-cover-thumb ${on ? 'is-chosen' : ''}`} aria-pressed={on}
                aria-label={`Usar a opção ${i + 1} como ${what}`} onClick={() => onSelect(o.path)} disabled={disabled}>
                {src ? <img src={src} alt="" loading="lazy" /> : <Missing label="Sem imagem" />}
                <span className="brq-cover-num" aria-hidden="true">{on ? <Check size={12} /> : i + 1}</span>
              </button>
              {src && <DownloadButton file={o} compact className="dlb-over" label={`Baixar a opção ${i + 1}`} />}
            </span>
          );
        })}
      </div>
      {children}
      {comparing && (
        <CoverCompare options={options} chosen={chosen} onClose={closeCompare} what={what}
          onPick={(path) => { setComparing(false); onSelect(path); }} />
      )}
    </section>
  );
}

// Card discreto: miniatura, plataforma, data e views. O player só abre quando
// pedem, para não empurrar o roteiro para baixo.
function ReferenceItem({ link, index }) {
  const [open, setOpen] = useState(false);
  const href = safeHref(link.url);
  const embed = referenceEmbed(href);
  const thumb = referenceThumb(href);
  const provider = link.platform || embed?.provider || hostLabel(href);
  const creator = link.creator ? { handle: link.creator, nome: link.creator_nome ?? null, foto_url: link.creator_foto ?? null } : null;
  const who = creator ? creator.nome || `@${creator.handle}` : null;
  const meta = [who && provider, link.posted_at && `postado em ${formatDay(link.posted_at)}`, formatViews(link.views)].filter(Boolean).join(' · ');
  const isInstagram = /instagram/i.test(provider);
  return (
    <div className={`brq-reference-item ${open ? 'is-open' : ''}`}>
      <div className="brq-reference-card">
        <span className={`brq-reference-thumb ${thumb ? '' : isInstagram ? 'is-instagram' : 'is-plain'}`}>
          {thumb ? <img src={thumb} alt={`Miniatura do vídeo de referência ${index + 1}`} loading="lazy" />
            : creator ? <CreatorFace creator={creator} size={40} alt={who} />
              : <PlayCircle size={20} />}
          {!thumb && <span className="brq-reference-play" aria-hidden="true"><PlayCircle size={12} /></span>}
        </span>
        <span className="brq-reference-info"><strong>{who || provider}</strong>{meta && <small>{meta}</small>}</span>
        <span className="brq-reference-actions">
          {embed && (
            <button type="button" className="brq-ref-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
              {open ? <><X size={13} /> Esconder vídeo</> : <><PlayCircle size={13} /> Assistir aqui</>}
            </button>
          )}
          <a className="brq-ref-link" href={href} target="_blank" rel="noreferrer noopener">
            <ExternalLink size={12} /> {embed ? `Abrir no ${embed.provider}` : `Abrir vídeo (${hostLabel(href)})`}
          </a>
        </span>
      </div>
      {open && embed && (
        <div className={`brq-embed brq-embed-guarded ${embed.vertical ? 'is-vertical' : ''}`}>
          {/* Fica atrás do player: só aparece se o navegador bloquear o iframe (bloqueador de anúncios,
              proteção contra rastreamento). Quando o player carrega, ele cobre este aviso. */}
          <p className="brq-embed-blocked">
            O {embed.provider} não carregou aqui. O navegador pode estar bloqueando o player
            (bloqueador de anúncios ou proteção contra rastreamento).
            <a href={href} target="_blank" rel="noreferrer noopener"><ExternalLink size={12} /> Ver o vídeo no {embed.provider}</a>
          </p>
          <iframe src={embed.src} title={`Vídeo de referência ${index + 1}`} loading="lazy"
            allow="accelerometer; encrypted-media; picture-in-picture; fullscreen" allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin" />
        </div>
      )}
    </div>
  );
}

export function ReferenceVideos({ items }) {
  const list = (Array.isArray(items) ? items : []).filter((l) => safeHref(l?.url));
  if (!list.length) return null;
  return (
    <section className="ipw-angle-block brq-reference" aria-label="Vídeo de referência">
      <span><PlayCircle size={12} /> {list.length === 1 ? 'Vídeo de referência' : `Vídeos de referência (${list.length})`}</span>
      {list.map((l, i) => <ReferenceItem key={safeHref(l.url) + i} link={l} index={i} />)}
    </section>
  );
}

// ─── detalhe ────────────────────────────────────────────────────────────────

function Block({ title, icon: Icon, children, label }) {
  return (
    <section className="ipw-angle-block" aria-label={label}>
      <span>{Icon && <Icon size={12} />} {title}</span>
      {children}
    </section>
  );
}

// Ajustes da edição: Victor e Felipe juntam comentário, minuto e print (colado
// com Ctrl+V ou anexado) e mandam todos de uma vez pelo "Mandar N ajustes".
function EditNotes({ item, notes, currentUser, api, onChanged }) {
  const [text, setText] = useState('');
  const [minute, setMinute] = useState('');
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preview = useMemo(() => (file && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
  const canEdit = canReview(currentUser) && item.status === 'Aguardando Victor';

  const takeFile = (f) => {
    if (!f) return;
    if (!NOTE_IMAGE_MIMES.includes(f.type)) { setError('O print precisa ser PNG, JPG ou WEBP.'); return; }
    if (f.size > NOTE_IMAGE_MAX_BYTES) { setError('O print passa de 5 MB.'); return; }
    setError('');
    setFile(f);
  };
  const imageIn = (list) => [...(list || [])].find((x) => x.type?.startsWith('image/'));
  const onPaste = (e) => {
    const f = imageIn(e.clipboardData?.files);
    if (f) { e.preventDefault(); takeFile(f); }
  };
  // Ctrl+V com um print em qualquer ponto da tela vai para o ajuste, sem
  // precisar clicar na caixa nem em anexar. Texto colado segue normal.
  const takeRef = useRef(takeFile);
  takeRef.current = takeFile;
  useEffect(() => {
    if (!canEdit) return undefined;
    const onDocPaste = (e) => {
      if (e.defaultPrevented) return;
      const f = imageIn(e.clipboardData?.files);
      if (f) { e.preventDefault(); takeRef.current(f); }
    };
    document.addEventListener('paste', onDocPaste);
    return () => document.removeEventListener('paste', onDocPaste);
  }, [canEdit]);
  const [dragging, setDragging] = useState(false);
  const onDrop = (e) => {
    e.preventDefault();
    setDragging(false);
    takeFile(imageIn(e.dataTransfer?.files));
  };
  const useVideoTime = (e) => {
    const video = e.currentTarget.closest('article')?.querySelector('video');
    if (video) setMinute(formatVideoTime(video.currentTime || 0));
  };
  const add = async () => {
    const at = parseVideoTime(minute);
    if (at === undefined) { setError('Minuto inválido: use minuto:segundo, como 1:05.'); return; }
    if (!text.trim()) { setError('Escreva o ajuste.'); return; }
    setBusy(true);
    setError('');
    try {
      let imagePath = null;
      if (file) {
        const link = await api.editNoteUpload({ item_id: item.id, mime: file.type, size: file.size, reviewer: currentUser });
        await api.upload(link, file, () => {});
        imagePath = link.path;
      }
      await api.addEditNote({ item_id: item.id, version: item.version, at_seconds: at, comment: text.trim(), image_path: imagePath, reviewer: currentUser });
      setText('');
      setMinute('');
      setFile(null);
      onChanged();
    } catch (err) {
      setError(err?.message || 'Não consegui salvar o ajuste. Tente de novo.');
    } finally {
      setBusy(false);
    }
  };
  const remove = async (note) => {
    setBusy(true);
    try {
      await api.deleteEditNote({ note_id: note.id, reviewer: currentUser });
      onChanged();
    } catch (err) {
      setError(err?.message || 'Não consegui apagar o ajuste.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Block title={`Ajustes da edição · v${item.version}`} icon={Scissors} label="Ajustes da edição">
      {notes.length > 0 ? (
        <ul className="brq-notes">
          {notes.map((n) => (
            <li key={n.id}>
              {n.at && <span className="brq-note-time">{n.at}</span>}
              {n.image_url && (
                <a href={n.image_url} target="_blank" rel="noreferrer noopener" className="brq-note-print">
                  <img src={n.image_url} alt={n.at ? `Print do ajuste em ${n.at}` : 'Print do ajuste'} />
                </a>
              )}
              <span className="brq-note-text">{n.comment}<small>{n.author}</small></span>
              {canEdit && (
                <button type="button" className="brq-note-remove" aria-label="Apagar ajuste" disabled={busy} onClick={() => remove(n)}>
                  <Trash2 size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="brq-notes-empty">Nenhum ajuste ainda. Assista ao vídeo e anote cada ponto; no fim, mande todos juntos.</p>
      )}
      {canEdit && (
        <div className={`brq-composer ${dragging ? 'is-dragging' : ''}`} onPaste={onPaste}
          onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={onDrop}>
          <textarea aria-label="Ajuste" rows={2} value={text} maxLength={1000} onChange={(e) => setText(e.target.value)}
            placeholder="O que mudar neste ponto do vídeo?" />
          {file && (
            <div className="brq-composer-print">
              <img src={preview} alt="Print colado" />
              <button type="button" aria-label="Tirar o print" onClick={() => setFile(null)}><X size={12} /></button>
            </div>
          )}
          <div className="brq-composer-bar">
            <span className="brq-composer-minute">
              <Clock3 size={13} aria-hidden="true" />
              <input aria-label="Minuto" value={minute} onChange={(e) => setMinute(e.target.value)} placeholder="0:00" inputMode="numeric" />
              <button type="button" onClick={useVideoTime} title="Usar o tempo em que o vídeo está parado">do vídeo</button>
            </span>
            <label className="brq-composer-tool" title="Escolher um print do computador">
              <ImageIcon size={13} aria-hidden="true" /> Print
              <input type="file" accept={NOTE_IMAGE_MIMES.join(',')} onChange={(e) => { takeFile(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            <span className="brq-composer-hint">{file ? 'Print anexado' : 'ou cole com Ctrl+V'}</span>
            <button type="button" className="ipw-primary-action" disabled={busy || !text.trim()} onClick={add}>
              {busy ? <Loader2 size={13} className="brq-spin" /> : null} Adicionar ajuste
            </button>
          </div>
        </div>
      )}
      {error && <p className="brq-note-error" role="alert">{error}</p>}
    </Block>
  );
}

// O vídeo editado é a continuação do roteiro: o texto aprovado fica junto,
// para o Victor conferir o vídeo contra o que ele gravou.
function ApprovedScript({ parent, onOpenItem }) {
  return (
    <Block title="Roteiro aprovado" icon={FileText} label="Roteiro aprovado">
      <div className="brq-approved-script">
        <p>{parent.script}</p>
        <button type="button" className="ipw-secondary-action" onClick={() => onOpenItem(parent.id)}>
          <FileText size={13} /> Abrir o roteiro (v{parent.version})
        </button>
      </div>
    </Block>
  );
}

function Related({ parent, childItems, onOpenItem }) {
  if (!parent && !childItems?.length) return null;
  const row = (card, prefix) => (
    <button type="button" key={card.id} className="ipw-review-item" onClick={() => onOpenItem(card.id)}>
      <Link2 size={15} />
      <span><strong>{card.code} · {kindLabel(card.content_kind)}</strong><small>{prefix} · {statusLabel(card.status)}</small></span>
      <ChevronRight size={15} />
    </button>
  );
  return (
    <Block title="Ligação roteiro ↔ reels" icon={Link2}>
      <div className="brq-related">
        {parent && row(parent, 'Roteiro deste conteúdo')}
        {childItems?.map((c) => row(c, 'Feito a partir deste roteiro'))}
      </div>
    </Block>
  );
}

// Pedir post tweet ou Reels com avatar a partir do roteiro. Pedir não aprova
// nem muda o roteiro: grava o pedido, a função acorda o bot certo pela rotina
// de webhook e o bot lê o roteiro na ação `requests` da production-inbox. A
// entrega chega como item novo, ligado pelo code. Pedido ainda aberto tem
// "Avisar o bot de novo" (ex.: pedido de antes das rotinas, ou aviso que falhou).
// Reels editado é diferente: o Victor grava o roteiro e sobe o vídeo aqui; o
// pedido só existe com o vídeo, e o Reels Editor edita a partir dele.
export function DerivativeRequests({ derivatives, currentUser, busy, notice, onRequest, onNotify, onOpenItem, onRecord, onRecordLink, onCancelUpload, upload, botProgress }) {
  const [note, setNote] = useState('');
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState('');
  const fileInput = useRef(null);
  if (!derivatives?.length) return null;
  const blocked = requestBlock(currentUser);
  const anyFree = derivatives.some((d) => derivativeState(d) === 'free');
  const ask = async (kind) => {
    if (await onRequest(kind, note)) setNote('');
  };
  const record = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = ''; // escolher o mesmo arquivo de novo dispara outra vez
    if (file && onRecordLink && file.size > RECORDING_MAX_BYTES) setLinkOpen(true); // grande demais: vai pelo Drive
    if (file && onRecord && await onRecord(file, note)) setNote('');
  };
  const sendLink = async (event) => {
    event.preventDefault();
    if (onRecordLink && await onRecordLink(link, note)) {
      setNote('');
      setLink('');
      setLinkOpen(false);
    }
  };
  return (
    <section className="ipw-angle-block brq-derivatives" aria-label="Criar a partir deste roteiro">
      <span><Sparkles size={12} /> Criar a partir deste roteiro</span>
      <p className="brq-muted">O bot monta e entrega aqui na revisão, ligado a este roteiro. Pedir não aprova o roteiro.</p>
      {anyFree && !blocked && (
        <div className="brq-derivative-form">
          <label htmlFor="brq-derivative-note">Observação para o bot <small>(opcional, vai junto com o próximo pedido)</small></label>
          <textarea id="brq-derivative-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000}
            disabled={Boolean(busy)} placeholder="Ex.: post tweet só com a frase do gancho; Reels de 30 segundos." />
        </div>
      )}
      <ul className="brq-derivative-list">
        {derivatives.map((d) => {
          const state = derivativeState(d);
          const label = kindLabel(d.target_kind);
          const bot = d.request?.target_bot || d.target_bot;
          const isRecording = d.target_kind === RECORDING_KIND;
          const uploading = isRecording && state === 'free' && upload;
          const progress = state === 'requested' && botProgress?.bot === bot ? botProgress : null;
          return (
            <li key={d.target_kind} className={`brq-derivative is-${state}`} data-testid={`derivative-${d.target_kind}`}>
              <BotAvatar name={bot} size={46} />
              <span className="brq-derivative-copy">
                <strong>{label}</strong>
                {state === 'free' && !isRecording && <small>{d.target_bot} monta e entrega aqui</small>}
                {state === 'free' && isRecording && !uploading && (
                  <small>
                    Grave o roteiro e envie o vídeo (MP4 ou MOV, até 50 MB){onRecordLink ? ' ou cole o link do Google Drive' : ''}. O {d.target_bot} edita e entrega aqui.
                  </small>
                )}
                {uploading && (
                  <>
                    <progress className="brq-upload-bar" value={upload.pct} max={100} aria-label="Envio do vídeo" />
                    <small>Enviando o vídeo… {upload.pct}%</small>
                  </>
                )}
                {state === 'requested' && (isRecording
                  ? <small><Hourglass size={11} /> Vídeo enviado em {formatDateTime(d.request.created_at)} · aguardando o {bot}</small>
                  : <small><Hourglass size={11} /> Pedido enviado em {formatDateTime(d.request.created_at)} para {bot} · aguardando</small>)}
                {state === 'requested' && d.request.comment && <small className="brq-derivative-note">“{d.request.comment}”</small>}
                {progress && (
                  <small className={`brq-derivative-progress is-${progress.status}`}>
                    {bot}: {PROGRESS_LABELS[progress.status] || progress.status}{progress.message ? ` · ${progress.message}` : ''}
                  </small>
                )}
                {state === 'requested' && d.recording?.url && (
                  <a className="ipw-inline-link" href={d.recording.url} target="_blank" rel="noreferrer noopener">
                    {d.recording.drive ? 'Ver o vídeo no Drive' : 'Ver o vídeo enviado'} <ExternalLink size={12} />
                  </a>
                )}
                {isRecording && state === 'free' && !uploading && linkOpen && onRecordLink && !blocked && (
                  <form className="brq-drive-link" onSubmit={sendLink}>
                    <label htmlFor="brq-drive-link">Link do vídeo no Google Drive</label>
                    <small>No Drive: Compartilhar → Acesso geral “Qualquer pessoa com o link” → Copiar link.</small>
                    <span className="brq-drive-link-row">
                      <input id="brq-drive-link" type="url" inputMode="url" value={link} onChange={(e) => setLink(e.target.value)}
                        placeholder="https://drive.google.com/file/d/…" disabled={Boolean(busy)} autoFocus />
                      <button type="submit" className="brq-btn is-request" disabled={Boolean(busy) || !link.trim()}>
                        {busy === RECORDING_KIND ? <Loader2 size={14} className="brq-spin" /> : <Send size={14} />} Enviar link
                      </button>
                    </span>
                  </form>
                )}
                {isRecording && state === 'free' && (
                  <input ref={fileInput} type="file" hidden accept="video/mp4,video/quicktime,.mp4,.mov" aria-label="Escolher o vídeo gravado" onChange={record} />
                )}
              </span>
              {state === 'delivered' && (
                <button type="button" className="brq-derivative-open" onClick={() => onOpenItem(d.delivered.id)}>
                  <span>Já criado: {d.delivered.code} · {label} · {statusLabel(d.delivered.status)}</span>
                  <ChevronRight size={15} />
                </button>
              )}
              {uploading && (
                <button type="button" className="brq-btn is-nudge" aria-label="Cancelar envio" onClick={onCancelUpload}>
                  <X size={13} /> Cancelar
                </button>
              )}
              {state === 'free' && isRecording && !uploading && (
                <span className="brq-derivative-actions">
                  <button type="button" className="brq-btn is-request" disabled={Boolean(blocked || busy || !onRecord)} title={blocked || undefined}
                    onClick={() => fileInput.current?.click()}>
                    <Upload size={14} /> Enviar vídeo gravado
                  </button>
                  {onRecordLink && !linkOpen && (
                    <button type="button" className="brq-btn is-nudge" disabled={Boolean(blocked || busy)} title={blocked || undefined}
                      onClick={() => setLinkOpen(true)}>
                      <Link2 size={13} /> Colar link do Drive
                    </button>
                  )}
                </span>
              )}
              {state === 'free' && !isRecording && (
                <button type="button" className="brq-btn is-request" disabled={Boolean(blocked || busy)} title={blocked || undefined}
                  onClick={() => ask(d.target_kind)}>
                  {busy === d.target_kind ? <Loader2 size={15} className="brq-spin" /> : <Send size={14} />} Pedir {label.toLowerCase()}
                </button>
              )}
              {state === 'requested' && onNotify && (
                <button type="button" className="brq-btn is-nudge" disabled={Boolean(blocked || busy)} title={blocked || undefined}
                  onClick={() => onNotify(d)}>
                  {busy === d.target_kind ? <Loader2 size={14} className="brq-spin" /> : <BellRing size={13} />} Avisar o bot de novo
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {blocked && derivatives.some((d) => derivativeState(d) !== 'delivered') && (
        <div className="brq-decision-note">{blocked} Você está como {currentUser || 'visitante'}.</div>
      )}
      {notice && <Notice tone={notice.tone}>{notice.text}</Notice>}
    </section>
  );
}

// Linha do tempo: cada entrega, decisão, andamento do bot, agendamento e
// publicação, da mais antiga para a mais nova, e o próximo passo pendente.
function timelineIcon(e) {
  if (e.kind === 'entregue') return Send;
  if (e.kind === 'decisao') return { approve: Check, adjust: PenLine, reject: X }[e.decision] || Check;
  if (e.kind === 'andamento') return e.status === 'bloqueado' ? AlertTriangle : Clock3;
  if (e.kind === 'agendado') return CalendarDays;
  if (e.kind === 'publicado') return ExternalLink;
  return Clock3;
}
function Timeline({ events, item }) {
  const next = nextStep(item);
  return (
    <Block title="Linha do tempo" icon={History}>
      <ol className="brq-timeline">
        {(events || []).map((e, i) => {
          const label = timelineLabel(e);
          const Icon = timelineIcon(e);
          return (
            <li key={i} className={`is-${label.tone}`}>
              <span className="brq-tl-dot" aria-hidden="true"><Icon size={13} /></span>
              <div className="brq-tl-body">
                <div className="brq-tl-line">
                  <strong>{label.title}</strong>
                  {e.at && <time>{formatDateTime(e.at)}</time>}
                </div>
                {label.detail && <p>{label.detail}</p>}
                {label.url && <a className="ipw-inline-link" href={label.url} target="_blank" rel="noreferrer noopener">Ver o post <ExternalLink size={12} /></a>}
              </div>
            </li>
          );
        })}
        {next && (
          <li className="is-next">
            <span className="brq-tl-dot" aria-hidden="true"><Hourglass size={12} /></span>
            <div className="brq-tl-body"><div className="brq-tl-line"><strong>{next}</strong></div></div>
          </li>
        )}
      </ol>
    </Block>
  );
}

function BlockedBanner({ progress }) {
  if (progress?.status !== 'bloqueado') return null;
  return (
    <div className="brq-blocked" role="alert">
      <AlertTriangle size={16} />
      <div>
        <strong>{progress.bot} travou na v{progress.version} · {formatDateTime(progress.created_at)}</strong>
        <p>{progress.message}</p>
      </div>
    </div>
  );
}

function LinkList({ title, items, render }) {
  if (!items?.length) return null;
  return <Block title={title}><ul className="brq-links">{items.map(render)}</ul></Block>;
}

// Carrossel e post tweet não têm roteiro, só legenda.
const NO_SCRIPT_KINDS = ['carrossel', 'post_tweet', LINKEDIN_KIND, LINKEDIN_FUNNEL_KIND, CHEAT_SHEET_KIND, YOUTUBE_KIND];

// Post do LinkedIn: a prévia como o post aparece no feed (foto, nome, a copy
// cortada no "…mais" do LinkedIn e o GIF), para o Victor julgar o gancho como
// quem rola o feed.
function LinkedinFeedPost({ text, media, expanded = false, label = 'Como fica no LinkedIn', pins = [], onPin = null, mediaName = 'GIF' }) {
  const [open, setOpen] = useState(expanded);
  const { head, folded } = feedFold(text);
  const image = media.find((a) => a.kind === 'image');
  const video = !image && media.find((a) => a.kind === 'video');
  const [zoom, setZoom] = useState(false);
  return (
    <section className="lfp" aria-label={label}>
      <header className="lfp-head">
        <img src={victorPhoto} alt="" />
        <div>
          <strong>Victor Baggio</strong>
          <span>Founder, Playbook Lab</span>
          <small>Agora · <Globe2 size={11} aria-hidden="true" /></small>
        </div>
      </header>
      {text ? (
        <p className="lfp-text">
          {open || !folded ? text : head}
          {folded && !open && <>{' '}<button type="button" onClick={() => setOpen(true)}>…mais</button></>}
          {folded && open && !expanded && <><br /><button type="button" onClick={() => setOpen(false)}>ver menos</button></>}
        </p>
      ) : <p className="lfp-text is-empty">O bot não mandou a copy.</p>}
      {image && (
        <button type="button" className={`lfp-media${onPin ? ' is-pinning' : ''}`} aria-label={onPin ? 'Marcar um ponto na imagem' : `Ver ${mediaName === 'GIF' ? 'o GIF' : `a ${mediaName}`} grande`}
          onClick={(e) => (onPin ? onPin(pinPoint(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY)) : setZoom(true))}>
          <img src={mediaSrc(image)} alt={`${mediaName === 'GIF' ? 'GIF' : 'Imagem'} do post`} />
          {onPin && <span className="lfp-pin-hint" aria-hidden="true">Clique onde você quer mudar</span>}
          {pins.map((p, i) => <span key={i} className="lfp-pin" style={{ left: `${p.x}%`, top: `${p.y}%` }} aria-hidden="true">{i + 1}</span>)}
        </button>
      )}
      {video && <video className="lfp-media" src={mediaSrc(video)} controls playsInline />}
      <footer className="lfp-bar" aria-hidden="true">
        <span><ThumbsUp size={16} /> Gostei</span>
        <span><MessageSquare size={16} /> Comentar</span>
        <span><Repeat2 size={16} /> Compartilhar</span>
        <span><Send size={16} /> Enviar</span>
      </footer>
      {zoom && image && (
        <GridModal title="GIF do post" onClose={() => setZoom(false)}>
          <img className="lfp-zoom" src={mediaSrc(image)} alt="GIF do post em tamanho grande" />
          <div className="lfp-zoom-actions"><DownloadButton file={image} /></div>
        </GridModal>
      )}
    </section>
  );
}

// Versões do post lado a lado: cada coluna é o post inteiro daquela versão
// (legenda aberta e o GIF), para comparar sem ler o texto riscado.
function LinkedinCompare({ posts, onClose }) {
  useOverlayKeys(onClose);
  return (
    <div className="brq-overlay" role="dialog" aria-modal="true" aria-label="Comparar versões"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="brq-overlay-panel is-wide">
        <header className="brq-overlay-head">
          <div><strong>Comparar versões</strong><small>{posts.map((v) => `v${v.version}`).join(' × ')}</small></div>
          <button type="button" className="brq-overlay-close" onClick={onClose} aria-label="Fechar"><X size={18} /></button>
        </header>
        <div className="lfp-compare">
          {posts.map((v) => (
            <div key={v.version} className={`lfp-compare-col${v.current ? ' is-current' : ''}`}>
              <strong>Versão {v.version}{v.current ? ' · atual' : ' · anterior'}</strong>
              <LinkedinFeedPost text={v.caption} media={postMedia(v.attachments)} expanded label={`Versão ${v.version}`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

// O que dá para pedir ao bot a partir do estilo, como os botões do LinkedIn:
// um principal, um de contorno e um só de texto.
function StyleActions({ styleNumber, busy, pinning, canMakeGif, remakeGif = false, canPin, canVary, onMakeGif, onTogglePin, onVary }) {
  if (!canMakeGif && !canPin && !canVary) return null;
  return (
    <div className="lsa">
      {canMakeGif && (
        <button type="button" className="lsa-pill is-primary" disabled={busy || !styleNumber} onClick={onMakeGif}
          aria-label={remakeGif ? 'Refazer o GIF neste estilo' : 'Fazer o GIF neste estilo'} title={styleNumber ? `O bot anima a opção ${styleNumber} e manda de volta` : 'Escolha uma opção primeiro'}>
          {remakeGif ? 'Refazer o GIF' : 'Fazer o GIF'}
        </button>
      )}
      {canPin && (
        <button type="button" className={`lsa-pill is-outline${pinning ? ' is-on' : ''}`} aria-pressed={pinning} onClick={onTogglePin}
          title="Clique num ponto da imagem e diga o que mudar">
          {pinning ? 'Parar de marcar' : 'Marcar na imagem'}
        </button>
      )}
      {canVary && (
        <button type="button" className="lsa-pill is-text" disabled={busy} onClick={onVary}
          aria-label="Pedir outras variações" title="Não gostou de nenhuma? O bot faz novas">
          Outras variações
        </button>
      )}
    </div>
  );
}

// Pontos marcados na imagem: um campo por ponto para dizer o que mudar ali.
function PinList({ pins, onText, onRemove }) {
  if (!pins.length) return null;
  return (
    <section className="lfp-pins" aria-label="Pontos marcados">
      <strong>Pontos marcados</strong>
      {pins.map((p, i) => (
        <div className="lfp-pin-row" key={i}>
          <span className="lfp-pin is-inline" aria-hidden="true">{i + 1}</span>
          <input type="text" value={p.text} maxLength={300} placeholder="O que mudar aqui?" aria-label={`O que mudar no ponto ${i + 1}`}
            onChange={(e) => onText(i, e.target.value)} />
          <button type="button" className="lfp-pin-x" onClick={() => onRemove(i)} aria-label={`Tirar o ponto ${i + 1}`}><X size={14} /></button>
        </div>
      ))}
      <small>Os pontos vão junto quando você pedir o ajuste.</small>
    </section>
  );
}

// Coluna ao lado da prévia: o que o Victor faz para postar.
function LinkedinTools({ item, media, canEdit, onEdit }) {
  const folded = feedFold(item.caption).folded;
  return (
    <section className="lft" aria-label="Para postar">
      <h3>Para postar</h3>
      <div className="lft-actions">
        {item.caption && <CopyTextButton text={item.caption} big />}
        <DownloadMedia media={media} code={item.code} />
        {canEdit && (
          <button type="button" className="lft-btn" onClick={onEdit} aria-label="Editar a copy">
            <PenLine size={14} /> Editar a copy
          </button>
        )}
      </div>
      <ul className="lft-facts">
        <li><span>Copy</span><strong>{(item.caption || '').length.toLocaleString('pt-BR')} caracteres</strong></li>
        <li><span>No feed</span><strong>{folded ? 'corta no …mais' : 'aparece inteira'}</strong></li>
        <li><span>Versão</span><strong>v{item.version}</strong></li>
      </ul>
    </section>
  );
}

// ─── fundo de funil ─────────────────────────────────────────────────────────
// Post de fundo de funil: a copy vem primeiro (o bot manda de 2 a 4 variações),
// a referência é um post de LinkedIn e o que conta depois é quantas conversas abriu.

const RESULT_STATUSES = ['Aprovado', 'Agendado', 'Published'];
const MAX_CONVERSATIONS = 10_000;
const funnelOptions = (item) => (Array.isArray(item?.caption_options) ? item.caption_options : [])
  .filter((t) => typeof t === 'string' && t.trim());

// Ângulo, modelo de copy e tipo de pedido, como o bot mandou em `meta`.
export function FunnelChips({ meta }) {
  const m = meta && typeof meta === 'object' && !Array.isArray(meta) ? meta : {};
  const chips = [['Ângulo', m.angulo], ['Modelo de copy', m.modelo], ['Pedido', m.pedido]]
    .filter(([, v]) => typeof v === 'string' && v.trim());
  if (!chips.length) return null;
  return (
    <ul className="fnl-chips" aria-label="Sobre o post">
      {chips.map(([k, v]) => <li key={k}><span>{k}</span><strong>{v}</strong></li>)}
    </ul>
  );
}

// As variações de copy em abas. "Escolher esta" vira a copy do post (versão nova).
export function FunnelCopyOptions({ options, caption, canChoose, saving, onChoose, onEdit }) {
  const current = options.findIndex((t) => t.trim() === String(caption ?? '').trim());
  const [shown, setShown] = useState(current >= 0 ? current : 0);
  useEffect(() => { if (current >= 0) setShown(current); }, [current]);
  if (options.length < 2) return null;
  const at = Math.min(shown, options.length - 1);
  const isCurrent = at === current;
  return (
    <section className="fnl-copy" aria-label="Variações de copy">
      <header className="fnl-copy-head">
        <strong>Copy · {options.length} variações</strong>
        <span>{current >= 0 ? `No post: opção ${current + 1}` : 'Nenhuma escolhida: a copy foi editada'}</span>
      </header>
      <div className="fnl-copy-tabs" role="tablist" aria-label="Variações">
        {options.map((_, i) => (
          <button type="button" role="tab" key={i} aria-selected={i === at} className={i === at ? 'is-on' : ''} onClick={() => setShown(i)}>
            Opção {i + 1}{i === current && <span className="fnl-copy-mark"><Check size={11} aria-hidden="true" /> no post</span>}
          </button>
        ))}
      </div>
      <div className="fnl-copy-text" role="tabpanel" aria-label={`Opção ${at + 1}`}>{options[at]}</div>
      <footer className="fnl-copy-actions">
        <small>{options[at].length.toLocaleString('pt-BR')} caracteres · {feedFold(options[at]).folded ? 'corta no …mais' : 'aparece inteira no feed'}</small>
        {canChoose && (isCurrent ? (
          <button type="button" className="lft-btn" onClick={onEdit} disabled={saving}><PenLine size={14} /> Editar esta</button>
        ) : (
          <button type="button" className="lft-btn is-primary" onClick={() => onChoose(options[at], at + 1)} disabled={saving}>
            {saving ? <Loader2 size={14} className="brq-spin" /> : <Check size={14} />} Escolher esta
          </button>
        ))}
      </footer>
    </section>
  );
}

// A referência do post: outro post de LinkedIn (autor, data, modelo e trecho).
export function FunnelReference({ items }) {
  const list = (Array.isArray(items) ? items : []).filter((l) => safeHref(l?.url));
  if (!list.length) return null;
  return (
    <section className="fnl-ref" aria-label="Referência">
      <h3><LinkedinIcon size={13} /> Referência · Post de LinkedIn</h3>
      {list.map((l, i) => <FunnelReferenceItem key={safeHref(l.url) + i} link={l} />)}
    </section>
  );
}

function FunnelReferenceItem({ link }) {
  const [open, setOpen] = useState(false);
  const href = safeHref(link.url);
  const handle = typeof link.creator === 'string' && link.creator.trim() ? `@${link.creator.trim().replace(/^@/, '')}` : null;
  const who = (typeof link.author === 'string' && link.author.trim()) || link.creator_nome || handle || 'Autor não informado';
  const excerpt = typeof link.excerpt === 'string' ? link.excerpt.trim() : '';
  const { head, folded } = feedFold(excerpt);
  return (
    <article className="fnl-ref-card">
      <header>
        <strong>{who}</strong>
        <small>{[who !== handle && handle, link.posted_at ? `postado em ${formatDay(link.posted_at)}` : 'data não informada'].filter(Boolean).join(' · ')}</small>
      </header>
      {link.model && <span className="fnl-ref-model">Modelo: {link.model}</span>}
      {excerpt && (
        <p className="fnl-ref-text">
          {open || !folded ? excerpt : head}
          {folded && <>{' '}<button type="button" onClick={() => setOpen((o) => !o)}>{open ? 'ver menos' : '…mais'}</button></>}
        </p>
      )}
      <a className="brq-ref-link" href={href} target="_blank" rel="noreferrer noopener"><ExternalLink size={12} /> Abrir o post no LinkedIn</a>
    </article>
  );
}

// Depois de aprovado: quantas conversas (DM, reunião, diagnóstico) o post abriu e o link publicado.
export function FunnelResult({ item, currentUser, api, onSaved }) {
  const [count, setCount] = useState(item.conversations_opened ?? '');
  const [url, setUrl] = useState(item.published_url ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => { setCount(item.conversations_opened ?? ''); setUrl(item.published_url ?? ''); }, [item.id, item.conversations_opened, item.published_url]);
  if (!RESULT_STATUSES.includes(item.status)) return null;
  const canEdit = Boolean(api?.setResult) && canReview(currentUser);
  const save = async (e) => {
    e.preventDefault();
    const text = String(count).trim();
    const n = text === '' ? null : Number(text);
    if (n !== null && (!Number.isInteger(n) || n < 0 || n > MAX_CONVERSATIONS)) {
      setMsg({ tone: 'error', text: `Conversas: um número inteiro de 0 a ${MAX_CONVERSATIONS.toLocaleString('pt-BR')}.` });
      return;
    }
    const link = url.trim();
    if (link && !/^https:\/\/\S+$/.test(link)) { setMsg({ tone: 'error', text: 'O link precisa começar com https://.' }); return; }
    setBusy(true);
    setMsg(null);
    try {
      await api.setResult({ id: item.id, reviewer: currentUser, conversations_opened: n, published_url: link || null });
      setMsg({ tone: 'ok', text: 'Resultado salvo.' });
      onSaved?.();
    } catch (err) {
      setMsg({ tone: 'error', text: err?.message || 'Não consegui salvar o resultado. Tente de novo.' });
    } finally {
      setBusy(false);
    }
  };
  const published = safeHref(item.published_url);
  return (
    <section className="lft fnl-result" aria-label="Resultado">
      <h3>Resultado</h3>
      {canEdit ? (
        <form onSubmit={save} className="fnl-result-form" noValidate>
          <label>Conversas abertas<small>DMs, reuniões ou diagnósticos que vieram do post</small>
            <input type="number" min="0" max={MAX_CONVERSATIONS} step="1" inputMode="numeric" value={count} onChange={(e) => setCount(e.target.value)} placeholder="0" />
          </label>
          <label>Link do post publicado
            <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.linkedin.com/feed/update/…" />
          </label>
          <button type="submit" className="lft-btn is-primary" disabled={busy}>{busy ? <Loader2 size={14} className="brq-spin" /> : <Save size={14} />} Salvar resultado</button>
        </form>
      ) : (
        <ul className="lft-facts">
          <li><span>Conversas abertas</span><strong>{item.conversations_opened ?? 'ainda não informado'}</strong></li>
        </ul>
      )}
      {published && !canEdit && <a className="brq-ref-link" href={published} target="_blank" rel="noreferrer noopener"><ExternalLink size={12} /> Ver o post publicado</a>}
      {msg && <p className={`fnl-result-msg is-${msg.tone}`} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </section>
  );
}

// Post do LinkedIn: o Victor baixa o GIF (ou a imagem) para postar.
function DownloadMedia({ media, code }) {
  const files = media.filter((a) => a.kind === 'image' || a.kind === 'video').map((a) => ({ a, href: downloadHref(a, code) })).filter((f) => f.href);
  if (!files.length) return null;
  const label = (a) => (/\.gif$/i.test(a.path || a.url || '') || a.mime === 'image/gif' ? 'GIF' : a.kind === 'video' ? 'vídeo' : 'imagem');
  return (
    <>
      {files.map(({ a, href }, i) => (
        <a key={a.path || a.url || i} className="lft-btn" href={href} download target="_blank" rel="noreferrer">
          <Download size={14} /> Baixar {files.length > 1 ? `${label(a)} ${i + 1}` : `${label(a) === 'imagem' ? 'a' : 'o'} ${label(a)}`}
        </a>
      ))}
    </>
  );
}

// Post do LinkedIn: o Victor copia o texto aprovado e posta.
function CopyTextButton({ text, big = false }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { /* sem permissão: o texto continua na tela para selecionar */ }
  };
  return (
    <button type="button" className={big ? `lft-btn is-primary${copied ? ' is-done' : ''}` : 'brq-edit-start'} onClick={copy} aria-label={copied ? 'Copiado' : 'Copiar a copy'}>
      {copied ? <Check size={big ? 14 : 13} /> : <Copy size={big ? 14 : 13} />} {copied ? 'Copiado' : big ? 'Copiar a copy' : 'Copiar'}
    </button>
  );
}

const words = (t) => (String(t || '').trim().match(/\S+/g) || []).length;
const countLabel = (t) => {
  const w = words(t);
  return `${w} ${w === 1 ? 'palavra' : 'palavras'} · ${String(t || '').length} caracteres`;
};

// Editor em janela própria, com espaço para escrever: roteiro e legenda lado a
// lado na tela larga, um embaixo do outro no celular. Esc só fecha sem mudança;
// Ctrl+Enter salva.
function TextEditor({ item, fields, draft, setDraft, saving, notice, onCancel, onSave }) {
  const changed = draftChanged(item, draft);
  const saveKey = useCallback((e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && changed && !saving) { e.preventDefault(); onSave(); }
  }, [changed, saving, onSave]);
  useOverlayKeys(onCancel, !changed && !saving, saveKey);
  return (
    <div className="brq-overlay" role="dialog" aria-modal="true" aria-label="Editar texto"
      onMouseDown={(e) => { if (e.target === e.currentTarget && !changed) onCancel(); }}>
      <div className="brq-overlay-panel brq-editor">
        <header className="brq-overlay-head">
          <div><strong>Editar texto</strong><small>{item.title}</small></div>
          <button type="button" className="brq-overlay-close" onClick={onCancel} disabled={saving} aria-label="Fechar sem salvar"><X size={18} /></button>
        </header>
        <div className={`brq-editor-body ${fields.length > 1 ? 'is-split' : ''}`}>
          {fields.map((f) => (
            <div key={f.key} className="brq-editor-field">
              <div className="brq-editor-label">
                <span><f.icon size={14} /> {f.label}</span>
                <small>{countLabel(draft[f.key])}</small>
              </div>
              <textarea aria-label={f.label} value={draft[f.key]} maxLength={12000} disabled={saving}
                autoFocus={draft.focus === f.key} placeholder={f.key === 'caption' ? 'Escreva a legenda do post…' : 'Escreva o roteiro…'}
                onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))} />
            </div>
          ))}
        </div>
        {notice && <div className="brq-editor-notice"><Notice tone={notice.tone}>{notice.text}</Notice></div>}
        <footer className="brq-editor-foot">
          <small>Salvar cria a versão {item.version + 1} e não muda o status. <kbd>Ctrl</kbd>+<kbd>Enter</kbd> salva.</small>
          <div className="brq-edit-buttons">
            <button type="button" className="ipw-secondary-action" onClick={onCancel} disabled={saving}><X size={14} /> Cancelar</button>
            <button type="button" className="brq-btn is-approve" onClick={onSave} disabled={saving || !changed}>
              {saving ? <Loader2 size={15} className="brq-spin" /> : <Save size={15} />} Salvar texto
            </button>
          </div>
        </footer>
      </div>
    </div>
  );
}

// Roteiro e legenda aparecem sempre (Reels também), cada um com o seu "Editar"
// no cabeçalho. Carrossel e post tweet só têm legenda.
function TextBlocks({ item, currentUser, draft, setDraft, saving, notice, onStart, onCancel, onSave, captionOnly = false, editorOnly = false }) {
  const blocked = editBlock(item, currentUser);
  const noScript = captionOnly || (NO_SCRIPT_KINDS.includes(item.content_kind) && !item.script);
  const all = [
    { key: 'script', label: 'Roteiro', icon: FileText, empty: 'Sem roteiro.' },
    isLinkedinKind(item.content_kind)
      ? { key: 'caption', label: 'Copy do post', icon: AlignLeft, empty: 'O bot não mandou a copy.' }
      : item.content_kind === CHEAT_SHEET_KIND
        ? { key: 'caption', label: 'Texto do post', icon: AlignLeft, empty: 'Sem texto ainda.' }
      : item.content_kind === YOUTUBE_KIND
        ? { key: 'caption', label: 'Título', icon: AlignLeft, empty: 'Sem título ainda.' }
        : { key: 'caption', label: 'Legenda', icon: AlignLeft, empty: 'Sem legenda ainda.' },
  ].filter((f) => !(f.key === 'script' && noScript));
  const shown = all.filter((f) => item[f.key] || (!blocked && (f.key === 'caption' ? item.content_kind !== 'roteiro' : true)));
  const editing = all.filter((f) => f.key !== 'caption' || item.content_kind !== 'roteiro' || item.caption || draft?.caption);

  return (
    <>
      {!editorOnly && shown.map((f) => {
        const text = item[f.key];
        return (
          <section key={f.key} className="ipw-angle-block brq-text-block">
            <div className="brq-text-head">
              <span><f.icon size={12} /> {f.label}</span>
              {text && f.key === 'caption' && isLinkedinKind(item.content_kind) && <CopyTextButton text={text} />}
              {!blocked && (
                <button type="button" className="brq-edit-start" onClick={() => onStart(f.key)}
                  aria-label={`${text ? 'Editar' : 'Adicionar'} ${f.label.toLowerCase()}`}>
                  <PenLine size={13} /> {text ? 'Editar' : `Adicionar ${f.label.toLowerCase()}`}
                </button>
              )}
            </div>
            {text ? <p className="brq-pre">{text}</p> : <p className="brq-text-empty">{f.empty}</p>}
          </section>
        );
      })}
      {draft && (
        <TextEditor item={item} fields={editing.length ? editing : all} draft={draft} setDraft={setDraft}
          saving={saving} notice={notice} onCancel={onCancel} onSave={onSave} />
      )}
    </>
  );
}

function DecisionPanel({ item, currentUser, comment, setComment, busy, editing, onDecide, cover, notes = null, pinned = '', sheetPick = null }) {
  if (!canReview(currentUser)) {
    return <div className="brq-decision-note">Só {BOT_REVIEWERS.join(' ou ')} decidem. Você está como {currentUser || 'visitante'}.</div>;
  }
  if (!DECIDABLE_STATUSES.includes(item.status)) {
    return <div className="brq-decision-note">Este conteúdo está <strong>{statusLabel(item.status)}</strong> e não aceita mais decisão.</div>;
  }
  // Cheat sheet com várias opções de layout: aprovar pede a opção marcada.
  const pickText = sheetPickComment(item.attachments, sheetPick);
  const needsPick = item.content_kind === CHEAT_SHEET_KIND && sheetOptions(item.attachments).length > 1 && !pickText;
  const PICK_HINT = 'Marque a opção de layout para aprovar.';
  const block = (d) => decisionBlock(item, d, comment || pinned, currentUser, cover) || (d === 'approve' && needsPick ? PICK_HINT : null);
  const blocked = (d) => Boolean(busy) || editing || Boolean(block(d));
  const hint = (d) => block(d) || undefined;
  const icon = (d, Icon) => (busy === d ? <Loader2 size={15} className="brq-spin" /> : <Icon size={15} />);
  const needsCover = coverOptions(item.attachments).length > 0 && !cover;
  return (
    <div className="brq-decision">
      <div className="brq-decision-label">
        <label htmlFor="brq-comment">Comentário para o bot</label>
        <small>{editing ? 'Salve ou cancele a edição do texto antes de decidir' : <>Decidindo como <strong>{currentUser}</strong> · versão {item.version}</>}</small>
        {needsCover && <p className="brq-cover-hint" data-testid="cover-hint"><ImageIcon size={13} /> {item.content_kind === LINKEDIN_FUNNEL_KIND ? 'Escolha a imagem para aprovar.' : isLinkedinKind(item.content_kind) ? 'Escolha o estilo para aprovar. Para o bot fazer o GIF num deles, escolha e peça o ajuste.' : 'Escolha a capa para aprovar.'}</p>}
        {needsPick && <p className="brq-cover-hint" data-testid="pick-hint"><ImageIcon size={13} /> {PICK_HINT}</p>}
        {pickText && <p className="brq-cover-hint is-ok" data-testid="pick-note"><Check size={13} /> Vai junto no comentário: “{pickText}”</p>}
      </div>
      <textarea id="brq-comment" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={5000}
        placeholder={notes ? 'Comentário para reprovar ou aprovar. Os ajustes vão na lista de ajustes da edição.' : 'O que o bot precisa mudar? Obrigatório para pedir ajuste ou reprovar.'} />
      {/* Ordem da direita para a esquerda por peso: aprovar é a ação principal. */}
      <div className="brq-decision-buttons">
        <button type="button" className="brq-btn is-reject" disabled={blocked('reject')} title={hint('reject')} onClick={() => onDecide('reject')}>
          {icon('reject', X)} Reprovar
        </button>
        {notes ? (
          // Vídeo em edição: o ajuste é a lista de cima, mandada de uma vez.
          <button type="button" className="brq-btn is-adjust" disabled={Boolean(busy) || editing || notes.count === 0}
            title={notes.count === 0 ? 'Adicione os ajustes na lista de cima' : undefined} onClick={notes.onSend}>
            {icon('adjust', Send)} {notes.count === 1 ? 'Mandar 1 ajuste' : `Mandar ${notes.count} ajustes`}
          </button>
        ) : (
          <button type="button" className="brq-btn is-adjust" disabled={blocked('adjust')} title={hint('adjust')} onClick={() => onDecide('adjust')}>
            {icon('adjust', PenLine)} Pedir ajuste
          </button>
        )}
        <button type="button" className="brq-btn is-approve" disabled={blocked('approve')} title={hint('approve')} onClick={() => onDecide('approve')}>
          {icon('approve', Check)} Aprovar
        </button>
      </div>
    </div>
  );
}

function Notice({ tone, children, onClose, onRetry, action }) {
  return (
    <div className={`brq-notice is-${tone}`} role={tone === 'ok' ? 'status' : 'alert'}>
      {tone === 'ok' ? <Check size={15} /> : <AlertTriangle size={15} />}
      <span>{children}</span>
      {onRetry && <button type="button" className="ipw-secondary-action" onClick={onRetry}><RefreshCw size={13} /> Tentar de novo</button>}
      {action && <button type="button" className="ipw-primary-action brq-notice-action" disabled={action.disabled} onClick={action.onClick}>{action.label}</button>}
      {onClose && <button type="button" className="brq-notice-close" onClick={onClose} aria-label="Fechar aviso"><X size={14} /></button>}
    </div>
  );
}

// Voltar para Gravação: o roteiro gravado (ou o vídeo editado dele) volta para a
// fila de Gravação para o Victor gravar de novo. Pede confirmação antes.
const LOCKED_VIDEO = ['Agendado', 'Published'];
function resetTarget(item, parent) {
  if (!item) return null;
  if (item.content_kind === 'roteiro' && item.journey === 'edicao') return item;
  if (item.journey === 'video' && parent?.content_kind === 'roteiro' && !LOCKED_VIDEO.includes(item.status)) return parent;
  return null;
}
function ResetRecording({ target, busy, onCancel, onConfirm }) {
  return (
    <Notice tone="warn" onClose={onCancel}
      action={{ label: busy ? 'Voltando…' : 'Sim, voltar para Gravação', disabled: busy, onClick: onConfirm }}>
      O {target.code} volta para a Gravação para gravar de novo. O vídeo gravado sai do Reels Editor, e o vídeo editado que já chegou fica guardado até o novo chegar.
    </Notice>
  );
}

// O vídeo que o Victor gravou, no topo do roteiro que está na Edição: é o que o
// Reels Editor está editando agora.
function RecordedVideo({ row }) {
  const rec = row.recording;
  return (
    <Block title="Vídeo gravado" icon={Clapperboard} label="Vídeo gravado">
      {rec.drive ? (
        <a className="ipw-inline-link" href={rec.url} target="_blank" rel="noreferrer noopener">Ver o vídeo no Drive <ExternalLink size={12} /></a>
      ) : rec.url ? (
        <video className="brq-recorded-video" src={rec.url} controls preload="metadata" />
      ) : (
        <p className="brq-notes-empty">O vídeo está guardado, mas o link não abriu. Recarregue a página.</p>
      )}
      {!row.delivered && (
        <p className="brq-recorded-note">O Reels Editor está editando este vídeo. O vídeo editado aparece neste mesmo card quando chegar, para vocês mandarem os ajustes.</p>
      )}
    </Block>
  );
}

// Material do Reels: o Instagram Magnet monta no Notion o que quem comenta
// recebe e devolve o link para o hub. Só com ele pronto o Social Media agenda.
// O bloco mostra em que etapa está, deixa pedir ajuste ao bot, editar o link e
// a palavra-chave, e guarda o histórico.
const MATERIAL_BOT = 'Instagram Magnet';
const MATERIAL_POLL_MS = 15_000;
const clock = (d) => d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
const PROGRESS_TEXT = { recebido: 'recebeu o pedido', em_producao: 'começou a montar', bloqueado: 'travou' };

const notReached = (e) => (e.notify_error ? `o bot não respondeu (${e.notify_error})` : 'o bot não respondeu');

function materialHistory(events, progress, scheduleProgress = []) {
  const rows = [
    ...events.map((e) => {
      if (e.kind === 'pedido') return { at: e.created_at, who: e.actor, text: 'pediu o material', extra: e.notified === false ? notReached(e) : null };
      if (e.kind === 'ajuste') return { at: e.created_at, who: e.actor, text: 'pediu correção', quote: e.comment, extra: e.notified === false ? notReached(e) : null };
      if (e.kind === 'entregue') return { at: e.created_at, who: e.actor, text: 'entregou', keyword: e.keyword, url: e.notion_url };
      if (e.kind === 'agendar') {
        const slot = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})$/.exec(e.comment || '');
        const text = slot ? `marcou o Reels para ${formatDay(slot[1])} às ${slot[2]}` : e.comment === 'cancelado' ? 'cancelou o agendamento' : 'mandou o Social Media agendar';
        return { at: e.created_at, who: e.actor, text, extra: e.notified === false ? notReached(e) : null };
      }
      if (e.kind === 'automacao') return { at: e.created_at, who: e.actor, text: e.actor === 'Hub' ? 'ligou a DM no Gaio' : `montou a DM no Gaio (${AUTOMATION_STATUS[e.comment] || e.comment || 'sem status'})`, keyword: e.keyword, extra: e.notified === false ? notReached(e) : null };
      if (e.kind === 'dm_aprovada') return { at: e.created_at, who: e.actor, text: e.comment ? 'aprovou a DM com o texto editado' : 'aprovou a DM', quote: e.comment, extra: e.notified === false ? notReached(e) : null };
      if (e.kind === 'dm_ajuste') return { at: e.created_at, who: e.actor, text: 'pediu mudança na DM', quote: e.comment, extra: e.notified === false ? notReached(e) : null };
      return { at: e.created_at, who: e.actor, text: 'editou o link e a palavra-chave', keyword: e.keyword, url: e.notion_url };
    }),
    ...progress.map((p) => ({ at: p.created_at, who: MATERIAL_BOT, text: PROGRESS_TEXT[p.status] || p.status, quote: p.message })),
    ...scheduleProgress.map((p) => ({ at: p.created_at, who: SCHEDULING_BOT, text: PROGRESS_TEXT[p.status] || p.status, quote: p.message })),
  ];
  rows.sort((a, b) => new Date(b.at) - new Date(a.at));
  // Cliques repetidos da mesma pessoa no mesmo botão (até 10 min) viram uma linha só.
  const out = [];
  for (const r of rows) {
    const prev = out.at(-1);
    if (prev && prev.who === r.who && prev.text === r.text && !prev.quote && !r.quote && !prev.keyword && !r.keyword
      && new Date(prev.firstAt) - new Date(r.at) <= REPEAT_MS) {
      prev.times += 1;
      prev.firstAt = r.at;
      prev.extra = prev.extra || r.extra;
      continue;
    }
    out.push({ ...r, times: 1, firstAt: r.at });
  }
  return out;
}
const REPEAT_MS = 10 * 60_000;

const STATUS_PILL = {
  idle: 'Não pedido', busy: 'Andando', warn: 'Sem resposta', blocked: 'Travado', done: 'Entregue', action: 'Sua vez',
};
const SCHEDULING_BOT = 'Social Media';
const AUTOMATION_STATUS = { rascunho: 'rascunho, desligada', ligado: 'ligada', desligado: 'desligada' };
// Variáveis de nome que o Social Media pode usar na DM; a prévia troca por um nome de exemplo.
const NAME_VARS = /\{\{\s*(?:first_name|nome|name|primeiro_nome|contact\.first_name)\s*\}\}|\{(?:nome|first_name|contact\.first_name)\}/gi;
const withExampleName = (text) => text.split(NAME_VARS).flatMap((part, i) => (i === 0 ? [part] : [<mark key={i} className="brq-dm-var">Maria</mark>, part]));

// Prévia do Instagram: o comentário com a palavra, a resposta pública e a DM
// com o botão, no desenho do próprio Instagram (foto do Victor, bolha cinza).
function DmPreview({ rule }) {
  return (
    <div className="brq-dm-phone" aria-label="Prévia da DM no Instagram">
      <span className="brq-dm-cap">No post</span>
      <div className="brq-dm-comment">
        <span className="brq-dm-avatar" aria-hidden="true"><User size={15} /></span>
        <div>
          <p><strong>maria.silva</strong> {rule.keyword}</p>
          <small>agora · Responder</small>
        </div>
      </div>
      {rule.comment_reply && (
        <div className="brq-dm-comment is-reply">
          <img className="brq-dm-avatar" src={victorPhoto} alt="" />
          <div>
            <p><strong>victor.baggio.ai</strong> {withExampleName(rule.comment_reply)}</p>
            <small>agora · Responder</small>
          </div>
        </div>
      )}
      <span className="brq-dm-cap is-direct">No Direct</span>
      <div className="brq-dm-thread">
        <img className="brq-dm-avatar" src={victorPhoto} alt="" />
        <div className="brq-dm-bubble">
          <p>{withExampleName(rule.dm_text)}</p>
          <a href={rule.button_url} target="_blank" rel="noreferrer noopener" className="brq-dm-button">
            {rule.button_label || 'Abrir material'} <ExternalLink size={12} />
          </a>
        </div>
      </div>
    </div>
  );
}

// Dia e hora do Reels: quem revisa escolhe aqui; só então o Social Media age.
const SLOT_DEFAULT_TIME = '11:00';
// Horários de 30 em 30 min: uma lista curta é mais fácil que o relógio do navegador.
const SLOT_TIMES = Array.from({ length: 36 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
function PublishSlot({ item, currentUser, api, run, busy, delivered, needed }) {
  const scheduled = item.status === 'Agendado';
  // Agendado sem dia no hub (o bot agendou antes do campo existir): o dia vem do agendamento, em Brasília.
  const at = scheduled && item.scheduled_at ? new Date(item.scheduled_at) : null;
  const savedDate = item.publish_date || (at ? at.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' }) : '');
  const savedTime = item.publish_time || (at ? at.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }) : SLOT_DEFAULT_TIME);
  const [editing, setEditing] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [date, setDate] = useState(savedDate);
  const [time, setTime] = useState(savedTime.slice(0, 5));
  const times = SLOT_TIMES.includes(time) ? SLOT_TIMES : [...SLOT_TIMES, time].sort();
  const open = !savedDate || editing;
  const cancel = () => run(() => api.cancelPublishSlot({ id: item.id, reviewer: currentUser }),
    scheduled ? `Agendamento cancelado. O Social Media apaga o post do Zernio (avisado às ${clock(new Date())}).` : 'Dia apagado. O Reels fica aqui até você escolher outro.',
    'Agendamento cancelado no hub, mas o Social Media não respondeu agora. Use "Cobrar o Social Media".',
    () => { setCanceling(false); setDate(''); setTime(SLOT_DEFAULT_TIME); });
  const today = new Date().toLocaleDateString('en-CA');
  const save = () => run(() => api.setPublishSlot({ id: item.id, reviewer: currentUser, publish_date: date, publish_time: time }),
    scheduled ? `Dia trocado. O Social Media tira o agendamento antigo do Zernio e agenda no dia novo (avisado às ${clock(new Date())}).`
      : delivered ? `Dia salvo. Social Media avisado às ${clock(new Date())}.` : 'Dia salvo. O Social Media começa quando o material chegar.',
    'Dia salvo, mas o Social Media não respondeu agora. Use "Cobrar o Social Media".',
    () => setEditing(false));
  return (
    <fieldset className={`brq-mat-slot${needed ? ' is-now' : ''}`} aria-label="Dia e hora do Reels">
      <span className="brq-mat-panel-label"><CalendarDays size={13} /> Dia e hora do Reels</span>
      {open ? (
        <div className="brq-mat-slot-form">
          <label><span>Dia</span><input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Dia" /></label>
          <label><span>Hora</span>
            <select value={time} onChange={(e) => setTime(e.target.value)} aria-label="Hora">
              {times.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <button type="button" className="ipw-primary-action" disabled={busy || !date || !time} onClick={save}>
            {busy ? <Loader2 size={14} className="brq-spin" /> : <Check size={14} />} Agendar
          </button>
          {editing && <button type="button" className="ipw-secondary-action" disabled={busy} onClick={() => setEditing(false)}>Voltar</button>}
        </div>
      ) : (
        <div className="brq-mat-slot-saved">
          <strong>{scheduled ? 'Agendado para ' : ''}{airLabel({ publish_date: savedDate, publish_time: savedTime })}</strong>
          {!canceling && <button type="button" className="brq-mat-link-btn" onClick={() => setEditing(true)}>Trocar</button>}
          {!canceling && api.cancelPublishSlot && <button type="button" className="brq-mat-link-btn is-danger" onClick={() => setCanceling(true)}>Cancelar agendamento</button>}
        </div>
      )}
      {canceling && !open && (
        <div className="brq-mat-slot-confirm" role="alert">
          <span>{scheduled ? 'O Social Media apaga o post do Zernio e o Reels volta a esperar um dia.' : 'O dia escolhido é apagado e o Reels volta a esperar um dia.'}</span>
          <button type="button" className="ipw-secondary-action is-danger" disabled={busy} onClick={cancel}>
            {busy ? <Loader2 size={14} className="brq-spin" /> : null} Sim, cancelar
          </button>
          <button type="button" className="brq-mat-link-btn" disabled={busy} onClick={() => setCanceling(false)}>Não</button>
        </div>
      )}
      <small className="brq-mat-hint">O Social Media só age depois do dia escolhido. Se achar problema, o Reels fica aqui, travado, com o motivo; se não, vai para Agendado.</small>
    </fieldset>
  );
}

function DmSection({ item, rule, track, canAsk, api, run, busy }) {
  const [fix, setFix] = useState('');
  const [asking, setAsking] = useState(false);
  const [draft, setDraft] = useState(null);
  const m = item.material;
  if (!track.delivered || !rule) return null;
  // Editando: a prévia e os avisos seguem o texto que está sendo escrito.
  const shown = draft ? { ...rule, dm_text: draft.dm_text, comment_reply: draft.comment_reply.trim() || null } : rule;
  const warnings = [];
  const live = rule.status === 'ligado';
  const pilot = item.dm_autopilot || null;
  const hubOwns = Boolean(item.dm_hub) || Boolean(pilot?.enabled && !track.dmApproved && !live);
  if (shown.scope === 'qualquer_post') warnings.push(`A regra responde a palavra em qualquer post. Depois que o Reels sair, ${hubOwns ? 'o hub limita a regra a este post sozinho' : 'o Social Media precisa limitar a regra a este post'}.`);
  if (m?.notion_url && shown.button_url !== m.notion_url) warnings.push('O link do botão não é o mesmo link do material deste vídeo.');
  if (m?.keyword && shown.keyword !== m.keyword) warnings.push(`A palavra da regra (${shown.keyword}) não é a palavra do material (${m.keyword}).`);
  if (!new RegExp(NAME_VARS.source, 'i').test(shown.dm_text)) warnings.push('A DM não chama a pessoa pelo nome. Use {{first_name}} onde vai o nome.');
  const canApprove = canAsk && api.approveDm && !track.dmApproved;
  const approve = () => run(() => api.approveDm({ id: item.id, reviewer: item.__reviewer }),
    (res) => `DM aprovada às ${clock(new Date())}.${res?.hub_liga_regra ? ' O hub está ligando no Gaio.' : ''}`,
    'O Social Media não respondeu agora. A aprovação ficou no histórico; mande de novo daqui a pouco.');
  const saveDraft = () => run(() => api.approveDm({ id: item.id, reviewer: item.__reviewer, dm_text: draft.dm_text.trim(), comment_reply: draft.comment_reply.trim() || null }),
    (res) => `Texto salvo às ${clock(new Date())}. O ${res?.hub_liga_regra ? 'hub' : 'Social Media'} troca no Gaio e ${live ? 'mantém ligada' : 'liga'}.`,
    'O Social Media não respondeu agora. O texto ficou no histórico; mande de novo daqui a pouco.',
    () => setDraft(null));
  const askFix = () => run(() => api.adjustDm({ id: item.id, reviewer: item.__reviewer, comment: fix.trim() }),
    `Pedido mandado às ${clock(new Date())}. Quando o Social Media mudar, a prévia nova aparece aqui.`,
    'O Social Media não respondeu agora. O pedido ficou no histórico; mande de novo daqui a pouco.',
    () => { setFix(''); setAsking(false); });
  const switchPilot = () => run(() => api.setDmAutopilot({ enabled: !pilot.enabled, reviewer: item.__reviewer }),
    (res) => (res?.dm_autopilot?.enabled
      ? 'Ligado: nas próximas aprovações, o hub liga a regra no Gaio sozinho.'
      : `Desligado: quem liga a regra volta a ser o Social Media.${res?.returned?.length ? ` Devolvido a ele: ${res.returned.join(', ')}.` : ''}`),
    'Desligado, mas o Social Media não respondeu. Avise ele para ligar as DMs já aprovadas.');

  return (
    <section className="brq-dm" aria-label="Resposta automática no Gaio">
      <div className="brq-dm-head">
        <span className="brq-mat-panel-label">Resposta automática no Gaio</span>
        <span className={`brq-mat-pill is-${track.dmProblem ? 'blocked' : live ? 'done' : track.dmApproved ? 'busy' : 'action'}`}>
          {track.dmProblem ? 'Com problema' : live && track.hubPending ? 'Ligada, trocando o texto' : live ? 'Ligada' : rule.status === 'desligado' ? 'Desligada' : track.dmApproved ? 'Aprovada, ligando' : 'Rascunho'}
        </span>
      </div>
      <div className="brq-dm-body">
        <DmPreview rule={shown} />
        <div className="brq-dm-side">
          {draft ? (
            <div className="brq-mat-form">
              <label>
                <span>Texto da DM</span>
                <textarea rows={6} maxLength={1000} value={draft.dm_text} aria-label="Texto da DM"
                  onChange={(e) => setDraft({ ...draft, dm_text: e.target.value })} />
              </label>
              <small className="brq-mat-hint">Escreva {'{{first_name}}'} onde vai o nome da pessoa.</small>
              <label>
                <span>Resposta no comentário</span>
                <input type="text" maxLength={500} value={draft.comment_reply} aria-label="Resposta no comentário"
                  onChange={(e) => setDraft({ ...draft, comment_reply: e.target.value })} placeholder="Ex.: Te mandei no Direct!" />
              </label>
            </div>
          ) : (
            <dl className="brq-dm-facts">
              <div><dt>Palavra</dt><dd>{rule.keyword}</dd></div>
              <div><dt>Responde em</dt><dd>{rule.scope === 'post' ? 'Só neste post' : 'Qualquer post'}</dd></div>
              <div><dt>Botão leva para</dt><dd><a href={rule.button_url} target="_blank" rel="noreferrer noopener">{hostOf(rule.button_url)}</a></dd></div>
              <div><dt>Montada por</dt><dd>{rule.reported_by} · {formatDateTime(rule.updated_at)}</dd></div>
            </dl>
          )}
          {warnings.length > 0 && (
            <ul className="brq-dm-warnings" aria-label="Pontos de atenção da DM">
              {warnings.map((w) => <li key={w}><AlertTriangle size={13} /> {w}</li>)}
            </ul>
          )}
          {draft ? (
            <div className="brq-mat-actions">
              <button type="button" className="ipw-primary-action brq-material-ask" disabled={busy || !draft.dm_text.trim()} onClick={saveDraft}>
                {busy ? <Loader2 size={14} className="brq-spin" /> : <Check size={14} />} {live ? 'Salvar no Gaio' : 'Salvar e ligar no Gaio'}
              </button>
              <button type="button" className="ipw-secondary-action" disabled={busy} onClick={() => setDraft(null)}>Cancelar</button>
            </div>
          ) : canApprove && (
            <div className="brq-mat-actions">
              {!live && (
                <button type="button" className="ipw-primary-action brq-material-ask" disabled={busy} onClick={approve} aria-label="Aprovar a DM e ligar no Gaio">
                  {busy ? <Loader2 size={14} className="brq-spin" /> : <Check size={14} />} Aprovar e ligar no Gaio
                </button>
              )}
              <button type="button" className="ipw-secondary-action" disabled={busy}
                onClick={() => setDraft({ dm_text: rule.dm_text || '', comment_reply: rule.comment_reply || '' })}>
                <PenLine size={14} /> Editar o texto
              </button>
              {api.adjustDm && !asking && (
                <button type="button" className="brq-mat-link-btn" onClick={() => setAsking(true)} aria-label="Pedir mudança ao Social Media">
                  Pedir mudança ao bot
                </button>
              )}
            </div>
          )}
          {!draft && canAsk && api.adjustDm && (asking ? (
            <>
              <label className="brq-mat-fix">
                <span className="brq-mat-panel-label">O que o Social Media deve mudar?</span>
                <textarea rows={3} maxLength={1000} value={fix} onChange={(e) => setFix(e.target.value)} aria-label="O que mudar na DM?"
                  placeholder="Ex.: fala que o prompt já está pronto pra colar" />
              </label>
              <div className="brq-mat-actions">
                <button type="button" className="ipw-secondary-action" disabled={busy || !fix.trim()} onClick={askFix}>
                  <Send size={14} /> Mandar o pedido ao Social Media
                </button>
                <button type="button" className="ipw-secondary-action" disabled={busy} onClick={() => setAsking(false)}>Cancelar</button>
              </div>
            </>
          ) : !canApprove && (
            <button type="button" className="brq-mat-link-btn" onClick={() => setAsking(true)} aria-label="Pedir mudança ao Social Media">
              Pedir mudança ao bot
            </button>
          ))}
          {pilot && (
            <p className="brq-mat-hint brq-dm-pilot">
              {pilot.enabled ? 'Depois de aprovada, o hub liga a regra no Gaio sozinho.' : 'Depois de aprovada, o Social Media liga a regra no Gaio.'}
              {canAsk && api.setDmAutopilot && (
                <button type="button" className="brq-mat-link-btn" disabled={busy} onClick={switchPilot}>
                  {pilot.enabled ? 'Desligar em todos os vídeos' : 'Deixar o hub ligar sozinho'}
                </button>
              )}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
// Nome da página a partir do link público (…/Claude-Wrapped-a-sua-retrospectiva-431f…).
export const notionTitle = (url) => {
  try {
    const slug = decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).at(-1) || '');
    const name = slug.replace(/-?[0-9a-f]{32}$/i, '').replace(/-/g, ' ').trim();
    return name || null;
  } catch { return null; }
};
function NotionLogo() {
  return (
    <svg viewBox="0 0 32 32" width="26" height="26" aria-hidden="true">
      <rect x="3" y="2.5" width="25" height="27" rx="4.5" fill="#fff" stroke="#111" strokeWidth="2.2" />
      <path d="M10.5 9.5h2.6l6.6 9.6V9.5h2.3v13h-2.5l-6.7-9.7v9.7h-2.3z" fill="#111" />
    </svg>
  );
}
const hostOf = (url) => { try { return new URL(url).host.replace(/^www\./, ''); } catch { return url; } };

// Última olhada antes de postar: o que já está pronto e o que falta, sem ordem fixa.
function checklistRows(item, track, rule) {
  const step = (key) => track.steps.find((st) => st.key === key);
  const prep = step('preparando');
  const material = track.delivered ? 'done' : prep.state === 'blocked' ? 'blocked' : track.preparing ? 'now' : 'todo';
  const slot = airLabel(item.status === 'Agendado' ? item : { publish_date: item.publish_date, publish_time: item.publish_time || SLOT_DEFAULT_TIME });
  const dm = step('dm').state;
  const sched = step('agendado').state;
  const blockedWhy = track.headline.tone === 'blocked' ? track.headline.text.replace(/^Social Media travou: /, '') : null;
  return [
    { key: 'material', label: 'Material no Notion', state: material,
      detail: { done: `Entregue ${formatDateTime(item.material?.delivered_at)}`, now: 'O Instagram Magnet está montando', blocked: 'O Instagram Magnet travou', todo: 'Ainda não pedido' }[material] },
    { key: 'dia', label: 'Dia e hora', state: slot ? 'done' : track.needsSlot ? 'now' : 'todo',
      detail: slot || (track.needsSlot ? 'Você escolhe acima' : 'Depois do material') },
    { key: 'dm', label: 'DM no Gaio', state: dm === 'todo' && rule?.status === 'ligado' ? 'done' : dm,
      detail: track.dmProblem ? 'Com problema, veja acima' : rule?.status === 'ligado' && item.rule_check ? `Ligada · palavra ${rule.keyword} · conferida no Gaio ${formatDateTime(item.rule_check.checked_at)}` : rule?.status === 'ligado' ? `Ligada · palavra ${rule.keyword}` : rule && !track.dmApproved ? 'Confira e aprove abaixo' : rule ? `O ${track.hubPending ? 'hub' : 'Social Media'} está ligando` : dm === 'todo' ? 'Depois do dia escolhido' : 'O Social Media está montando' },
    { key: 'agendado', label: 'Agendado no Zernio', state: sched,
      detail: sched === 'done' ? `Vai ao ar ${slot || ''}`.trim() : sched === 'blocked' ? blockedWhy : sched === 'now' ? 'O Social Media está agendando' : rule?.status === 'ligado' ? 'Depois do dia escolhido' : 'Depois do dia e da DM' },
  ];
}

function MaterialBlock({ item, currentUser, api, onChanged }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [editing, setEditing] = useState(false);
  const [comment, setComment] = useState('');
  const [url, setUrl] = useState('');
  const [keyword, setKeyword] = useState('');
  const m = item.material;
  const events = item.material_events || [];
  const progress = item.material_progress || [];
  const scheduleProgress = item.schedule_progress || [];
  const rule = item.automation || null;
  const track = materialTrack({ status: item.status, scheduled_at: item.scheduled_at, publishDate: item.publish_date, material: m, events, progress, automation: rule, ruleCheck: item.rule_check || null, hubDm: item.dm_hub || null, scheduleProgress });
  const history = materialHistory(events, progress, scheduleProgress);
  const canAsk = canReview(currentUser);
  const scheduled = track.steps.find((st) => st.key === 'agendado').state === 'done';
  const { waitingSocial } = track;
  const next = track.headline;
  const allSet = scheduled && !track.dmProblem;
  const pill = allSet ? 'Agendado' : STATUS_PILL[next.tone];

  // Chegou a entrega: o aviso do pedido já não vale.
  const deliveredAt = track.delivered ? m.delivered_at : null;
  useEffect(() => { if (deliveredAt) setNote((n) => (n?.tone === 'error' ? null : n)); }, [deliveredAt]);
  // Enquanto o bot prepara, a tela confere sozinha a cada 15 s se já chegou.
  useEffect(() => {
    if (!(track.preparing || waitingSocial || track.hubPending) || !onChanged) return undefined;
    const timer = setInterval(() => { onChanged(); }, MATERIAL_POLL_MS);
    return () => clearInterval(timer);
  }, [track.preparing, waitingSocial, track.hubPending, onChanged]);

  const run = async (call, ok, fail, after) => {
    setBusy(true);
    try {
      const res = await call();
      // Com o hub ligando a regra, a DM aprovada não depende do aviso ao bot.
      setNote(res?.notified === false && !res.hub_liga_regra
        ? { tone: 'error', text: res.notify_error ? `${fail} Motivo: ${res.notify_error}` : fail }
        : { tone: 'ok', text: typeof ok === 'function' ? ok(res) : ok });
      after?.();
      await onChanged?.();
    } catch (err) {
      setNote({ tone: 'error', text: err?.message || 'Não consegui salvar agora.' });
    } finally {
      setBusy(false);
    }
  };
  const ask = () => run(() => api.requestMaterial({ id: item.id, reviewer: currentUser }),
    `Mandado às ${clock(new Date())}. Ele monta no Notion e devolve o link para cá; aí o Social Media é avisado para agendar.`,
    `O ${MATERIAL_BOT} não respondeu agora. Confira a rotina dele no OpenBot e mande de novo.`);
  const nudgeSocial = () => run(() => api.requestSchedule({ id: item.id, reviewer: currentUser }),
    `Social Media avisado às ${clock(new Date())}. Quando ele responder, aparece aqui.`,
    'O Social Media não respondeu agora. Confira a rotina dele no OpenBot e cobre de novo.');
  const sendFix = () => run(() => api.adjustMaterial({ id: item.id, reviewer: currentUser, comment: comment.trim() }),
    `Correção mandada às ${clock(new Date())}. Quando ele entregar de novo, o link novo aparece aqui.`,
    `O ${MATERIAL_BOT} não respondeu agora. A correção ficou no histórico; mande de novo daqui a pouco.`,
    () => setComment(''));
  const saveEdit = () => run(() => api.editMaterial({ id: item.id, reviewer: currentUser, notion_url: url.trim(), keyword: keyword.trim() || null }),
    'Material salvo. O Social Media foi avisado com o link novo.',
    'Material salvo, mas o Social Media não respondeu agora.',
    () => setEditing(false));
  const openEdit = () => { setUrl(m?.notion_url || ''); setKeyword(m?.keyword || ''); setEditing(true); setNote(null); };

  // O único botão do topo é o que destrava o passo de agora.
  const spin = (avatar) => (busy ? <Loader2 size={14} className="brq-spin" /> : avatar);
  let action = null;
  if (canAsk && !track.delivered && !track.preparing && api.requestMaterial) {
    action = (
      <button type="button" className="ipw-primary-action brq-material-ask" disabled={busy} onClick={ask} aria-label={`Mandar o ${MATERIAL_BOT} fazer o material`}>
        {spin(<BotAvatar name={MATERIAL_BOT} size={20} />)} {busy ? 'Mandando…' : `Mandar o ${MATERIAL_BOT} fazer o material`}
      </button>
    );
  } else if (canAsk && track.preparing && api.requestMaterial) {
    action = (
      <button type="button" className="ipw-secondary-action" disabled={busy} onClick={ask}>
        {spin(<RefreshCw size={14} />)} Mandar de novo
      </button>
    );
  } else if (canAsk && next.nudge && api.requestSchedule) {
    action = (
      <button type="button" className="ipw-primary-action brq-material-ask" disabled={busy} onClick={nudgeSocial} aria-label="Cobrar o Social Media">
        {spin(<BotAvatar name={SCHEDULING_BOT} size={20} />)} {next.tone === 'blocked' ? 'Resolvido, mandar de novo' : 'Cobrar o Social Media'}
      </button>
    );
  }
  const whoLabel = next.who === 'Victor' ? 'Sua vez' : next.who ? `Com o ${next.who}` : 'Pronto';

  return (
    <section className="brq-mat-card" aria-label="Material do Reels">
      <header className="brq-mat-header">
        <div className="brq-mat-title">
          <span className="brq-mat-eyebrow">Material do Reels</span>
          <small>Quem comenta a palavra no Reels recebe a página do Notion por DM, pelo Gaio.</small>
        </div>
        <span className={`brq-mat-pill is-${allSet ? 'done' : next.tone}`}>{pill}</span>
      </header>

      <section className={`brq-mat-next is-${allSet ? 'done' : next.tone}`} aria-label="Próximo passo">
        <span className="brq-mat-next-who-avatar">
          {next.who === 'Victor' ? <span className="brq-mat-you"><Hand size={18} /></span>
            : next.who ? <BotAvatar name={next.who} size={40} />
              : <span className="brq-mat-you is-done"><Check size={18} /></span>}
        </span>
        <div className="brq-mat-next-text">
          <span className="brq-mat-next-who">{whoLabel}</span>
          <strong>{next.text}</strong>
          {next.detail && <small>{next.who}: <q>{next.detail}</q></small>}
          {track.preparing && !next.tone.match(/warn|blocked/) && <small>A tela atualiza sozinha.</small>}
        </div>
        {action && <div className="brq-mat-next-action">{action}</div>}
        {note && <p className={`brq-material-note is-${note.tone}`} role={note.tone === 'ok' ? 'status' : 'alert'}>{note.text}</p>}
      </section>

      {canAsk && api.setPublishSlot && ['Aprovado', 'Agendado'].includes(item.status) && (
        <PublishSlot item={item} currentUser={currentUser} api={api} run={run} busy={busy} delivered={track.delivered} needed={track.needsSlot} />
      )}

      <ul className="brq-mat-check" aria-label="Antes de postar">
        {checklistRows(item, track, rule).map((row) => (
          <li key={row.key} data-state={row.state} aria-current={row.state === 'now' || row.state === 'blocked' ? 'step' : undefined}>
            <span className="brq-mat-dot" aria-hidden="true">
              {row.state === 'done' ? <Check size={13} /> : row.state === 'blocked' ? <AlertTriangle size={13} /> : null}
            </span>
            <strong>{row.label}</strong>
            <small>{row.detail}</small>
          </li>
        ))}
      </ul>

      {m && (
        <div className="brq-mat-row">
          <a className="brq-mat-notion" href={m.notion_url} target="_blank" rel="noreferrer noopener" aria-label="Abrir o material no Notion">
            <span className="brq-mat-notion-icon"><NotionLogo /></span>
            <span className="brq-mat-notion-text">
              <span className="brq-mat-notion-eyebrow">Material no Notion</span>
              <strong>{notionTitle(m.notion_url) || 'Abrir o material'}</strong>
              <small>{hostOf(m.notion_url)}</small>
            </span>
            <span className="brq-mat-notion-open">Abrir <ExternalLink size={14} /></span>
          </a>
          <div className="brq-mat-keyword">
            <span>Palavra no comentário</span>
            <strong>{m.keyword || 'sem palavra-chave'}</strong>
          </div>
        </div>
      )}

      <DmSection item={{ ...item, __reviewer: currentUser }} rule={rule} track={track} canAsk={canAsk} api={api} run={run} busy={busy} />

      {canAsk && (api.adjustMaterial || api.editMaterial) && (
        <details className="brq-mat-fold brq-mat-change">
          <summary><PenLine size={13} /> Mudar o material</summary>
          <div className="brq-mat-change-body">
            {m && api.adjustMaterial && (
              <>
                <label className="brq-mat-fix">
                  <span className="brq-mat-panel-label">Peça a correção ao {MATERIAL_BOT}</span>
                  <textarea rows={3} maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)}
                    aria-label="O que corrigir no material?"
                    placeholder="Ex.: troca o prompt por um mais curto e coloca o link do repositório no topo" />
                </label>
                <div className="brq-mat-actions">
                  <button type="button" className="ipw-primary-action brq-material-ask" disabled={busy || !comment.trim()} onClick={sendFix}
                    aria-label="Pedir correção ao bot">
                    {spin(<BotAvatar name={MATERIAL_BOT} size={20} />)} Pedir correção ao bot
                  </button>
                </div>
                <small className="brq-mat-hint">Ele ajusta a mesma página e entrega de novo. O texto você também pode mudar direto no Notion.</small>
              </>
            )}
            {api.editMaterial && !editing && (
              <button type="button" className="brq-mat-link-btn" onClick={openEdit} aria-label="Editar link ou palavra-chave">
                <PenLine size={13} /> {m ? 'Editar link ou palavra-chave' : 'Já tenho o link'}
              </button>
            )}
            {editing && (
              <div className="brq-mat-form">
                <label>
                  <span>Link do Notion</span>
                  <input type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.notion.so/…" />
                </label>
                <label>
                  <span>Palavra-chave</span>
                  <input type="text" maxLength={60} value={keyword} onChange={(e) => setKeyword(e.target.value)} placeholder="Ex.: RETROSPECTIVA" />
                </label>
                <div className="brq-mat-actions">
                  <button type="button" className="ipw-primary-action" disabled={busy || !/^https:\/\/\S+$/.test(url.trim())} onClick={saveEdit}
                    aria-label="Salvar material">
                    {spin(<Save size={14} />)} Salvar
                  </button>
                  <button type="button" className="ipw-secondary-action" disabled={busy} onClick={() => setEditing(false)}>Cancelar</button>
                </div>
              </div>
            )}
          </div>
        </details>
      )}

      {history.length > 0 && (
        <details className="brq-mat-fold brq-mat-history">
          <summary><History size={13} /> Histórico do material</summary>
          <ol aria-label="Histórico do material">
            {history.map((h, i) => (
              <li key={`${h.at}-${i}`}>
                <time>{formatDateTime(h.at)}</time>
                <span>
                  <strong>{h.who}</strong> {h.text}
                  {h.quote && <>: <q>{h.quote}</q></>}
                  {h.keyword && <> · <em>{h.keyword}</em></>}
                  {h.times > 1 && <> · {h.times} vezes</>}
                  {h.extra && <> · {h.extra}</>}
                </span>
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

// Voltar para Edição: o vídeo aprovado volta para a revisão para receber ajustes.
function ReopenEdit({ item, busy, onCancel, onConfirm }) {
  return (
    <Notice tone="warn" onClose={onCancel}
      action={{ label: busy ? 'Voltando…' : 'Sim, voltar para Edição', disabled: busy, onClick: onConfirm }}>
      O {item.code} sai de Aprovado e volta para a Edição, para vocês mandarem mais ajustes. O Social Media é avisado para não agendar.
    </Notice>
  );
}

const CONFLICT_TEXT = (version) =>
  `O bot mandou uma versão nova enquanto você olhava. Recarreguei a versão ${version}: confira antes de decidir. Seu comentário continua aqui.`;

function BotReviewDetail({ id, api, currentUser, onDecided, onChanged, onOpenItem, onToast }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(null);
  const [cover, setCover] = useState(null);
  // Cheat sheet com várias opções de layout: a marcada vai no comentário da decisão.
  const [sheetPick, setSheetPick] = useState(null);
  const [shownVersion, setShownVersion] = useState(null);
  const [pins, setPins] = useState([]);
  const [pinning, setPinning] = useState(false);
  // Post com GIF e opções de estilo: abre no GIF; clicar numa opção mostra a opção.
  const [viewStyle, setViewStyle] = useState(false);
  useEffect(() => { setViewStyle(false); setSheetPick(null); }, [id]);
  useEffect(() => { setPins([]); setPinning(false); }, [id, cover, viewStyle]);
  const [comparing, setComparing] = useState(false);
  useEffect(() => { setShownVersion(null); setComparing(false); }, [id]);
  const [requesting, setRequesting] = useState(null);
  const [requestNotice, setRequestNotice] = useState(null);
  const [upload, setUpload] = useState(null);
  const uploadAbort = useRef(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [resetAsking, setResetAsking] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [reopenAsking, setReopenAsking] = useState(false);
  const [reopening, setReopening] = useState(false);
  const [resetNotice, setResetNotice] = useState(null);
  useEffect(() => { setResetAsking(false); setResetNotice(null); }, [id]);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.get(id);
      if (ticket === latest.current) {
        setData(result);
        setCover(chosenCover(result?.item));
      }
      return result;
    } catch (err) {
      if (ticket === latest.current) setError(err?.message || String(err));
      return null;
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [api, id]);

  useEffect(() => {
    setData(null);
    setNotice(null);
    setComment('');
    load();
  }, [load]);

  const [maker, setMaker] = useState(MEDIA_MAKERS[0].key);
  const decide = async (decision, over = {}) => {
    if (!data?.item || busy) return;
    setBusy(decision);
    setNotice(null);
    try {
      const options = coverOptions(data.item.attachments);
      const chosen = 'cover' in over ? over.cover : cover;
      const picked = sheetPickComment(data.item.attachments, sheetPick) || youtubePickComment(data.item, chosen);
      const res = await api.review(reviewPayload(data.item, decision, over.comment ?? joinComment(picked, comment, pinnedText), currentUser, options.length ? chosen : null));
      setComment('');
      setPins([]);
      setPinning(false);
      onDecided(decision, data.item, res?.notified);
      await load();
    } catch (err) {
      if (err?.code === 'version_conflict') {
        const fresh = await load();
        setNotice({ tone: 'warn', text: CONFLICT_TEXT(fresh?.item?.version ?? '?') });
        onChanged();
      } else if (err?.code === 'status_locked') {
        await load();
        setNotice({ tone: 'warn', text: `${err.message}. Recarreguei o conteúdo.` });
        onChanged();
      } else {
        setNotice({ tone: 'error', text: err?.message || 'Não consegui gravar a decisão. Tente de novo.' });
      }
    } finally {
      setBusy(null);
    }
  };

  // Devolve true quando o pedido foi gravado (o bloco limpa a observação).
  const requestDerivative = async (kind, note) => {
    if (!data?.item || requesting) return false;
    setRequesting(kind);
    setRequestNotice(null);
    try {
      const res = await api.requestDerivative(derivativePayload(data.item, kind, note, currentUser));
      const r = res?.request || {};
      const label = kindLabel(kind);
      let text;
      if (res?.created === false) text = `${label} já tinha sido pedido em ${formatDateTime(r.created_at)}. Nada mudou.`;
      else if (res?.notified) text = `Pedido de ${label.toLowerCase()} enviado e o ${r.target_bot} foi avisado.`;
      else text = `Pedido de ${label.toLowerCase()} enviado. O ${r.target_bot} vai ver na próxima consulta.`;
      setRequestNotice({ tone: 'ok', text });
      await load();
      return true;
    } catch (err) {
      setRequestNotice({ tone: 'error', text: err?.message || 'Não consegui enviar o pedido. Tente de novo.' });
      return false;
    } finally {
      setRequesting(null);
    }
  };

  // Sair do roteiro no meio do envio cancela o upload.
  useEffect(() => () => uploadAbort.current?.abort(), [id]);

  // Gravação do Victor: link assinado, PUT direto no Storage com progresso,
  // depois o pedido com o path. Devolve true quando o pedido foi gravado.
  const sendRecording = async (file, note) => {
    if (!data?.item || requesting) return false;
    const problem = recordingProblem(file);
    if (problem) {
      setRequestNotice({ tone: 'error', text: problem });
      return false;
    }
    const controller = new AbortController();
    uploadAbort.current = controller;
    setRequesting(RECORDING_KIND);
    setRequestNotice(null);
    setUpload({ pct: 0 });
    try {
      const link = await api.recordingUpload({ item_id: data.item.id, mime: recordingMime(file), size: file.size, reviewer: currentUser });
      await api.upload(link, file, (pct) => setUpload((u) => (u ? { pct } : u)), controller.signal);
      const res = await api.requestRecording(recordingPayload(data.item, link.path, note, currentUser));
      const r = res?.request || {};
      let text;
      if (res?.created === false) text = `Este roteiro já tinha vídeo enviado em ${formatDateTime(r.created_at)}. Nada mudou.`;
      else if (res?.notified) text = `Vídeo enviado e o ${r.target_bot} foi avisado.`;
      else text = `Vídeo enviado. O ${r.target_bot} vai ver na próxima consulta.`;
      setRequestNotice({ tone: 'ok', text });
      setUpload(null);
      await load();
      onChanged();
      return true;
    } catch (err) {
      setRequestNotice({ tone: 'error', text: err?.message || 'Não consegui enviar o vídeo. Tente de novo.' });
      return false;
    } finally {
      uploadAbort.current = null;
      setUpload(null);
      setRequesting(null);
    }
  };

  const sendNotes = async () => {
    if (!data?.item || busy) return;
    setBusy('adjust');
    setNotice(null);
    try {
      const res = await api.sendEditNotes({ id: data.item.id, version: data.item.version, reviewer: currentUser });
      onDecided('adjust', { ...data.item, ...(res?.item || {}) }, res?.notified);
      await load();
    } catch (err) {
      setNotice({ tone: 'error', text: err?.message || 'Não consegui mandar os ajustes. Tente de novo.' });
      await load();
    } finally {
      setBusy(null);
    }
  };

  const resetRecording = async () => {
    const target = resetTarget(data?.item, data?.parent);
    if (!target || resetting) return;
    setResetting(true);
    try {
      const res = await api.resetRecording({ item_id: target.id, reviewer: currentUser });
      const editor = res?.notified ? ' O Reels Editor foi avisado para parar a edição.' : '';
      setResetAsking(false);
      setResetNotice({ tone: 'ok', text: `${target.code} voltou para a Gravação.${editor}` });
      onChanged();
      // Do vídeo, a volta abre o roteiro (outro detalhe): o aviso vai pela tela.
      if (target.id !== data.item.id) {
        onToast?.(`${target.code} voltou para a Gravação.${editor}`);
        onOpenItem(target.id);
      } else await load();
    } catch (err) {
      setResetNotice({ tone: 'error', text: err?.message || 'Não consegui voltar para a Gravação. Tente de novo.' });
    } finally {
      setResetting(false);
    }
  };

  const reopenEdit = async () => {
    if (!data?.item || reopening) return;
    setReopening(true);
    try {
      const res = await api.reopenEdit({ id: data.item.id, reviewer: currentUser });
      const social = res?.notified ? ' O Social Media foi avisado para não agendar.' : '';
      setReopenAsking(false);
      setResetNotice({ tone: 'ok', text: `${data.item.code} voltou para a Edição. Anote os ajustes e mande quando terminar.${social}` });
      onChanged();
      await load();
    } catch (err) {
      setResetNotice({ tone: 'error', text: err?.message || 'Não consegui voltar para a Edição. Tente de novo.' });
    } finally {
      setReopening(false);
    }
  };

  // Vídeo acima do limite do Storage: o link do arquivo no Drive vira o pedido.
  const sendRecordingLink = async (raw, note) => {
    if (!data?.item || requesting) return false;
    const url = driveFileLink(raw);
    if (!url) {
      setRequestNotice({ tone: 'error', text: 'Cole o link de um arquivo do Google Drive (Compartilhar → Copiar link), não de uma pasta.' });
      return false;
    }
    setRequesting(RECORDING_KIND);
    setRequestNotice(null);
    try {
      const res = await api.requestRecordingLink(recordingLinkPayload(data.item, url, note, currentUser));
      const r = res?.request || {};
      let text;
      if (res?.created === false) text = `Este roteiro já tinha vídeo enviado em ${formatDateTime(r.created_at)}. Nada mudou.`;
      else if (res?.notified) text = `Link enviado e o ${r.target_bot} foi avisado.`;
      else text = `Link enviado. O ${r.target_bot} vai ver na próxima consulta.`;
      setRequestNotice({ tone: 'ok', text });
      await load();
      onChanged();
      return true;
    } catch (err) {
      setRequestNotice({ tone: 'error', text: err?.message || 'Não consegui enviar o link. Tente de novo.' });
      return false;
    } finally {
      setRequesting(null);
    }
  };

  // Reenvia o aviso de um pedido aberto. Não recarrega: o pedido não muda.
  const notifyRequest = async (entry) => {
    if (!entry?.request || requesting) return;
    setRequesting(entry.target_kind);
    setRequestNotice(null);
    try {
      const res = await api.notifyRequest({ request_id: entry.request.id, reviewer: currentUser });
      setRequestNotice(res?.notified
        ? { tone: 'ok', text: 'Bot avisado.' }
        : { tone: 'warn', text: 'Não consegui avisar o bot agora; ele vai ver o pedido na próxima consulta.' });
    } catch (err) {
      setRequestNotice({ tone: 'error', text: err?.message || 'Não consegui avisar o bot. Tente de novo.' });
      if (err?.code === 'delivered') await load();
    } finally {
      setRequesting(null);
    }
  };

  const startEdit = (focus = 'script') => {
    setNotice(null);
    setDraft({ script: data?.item?.script ?? '', caption: data?.item?.caption ?? '', focus });
  };

  const cancelEdit = useCallback(() => { setDraft(null); setNotice(null); }, []);

  const saveText = async () => {
    if (!data?.item || saving || !draft) return;
    setSaving(true);
    setNotice(null);
    try {
      await api.edit(editPayload(data.item, draft, currentUser));
      setDraft(null);
      const fresh = await load();
      setNotice(suggestApproveAfterEdit(fresh?.item, currentUser)
        ? { tone: 'ok', approve: true, text: 'Texto salvo como versão nova. Vai gravar este? Aprove e ele vai para a aba Gravação, a sua lista do que gravar no dia ou na semana. Dá para editar depois.' }
        : { tone: 'ok', text: 'Texto salvo como versão nova.' });
      onChanged();
    } catch (err) {
      if (err?.code === 'version_conflict') {
        const fresh = await load();
        setNotice({ tone: 'warn', text: `O bot mandou a versão ${fresh?.item?.version ?? '?'} enquanto você editava. Seu texto continua aberto: compare com o novo e salve de novo.` });
        onChanged();
      } else if (err?.code === 'status_locked') {
        await load();
        setDraft(null);
        setNotice({ tone: 'warn', text: `${err.message}. Recarreguei o conteúdo.` });
        onChanged();
      } else {
        setNotice({ tone: 'error', text: err?.message || 'Não consegui salvar o texto. Tente de novo.' });
      }
    } finally {
      setSaving(false);
    }
  };

  // Fundo de funil: a variação escolhida vira a copy do post (mesma regra do editar).
  const chooseCaption = async (text, n) => {
    if (!data?.item || saving) return;
    setSaving(true);
    setNotice(null);
    try {
      await api.edit(editPayload(data.item, { script: data.item.script ?? '', caption: text }, currentUser));
      setDraft(null);
      await load();
      setNotice({ tone: 'ok', text: `Opção ${n} escolhida: agora é a copy do post (versão nova).` });
      onChanged();
    } catch (err) {
      if (err?.code === 'version_conflict') {
        const fresh = await load();
        setNotice({ tone: 'warn', text: `O bot mandou a versão ${fresh?.item?.version ?? '?'} agora. Confira as opções e escolha de novo.` });
        onChanged();
      } else {
        setNotice({ tone: 'error', text: err?.message || 'Não consegui trocar a copy. Tente de novo.' });
      }
    } finally {
      setSaving(false);
    }
  };

  const item = data?.item;
  const diff = useMemo(() => (data ? versionDiff(data.item, data.versions, data.reviews) : null), [data]);
  const revision = useMemo(() => (data ? revisionNotice(data.item, diff, data.reviews, data.timeline) : null), [data, diff]);
  const diffRef = useRef(null);
  // Sem mídia (roteiro, ou entrega que ainda não subiu o arquivo), a coluna de
  // prévia ficaria vazia e espremeria o texto: o conteúdo ocupa a largura toda.
  const hasMedia = Boolean(item?.attachments?.length);
  const scriptParent = data?.parent?.content_kind === 'roteiro' && data.parent.script ? data.parent : null;
  const resetFor = api.resetRecording && canReview(currentUser) ? resetTarget(item, data?.parent) : null;
  const reopenOn = Boolean(api.reopenEdit && canReview(currentUser) && item?.content_kind === RECORDING_KIND && item.status === 'Aprovado');
  const recordedRow = item?.content_kind === 'roteiro' ? data?.derivatives?.find((d) => d.target_kind === RECORDING_KIND && d.recording) : null;
  const editNotesOn = Boolean(item && item.content_kind === RECORDING_KIND && api.addEditNote && (item.status === 'Aguardando Victor' || data?.edit_notes?.length));
  const notesMode = editNotesOn && api.sendEditNotes ? { count: data?.edit_notes?.length || 0, onSend: () => sendNotes() } : null;
  const isLinkedin = isLinkedinKind(item?.content_kind);
  const isFunnel = item?.content_kind === LINKEDIN_FUNNEL_KIND;
  const isCheatSheet = item?.content_kind === CHEAT_SHEET_KIND;
  const isYoutube = item?.content_kind === YOUTUBE_KIND;
  // Agendar pelo hub no Zernio (sem bot) depois de aprovado.
  const scheduler = item && api.schedulePublication && publishableKind(item.content_kind) && !isPlaybookLabBot(item.origin_bot) && ['Aprovado', 'Agendado', 'Published'].includes(item.status)
    ? <PublishScheduler key={`${item.id}-${item.status}`} item={item} api={api} currentUser={currentUser} onChanged={() => { load(); onChanged(); }} />
    : api.scheduleVideo && schedulesVideo(item)
      ? <VideoSchedule key={`${item.id}-${item.status}-${item.scheduled_at}`} item={item} api={api} currentUser={currentUser} onChanged={() => { load(); onChanged(); }} />
      : null;
  // Já publiquei: postou por fora do hub, cola o link e vai para Publicado.
  const markPublished = canMarkPublished(item, api, currentUser)
    ? <MarkPublished key={`pub-${item.id}-${item.status}`} item={item} api={api} currentUser={currentUser} onChanged={() => { load(); onChanged(); }} />
    : null;
  // Página Mídia: o que foi pedido a outros bots para este post, e pedir dali.
  const mediaBlock = item && api.listMediaRequests && item.content_kind !== 'roteiro'
    ? <MediaRequests key={`media-${item.id}`} item={item} api={api} currentUser={currentUser} onChanged={() => { load(); onChanged(); }} />
    : null;
  const options = item ? coverOptions(item.attachments) : [];
  const styleNumber = options.findIndex((o) => o.path === cover) + 1;
  const hasGif = Boolean(item?.attachments?.some((a) => !isCoverOption(a)));
  const showsGif = hasGif && !(viewStyle && styleNumber);
  const pinnedText = pinsComment(pins, showsGif ? 'no GIF' : styleNumber ? `no estilo ${styleNumber}` : 'no estilo 1');
  const canDecide = Boolean(item) && canReview(currentUser) && DECIDABLE_STATUSES.includes(item.status);
  const media = !item ? [] : isLinkedin ? linkedinMedia(item.attachments, cover, viewStyle) : postMedia(item.attachments, cover, options[0]?.path);
  const waiting = useMemo(() => (data ? waitingNotice(data.item, data.reviews) : null), [data]);
  const byVersion = useMemo(() => (data ? versionMedia(data.item, data.versions) : []), [data]);
  const shownOld = byVersion.find((v) => !v.current && v.version === shownVersion) || null;
  // Fase Material: a tela fica só com o material, o vídeo e a legenda. Versões,
  // ajustes, linha do tempo e "voltar para edição" ficam recolhidos no fim.
  const materialPhase = Boolean(item && item.content_kind === RECORDING_KIND && 'material' in item && ['Aprovado', 'Agendado'].includes(item.status));
  const backButtons = (resetFor || reopenOn) && !resetAsking && !reopenAsking && (
    <div className="brq-reset-row">
      {reopenOn && (
        <button type="button" className="ipw-secondary-action brq-reset-btn" onClick={() => setReopenAsking(true)} disabled={reopening}>
          <Scissors size={13} /> Voltar para Edição
        </button>
      )}
      {resetFor && (
        <button type="button" className="ipw-secondary-action brq-reset-btn" onClick={() => setResetAsking(true)} disabled={resetting}>
          <RotateCcw size={13} /> Voltar para Gravação
        </button>
      )}
    </div>
  );
  const backForms = (
    <>
      {resetFor && resetAsking && (
        <ResetRecording target={resetFor} busy={resetting} onCancel={() => setResetAsking(false)} onConfirm={resetRecording} />
      )}
      {reopenOn && reopenAsking && <ReopenEdit item={item} busy={reopening} onCancel={() => setReopenAsking(false)} onConfirm={reopenEdit} />}
      {resetNotice && <Notice tone={resetNotice.tone} onClose={() => setResetNotice(null)}>{resetNotice.text}</Notice>}
    </>
  );

  const versionTabs = byVersion.length > 0 && (
    <div className="brq-version-tabs">
      <div role="group" aria-label="Versão da prévia">
        {byVersion.map((v) => {
          const on = v.current ? !shownOld : shownOld?.version === v.version;
          return (
            <button type="button" key={v.version} aria-pressed={on} className={on ? 'is-on' : ''}
              onClick={() => setShownVersion(v.current ? null : v.version)}>
              v{v.version}{v.current ? ' · atual' : ''}
            </button>
          );
        })}
      </div>
      {!isLinkedin && (
        <button type="button" className="ipw-secondary-action" onClick={() => setComparing(true)}>
          <GitCompare size={13} /> Lado a lado
        </button>
      )}
    </div>
  );
  const posts = useMemo(() => (isLinkedin && data ? versionPosts(data.item, data.versions) : []), [isLinkedin, data]);
  const shownCaption = shownOld ? (data?.versions?.find((v) => v.version === shownOld.version)?.snapshot?.caption ?? item?.caption) : item?.caption;

  return (
    <article className={`ipw-inspector brq-inspector${isLinkedin ? ' is-linkedin' : ''}`} aria-label="Detalhe do conteúdo">
      <header className="ipw-inspector-header">
        <div className="ipw-inspector-title">
          {item ? (
            <>
              <StatusText status={item.status} />
              <h2>{item.title}</h2>
              <Journey journey={item.journey} status={item.status} materialReady={Boolean(item.material)} />
              {phaseHint(item) && <p className="brq-phase-hint"><ArrowRightCircle size={13} aria-hidden="true" /> {phaseHint(item)}</p>}
              {isLinkedin ? (
                <div className="ipw-source-line">
                  <span>{item.code && <strong>{item.code}</strong>} · versão {item.version} · feito pelo {item.origin_bot}</span>
                  <span>chegou em {formatDateTime(item.created_at)}</span>
                </div>
              ) : (
              <div className="ipw-source-line">
                <span>{item.code && <strong>{item.code}</strong>} {kindLabel(item.content_kind)} · <strong>{item.origin_bot}</strong> · versão {item.version}</span>
                <span><CalendarDays size={12} /> {item.publish_date ? `para ${formatDay(item.publish_date)}` : 'sem data sugerida'}</span>
                <span>{item.platform || 'sem plataforma'} · chegou em {formatDateTime(item.created_at)}</span>
              </div>
              )}
            </>
          ) : <h2>{loading ? 'Carregando…' : 'Conteúdo'}</h2>}
        </div>
      </header>

      {item && <BlockedBanner progress={item.progress} />}
      {item && <WaitingNote notice={waiting} />}
      {!materialPhase && backButtons}
      {!materialPhase && backForms}
      {recordedRow && <div className="brq-recorded"><RecordedVideo row={recordedRow} /></div>}
      {materialPhase && (
        <div className="brq-mat-wrap"><MaterialBlock item={item} currentUser={currentUser} api={api} onChanged={load} /></div>
      )}
      {item && revision && !materialPhase && (
        <div className="brq-revision-note" data-testid="revision-note">
          <GitCompare size={15} aria-hidden="true" />
          <span>{revision}</span>
          <button type="button" className="ipw-secondary-action"
            onClick={() => diffRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>Ver o que mudou</button>
        </div>
      )}
      {notice && !draft && (
        <Notice tone={notice.tone}
          action={notice.approve && suggestApproveAfterEdit(item, currentUser) ? { label: 'Aprovar e mandar para Gravação', disabled: Boolean(busy), onClick: () => decide('approve') } : null}>
          {notice.text}
        </Notice>
      )}
      {error && <Notice tone="error" onRetry={load}>{error}</Notice>}
      {loading && !item && <div className="ipw-list-empty"><Loader2 size={20} className="brq-spin" /><strong>Carregando prévia…</strong></div>}

      {item && isFunnel && (
        <div className="lfp-grid is-funnel">
          <div className="lfp-col">
            <FunnelCopyOptions options={funnelOptions(item)} caption={item.caption} canChoose={!editBlock(item, currentUser) && !shownOld}
              saving={saving} onChoose={chooseCaption} onEdit={() => startEdit('caption')} />
            <div className={`fnl-pair${item.inspiration?.length ? '' : ' is-single'}`}>
              <div className="fnl-pair-post">
                {versionTabs}
                <LinkedinFeedPost key={shownOld ? shownOld.version : 'atual'} text={shownCaption} media={shownOld ? shownOld.attachments : media} mediaName="imagem"
                  pins={shownOld ? [] : pins}
                  onPin={!shownOld && pinning ? (point) => setPins((list) => [...list, { ...point, text: '' }]) : null} />
              </div>
              <FunnelReference items={item.inspiration} />
            </div>
            {!shownOld && <PinList pins={pins} onText={(i, text) => setPins((list) => list.map((p, n) => (n === i ? { ...p, text } : p)))} onRemove={(i) => setPins((list) => list.filter((_, n) => n !== i))} />}
            {!shownOld && canDecide && !hasMedia && (
              <section className="brq-cover is-style brq-ask-media" aria-label="Pedir imagem">
                <div className="brq-cover-title">
                  <strong><ImageIcon size={14} /> Imagem</strong>
                  <span className="is-pending">Este post foi só texto. Quer imagem ou GIF?</span>
                </div>
                <div className="brq-ask-makers" role="group" aria-label="Quem faz">
                  <span>Quem faz</span>
                  {MEDIA_MAKERS.map((m) => (
                    <button type="button" key={m.key} aria-pressed={maker === m.key} className={maker === m.key ? 'is-on' : undefined}
                      disabled={Boolean(busy)} onClick={() => setMaker(m.key)}>{m.label}</button>
                  ))}
                </div>
                <div className="brq-ask-media-actions">
                  <button type="button" className="lsa-pill" disabled={Boolean(busy)}
                    onClick={() => decide('adjust', { comment: joinComment(askImagesComment(maker), comment) })}>
                    <ImageIcon size={14} /> Pedir imagens
                  </button>
                  <button type="button" className="lsa-pill" disabled={Boolean(busy)}
                    onClick={() => decide('adjust', { comment: joinComment(askGifComment(maker), comment) })}>
                    <Sparkles size={14} /> Pedir GIF
                  </button>
                </div>
              </section>
            )}
            {!shownOld && options.length > 0 && (
              // GIF da imagem escolhida (Felipe, 18/12): o mesmo pedido do Transacional; o bot já sabe fazer.
              <CoverPicker options={options} selected={cover} onSelect={(path) => { setCover(path); setViewStyle(Boolean(path)); }} disabled={Boolean(busy)} what="imagem"
                tools={hasGif && !showsGif ? <button type="button" className="brq-cover-link" onClick={() => setViewStyle(false)}>Ver o GIF</button> : null}>
                {canDecide && (
                  <StyleActions styleNumber={styleNumber} busy={Boolean(busy)} pinning={pinning} canMakeGif={!showsGif} remakeGif={hasGif}
                    canPin={media.some((a) => a.kind === 'image')} canVary
                    onMakeGif={() => decide('adjust', { comment: joinComment(gifComment(styleNumber), comment, pinnedText) })}
                    onTogglePin={() => setPinning((v) => !v)}
                    onVary={() => decide('adjust', { cover: null, comment: joinComment('Quero outras opções de imagem.', comment) })} />
                )}
              </CoverPicker>
            )}
          </div>
          <div className="lfp-side">
            {scheduler}
            {markPublished}
            {mediaBlock}
            <FunnelChips meta={item.meta} />
            <FunnelResult item={item} currentUser={currentUser} api={api} onSaved={() => { load(); onChanged(); }} />
            <LinkedinTools item={item} media={media} canEdit={!editBlock(item, currentUser)} onEdit={() => startEdit('caption')} />
            {posts.length > 1 && (
              <button type="button" className="lft-btn lft-compare-btn" onClick={() => setComparing(true)}>
                <GitCompare size={14} /> Lado a lado: {posts.map((v) => `V${v.version}`).join(' e ')}
              </button>
            )}
            {comparing && posts.length > 1 && <LinkedinCompare posts={posts} onClose={() => setComparing(false)} />}
            <WhatChanged diff={diff} sectionRef={diffRef} />
            <Timeline events={data.timeline} item={item} />
            <TextBlocks item={item} currentUser={currentUser} draft={draft} setDraft={setDraft} saving={saving}
              notice={draft ? notice : null} onStart={startEdit} onCancel={cancelEdit} onSave={saveText} editorOnly />
          </div>
        </div>
      )}
      {item && isLinkedin && !isFunnel && (
        <div className="lfp-grid">
          <div className="lfp-col">
            {versionTabs}
            <LinkedinFeedPost key={shownOld ? shownOld.version : 'atual'} text={shownCaption} media={shownOld ? shownOld.attachments : media}
              pins={shownOld ? [] : pins} onPin={!shownOld && pinning ? (point) => setPins((list) => [...list, { ...point, text: '' }]) : null} />
            {!hasMedia && <Notice tone="warn">O bot ainda não enviou o GIF.</Notice>}
            {!shownOld && <PinList pins={pins} onText={(i, text) => setPins((list) => list.map((p, n) => (n === i ? { ...p, text } : p)))} onRemove={(i) => setPins((list) => list.filter((_, n) => n !== i))} />}
            {!shownOld && (() => {
              const actions = canDecide ? (
                <StyleActions styleNumber={styleNumber} busy={Boolean(busy)} pinning={pinning}
                  canMakeGif={options.length > 0 && !showsGif} remakeGif={hasGif} canPin={media.some((a) => a.kind === 'image')} canVary={options.length > 0}
                  onMakeGif={() => decide('adjust', { comment: joinComment(gifComment(styleNumber), comment, pinnedText) })}
                  onTogglePin={() => setPinning((v) => !v)}
                  onVary={() => decide('adjust', { cover: null, comment: joinComment(VARIATIONS_COMMENT, comment) })} />
              ) : null;
              if (options.length) {
                return (
                  <CoverPicker options={options} selected={cover} onSelect={(path) => { setCover(path); setViewStyle(Boolean(path)); }} disabled={Boolean(busy)} what="estilo"
                    tools={hasGif && !showsGif ? <button type="button" className="brq-cover-link" onClick={() => setViewStyle(false)}>Ver o GIF</button> : null}>
                    {actions}
                  </CoverPicker>
                );
              }
              return actions && <section className="brq-cover is-style is-bare" aria-label="Ajuste na imagem">{actions}</section>;
            })()}
          </div>
          <div className="lfp-side">
            {scheduler}
            {markPublished}
            {mediaBlock}
            <LinkedinTools item={item} media={media} canEdit={!editBlock(item, currentUser)} onEdit={() => startEdit('caption')} />
            {posts.length > 1 && (
              <button type="button" className="lft-btn lft-compare-btn" onClick={() => setComparing(true)}>
                <GitCompare size={14} /> Lado a lado: {posts.map((v) => `V${v.version}`).join(' e ')}
              </button>
            )}
            {comparing && posts.length > 1 && <LinkedinCompare posts={posts} onClose={() => setComparing(false)} />}
            <WhatChanged diff={diff} sectionRef={diffRef} />
            <Timeline events={data.timeline} item={item} />
            <TextBlocks item={item} currentUser={currentUser} draft={draft} setDraft={setDraft} saving={saving}
              notice={draft ? notice : null} onStart={startEdit} onCancel={cancelEdit} onSave={saveText} editorOnly />
          </div>
        </div>
      )}
      {item && isCheatSheet && (
        <div className="lfp-grid is-cheat">
          <div className="lfp-col">
            {versionTabs}
            <OnePagerPreview key={shownOld ? shownOld.version : 'atual'} attachments={shownOld ? shownOld.attachments : item.attachments} code={item.code}
              picked={shownOld ? null : sheetPick} onPick={!shownOld && canDecide ? setSheetPick : null} />
          </div>
          <div className="lfp-side">
            <WhatChanged diff={diff} sectionRef={diffRef} />
            <TextBlocks item={item} currentUser={currentUser} draft={draft} setDraft={setDraft} saving={saving}
              notice={draft ? notice : null} onStart={startEdit} onCancel={cancelEdit} onSave={saveText} />
            <ReferenceVideos items={item.inspiration} />
            <LinkList title="Fontes" items={item.source_links} render={(l, i) => {
              const href = safeHref(l?.url);
              return <li key={i}>{href ? <a className="ipw-inline-link" href={href} target="_blank" rel="noreferrer noopener">{l.label || hostLabel(href)} <ExternalLink size={12} /></a> : <span>{l?.label || 'link inválido'}</span>}<small>{href && hostLabel(href)}</small></li>;
            }} />
            <Timeline events={data.timeline} item={item} />
          </div>
        </div>
      )}
      {item && isYoutube && (
        <div className="lfp-grid is-youtube">
          <div className="lfp-col">
            {versionTabs}
            {shownOld
              ? <MediaPreview attachments={shownOld.attachments} kind={item.content_kind} title={item.title} />
              : <YoutubeCovers item={item} cover={cover} onPick={setCover} disabled={Boolean(busy) || !canDecide} />}
          </div>
          <div className="lfp-side">
            <WhatChanged diff={diff} sectionRef={diffRef} />
            <LinkList title="Vídeo" items={item.source_links} render={(l, i) => {
              const href = safeHref(l?.url);
              return <li key={i}>{href ? <a className="ipw-inline-link" href={href} target="_blank" rel="noreferrer noopener">{l.label || hostLabel(href)} <ExternalLink size={12} /></a> : <span>{l?.label || 'link inválido'}</span>}<small>{href && hostLabel(href)}</small></li>;
            }} />
            <Timeline events={data.timeline} item={item} />
          </div>
        </div>
      )}
      {item && !isLinkedin && !isCheatSheet && !isYoutube && (
        <div className={`ipw-editorial-grid ${hasMedia ? '' : 'is-text-only'}`}>
          {hasMedia && (
            <section className="ipw-original-pane" aria-label="Prévia">
              <div className="ipw-pane-label"><span>01</span><div>
                <strong>Prévia · Versão {shownOld ? shownOld.version : item.version}</strong>
                <small>{shownOld ? `Você está vendo a v${shownOld.version} (anterior)` : 'Clique na imagem para ver grande'}</small>
              </div></div>
              {!materialPhase && versionTabs}
              {shownOld
                ? <MediaPreview attachments={shownOld.attachments} kind={item.content_kind} title={item.title} />
                : <MediaPreview attachments={media} kind={item.content_kind} title={item.title} />}
              {!shownOld && !materialPhase && <CoverPicker options={options} selected={cover} onSelect={setCover} disabled={Boolean(busy)} />}
              {comparing && <VersionCompare versions={byVersion} kind={item.content_kind} title={item.title} onClose={() => setComparing(false)} />}
            </section>
          )}
          <section className="ipw-playbook-pane">
            {hasMedia && <div className="ipw-pane-label"><span>02</span><div><strong>Conteúdo</strong><small>Texto, fontes e histórico</small></div></div>}
            {!hasMedia && item.content_kind !== 'roteiro' && <Notice tone="warn">O bot ainda não enviou a mídia.</Notice>}
            {scheduler}
            {markPublished}
            {mediaBlock}
            {!materialPhase && <WhatChanged diff={diff} sectionRef={diffRef} />}
            {editNotesOn && !materialPhase && (
              <EditNotes item={item} notes={data.edit_notes || []} currentUser={currentUser} api={api} onChanged={load} />
            )}
            {scriptParent && !materialPhase && <ApprovedScript parent={scriptParent} onOpenItem={onOpenItem} />}
            {!materialPhase && <ReferenceVideos items={item.inspiration} />}
            <TextBlocks item={item} currentUser={currentUser} draft={draft} setDraft={setDraft} saving={saving}
              notice={draft ? notice : null} onStart={startEdit} onCancel={cancelEdit} onSave={saveText} captionOnly={materialPhase} />
            {item.content_kind === 'roteiro' && (
              <DerivativeRequests derivatives={data.derivatives} currentUser={currentUser} busy={requesting}
                notice={requestNotice} onRequest={requestDerivative} onNotify={notifyRequest} onOpenItem={onOpenItem}
                onRecord={api.recordingUpload ? sendRecording : null}
                onRecordLink={api.requestRecordingLink ? sendRecordingLink : null} onCancelUpload={() => uploadAbort.current?.abort()}
                upload={upload} botProgress={item?.progress} />
            )}
            {!materialPhase && <LinkList title="Fontes" items={item.source_links} render={(l, i) => {
              const href = safeHref(l?.url);
              return <li key={i}>{href ? <a className="ipw-inline-link" href={href} target="_blank" rel="noreferrer noopener">{l.label || hostLabel(href)} <ExternalLink size={12} /></a> : <span>{l?.label || 'link inválido'}</span>}<small>{href && hostLabel(href)}</small></li>;
            }} />}
            {!materialPhase && <Related parent={scriptParent ? null : data.parent} childItems={data.children} onOpenItem={onOpenItem} />}
            {!materialPhase && <Timeline events={data.timeline} item={item} />}
          </section>
        </div>
      )}
      {materialPhase && (
        <details className="brq-edit-fold">
          <summary><History size={14} /> Edição deste vídeo: versões, ajustes e voltar para a edição</summary>
          <div className="brq-edit-fold-body">
            {backButtons}
            {backForms}
            <WhatChanged diff={diff} sectionRef={diffRef} />
            {scriptParent && <ApprovedScript parent={scriptParent} onOpenItem={onOpenItem} />}
            <Timeline events={data.timeline} item={item} />
          </div>
        </details>
      )}

      {item && !materialPhase && (
        <footer className="ipw-inspector-actions brq-actions">
          <DecisionPanel item={item} currentUser={currentUser} comment={comment} setComment={setComment} busy={busy || (saving && 'save')} editing={Boolean(draft)} onDecide={decide} cover={cover} notes={notesMode} pinned={pinnedText} sheetPick={sheetPick} />
        </footer>
      )}
    </article>
  );
}

// ─── tela ───────────────────────────────────────────────────────────────────

const EMPTY_FILTERS = { content_kind: '', origin_bot: '', platform: '' };
const LAYOUT_KEY = 'pb_brq_layout';
const readLayout = () => { try { return localStorage.getItem(LAYOUT_KEY) === 'grade' ? 'grade' : 'lista'; } catch { return 'lista'; } };
const TOAST_MS = 15_000;

// Sino de novidades: o que mudou desde a última vez que o Victor marcou como
// visto (guardado neste navegador). Clicar numa linha abre o item.
function NewsBell({ api, currentUser, onOpenItem, refreshKey }) {
  const [seen, setSeen] = useState(() => readNewsSeen(currentUser));
  const [items, setItems] = useState([]);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef(null);

  useEffect(() => { setSeen(readNewsSeen(currentUser)); }, [currentUser]);

  useEffect(() => {
    if (!api.news) return undefined;
    let alive = true;
    api.news(seen)
      .then((res) => { if (alive) { setItems(res.items || []); setError(''); } })
      .catch((err) => { if (alive) setError(err?.message || 'Não consegui ler as novidades.'); });
    return () => { alive = false; };
  }, [api, seen, refreshKey]);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => { if (!ref.current?.contains(e.target)) setOpen(false); };
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', onKey); };
  }, [open]);

  if (!api.news) return null;
  const count = items.length;
  const markSeen = () => {
    const at = new Date().toISOString();
    writeNewsSeen(currentUser, at);
    setSeen(at);
    setOpen(false);
  };
  const blocked = items.some((n) => n.kind === 'bloqueado');

  return (
    <div className="brq-news" ref={ref}>
      <button type="button" className={`brq-news-button ${count ? 'has-news' : ''} ${blocked ? 'has-blocked' : ''}`}
        aria-expanded={open} aria-haspopup="true" onClick={() => setOpen((v) => !v)}>
        <Bell size={15} /> Novidades {count > 0 && <strong data-testid="news-count">{count >= 50 ? '50+' : count}</strong>}
      </button>
      {open && (
        <div className="brq-news-panel" role="dialog" aria-label="Novidades">
          <header><strong>Desde {formatDateTime(seen)}</strong>{count > 0 && <button type="button" className="ipw-secondary-action" onClick={markSeen}>Marcar como visto</button>}</header>
          {error && <p className="brq-news-empty">{error}</p>}
          {!error && !count && <p className="brq-news-empty">Nada novo por enquanto.</p>}
          {count > 0 && (
            <ul>
              {items.map((n, i) => {
                const line = newsLine(n);
                return (
                  <li key={`${n.item_id}-${n.kind}-${n.at}-${i}`}>
                    <button type="button" className={`is-${n.kind}${line.revision ? ' is-revision' : ''}`} onClick={() => { setOpen(false); onOpenItem(n.item_id); }}>
                      <span className="brq-news-what">{n.kind === 'bloqueado' && <AlertTriangle size={12} />}{line.revision && <GitCompare size={12} />} {line.what}<small>{formatDateTime(n.at)}</small></span>
                      <strong>{line.title}</strong>
                      {line.detail && <small>{line.detail}</small>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// Página Transacional (menu lateral): a mesma revisão, presa ao post do LinkedIn
// que o bot faz a partir dos temas do Felipe. Sem Gravação, Edição e Material
// (isso é do Reels) e sem filtros: é um bot, um tipo, uma plataforma.
// Fundo de funil: a mesma tela, para o post que chama partner para uma reunião.
// Repositórios da Semana: o vídeo longo semanal, fora da fila dos Reels.
// Cheat sheet: one-pager de vendas (PDF ou imagem) para baixar; sem agendar, então sem Agendado e Publicado.
const LINKEDIN_POST = { eyebrow: 'LinkedIn do Victor', one: 'post aguarda', many: 'posts aguardam', emptyTitle: 'Nenhum post aqui', empty: 'Quando o bot entregar um post do LinkedIn, aparece aqui.' };
// Segundo Cérebro: o bot do curso faz topo, meio e fundo de funil em três
// formatos. Filtro só de etapa; roteiro aprovado vai para a Gravação.
const PAGES = {
  linkedin: { ...LINKEDIN_POST, linkedin: true, scope: { content_kind: LINKEDIN_KIND }, title: 'Transacional', lead: 'O aprovado você agenda no LinkedIn ou no Instagram aqui mesmo.' },
  'linkedin-fundo': { ...LINKEDIN_POST, linkedin: true, scope: { content_kind: LINKEDIN_FUNNEL_KIND }, title: 'Fundo de funil', lead: 'Post para trazer partner e marcar reunião. O aprovado você agenda no LinkedIn ou no Instagram aqui mesmo.' },
  'cheat-sheet': {
    linkedin: false, reviewOnly: true, scope: { content_kind: CHEAT_SHEET_KIND }, eyebrow: 'Vendas e gestão comercial', title: 'Cheat sheet',
    one: 'cheat sheet aguarda', many: 'cheat sheets aguardam', lead: 'One-pager para imprimir e rabiscar. O aprovado você baixa aqui mesmo.',
    emptyTitle: 'Nenhum cheat sheet aqui', empty: 'Quando o bot entregar um one-pager, aparece aqui.',
  },
  repositorios: {
    linkedin: false, wide: true, scope: { origin_bot: REPOS_BOT }, eyebrow: 'Comunidade', title: 'Repositórios da Semana',
    one: 'vídeo aguarda', many: 'vídeos aguardam', lead: 'O bot publica na comunidade toda sexta.',
    emptyTitle: 'Nenhum vídeo aqui', empty: 'Quando o bot entregar o vídeo da semana, aparece aqui.',
  },
  youtube: {
    linkedin: false, reviewOnly: true, stacked: true, scope: { content_kind: YOUTUBE_KIND }, eyebrow: 'Canal do Victor', title: 'YouTube',
    one: 'vídeo aguarda', many: 'vídeos aguardam', lead: 'Cole o link do vídeo em Nova ideia: o bot faz 5 capas e 5 títulos. A aprovada você baixa aqui mesmo.',
    emptyTitle: 'Nenhuma capa aqui', empty: 'Mande o link de um vídeo em Nova ideia e as capas aparecem aqui.',
  },
  'segundo-cerebro': {
    linkedin: false, stages: true, scope: { origin_bot: SECOND_BRAIN_BOT }, eyebrow: 'Curso Segundo Cérebro', title: 'Segundo Cérebro',
    one: 'conteúdo aguarda', many: 'conteúdos aguardam', lead: 'Post e carrossel aprovados você agenda aqui mesmo. Roteiro aprovado vai para a Gravação, no Instagram.',
    emptyTitle: 'Nenhum conteúdo aqui', empty: 'Quando o bot entregar um conteúdo do curso, aparece aqui.',
  },
  // PlaybookLab: Reels Diagrama e Carrossel Noticia, para o Instagram da Playbook Lab.
  // Só revisão: nada se agenda nem publica daqui.
  playbooklab: {
    linkedin: false, reviewOnly: true, scope: { page: 'playbooklab' }, eyebrow: 'Instagram da Playbook Lab', title: 'PlaybookLab',
    one: 'post aguarda', many: 'posts aguardam', lead: 'Reels e carrosséis para o Instagram da Playbook Lab. Aqui só se aprova: nada é agendado nem publicado daqui.',
    emptyTitle: 'Nenhum post aqui', empty: 'Quando o Reels Diagrama ou o Carrossel Noticia entregar, aparece aqui.',
  },
};

export default function BotReviewQueue({ api, currentUser, focusId = null, page = null, linkedinRefsApi = null, renderReferences = null }) {
  const ownPage = PAGES[page] || null;
  const linkedin = Boolean(ownPage?.linkedin);
  const pageScope = ownPage?.scope;
  // focusId: atalho da página Referências para o roteiro que o bot entregou; abre em Todos.
  const [status, setStatus] = useState(focusId ? '' : QUEUE_STATUS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [stage, setStage] = useState('');
  const [data, setData] = useState({ items: [], facets: null, key: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState(focusId);
  const [toast, setToast] = useState('');
  const [newsKey, setNewsKey] = useState(0);
  const [layout, setLayoutState] = useState(readLayout);
  const [calendar, setCalendar] = useState(false);
  const [modalId, setModalId] = useState(() => (focusId && readLayout() === 'grade' ? focusId : null));
  const [linkedinRefsOpen, setLinkedinRefsOpen] = useState(false);
  // Nova ideia ('new'): o Victor escreve ou fala a ideia e manda ao bot da página.
  // Salvas ('drafts'): o que ele escreveu, rascunho ou mandada, até arquivar.
  const [ideaView, setIdeaView] = useState(null);
  const ideaOpen = ideaView !== null;
  const setIdeaOpen = (open) => setIdeaView(open ? 'new' : null);
  const ideaTarget = canReview(currentUser) ? NEW_IDEA_TARGETS[page || 'revisao'] || null : null;
  const [savedCount, setSavedCount] = useIdeaSavedCount(ideaTarget ? api : null, ideaTarget?.kind);
  // Aba que não é fila de conteúdo (Referências ou Nova ideia): some o seletor de lista/grade.
  const panelOpen = linkedinRefsOpen || ideaOpen;
  const latest = useRef(0);
  const focusRef = useRef(null);

  const setLayout = (next) => {
    setLayoutState(next);
    setModalId(null);
    try { localStorage.setItem(LAYOUT_KEY, next); } catch { /* sem storage: vale só nesta aba */ }
  };
  const closeModal = useCallback(() => setModalId(null), []);
  const onIdeaSent = (request, notified) => {
    const bot = ideaTarget?.bot || 'bot';
    setToast(`Ideia mandada ao ${bot}${notified ? '' : ' (ele vê na próxima rodada)'}. Ela fica em Salvas e vira “Pronto” quando ele entregar.`);
  };
  // "Pronto · abrir" numa ideia: mostra o que o bot entregou, em Todos.
  const openDelivered = (id) => {
    setIdeaOpen(false);
    setLinkedinRefsOpen(false);
    setStatus('');
    if (readLayout() === 'grade') setModalId(id);
    else setSelectedId(id);
  };

  const query = useMemo(() => {
    const base = [RECORDING_QUEUE, EDIT_QUEUE, MATERIAL_QUEUE, RETURNED_QUEUE].includes(status) ? { queue: status } : { status };
    const scope = pageScope ? { ...pageScope, funnel_stage: ownPage?.stages ? stage : '' } : filters;
    return Object.fromEntries(Object.entries({ ...base, ...scope }).filter(([, v]) => v));
  }, [status, filters, pageScope, stage, ownPage]);
  const queryKey = JSON.stringify(query);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.list(query);
      if (ticket === latest.current) setData({ items: result.items || [], facets: result.facets || null, key: JSON.stringify(query) });
    } catch (err) {
      if (ticket === latest.current) setError(err?.message || String(err));
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [api, query]);

  useEffect(() => { load(); }, [load]);

  // Como na Sala de produção: o primeiro da lista já abre no detalhe.
  // Só depois que a lista do filtro atual chegou (não a do filtro anterior).
  useEffect(() => {
    if (!selectedId && data.key === queryKey && data.items.length) setSelectedId(data.items[0].id);
  }, [data, queryKey, selectedId]);

  const counts = data.facets?.counts || {};
  // Espera o Victor: o novo (Aguardando Victor) e o que voltou do ajuste (aba Ajuste feito).
  const waiting = (counts[QUEUE_STATUS] || 0) + (data.facets?.returned ?? 0);
  const setFilter = (key) => (e) => { setSelectedId(null); setFilters((f) => ({ ...f, [key]: e.target.value })); };
  const anyFilter = Object.values(filters).some(Boolean);

  const open = (id) => {
    setSelectedId(id);
    // No celular a lista fica em cima e o detalhe embaixo (igual à Sala de produção).
    if (typeof window !== 'undefined' && window.innerWidth <= 760) {
      requestAnimationFrame(() => focusRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' }));
    }
  };

  const onDecided = (decision, item, notified) => {
    setModalId(null);
    setToast(decisionToast(decision, item, new Date(), notified));
    setNewsKey((k) => k + 1);
    load();
  };

  useEffect(() => {
    if (!toast) return undefined;
    const timer = setTimeout(() => setToast(''), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  // Abre o item vindo das novidades: na grade, no modal; na lista, no detalhe.
  const openFromNews = (id) => {
    if (layout === 'grade') setModalId(id);
    else open(id);
  };

  const recordingTab = { key: RECORDING_QUEUE, label: 'Gravação', icon: Clapperboard, count: data.facets?.to_record ?? 0 };
  // Ajuste feito: o que o bot refez depois do ajuste, logo depois de Com o bot (Felipe, 18/12/2026).
  const returnedTab = { key: RETURNED_QUEUE, label: 'Ajuste feito', icon: GitCompare, count: data.facets?.returned ?? 0 };
  const statusTabs = REVIEW_STATUSES.flatMap((s) => {
    const tab = { key: s, label: tabLabel(s), icon: STATUS_ICON[s], count: counts[s] || 0 };
    return s === 'Ajustar' ? [tab, returnedTab] : [tab];
  });
  const editTab = { key: EDIT_QUEUE, label: 'Edição', icon: Scissors, count: data.facets?.in_edit ?? 0 };
  const materialTab = { key: MATERIAL_QUEUE, label: 'Material', icon: Gift, count: data.facets?.in_material ?? 0 };
  const rest = statusTabs.slice(1);
  const afterApproved = rest.findIndex((t) => t.key === 'Aprovado') + 1;
  const allTab = { key: '', label: 'Todos', icon: Layers, count: data.facets?.total ?? 0 };
  // LinkedIn agenda pelo hub, então tem Agendado e Publicado; só o que não agenda (Cheat sheet) fica sem.
  const tabs = ownPage?.reviewOnly ? [...statusTabs.filter((t) => !['Agendado', 'Published'].includes(t.key)), allTab]
    : linkedin || ownPage ? [...statusTabs, allTab]
    : [statusTabs[0], recordingTab, editTab, ...rest.slice(0, afterApproved), materialTab, ...rest.slice(afterApproved), allTab];
  const recording = status === RECORDING_QUEUE;
  const editing = status === EDIT_QUEUE;
  const activeLabel = recording ? 'Gravação' : editing ? 'Edição' : status === MATERIAL_QUEUE ? 'Material' : status === RETURNED_QUEUE ? 'Ajuste feito' : status ? tabLabel(status) : 'Todos os conteúdos';
  const emptyList = !error && (recording ? (
    <div className="ipw-list-empty"><Clapperboard size={20} /><strong>Nada para gravar agora</strong><span>Roteiro aprovado aparece aqui até você enviar o vídeo gravado.</span></div>
  ) : status === MATERIAL_QUEUE ? (
    <div className="ipw-list-empty"><Gift size={20} /><strong>Nenhum vídeo esperando material</strong><span>Vídeo aprovado fica aqui enquanto o Instagram Magnet monta o material no Notion.</span></div>
  ) : editing ? (
    <div className="ipw-list-empty"><Scissors size={20} /><strong>Nada em edição agora</strong><span>Vídeo gravado fica aqui com o Reels Editor e volta aqui editado para os ajustes.</span></div>
  ) : (
    <div className="ipw-list-empty"><CheckCircle2 size={20} /><strong>{status === QUEUE_STATUS ? 'Nada esperando o Victor agora' : ownPage ? ownPage.emptyTitle : 'Nada com esses filtros'}</strong><span>{ownPage ? ownPage.empty : 'Quando um bot entregar, aparece aqui.'}</span></div>
  ));
  const stageBar = ownPage?.stages ? (
    <div className="brq-layout-toggle brq-stage-filter" role="group" aria-label="Etapa do funil">
      {[{ key: '', label: 'Todas' }, ...FUNNEL_STAGES].map(({ key, label }) => (
        <button type="button" key={key || 'todas'} aria-pressed={stage === key} className={stage === key ? 'active' : ''}
          onClick={() => { setStage(key); setSelectedId(null); }}>{label}</button>
      ))}
    </div>
  ) : null;
  const filtersBar = ownPage ? stageBar : (
    <div className="brq-filters">
      <label className="ipw-search"><span>Tipo</span>
        <select value={filters.content_kind} onChange={setFilter('content_kind')}>
          <option value="">Todos</option>
          {Object.entries(KIND_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
      </label>
      <label className="ipw-search"><span>Bot</span>
        <select value={filters.origin_bot} onChange={setFilter('origin_bot')}>
          <option value="">Todos</option>
          {(data.facets?.origin_bots || []).map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
      </label>
      <label className="ipw-search"><span>Plataforma</span>
        <select value={filters.platform} onChange={setFilter('platform')}>
          <option value="">Todas</option>
          {(data.facets?.platforms || []).map((p) => <option key={p} value={p}>{p}</option>)}
        </select>
      </label>
      {anyFilter && <button type="button" className="ipw-secondary-action" onClick={() => setFilters(EMPTY_FILTERS)}>Limpar filtros</button>}
    </div>
  );
  const modalCard = modalId ? data.items.find((c) => c.id === modalId) : null;
  const calendarOn = calendar && status === 'Agendado' && !panelOpen;

  return (
    <section className="idea-production-workspace brq" aria-labelledby="brq-title">
      <header className="ipw-command-header">
        <div>
          <span className="ipw-eyebrow">{ownPage ? ownPage.eyebrow : 'Sala de produção'}</span>
          <h1 id="brq-title">{ownPage ? ownPage.title : 'Instagram'}</h1>
          {ownPage ? (
            <p>
              <strong data-testid="queue-count">{waiting}</strong> {waiting === 1 ? ownPage.one : ownPage.many} o Victor.
              {' '}{ownPage.lead}
            </p>
          ) : (
            <p>
              <strong data-testid="queue-count">{waiting}</strong> {waiting === 1 ? 'conteúdo aguarda' : 'conteúdos aguardam'} o Victor.
              {' '}Roteiros, Reels e carrosséis que os bots entregaram: aprove, peça ajuste ou reprove.
            </p>
          )}
        </div>
        <div className="brq-header-side">
          {ideaTarget && (
            <button type="button" className="brq-new-idea-btn" aria-pressed={ideaView === 'new'} onClick={() => { setIdeaOpen(true); setLinkedinRefsOpen(false); }}>
              <Plus size={15} /> Nova ideia
            </button>
          )}
          {!ownPage && <NewsBell api={api} currentUser={currentUser} onOpenItem={openFromNews} refreshKey={newsKey} />}
{!panelOpen && (
                    <div className="brq-layout-toggle" role="group" aria-label="Visualização">
            <button type="button" aria-pressed={layout === 'lista' && !calendarOn} className={layout === 'lista' && !calendarOn ? 'active' : ''} onClick={() => { setLayout('lista'); setCalendar(false); }}><List size={15} /> Lista</button>
            <button type="button" aria-pressed={layout === 'grade' && !calendarOn} className={layout === 'grade' && !calendarOn ? 'active' : ''} onClick={() => { setLayout('grade'); setCalendar(false); }}><LayoutGrid size={15} /> Grade</button>
            {status === 'Agendado' && (
              <button type="button" aria-pressed={calendarOn} className={calendarOn ? 'active' : ''} onClick={() => { setCalendar(true); setModalId(null); }}><CalendarDays size={15} /> Calendário</button>
            )}
          </div>
          )}
          <div className="ipw-user-mode"><span>{canReview(currentUser) ? 'Revisando como' : 'Vendo como'}</span><strong>{currentUser}</strong></div>
        </div>
      </header>

      <nav className="ipw-stage-nav brq-stage-nav" aria-label="Status">
        {tabs.map(({ key, label, icon: Icon, count }) => (
          <button type="button" key={key || 'todos'} aria-pressed={!panelOpen && status === key} className={!panelOpen && status === key ? 'active' : ''}
            onClick={() => { setStatus(key); setSelectedId(null); setLinkedinRefsOpen(false); setIdeaOpen(false); }}>
            <Icon size={15} /><span>{label}</span><strong className={count ? '' : 'is-zero'}>{count}</strong>
          </button>
        ))}
        {ideaTarget && (
          <button type="button" aria-pressed={ideaView === 'drafts'} className={`brq-saved-tab${ideaView === 'drafts' ? ' active' : ''}`} onClick={() => { setIdeaView('drafts'); setLinkedinRefsOpen(false); }}>
            <FileText size={15} /><span>Salvas</span><strong className={savedCount ? '' : 'is-zero'}>{savedCount}</strong>
          </button>
        )}
        {((linkedin && linkedinRefsApi) || (!ownPage && renderReferences)) && (
          <button type="button" aria-pressed={linkedinRefsOpen} className={`brq-refs-tab${linkedinRefsOpen ? ' active' : ''}`} onClick={() => { setLinkedinRefsOpen(true); setIdeaOpen(false); }}>
            <Bookmark size={15} /><span>Referências</span>
          </button>
        )}
      </nav>

      {toast && (
        <div className="brq-toast" role="status">
          <Check size={16} /><span>{toast}</span>
          <button type="button" className="brq-notice-close" onClick={() => setToast('')} aria-label="Fechar aviso"><X size={14} /></button>
        </div>
      )}
      {error && <Notice tone="error" onRetry={load}>Não consegui carregar os conteúdos dos bots: {error}</Notice>}


      {ideaOpen && ideaTarget ? (
        <NewIdeaPanel api={api} currentUser={currentUser} target={ideaTarget} onOpenItem={openDelivered} onSent={onIdeaSent}
          view={ideaView} onView={setIdeaView} onSavedCount={setSavedCount} />
      ) : linkedinRefsOpen ? (
        // Cada página com as suas: LinkedIn (Transacional, Fundo de funil) ou
        // Instagram (conteúdos para o Showrunner e criadores que os bots leem).
        linkedin ? <LinkedinReferences api={linkedinRefsApi} currentUser={currentUser} bot={NEW_IDEA_TARGETS[page]?.bot} /> : renderReferences(openDelivered)
      ) : calendarOn ? (
        <div className="brq-grid-view">
          <div className="brq-grid-toolbar">
            <div className="ipw-rail-header"><div><span>Fila</span><strong>{activeLabel}</strong></div><span>{data.items.length}</span></div>
            {filtersBar}
          </div>
          {loading && !data.items.length ? (
            <div className="ipw-list-empty"><Loader2 size={20} className="brq-spin" /><strong>Carregando…</strong></div>
          ) : <ScheduleCalendar items={data.items} onOpen={setModalId} />}
          {modalId && (
            <GridModal title={modalCard?.title || 'Conteúdo'} onClose={closeModal}>
              <BotReviewDetail key={modalId} id={modalId} api={api} currentUser={currentUser}
                onDecided={onDecided} onChanged={load} onOpenItem={setModalId} onToast={setToast} />
            </GridModal>
          )}
        </div>
      ) : layout === 'grade' ? (
        <div className="brq-grid-view">
          <div className="brq-grid-toolbar">
            <div className="ipw-rail-header"><div><span>Fila</span><strong>{activeLabel}</strong></div><span>{data.items.length}</span></div>
            {filtersBar}
          </div>
          {loading && !data.items.length ? (
            <div className="ipw-list-empty"><Loader2 size={20} className="brq-spin" /><strong>Carregando…</strong></div>
          ) : data.items.length ? (
            <ul className={`brq-grid${ownPage?.wide ? ' is-wide' : ''}`} aria-label="Conteúdos em grade" aria-busy={loading}>
              {data.items.map((c) => <GridCard key={c.id} card={c} onOpen={setModalId} />)}
            </ul>
          ) : emptyList}
          {modalId && (
            <GridModal title={modalCard?.title || 'Conteúdo'} onClose={closeModal}>
              <BotReviewDetail key={modalId} id={modalId} api={api} currentUser={currentUser}
                onDecided={onDecided} onChanged={load} onOpenItem={setModalId} onToast={setToast} />
            </GridModal>
          )}
        </div>
      ) : (
        <div className={`ipw-workspace${ownPage?.stacked ? ' is-stacked' : ''}`}>
          {ownPage?.stacked ? (data.items.length > 1 && (
            <nav className="ytq" aria-label="Vídeos">
              {data.items.map((c) => (
                <button type="button" key={c.id} aria-pressed={c.id === selectedId} className={c.id === selectedId ? 'is-on' : ''} onClick={() => open(c.id)}>{c.title}</button>
              ))}
            </nav>
          )) : (
          <aside className="ipw-work-rail">
            <div className="ipw-rail-header">
              <div><span>Fila</span><strong>{activeLabel}</strong></div>
              <span>{data.items.length}</span>
            </div>
            {filtersBar}
            <div className="ipw-work-list" aria-busy={loading}>
              {loading && !data.items.length ? (
                <div className="ipw-list-empty"><Loader2 size={20} className="brq-spin" /><strong>Carregando…</strong></div>
              ) : data.items.length ? data.items.map((card) => (
                <BotCard key={card.id} card={card} selected={card.id === selectedId} onOpen={open} showStatus={!status} />
              )) : emptyList}
            </div>
          </aside>
          )}

          <main className="ipw-focus-area" ref={focusRef}>
            {selectedId ? (
              <BotReviewDetail key={selectedId} id={selectedId} api={api} currentUser={currentUser}
                onDecided={onDecided} onChanged={load} onOpenItem={open} onToast={setToast} />
            ) : (
              <div className="ipw-focus-empty"><CheckCircle2 size={24} /><strong>Fila vazia</strong><span>Escolha outro status ou espere o próximo envio dos bots.</span></div>
            )}
          </main>
        </div>
      )}
    </section>
  );
}
