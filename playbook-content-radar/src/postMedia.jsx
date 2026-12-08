import React, { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

// Post inteiro das ideias do Garimpo: o texto todo (com "ver mais") e a lista
// de mídias na ordem do post. GIF e vídeo rodam em loop, sem som; imagem vai
// inteira, sem corte.

export const MEDIA_TYPES = ['image', 'gif', 'video'];
export const TEXT_PREVIEW_LINES = 8;
export const TEXT_PREVIEW_CHARS = 600;

// Lista vinda do banco -> só itens válidos, na ordem do post.
export function normalizeMedia(media) {
  if (!Array.isArray(media)) return [];
  return media
    .map((raw, index) => {
      const item = raw && typeof raw === 'object' ? raw : {};
      const order = Number(item.order);
      return {
        type: item.type,
        url: typeof item.url === 'string' ? item.url.trim() : '',
        order: item.order != null && Number.isFinite(order) ? order : index,
      };
    })
    .filter(item => MEDIA_TYPES.includes(item.type) && /^https:\/\//i.test(item.url))
    .sort((a, b) => a.order - b.order);
}

// GIF que o LinkedIn virou mp4, ou vídeo: toca num <video>. Um .gif de verdade
// já anima sozinho num <img>.
export function playsAsVideo(item) {
  if (!item) return false;
  if (/\.(mp4|webm)(\?|#|$)/i.test(item.url) || /dms\.licdn\.com\/playlist/i.test(item.url)) return true;
  return item.type === 'video';
}

// Texto longo -> prévia curta + se foi cortado.
export function previewText(text, maxLines = TEXT_PREVIEW_LINES, maxChars = TEXT_PREVIEW_CHARS) {
  const full = String(text || '');
  const lines = full.split('\n');
  let short = lines.length > maxLines ? lines.slice(0, maxLines).join('\n') : full;
  if (short.length > maxChars) {
    const cut = short.slice(0, maxChars);
    const lastSpace = cut.lastIndexOf(' ');
    short = lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut;
  }
  short = short.replace(/\s+$/, '');
  return { short, truncated: short.length < full.trim().length };
}

export function PostText({ text, startOpen = false }) {
  const [open, setOpen] = useState(startOpen);
  useEffect(() => { setOpen(startOpen); }, [text, startOpen]);
  const { short, truncated } = previewText(text);

  if (!truncated) return <div className="li-post-text-body">{text || ''}</div>;
  return (
    <div className="li-post-text-body">
      {open ? text : short}
      {!open && '… '}
      <button
        type="button"
        className="li-post-see-more"
        onPointerDownCapture={(e) => e.stopPropagation()}
        onClick={(e) => { e.stopPropagation(); setOpen(o => !o); }}
      >
        {open ? ' ver menos' : 'ver mais'}
      </button>
    </div>
  );
}

function MediaItem({ item, onOpen, label }) {
  if (playsAsVideo(item)) {
    return (
      <video
        className="li-post-image li-gallery-media"
        src={item.url}
        autoPlay
        muted
        loop
        playsInline
        aria-label={label}
        onClick={() => onOpen && onOpen(item)}
      />
    );
  }
  return (
    <img
      className="li-post-image li-gallery-media"
      src={item.url}
      alt={label}
      onClick={() => onOpen && onOpen(item)}
    />
  );
}

export function PostMediaGallery({ media, onOpen }) {
  const items = normalizeMedia(media);
  const [index, setIndex] = useState(0);
  const key = items.map(i => i.url).join('|');
  useEffect(() => { setIndex(0); }, [key]);

  if (items.length === 0) return null;
  const current = items[Math.min(index, items.length - 1)];
  const many = items.length > 1;
  const go = (step) => (e) => {
    e.stopPropagation();
    setIndex(i => (i + step + items.length) % items.length);
  };
  const stop = (e) => e.stopPropagation();

  return (
    <div className="li-post-image-wrap li-gallery" data-testid="post-gallery">
      <MediaItem item={current} onOpen={onOpen} label={`Mídia ${index + 1} de ${items.length} do post`} />
      {many && (
        <>
          <button type="button" className="li-gallery-nav prev" aria-label="Mídia anterior" onPointerDownCapture={stop} onClick={go(-1)}>
            <ChevronLeft size={20} />
          </button>
          <button type="button" className="li-gallery-nav next" aria-label="Próxima mídia" onPointerDownCapture={stop} onClick={go(1)}>
            <ChevronRight size={20} />
          </button>
          <span className="li-gallery-count">{index + 1}/{items.length}</span>
        </>
      )}
    </div>
  );
}
