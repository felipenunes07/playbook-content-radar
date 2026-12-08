import React, { useState } from 'react';
import { Send } from 'lucide-react';
import { canReview } from '../production/botReview.js';
import { detectPlatform, FORMATS, normalizeUrl, PLATFORM_LABEL } from './referencesApi.js';
import './references.css';

/** Formulário de referência: na página Referências e no botão da Revisão dos bots. */
export default function ReferenceForm({ api, currentUser, onSent, autoFocus = false }) {
  const [url, setUrl] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [note, setNote] = useState('');
  const [format, setFormat] = useState('reels');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  if (!canReview(currentUser)) {
    return <p className="ref-form-locked">Só o Victor e o Felipe mandam referência para o bot.</p>;
  }

  const platform = url.trim() ? detectPlatform(normalizeUrl(url)) : null;
  const empty = !url.trim() && !pastedText.trim();

  const submit = async (event) => {
    event.preventDefault();
    if (empty || sending) return;
    setSending(true);
    setError('');
    try {
      const result = await api.send({ url: normalizeUrl(url), pastedText, note, format, reviewer: currentUser });
      setUrl('');
      setPastedText('');
      setNote('');
      onSent?.(result.reference, result.notified);
    } catch (err) {
      setError(`Não consegui mandar. ${err?.message || 'Tente de novo.'}`);
    } finally {
      setSending(false);
    }
  };

  return (
    <form className="ref-form" onSubmit={submit}>
      <div className="ref-form-row">
        <label className="ref-field ref-field-url">
          <span>Link do conteúdo</span>
          <div className="ref-url">
            <input
              aria-label="Link do conteúdo"
              placeholder="youtube.com/…, linkedin.com/…, instagram.com/…, x.com/…"
              value={url}
              autoFocus={autoFocus}
              onChange={(e) => setUrl(e.target.value)}
            />
            {platform && <span className={`ref-platform is-${platform}`}>{PLATFORM_LABEL[platform]}</span>}
          </div>
        </label>
      </div>
      <label className="ref-field">
        <span>Texto do conteúdo <em>(opcional)</em></span>
        <textarea
          aria-label="Texto do conteúdo (opcional)"
          rows={4}
          placeholder="Cole o texto do post, a legenda ou o roteiro. Post do LinkedIn e do Instagram costuma abrir só logado: com o texto aqui o bot não fica sem ler."
          value={pastedText}
          onChange={(e) => setPastedText(e.target.value)}
        />
      </label>
      <label className="ref-field">
        <span>O que você gostou ou quer no roteiro <em>(opcional)</em></span>
        <textarea
          aria-label="O que você gostou ou quer no roteiro (opcional)"
          rows={2}
          placeholder="Ex.: o gancho do começo; virar um Reels curto com a nossa visão."
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>
      <div className="ref-form-foot">
        <div className="ref-formats" role="radiogroup" aria-label="Formato">
          {FORMATS.map(([value, label]) => (
            <button key={value} type="button" role="radio" aria-checked={format === value}
              className={format === value ? 'is-on' : ''} onClick={() => setFormat(value)}>
              {label}
            </button>
          ))}
        </div>
        <button type="submit" className="ref-send" disabled={empty || sending}>
          <Send size={14} /> {sending ? 'Mandando…' : 'Mandar para o Showrunner'}
        </button>
      </div>
      {error && <p className="ref-error" role="alert">{error}</p>}
    </form>
  );
}
