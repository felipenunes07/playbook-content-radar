import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import victorPhoto from '../assets/victor.png';
import DownloadButton from './DownloadButton.jsx';
import { mediaSrc, youtubePairs } from './botReview.js';
import './youtubeCovers.css';

// Página YouTube: as 5 capas com os 5 títulos, como no início do YouTube.
// Um clique escolhe o par (capa + título); a escolha vai junto com a decisão.
export default function YoutubeCovers({ item, cover, onPick, disabled = false }) {
  const pairs = youtubePairs(item);
  const [copied, setCopied] = useState(false);
  if (!pairs.length) return <p className="ytc-empty">O bot ainda não mandou as capas.</p>;
  const chosen = pairs.findIndex((p) => p.cover.path === cover);
  const copy = async (text) => {
    try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* sem clipboard */ }
  };

  return (
    <section className="ytc" aria-label="Capas e títulos">
      <p className="ytc-hint">{chosen >= 0 ? `Capa ${chosen + 1} escolhida.` : 'Clique na capa que você quer.'}</p>
      <ol className="ytc-grid">
        {pairs.map((p, i) => {
          const on = i === chosen;
          const src = mediaSrc(p.cover);
          return (
            <li key={p.cover.path || i} className={on ? 'is-on' : ''}>
              <button type="button" className="ytc-card" aria-pressed={on} disabled={disabled}
                aria-label={`Escolher a capa ${i + 1}`} onClick={() => onPick(on ? null : p.cover.path)}>
                <span className="ytc-thumb">
                  {src ? <img src={src} alt="" loading="lazy" /> : <span className="ytc-missing">Sem imagem</span>}
                  {on && <span className="ytc-check" aria-hidden="true"><Check size={16} /></span>}
                </span>
                <span className="ytc-meta">
                  <img className="ytc-avatar" src={victorPhoto} alt="" />
                  <span>
                    <span className="ytc-title">{p.title}</span>
                    <span className="ytc-channel">Victor Baggio AI</span>
                  </span>
                </span>
              </button>
              {on && (
                <div className="ytc-actions">
                  <DownloadButton file={p.cover} code={item.code} label="Baixar a capa" />
                  <button type="button" className="ytc-copy" onClick={() => copy(p.title)}>
                    {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar título'}
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}
