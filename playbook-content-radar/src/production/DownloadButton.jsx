// Baixar qualquer mídia do hub (Felipe, 19/12/2026): imagem, GIF, vídeo ou PDF,
// no arquivo original e com o nome do post. Arquivo do Supabase baixa direto
// (?download=); link de fora abre em outra aba.
import React from 'react';
import { Download } from 'lucide-react';
import { downloadHref } from './botReview.js';
import './downloadButton.css';

/** "GIF", "vídeo", "PDF" ou "imagem", pelo tipo e pela extensão do arquivo. */
export function mediaWord(file) {
  const name = String(file?.path || file?.url || file?.signed_url || '').split('?')[0];
  if (file?.mime === 'image/gif' || /\.gif$/i.test(name)) return 'GIF';
  if (file?.kind === 'video') return 'vídeo';
  if (file?.kind === 'document' || /\.pdf$/i.test(name)) return 'PDF';
  return 'imagem';
}

export default function DownloadButton({ file, code = '', label = null, compact = false, className = '' }) {
  const href = downloadHref(file, code);
  if (!href) return null;
  const word = mediaWord(file);
  const text = label ?? `Baixar ${word === 'imagem' ? 'a' : 'o'} ${word}`;
  return (
    <a className={`dlb${compact ? ' is-compact' : ''}${className ? ` ${className}` : ''}`} href={href} download target="_blank" rel="noreferrer"
      aria-label={text} title={text} onClick={(e) => e.stopPropagation()}>
      <Download size={14} aria-hidden="true" />{!compact && <span>{text}</span>}
    </a>
  );
}
