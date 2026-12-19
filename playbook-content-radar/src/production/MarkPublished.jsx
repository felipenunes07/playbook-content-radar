// "Já publiquei" (Felipe, 19/12/2026): o Victor postou direto no LinkedIn, fora
// do agendador do hub. Cola o link e o post vai para Publicado, de qualquer aba.
import React, { useState } from 'react';
import { Check, Loader2, RotateCcw, Send } from 'lucide-react';
import { canReview } from './botReview.js';
import { publishableKind } from './PublishScheduler.jsx';
import './markPublished.css';

const OPEN_STATUSES = ['Aguardando Victor', 'Ajustar', 'Aprovado', 'Agendado'];
const isLink = (url) => /^https:\/\/[^/\s?#]+\S*$/.test(url);

/** Marcado à mão no hub (Já publiquei): dá para desfazer. Publicado pelo agendador ou bot, não. */
const canUndo = (item, api) => Boolean(item?.status === 'Published' && item.published_by_hand && api?.unmarkPublished);

/** Mostra o bloco? Antes de publicado (Já publiquei) ou publicado à mão (Desfazer), para quem revisa. */
export const canMarkPublished = (item, api, user) =>
  Boolean(item && publishableKind(item.content_kind) && canReview(user)
    && ((api?.markPublished && OPEN_STATUSES.includes(item.status)) || canUndo(item, api)));

// Desfazer (Felipe, 19/12/2026): marcou como publicado sem ter publicado.
function UndoPublished({ item, api, currentUser, onChanged }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const undo = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.unmarkPublished({ id: item.id, reviewer: currentUser });
      onChanged?.();
    } catch (e) {
      setError(e?.message || 'Não consegui desfazer.');
      setBusy(false);
    }
  };
  return (
    <section className="mkp" aria-label="Marcado como publicado no hub">
      <p className="mkp-title">Marcado como publicado no hub</p>
      {!asking ? (
        <>
          <p className="mkp-muted">Marcou por engano? O post volta para a etapa em que estava, sem o link.</p>
          <button type="button" className="mkp-pill" onClick={() => setAsking(true)}><RotateCcw size={14} aria-hidden="true" /> Desfazer</button>
        </>
      ) : (
        <>
          <p className="mkp-muted">Voltar o post para antes de publicado?</p>
          <div className="mkp-actions">
            <button type="button" className="mkp-pill is-primary" disabled={busy} onClick={undo}>
              {busy ? <Loader2 size={14} className="mkp-spin" aria-hidden="true" /> : <RotateCcw size={14} aria-hidden="true" />} Sim, desfazer
            </button>
            <button type="button" className="mkp-link" disabled={busy} onClick={() => setAsking(false)}>Não</button>
          </div>
        </>
      )}
      {error && <p className="mkp-msg is-error" role="alert">{error}</p>}
    </section>
  );
}

export default function MarkPublished(props) {
  return props.item?.status === 'Published' ? <UndoPublished {...props} /> : <MarkAsPublished {...props} />;
}

function MarkAsPublished({ item, api, currentUser, onChanged }) {
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const link = url.trim();

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await api.markPublished({ id: item.id, reviewer: currentUser, published_url: link });
      setMsg({ tone: 'ok', text: 'Marcado como publicado. O post foi para a aba Publicado.' });
      setOpen(false);
      onChanged?.();
    } catch (e) {
      setMsg({ tone: 'error', text: e?.message || 'Não consegui marcar como publicado.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="mkp" aria-label="Já publicou por fora?">
      <p className="mkp-title">Já publicou por fora?</p>
      {!open && msg?.tone !== 'ok' && (
        <>
          <p className="mkp-muted">Postou direto no LinkedIn? Cole o link e o post vai para Publicado.</p>
          <button type="button" className="mkp-pill" onClick={() => setOpen(true)}><Check size={14} aria-hidden="true" /> Já publiquei</button>
        </>
      )}
      {open && (
        <div className="mkp-form">
          <label className="mkp-field">
            <span>Link do post publicado</span>
            <input type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.linkedin.com/feed/update/..." autoFocus />
          </label>
          <div className="mkp-actions">
            <button type="button" className="mkp-pill is-primary" disabled={busy || !isLink(link)} onClick={save}>
              {busy ? <Loader2 size={14} className="mkp-spin" aria-hidden="true" /> : <Send size={14} aria-hidden="true" />} Marcar como publicado
            </button>
            <button type="button" className="mkp-link" disabled={busy} onClick={() => setOpen(false)}>Cancelar</button>
          </div>
        </div>
      )}
      {msg && <p className={`mkp-msg is-${msg.tone}`} role={msg.tone === 'error' ? 'alert' : 'status'}>{msg.text}</p>}
    </section>
  );
}
