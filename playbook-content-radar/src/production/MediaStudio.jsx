// Página Mídia (Felipe, 18/12/2026). Duas abas:
// - Biblioteca: tudo que os bots já criaram (o que está no post, capas que
//   ficaram de fora, versões antigas, entregas dos pedidos), com Gostei / Não
//   gostei por arquivo. O feedback vai para o bot no `lessons`.
// - Gerar mídia: o Victor escolhe qualquer post do hub e manda para qualquer bot
//   que faz mídia (ex.: post só de texto → imagem do Carrossel Twitter).
// O bloco MediaRequests também aparece no detalhe do post: pedir dali e "Usar no
// post" (a imagem vira a capa). Regras no banco: 20261218230000_pagina_midia.sql.
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, FileText, ImagePlus, Loader2, Maximize2, Pencil, Search, Send, ThumbsDown, ThumbsUp, Video, X } from 'lucide-react';
import { canReview, KIND_LABELS, statusLabel } from './botReview.js';
import DownloadButton from './DownloadButton.jsx';
import './mediaStudio.css';

export const MEDIA_BOTS = ['Post LinkedIn', 'LinkedIn Fundo de Funil', 'Carrossel Twitter', 'Segundo Cérebro', 'Cheat Sheet', 'Reels Avatar'];
const BOT_INFO = {
  'Post LinkedIn': 'Imagem de post do LinkedIn',
  'LinkedIn Fundo de Funil': 'Imagem de post de fundo de funil',
  'Carrossel Twitter': 'Carrossel no formato tweet',
  'Segundo Cérebro': 'Carrossel ou imagem do curso',
  'Cheat Sheet': 'Cheat sheet em imagem ou PDF',
  'Reels Avatar': 'Vídeo curto com avatar',
};
export const STATES = [
  { key: 'all', label: 'Tudo' },
  { key: 'no_post', label: 'No post' },
  { key: 'opcao', label: 'Capas não escolhidas' },
  { key: 'antiga', label: 'Versões antigas' },
  { key: 'pedido', label: 'Pedidos' },
];
const STATE_LABEL = { no_post: 'No post', opcao: 'Não escolhida', antiga: 'Versão antiga', pedido: 'Pedido' };
/** "T03 · Título", sem repetir o código quando o título já começa com ele. */
export const postName = ({ code, title }) => (!code || (title || '').startsWith(code) ? title : `${code} · ${title}`);
const POLL_MS = 8000;
const errorText = (e) => e?.message || 'Não deu certo. Tente de novo.';

export function MediaThumb({ file, alt = '' }) {
  if (!file?.url) return <div className="mds-thumb is-empty"><ImagePlus size={20} aria-hidden="true" /></div>;
  if (file.kind === 'video') return <video className="mds-thumb" src={file.url} muted playsInline preload="metadata" aria-label={alt || 'Vídeo'} />;
  if (file.kind === 'document') {
    return <a className="mds-thumb is-doc" href={file.url} target="_blank" rel="noreferrer"><FileText size={22} aria-hidden="true" /> Abrir o PDF</a>;
  }
  return <img className="mds-thumb" src={file.url} alt={alt} loading="lazy" />;
}

/** A mídia em tela cheia, no tamanho real; Esc ou clique fora fecha. */
export function MediaZoom({ file, label, onClose, children = null, code = '' }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="mds-zoom" role="dialog" aria-modal="true" aria-label={label} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`mds-zoom-box${children ? ' has-side' : ''}`}>
        <div className="mds-zoom-bar">
          <strong>{label}</strong>
          <span>
            <DownloadButton file={file} code={code} />
            {file.url && <a href={file.url} target="_blank" rel="noreferrer">Abrir o original</a>}
            <button type="button" aria-label="Fechar" onClick={onClose}><X size={18} /></button>
          </span>
        </div>
        <div className="mds-zoom-main">
          {file.kind === 'video'
            ? <video src={file.url} controls autoPlay className="mds-zoom-media" />
            : <img src={file.url} alt={label} className="mds-zoom-media" />}
          {children && <aside className="mds-zoom-side">{children}</aside>}
        </div>
      </div>
    </div>
  );
}

/** Escolhe o bot, escreve o que quer (opcional) e pede. */
export function MediaRequestForm({ itemId, bots = MEDIA_BOTS, api, currentUser, onSent }) {
  const [bot, setBot] = useState(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const send = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const res = await api.requestMedia({ itemId, bot, note: note.trim(), reviewer: currentUser });
      setMsg({ tone: res.notified ? 'ok' : 'warn', text: res.notified ? `Pedido mandado. O ${bot} já foi avisado.` : `Pedido gravado, mas o aviso ao ${bot} não chegou. Ele pega na próxima consulta.` });
      setBot(null);
      setNote('');
      onSent?.();
    } catch (e) {
      setMsg({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mds-form">
      <div className="mds-bots" role="radiogroup" aria-label="Bot que vai fazer a mídia">
        {bots.map((b) => (
          <button key={b} type="button" role="radio" aria-checked={bot === b} className={`mds-bot${bot === b ? ' is-on' : ''}`} onClick={() => setBot(b)}>
            <strong>{b}</strong>
            <small>{BOT_INFO[b] ?? 'Mídia'}</small>
          </button>
        ))}
      </div>
      <label className="mds-note">
        <span>O que você quer <em>(opcional)</em></span>
        <textarea rows={3} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ex.: uma imagem com o print do agente e o título grande" />
      </label>
      <button type="button" className="mds-pill is-primary" disabled={!bot || busy} onClick={send}>
        {busy ? <Loader2 size={14} className="mds-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />}
        {bot ? `Pedir ao ${bot}` : 'Escolha um bot'}
      </button>
      {msg && <p className={`mds-notice is-${msg.tone}`} role="status">{msg.text}</p>}
    </div>
  );
}

function RequestRow({ request, api, currentUser, onUsed }) {
  const [busy, setBusy] = useState(null);
  const [error, setError] = useState(null);
  const use = async (path) => {
    setBusy(path);
    setError(null);
    try {
      await api.useMedia({ requestId: request.id, path, reviewer: currentUser });
      onUsed?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };
  const files = request.files || [];
  return (
    <li className="mds-req">
      <div className="mds-req-head">
        <strong>{request.target_bot}</strong>
        <span className={`mds-tag${request.delivered_at ? ' is-ok' : ''}`}>{request.delivered_at ? `Entregue · ${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'}` : 'Esperando o bot'}</span>
      </div>
      {request.note && <p className="mds-req-note">{request.note}</p>}
      {request.bot_note && <p className="mds-req-note is-bot">{request.target_bot}: {request.bot_note}</p>}
      {files.length > 0 && (
        <ul className="mds-req-files">
          {files.map((f) => (
            <li key={f.path}>
              <MediaThumb file={f} alt={`Mídia do ${request.target_bot}`} />
              <DownloadButton file={f} />
              {f.kind === 'image' && (request.used_path === f.path
                ? <span className="mds-used"><Check size={13} aria-hidden="true" /> No post</span>
                : canReview(currentUser) && (
                  <button type="button" className="mds-link" disabled={!!busy} onClick={() => use(f.path)}>
                    {busy === f.path ? 'Colocando…' : 'Usar no post'}
                  </button>
                ))}
            </li>
          ))}
        </ul>
      )}
      {error && <p className="mds-notice is-error" role="alert">{error}</p>}
    </li>
  );
}

/** No detalhe do post e na aba Gerar mídia: os pedidos deste post e o formulário. */
export function MediaRequests({ item, api, currentUser, onChanged, bots, startOpen = false }) {
  const [requests, setRequests] = useState(null);
  const [open, setOpen] = useState(startOpen);
  const load = useCallback(async () => {
    try {
      setRequests(await api.listMediaRequests(item.id));
    } catch {
      setRequests([]);
    }
  }, [api, item.id]);
  useEffect(() => { load(); }, [load]);
  // Enquanto algum bot não entregou, confere de novo de tempos em tempos.
  const waiting = (requests ?? []).some((r) => !r.delivered_at);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, load]);
  if (!requests) return null;
  const reviewer = canReview(currentUser);
  if (!requests.length && !reviewer) return null;
  return (
    <section className="mds-card" aria-label="Mídia pedida aos bots">
      <h3 className="mds-title"><ImagePlus size={14} aria-hidden="true" /> Mídia pedida aos bots</h3>
      {requests.length > 0 && (
        <ul className="mds-reqs">
          {requests.map((r) => <RequestRow key={r.id} request={r} api={api} currentUser={currentUser} onUsed={() => { load(); onChanged?.(); }} />)}
        </ul>
      )}
      {reviewer && (open
        ? <MediaRequestForm itemId={item.id} bots={bots} api={api} currentUser={currentUser} onSent={load} />
        : <button type="button" className="mds-link" onClick={() => setOpen(true)}>Pedir mídia a um bot</button>)}
    </section>
  );
}

function Feedback({ entry, api, currentUser, onSaved, compact = false }) {
  const [verdict, setVerdict] = useState(entry.feedback?.verdict ?? null);
  const [comment, setComment] = useState(entry.feedback?.comment ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const save = async (v, c = comment) => {
    setBusy(true);
    setError(null);
    try {
      await api.mediaFeedback({ path: entry.path, itemId: entry.item.id, bot: entry.maker_bot, verdict: v, comment: c.trim(), reviewer: currentUser });
      setVerdict(v);
      onSaved?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  if (!canReview(currentUser)) {
    return entry.feedback ? <p className="mds-fb-read">{entry.feedback.verdict === 'gostei' ? 'Gostei' : 'Não gostei'}{entry.feedback.comment ? `: ${entry.feedback.comment}` : ''}</p> : null;
  }
  const changed = (comment.trim() || '') !== (entry.feedback?.comment ?? '');
  return (
    <div className="mds-fb">
      <div className="mds-fb-btns">
        <button type="button" className={`mds-fb-btn${verdict === 'gostei' ? ' is-like' : ''}`} aria-pressed={verdict === 'gostei'} disabled={busy} onClick={() => save('gostei')}>
          <ThumbsUp size={13} aria-hidden="true" /> Gostei
        </button>
        <button type="button" className={`mds-fb-btn${verdict === 'nao_gostei' ? ' is-dislike' : ''}`} aria-pressed={verdict === 'nao_gostei'} disabled={busy} onClick={() => save('nao_gostei')}>
          <ThumbsDown size={13} aria-hidden="true" /> Não gostei
        </button>
      </div>
      {verdict && !compact && (
        <div className="mds-fb-comment">
          <input type="text" maxLength={1000} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Por quê? (o bot lê)" aria-label="Comentário para o bot" />
          {changed && <button type="button" className="mds-link" disabled={busy} onClick={() => save(verdict)}>Salvar</button>}
        </div>
      )}
      {error && <p className="mds-notice is-error" role="alert">{error}</p>}
    </div>
  );
}

/**
 * A peça aberta (Felipe, 19/12): voto, o que mudar sempre à vista, salvar como
 * comentário para o bot aprender ou mandar para edição ao bot que fez.
 */
function PiecePanel({ entry, api, currentUser, onSaved }) {
  const [verdict, setVerdict] = useState(entry.feedback?.verdict ?? null);
  const [text, setText] = useState(entry.feedback?.comment ?? '');
  const [bot, setBot] = useState(MEDIA_BOTS.includes(entry.maker_bot) ? entry.maker_bot : MEDIA_BOTS[0]);
  const [busy, setBusy] = useState(null);
  const [msg, setMsg] = useState(null);
  const run = async (what, fn) => {
    setBusy(what);
    setMsg(null);
    try {
      setMsg(await fn());
      onSaved?.();
    } catch (e) {
      setMsg({ tone: 'error', text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const vote = (v) => run('vote', async () => {
    await api.mediaFeedback({ path: entry.path, itemId: entry.item.id, bot: entry.maker_bot, verdict: v, comment: text.trim(), reviewer: currentUser });
    setVerdict(v);
    return { tone: 'ok', text: text.trim() ? 'Voto e comentário salvos. O bot lê na próxima peça.' : 'Voto salvo.' };
  });
  const edit = () => run('edit', async () => {
    const res = await api.requestMedia({ itemId: entry.item.id, bot, note: `Edição desta peça (${entry.path}): ${text.trim()}`, reviewer: currentUser });
    return res.notified
      ? { tone: 'ok', text: `Mandado para edição. O ${bot} já foi avisado; a peça nova aparece em Pedidos.` }
      : { tone: 'warn', text: `Pedido gravado, mas o aviso ao ${bot} não chegou. Ele pega na próxima consulta.` };
  });
  const meta = `${entry.maker_bot ?? 'Bot'} · ${KIND_LABELS[entry.item.content_kind] ?? entry.item.content_kind}`;
  if (!canReview(currentUser)) return <p className="mds-muted">{meta}</p>;
  return (
    <div className="mds-piece">
      <div className="mds-piece-head">
        <span className={`mds-tag is-${entry.state}`}>{STATE_LABEL[entry.state]}{entry.state === 'antiga' && entry.version ? ` V${entry.version}` : ''}</span>
        <small>{meta}</small>
      </div>
      <div className="mds-fb-btns">
        <button type="button" className={`mds-fb-btn${verdict === 'gostei' ? ' is-like' : ''}`} aria-pressed={verdict === 'gostei'} disabled={Boolean(busy)} onClick={() => vote('gostei')}>
          <ThumbsUp size={13} aria-hidden="true" /> Gostei
        </button>
        <button type="button" className={`mds-fb-btn${verdict === 'nao_gostei' ? ' is-dislike' : ''}`} aria-pressed={verdict === 'nao_gostei'} disabled={Boolean(busy)} onClick={() => vote('nao_gostei')}>
          <ThumbsDown size={13} aria-hidden="true" /> Não gostei
        </button>
      </div>
      <label className="mds-piece-label" htmlFor={`mds-piece-${entry.path}`}>O que mudar nesta peça?</label>
      <textarea id={`mds-piece-${entry.path}`} rows={5} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)}
        placeholder="Ex.: letra maior no título, fundo verde, tirar o print do meio" />
      <p className="mds-piece-hint">Com Gostei ou Não gostei, o comentário vai junto e o bot aprende. Para refazer esta peça, mande para edição.</p>
      <div className="mds-piece-edit">
        <select className="mds-select" value={bot} onChange={(e) => setBot(e.target.value)} aria-label="Quem edita">
          {MEDIA_BOTS.map((b) => <option key={b} value={b}>{b}</option>)}
        </select>
        <button type="button" className="mds-piece-send" disabled={!text.trim() || Boolean(busy)} onClick={edit}>
          {busy === 'edit' ? <Loader2 size={14} className="mds-spin" aria-hidden="true" /> : <Pencil size={14} aria-hidden="true" />} Mandar para edição
        </button>
      </div>
      {msg && <p className={`mds-notice is-${msg.tone}`} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </div>
  );
}

function Library({ api, currentUser }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [state, setState] = useState('all');
  const [bot, setBot] = useState('');
  const [open, setOpen] = useState(null);
  const load = useCallback(async () => {
    try {
      setData(await api.mediaLibrary());
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  }, [api]);
  useEffect(() => { load(); }, [load]);
  const entries = data?.entries ?? [];
  const makers = useMemo(() => [...new Set(entries.map((e) => e.maker_bot).filter(Boolean))].sort(), [entries]);
  const shown = entries.filter((e) => (state === 'all' || e.state === state) && (!bot || e.maker_bot === bot));
  const openEntry = entries.find((e) => e.path === open) ?? null;
  const counts = Object.fromEntries(STATES.map((s) => [s.key, s.key === 'all' ? entries.length : entries.filter((e) => e.state === s.key).length]));

  if (error) return <p className="mds-notice is-error" role="alert">{error}</p>;
  if (!data) return <p className="mds-muted"><Loader2 size={14} className="mds-spin" aria-hidden="true" /> Carregando a biblioteca…</p>;
  return (
    <div className="mds-library">
      <div className="mds-filters">
        <div className="mds-chips" role="tablist" aria-label="O que mostrar">
          {STATES.map((s) => (
            <button key={s.key} type="button" role="tab" aria-selected={state === s.key} className={`mds-chip${state === s.key ? ' is-on' : ''}`} onClick={() => setState(s.key)}>
              {s.label} <span>{counts[s.key]}</span>
            </button>
          ))}
        </div>
        <select className="mds-select" value={bot} onChange={(e) => setBot(e.target.value)} aria-label="Bot que fez">
          <option value="">Todos os bots</option>
          {makers.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>
      {shown.length === 0
        ? <p className="mds-muted">Nada aqui ainda.</p>
        : (
          <ul className="mds-grid">
            {shown.map((e) => (
              <li key={e.path} className="mds-item">
                {e.kind === 'document'
                  ? <MediaThumb file={e} alt={postName(e.item)} />
                  : (
                    <button type="button" className="mds-item-open" aria-label={`Abrir a peça ${postName(e.item)}`} onClick={() => setOpen(e.path)}>
                      <MediaThumb file={e} alt={postName(e.item)} />
                      <span className="mds-item-zoom" aria-hidden="true"><Maximize2 size={14} /></span>
                    </button>
                  )}
                <DownloadButton file={e} code={e.item.code} compact className="dlb-over" label={`Baixar ${postName(e.item)}`} />
                <div className="mds-item-body">
                  <div className="mds-item-top">
                    <span className={`mds-tag is-${e.state}`}>{STATE_LABEL[e.state]}{e.state === 'antiga' && e.version ? ` V${e.version}` : ''}</span>
                    {e.kind === 'video' && <Video size={13} aria-label="Vídeo" />}
                  </div>
                  <strong className="mds-item-title">{postName(e.item)}</strong>
                  <small className="mds-item-meta">{e.maker_bot ?? 'Bot'} · {KIND_LABELS[e.item.content_kind] ?? e.item.content_kind}</small>
                  <Feedback entry={e} api={api} currentUser={currentUser} compact />
                  {canReview(currentUser) && e.kind !== 'document' && (
                    <button type="button" className="mds-link mds-item-comment" onClick={() => setOpen(e.path)}>Comentar ou mandar para edição</button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      {openEntry && (
        <MediaZoom file={openEntry} code={openEntry.item.code} label={postName(openEntry.item)} onClose={() => setOpen(null)}>
          <PiecePanel key={openEntry.path} entry={openEntry} api={api} currentUser={currentUser} onSaved={load} />
        </MediaZoom>
      )}
    </div>
  );
}

const normalize = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function Generate({ api, currentUser }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [q, setQ] = useState('');
  const [onlyText, setOnlyText] = useState(false);
  const [selected, setSelected] = useState(null);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let live = true;
    api.mediaPosts().then((d) => live && setData(d)).catch((e) => live && setError(errorText(e)));
    return () => { live = false; };
  }, [api]);
  const posts = data?.posts ?? [];
  const term = normalize(q.trim());
  const shown = posts.filter((p) => (!onlyText || p.media_count === 0)
    && (!term || normalize(`${p.code} ${p.title} ${p.caption} ${p.origin_bot}`).includes(term)));
  const current = posts.find((p) => p.id === selected) ?? null;

  if (error) return <p className="mds-notice is-error" role="alert">{error}</p>;
  if (!data) return <p className="mds-muted"><Loader2 size={14} className="mds-spin" aria-hidden="true" /> Carregando os posts…</p>;
  return (
    <div className="mds-gen">
      <div className="mds-gen-list">
        <div className="mds-search">
          <Search size={14} aria-hidden="true" />
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar post pelo código, título ou texto" aria-label="Buscar post" />
        </div>
        <label className="mds-toggle">
          <input type="checkbox" checked={onlyText} onChange={(e) => setOnlyText(e.target.checked)} /> Só posts sem mídia
        </label>
        <ul className="mds-posts" aria-label="Posts do hub">
          {shown.map((p) => (
            <li key={p.id}>
              <button type="button" className={`mds-post${selected === p.id ? ' is-on' : ''}`} aria-pressed={selected === p.id} onClick={() => setSelected(p.id)}>
                {p.thumb_url ? <img src={p.thumb_url} alt="" loading="lazy" /> : <span className="mds-post-text" aria-hidden="true"><FileText size={16} /></span>}
                <span className="mds-post-body">
                  <strong>{postName(p)}</strong>
                  <small>{KIND_LABELS[p.content_kind] ?? p.content_kind} · {statusLabel(p.status)}{p.media_count === 0 ? ' · só texto' : ''}</small>
                </span>
              </button>
            </li>
          ))}
          {shown.length === 0 && <li className="mds-muted">Nenhum post com essa busca.</li>}
        </ul>
      </div>
      <div className="mds-gen-side">
        {current
          ? (
            <>
              <section className={`mds-card mds-chosen${current.thumb_url ? ' has-media' : ''}`} aria-label="Post escolhido">
                {current.thumb_url && (
                  <button type="button" className="mds-chosen-media" aria-label="Ver a imagem grande" onClick={() => setZoom(true)}>
                    <img src={current.thumb_url} alt={`Mídia atual de ${postName(current)}`} />
                    <span className="mds-chosen-zoom" aria-hidden="true"><Maximize2 size={14} /></span>
                  </button>
                )}
                <div className="mds-chosen-body">
                  <span className="mds-eyebrow">Post escolhido</span>
                  <strong>{postName(current)}</strong>
                  <small className="mds-chosen-count">
                    {current.media_count ? `Mídia atual · ${current.media_count} ${current.media_count === 1 ? 'arquivo' : 'arquivos'}` : 'Só texto, sem mídia ainda'}
                  </small>
                  {current.caption && <p>{current.caption}{current.caption.length >= 280 ? '…' : ''}</p>}
                </div>
              </section>
              {zoom && current.thumb_url && (
                <MediaZoom file={{ url: current.thumb_url, kind: 'image' }} code={current.code} label="Mídia atual do post" onClose={() => setZoom(false)} />
              )}
              <MediaRequests key={current.id} item={current} api={api} currentUser={currentUser} bots={data.bots} startOpen />
            </>
          )
          : <p className="mds-empty">Escolha um post na lista para pedir mídia a qualquer bot.</p>}
      </div>
    </div>
  );
}

export default function MediaStudio({ api, currentUser }) {
  const [tab, setTab] = useState('library');
  return (
    <div className="mds-page">
      <header className="mds-header">
        <div>
          <h1>Mídia</h1>
          <p>Tudo que os bots criaram e um lugar para pedir mídia nova para qualquer post.</p>
        </div>
        <div className="mds-tabs" role="tablist" aria-label="Mídia">
          <button type="button" role="tab" aria-selected={tab === 'library'} className={`mds-tab${tab === 'library' ? ' is-on' : ''}`} onClick={() => setTab('library')}>Biblioteca</button>
          <button type="button" role="tab" aria-selected={tab === 'generate'} className={`mds-tab${tab === 'generate' ? ' is-on' : ''}`} onClick={() => setTab('generate')}>Gerar mídia</button>
        </div>
      </header>
      {tab === 'library' ? <Library api={api} currentUser={currentUser} /> : <Generate api={api} currentUser={currentUser} />}
    </div>
  );
}
