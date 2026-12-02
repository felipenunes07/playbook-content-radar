// "Conteúdos dos bots": fila de revisão do Victor no topo da Sala de Produção.
// Lê e decide só pela Edge Function production-room (via `api`), nunca direto
// do banco. Sem PIN e sem login: a decisão grava o perfil logado no app, que
// precisa estar em BOT_REVIEWERS (src/teamConfig.js).
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle, Bot, CalendarDays, Check, ChevronLeft, ChevronRight, Clapperboard, ExternalLink,
  FileText, GitCompare, History, Images, Link2, Loader2, PenLine, PlayCircle, RefreshCw, X,
} from 'lucide-react';
import './botReviewQueue.css';
import {
  DECIDABLE_STATUSES, DECISION_LABELS, KIND_LABELS, QUEUE_STATUS, REVIEW_STATUSES, STATUS_TONE,
  canReview, decisionBlock, embedUrl, formatDateTime, formatDay, formatViews, groupMedia, hostLabel,
  isVerticalLink, kindLabel, mediaSrc, reviewPayload, safeHref, sortMedia, statusLabel, versionDiff,
} from './botReview.js';
import { BOT_REVIEWERS } from '../teamConfig.js';

const KIND_ICON = {
  roteiro: FileText,
  reels_editado: Clapperboard,
  reels_avatar: Clapperboard,
  carrossel: Images,
  post_tweet: FileText,
  video_longo: PlayCircle,
};

function StatusPill({ status }) {
  return <span className={`brq-status is-${STATUS_TONE[status] || 'other'}`}>{statusLabel(status)}</span>;
}

function mediaHint(card) {
  if (card.media_kind === 'video') return 'Vídeo';
  if (card.media_kind === 'carousel') return `${card.media_count} imagens`;
  if (card.media_kind === 'image') return 'Imagem';
  if (card.media_kind === 'link') return 'Link';
  return null;
}

function BotCard({ card, onOpen }) {
  const Icon = KIND_ICON[card.content_kind] || FileText;
  const hint = mediaHint(card);
  return (
    <button type="button" className="brq-card" onClick={() => onOpen(card.id)}>
      <span className="brq-card-cover">
        {card.cover_url ? <img src={card.cover_url} alt="" loading="lazy" /> : <Icon size={22} />}
        {hint && <em>{hint}</em>}
      </span>
      <span className="brq-card-body">
        <span className="brq-card-top">
          {card.code && <b className="brq-code">{card.code}</b>}
          <span>{kindLabel(card.content_kind)}</span>
          <StatusPill status={card.status} />
        </span>
        <strong>{card.title}</strong>
        <small>
          <Bot size={12} /> {card.origin_bot}
          <span aria-hidden="true">·</span>
          {card.publish_date ? `para ${formatDay(card.publish_date)}` : 'sem data'}
          <span aria-hidden="true">·</span>
          v{card.version}
          {card.review_count > 0 && <><span aria-hidden="true">·</span>{card.review_count} {card.review_count === 1 ? 'revisão' : 'revisões'}</>}
        </small>
      </span>
      <ChevronRight size={18} className="brq-card-chevron" />
    </button>
  );
}

// ─── prévia ─────────────────────────────────────────────────────────────────

function Missing({ label = 'Arquivo indisponível. Recarregue para gerar um link novo.' }) {
  return <div className="brq-missing"><AlertTriangle size={18} /> {label}</div>;
}

export function Carousel({ images }) {
  const [index, setIndex] = useState(0);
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
              {src ? <img src={src} alt={`Imagem ${i + 1} de ${total}`} loading={i < 2 ? 'eager' : 'lazy'} draggable={false} /> : <Missing />}
            </figure>
          );
        })}
      </div>
      <span className="brq-counter" aria-live="polite" data-testid="carousel-counter">{index + 1}/{total}</span>
      {total > 1 && (
        <>
          <button type="button" className="brq-carousel-nav is-prev" onClick={() => go(index - 1)} disabled={index === 0} aria-label="Imagem anterior"><ChevronLeft size={20} /></button>
          <button type="button" className="brq-carousel-nav is-next" onClick={() => go(index + 1)} disabled={index === total - 1} aria-label="Próxima imagem"><ChevronRight size={20} /></button>
          <div className="brq-dots">{images.map((_, i) => <button type="button" key={i} className={i === index ? 'is-active' : ''} onClick={() => go(i)} aria-label={`Ir para imagem ${i + 1}`} />)}</div>
        </>
      )}
    </div>
  );
}

function VideoPlayer({ attachment, compact = false }) {
  const src = mediaSrc(attachment);
  if (!src) return <Missing />;
  return (
    <video className={`brq-video ${compact ? 'is-compact' : ''}`} src={src} controls playsInline preload={compact ? 'none' : 'metadata'}
      data-testid="bot-video" />
  );
}

function LinkEmbed({ attachment, kind, title }) {
  const src = embedUrl(attachment);
  const href = safeHref(attachment.url);
  if (!src) {
    return href ? <a className="brq-ext-link" href={href} target="_blank" rel="noreferrer noopener"><Link2 size={15} /> Abrir vídeo ({hostLabel(href)})</a> : <Missing label="Link inválido." />;
  }
  return (
    <div className={`brq-embed ${isVerticalLink(attachment, kind) ? 'is-vertical' : ''}`}>
      <iframe src={src} title={`Prévia: ${title}`} loading="lazy" allow="accelerometer; encrypted-media; picture-in-picture; fullscreen"
        allowFullScreen referrerPolicy="strict-origin-when-cross-origin" />
      {href && <a className="brq-ext-link" href={href} target="_blank" rel="noreferrer noopener"><ExternalLink size={13} /> Abrir em {hostLabel(href)}</a>}
    </div>
  );
}

export function MediaPreview({ attachments, kind, title }) {
  const { videos, images, links } = groupMedia(attachments);
  if (!videos.length && !images.length && !links.length) {
    return <div className="brq-preview-empty">{kind === 'roteiro' ? 'Roteiro: sem mídia, só texto.' : 'O bot ainda não enviou a mídia.'}</div>;
  }
  return (
    <div className="brq-preview">
      {videos.map((v, i) => <VideoPlayer key={v.path || i} attachment={v} />)}
      {images.length > 1 && <Carousel images={images} />}
      {images.length === 1 && (mediaSrc(images[0]) ? <img className="brq-single-image" src={mediaSrc(images[0])} alt="Imagem do post" /> : <Missing />)}
      {links.map((l, i) => <LinkEmbed key={l.url || i} attachment={l} kind={kind} title={title} />)}
    </div>
  );
}

function MiniMedia({ list }) {
  const media = sortMedia(list);
  if (!media.length) return <p className="brq-diff-empty">Sem mídia</p>;
  return (
    <div className="brq-mini-media">
      {media.map((a, i) => {
        const src = mediaSrc(a);
        if (a.kind === 'video') return <VideoPlayer key={i} attachment={a} compact />;
        if (a.kind === 'image') return src ? <img key={i} src={src} alt={`Imagem ${i + 1}`} loading="lazy" /> : <Missing key={i} />;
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
    return links.length ? <ul>{links.map((l, i) => <li key={i}>{l.label || hostLabel(l.url)}</li>)}</ul> : <p className="brq-diff-empty">Sem fontes</p>;
  }
  return value ? <p className="brq-pre">{value}</p> : <p className="brq-diff-empty">Vazio</p>;
}

function WhatChanged({ diff }) {
  if (!diff) return null;
  return (
    <section className="brq-block brq-diff" aria-label="O que mudou">
      <h3><GitCompare size={16} /> O que mudou da versão {diff.previousVersion} para a {diff.currentVersion}</h3>
      {diff.trigger && (
        <blockquote className="brq-trigger">
          <span>{diff.trigger.reviewer} {DECISION_LABELS[diff.trigger.decision]?.toLowerCase()} na versão {diff.previousVersion}:</span>
          “{diff.trigger.comment}”
        </blockquote>
      )}
      {diff.fields.length ? diff.fields.map((f) => (
        <div className="brq-diff-row" key={f.key}>
          <h4>{f.label}</h4>
          <div className="brq-diff-cols">
            <div className="is-before"><span>Versão {diff.previousVersion}</span><DiffValue field={f.key} value={f.before} /></div>
            <div className="is-after"><span>Versão {diff.currentVersion} (atual)</span><DiffValue field={f.key} value={f.after} /></div>
          </div>
        </div>
      )) : <p className="brq-muted">O bot reenviou sem mudar texto nem mídia.</p>}
    </section>
  );
}

// ─── detalhe ────────────────────────────────────────────────────────────────

function LinkList({ title, items, render }) {
  if (!items?.length) return null;
  return (
    <section className="brq-block">
      <h3>{title}</h3>
      <ul className="brq-links">{items.map(render)}</ul>
    </section>
  );
}

function Related({ parent, childItems, onOpenItem }) {
  if (!parent && !childItems?.length) return null;
  const row = (card, prefix) => (
    <li key={card.id}>
      <button type="button" onClick={() => onOpenItem(card.id)}>
        <span>{prefix}</span>
        <strong>{card.code} · {kindLabel(card.content_kind)}</strong>
        <StatusPill status={card.status} />
        <ChevronRight size={15} />
      </button>
    </li>
  );
  return (
    <section className="brq-block">
      <h3><Link2 size={16} /> Ligação roteiro ↔ reels</h3>
      <ul className="brq-related">
        {parent && row(parent, 'Roteiro deste conteúdo')}
        {childItems?.map((c) => row(c, 'Feito a partir deste roteiro'))}
      </ul>
    </section>
  );
}

function ReviewHistory({ reviews }) {
  return (
    <section className="brq-block">
      <h3><History size={16} /> Histórico de revisões</h3>
      {reviews?.length ? (
        <ol className="brq-history">
          {reviews.map((r) => (
            <li key={r.id} className={`is-${r.decision}`}>
              <div><strong>{r.reviewer} {DECISION_LABELS[r.decision]?.toLowerCase() || r.decision}</strong><span>versão {r.version} · {formatDateTime(r.created_at)}</span></div>
              {r.comment && <p>{r.comment}</p>}
            </li>
          ))}
        </ol>
      ) : <p className="brq-muted">Ainda sem decisão.</p>}
    </section>
  );
}

function DecisionPanel({ item, currentUser, comment, setComment, busy, onDecide }) {
  if (!canReview(currentUser)) {
    return <div className="brq-decision is-readonly">Só {BOT_REVIEWERS.join(' ou ')} decidem. Você está como {currentUser || 'visitante'}.</div>;
  }
  if (!DECIDABLE_STATUSES.includes(item.status)) {
    return <div className="brq-decision is-readonly">Este conteúdo está <strong>{statusLabel(item.status)}</strong> e não aceita mais decisão.</div>;
  }
  const blocked = (d) => busy || Boolean(decisionBlock(item, d, comment, currentUser));
  return (
    <div className="brq-decision">
      <div className="brq-decision-label">
        <label htmlFor="brq-comment">Comentário para o bot</label>
        <small>Decidindo como <strong>{currentUser}</strong> · versão {item.version}</small>
      </div>
      <textarea id="brq-comment" rows={1} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={5000}
        placeholder="Obrigatório para pedir ajuste ou reprovar" />
      <div className="brq-decision-buttons">
        <button type="button" className="brq-btn is-approve" disabled={blocked('approve')} onClick={() => onDecide('approve')}>
          {busy === 'approve' ? <Loader2 size={18} className="brq-spin" /> : <Check size={18} />} Aprovar
        </button>
        <button type="button" className="brq-btn is-adjust" disabled={blocked('adjust')} onClick={() => onDecide('adjust')}>
          {busy === 'adjust' ? <Loader2 size={18} className="brq-spin" /> : <PenLine size={18} />} Pedir ajuste
        </button>
        <button type="button" className="brq-btn is-reject" disabled={blocked('reject')} onClick={() => onDecide('reject')}>
          {busy === 'reject' ? <Loader2 size={18} className="brq-spin" /> : <X size={18} />} Reprovar
        </button>
      </div>
    </div>
  );
}

const CONFLICT_TEXT = (version) =>
  `O bot mandou uma versão nova enquanto você olhava. Recarreguei a versão ${version}: confira antes de decidir. Seu comentário continua aqui.`;

function BotReviewDetail({ id, api, currentUser, onClose, onDecided, onChanged, onOpenItem }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState(null);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(null);
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError('');
    try {
      const result = await api.get(id);
      if (ticket === latest.current) setData(result);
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

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const decide = async (decision) => {
    if (!data?.item || busy) return;
    setBusy(decision);
    setNotice(null);
    try {
      await api.review(reviewPayload(data.item, decision, comment, currentUser));
      setComment('');
      onDecided(decision, data.item);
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

  const item = data?.item;
  const diff = useMemo(() => (data ? versionDiff(data.item, data.versions, data.reviews) : null), [data]);

  return (
    <div className="brq-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <article className="brq-detail" role="dialog" aria-modal="true" aria-label={item ? item.title : 'Carregando conteúdo'}>
        <button type="button" className="brq-close" onClick={onClose} aria-label="Fechar"><X size={20} /></button>
        <div className="brq-detail-scroll">
        <header className="brq-detail-head">
          {item ? (
            <div>
              <div className="brq-detail-tags">
                {item.code && <b className="brq-code">{item.code}</b>}
                <span>{kindLabel(item.content_kind)}</span>
                <StatusPill status={item.status} />
              </div>
              <h2>{item.title}</h2>
              <dl className="brq-meta">
                <div><dt>Bot</dt><dd>{item.origin_bot}</dd></div>
                <div><dt>Versão</dt><dd>{item.version}</dd></div>
                <div><dt>Data sugerida</dt><dd><CalendarDays size={13} /> {formatDay(item.publish_date) || 'sem data'}</dd></div>
                <div><dt>Plataforma</dt><dd>{item.platform || '—'}</dd></div>
                <div><dt>Chegou em</dt><dd>{formatDateTime(item.created_at)}</dd></div>
              </dl>
            </div>
          ) : <h2>{loading ? 'Carregando…' : 'Conteúdo'}</h2>}
        </header>

        {notice && <div className={`brq-notice is-${notice.tone}`} role="alert"><AlertTriangle size={16} /><span>{notice.text}</span></div>}
        {error && (
          <div className="brq-notice is-error" role="alert">
            <AlertTriangle size={16} /><span>{error}</span>
            <button type="button" onClick={load}><RefreshCw size={14} /> Tentar de novo</button>
          </div>
        )}
        {loading && !item && <div className="brq-loading"><Loader2 size={22} className="brq-spin" /> Carregando prévia…</div>}

        {item && (
          <div className="brq-detail-body">
            <div className="brq-detail-media">
              <MediaPreview attachments={item.attachments} kind={item.content_kind} title={item.title} />
            </div>
            <div className="brq-detail-info">
              <WhatChanged diff={diff} />
              {item.script && <section className="brq-block"><h3><FileText size={16} /> Roteiro</h3><p className="brq-pre">{item.script}</p></section>}
              {item.caption && <section className="brq-block"><h3>Legenda</h3><p className="brq-pre">{item.caption}</p></section>}
              <LinkList title="Fontes" items={item.source_links} render={(l, i) => {
                const href = safeHref(l?.url);
                return <li key={i}>{href ? <a href={href} target="_blank" rel="noreferrer noopener">{l.label || hostLabel(href)} <ExternalLink size={12} /></a> : <span>{l?.label || 'link inválido'}</span>}<small>{href && hostLabel(href)}</small></li>;
              }} />
              <LinkList title="Inspiração" items={item.inspiration} render={(l, i) => {
                const href = safeHref(l?.url);
                const meta = [l?.platform, formatDay(l?.posted_at), formatViews(l?.views)].filter(Boolean).join(' · ');
                return <li key={i}>{href ? <a href={href} target="_blank" rel="noreferrer noopener">{l.platform ? `Post no ${l.platform}` : hostLabel(href)} <ExternalLink size={12} /></a> : <span>link inválido</span>}<small>{meta}</small></li>;
              }} />
              <Related parent={data.parent} childItems={data.children} onOpenItem={onOpenItem} />
              <ReviewHistory reviews={data.reviews} />
            </div>
          </div>
        )}
        </div>

        {item && (
          <footer className="brq-detail-foot">
            <DecisionPanel item={item} currentUser={currentUser} comment={comment} setComment={setComment} busy={busy} onDecide={decide} />
          </footer>
        )}
      </article>
    </div>
  );
}

// ─── fila ───────────────────────────────────────────────────────────────────

const EMPTY_FILTERS = { content_kind: '', origin_bot: '', platform: '' };
const DONE_TEXT = { approve: 'aprovado', adjust: 'voltou para ajuste', reject: 'reprovado' };

export default function BotReviewQueue({ api, currentUser }) {
  const [status, setStatus] = useState(QUEUE_STATUS);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [data, setData] = useState({ items: [], facets: null });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(null);
  const [notice, setNotice] = useState('');
  const latest = useRef(0);

  const load = useCallback(async () => {
    const ticket = ++latest.current;
    setLoading(true);
    setError('');
    const query = Object.fromEntries(Object.entries({ status, ...filters }).filter(([, v]) => v));
    try {
      const result = await api.list(query);
      if (ticket === latest.current) setData({ items: result.items || [], facets: result.facets || null });
    } catch (err) {
      if (ticket === latest.current) setError(err?.message || String(err));
    } finally {
      if (ticket === latest.current) setLoading(false);
    }
  }, [api, status, filters]);

  useEffect(() => { load(); }, [load]);

  const counts = data.facets?.counts || {};
  const waiting = counts[QUEUE_STATUS] || 0;
  const anyFilter = Object.values(filters).some(Boolean);
  const setFilter = (key) => (e) => setFilters((f) => ({ ...f, [key]: e.target.value }));

  const onDecided = (decision, item) => {
    setOpenId(null);
    setNotice(`${item.code ? `${item.code} · ` : ''}${kindLabel(item.content_kind)}: ${DONE_TEXT[decision]}.`);
    load();
  };

  return (
    <section className="brq" aria-labelledby="brq-title">
      <header className="brq-head">
        <div>
          <span className="brq-eyebrow"><Bot size={13} /> Conteúdos dos bots</span>
          <h2 id="brq-title">Revisão dos bots</h2>
          <p>Roteiros, Reels e carrosséis que os bots entregaram. Aprove, peça ajuste ou reprove.</p>
        </div>
        <button type="button" className={`brq-queue ${waiting ? 'has-items' : ''} ${status === QUEUE_STATUS ? 'is-active' : ''}`}
          onClick={() => setStatus(QUEUE_STATUS)} aria-label={`Aguardando Victor: ${waiting}`}>
          <strong data-testid="queue-count">{waiting}</strong>
          <span>Aguardando Victor</span>
        </button>
      </header>

      <div className="brq-filters">
        <div className="brq-status-tabs" role="tablist" aria-label="Status">
          {REVIEW_STATUSES.map((s) => (
            <button type="button" role="tab" aria-selected={status === s} key={s} className={status === s ? 'is-active' : ''} onClick={() => setStatus(s)}>
              {statusLabel(s)} <b>{counts[s] || 0}</b>
            </button>
          ))}
          <button type="button" role="tab" aria-selected={status === ''} className={status === '' ? 'is-active' : ''} onClick={() => setStatus('')}>
            Todos <b>{data.facets?.total ?? 0}</b>
          </button>
        </div>
        <div className="brq-selects">
          <label><span>Tipo</span>
            <select value={filters.content_kind} onChange={setFilter('content_kind')}>
              <option value="">Todos</option>
              {Object.entries(KIND_LABELS).map(([k, label]) => <option key={k} value={k}>{label}</option>)}
            </select>
          </label>
          <label><span>Bot</span>
            <select value={filters.origin_bot} onChange={setFilter('origin_bot')}>
              <option value="">Todos</option>
              {(data.facets?.origin_bots || []).map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <label><span>Plataforma</span>
            <select value={filters.platform} onChange={setFilter('platform')}>
              <option value="">Todas</option>
              {(data.facets?.platforms || []).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
          {anyFilter && <button type="button" className="brq-clear" onClick={() => setFilters(EMPTY_FILTERS)}>Limpar</button>}
        </div>
      </div>

      {notice && <div className="brq-notice is-ok" role="status"><Check size={16} /><span>{notice}</span><button type="button" onClick={() => setNotice('')} aria-label="Fechar aviso"><X size={14} /></button></div>}
      {error && (
        <div className="brq-notice is-error" role="alert">
          <AlertTriangle size={16} /><span>Não consegui carregar os conteúdos dos bots: {error}</span>
          <button type="button" onClick={load}><RefreshCw size={14} /> Tentar de novo</button>
        </div>
      )}

      <div className="brq-list" aria-busy={loading}>
        {loading && !data.items.length ? <div className="brq-loading"><Loader2 size={20} className="brq-spin" /> Carregando…</div>
          : data.items.length ? data.items.map((card) => <BotCard key={card.id} card={card} onOpen={setOpenId} />)
            : !error && (
              <div className="brq-empty">
                <Check size={20} />
                <strong>{status === QUEUE_STATUS ? 'Nada esperando o Victor agora.' : 'Nenhum conteúdo com esses filtros.'}</strong>
                <span>Quando um bot entregar, aparece aqui.</span>
              </div>
            )}
      </div>

      {openId && (
        <BotReviewDetail id={openId} api={api} currentUser={currentUser} onClose={() => setOpenId(null)}
          onDecided={onDecided} onChanged={load} onOpenItem={setOpenId} />
      )}
    </section>
  );
}
