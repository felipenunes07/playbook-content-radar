// "Já publiquei" (Felipe, 19/12/2026): o Victor postou direto no LinkedIn, fora
// do agendador do hub. Cola o link e o post vai para Publicado, de qualquer aba.
import React, { useState } from 'react';
import { Check, Loader2, Send } from 'lucide-react';
import { canReview } from './botReview.js';
import { publishableKind } from './PublishScheduler.jsx';
import './markPublished.css';

const OPEN_STATUSES = ['Aguardando Victor', 'Ajustar', 'Aprovado', 'Agendado'];
const isLink = (url) => /^https:\/\/[^/\s?#]+\S*$/.test(url);

/** Mostra o botão? Só antes de publicado, em post que vai para rede, e para quem revisa. */
export const canMarkPublished = (item, api, user) =>
  Boolean(item && api?.markPublished && publishableKind(item.content_kind) && OPEN_STATUSES.includes(item.status) && canReview(user));

export default function MarkPublished({ item, api, currentUser, onChanged }) {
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
