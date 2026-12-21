import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import victorPhoto from '../assets/victor.png';
import DownloadButton from './DownloadButton.jsx';
import { mediaSrc, youtubePairs } from './botReview.js';
import './youtubeCovers.css';

// Página YouTube: as 5 capas com os 5 títulos, do jeito que aparecem no
// início do YouTube. Um clique escolhe o par; o título pode ser trocado por
// outro da lista. A escolha vai junto com a decisão.
export default function YoutubeCovers({ item, cover, titleIndex, onPick, onTitle, disabled = false }) {
  const pairs = youtubePairs(item);
  const [copied, setCopied] = useState(false);
  if (!pairs.length) return <p className="ytc-empty">O bot ainda não mandou as capas.</p>;
  const chosen = pairs.findIndex((p) => p.cover.path === cover);
  const t = Number.isInteger(titleIndex) && pairs[titleIndex] ? titleIndex : chosen;
  const title = t >= 0 ? pairs[t].title : '';
  const copy = async () => {
    try { await navigator.clipboard.writeText(title); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sem clipboard */ }
  };

  return (
    <section className="ytc" aria-label="Capas e títulos">
      <header className="ytc-head">
        <strong>{pairs.length} capas</strong>
        <span>{chosen >= 0 ? `Escolhida: capa ${chosen + 1} com o título ${t + 1}` : 'Escolha a capa para aprovar'}</span>
      </header>
      <ol className="ytc-grid">
        {pairs.map((p, i) => {
          const on = i === chosen;
          const src = mediaSrc(p.cover);
          return (
            <li key={p.cover.path || i}>
              <button type="button" className={`ytc-card${on ? ' is-on' : ''}`} aria-pressed={on} disabled={disabled}
                aria-label={`Escolher a capa ${i + 1}`} onClick={() => { onPick(p.cover.path); onTitle(null); }}>
                <span className="ytc-thumb">
                  {src ? <img src={src} alt="" loading="lazy" /> : <span className="ytc-missing">Sem imagem</span>}
                  <span className="ytc-num" aria-hidden="true">{on ? <Check size={13} /> : i + 1}</span>
                </span>
                <span className="ytc-meta">
                  <img className="ytc-avatar" src={victorPhoto} alt="" />
                  <span>
                    <span className="ytc-title">{on ? title : p.title}</span>
                    <span className="ytc-channel">Victor Baggio AI</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      {chosen >= 0 && (
        <div className="ytc-pick">
          <div className="ytc-pick-head">
            <strong>Título</strong>
            <span className={title.length > 70 ? 'is-long' : ''}>{title.length} caracteres</span>
          </div>
          <div className="ytc-titles" role="radiogroup" aria-label="Título">
            {pairs.map((p, i) => (
              <label key={i} className={i === t ? 'is-on' : ''}>
                <input type="radio" name="ytc-title" checked={i === t} disabled={disabled} onChange={() => onTitle(i)} />
                <span>{p.title}</span>
              </label>
            ))}
          </div>
          <div className="ytc-actions">
            <DownloadButton file={pairs[chosen].cover} code={item.code} label="Baixar a capa" />
            <button type="button" className="ytc-copy" onClick={copy}>
              {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar título'}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
