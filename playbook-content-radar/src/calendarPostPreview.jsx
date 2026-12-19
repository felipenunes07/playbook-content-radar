// Prévia do post no Calendário Editorial: como ele aparece (ou vai aparecer)
// no LinkedIn, no Instagram ou no YouTube, com a mídia de verdade. Os números
// ficam no detalhe, acima da prévia.
import React, { useEffect, useState } from 'react';
import {
  ThumbsUp, MessageSquare, Repeat2, Send, Heart, MessageCircle, Bookmark, Globe2, ChevronLeft, ChevronRight,
} from 'lucide-react';
import victorPhoto from './assets/victor.png';
import { feedFold } from './production/botReview.js';

const IG_HANDLE = 'victor.baggio.ai';

function FoldedText({ text, lines, chars, prefix = null }) {
  const [open, setOpen] = useState(false);
  useEffect(() => { setOpen(false); }, [text]);
  if (!text) return null;
  const { head, folded } = feedFold(text, { lines, chars });
  return (
    <p className="cpp-text">
      {prefix}
      {open || !folded ? text : head}
      {folded && !open && <>{' '}<button type="button" onClick={() => setOpen(true)}>…mais</button></>}
      {folded && open && <><br /><button type="button" onClick={() => setOpen(false)}>ver menos</button></>}
    </p>
  );
}

function Media({ media, square = false }) {
  const [index, setIndex] = useState(0);
  const [broken, setBroken] = useState({});
  useEffect(() => { setIndex(0); setBroken({}); }, [media]);
  const list = media.filter((m) => !broken[m.src]);
  if (!list.length) return null;
  const current = list[Math.min(index, list.length - 1)];
  const many = list.length > 1;
  return (
    <div className={`cpp-media${square ? ' is-square' : ''}`}>
      {current.kind === 'video'
        ? <video key={current.src} src={current.src} poster={current.poster || undefined} controls playsInline preload="metadata" />
        : <img key={current.src} src={current.src} alt="" onError={() => setBroken((b) => ({ ...b, [current.src]: true }))} />}
      {many && (
        <>
          <button type="button" className="cpp-nav is-prev" disabled={index === 0} onClick={() => setIndex((i) => i - 1)} aria-label="Imagem anterior"><ChevronLeft size={16} /></button>
          <button type="button" className="cpp-nav is-next" disabled={index >= list.length - 1} onClick={() => setIndex((i) => i + 1)} aria-label="Próxima imagem"><ChevronRight size={16} /></button>
          <span className="cpp-count">{index + 1}/{list.length}</span>
        </>
      )}
    </div>
  );
}

const fmt = (n) => Number(n || 0).toLocaleString('pt-BR');

function LinkedinPost({ text, media, when }) {
  return (
    <div className="cpp cpp-linkedin">
      <header className="cpp-head">
        <img src={victorPhoto} alt="" />
        <div>
          <strong>Victor Baggio</strong>
          <span>Founder, Playbook Lab</span>
          <small>{when} · <Globe2 size={11} aria-hidden="true" /></small>
        </div>
      </header>
      <FoldedText text={text} lines={3} chars={210} />
      <Media media={media} />
      <footer className="cpp-bar" aria-hidden="true">
        <span><ThumbsUp size={15} /> Gostei</span>
        <span><MessageSquare size={15} /> Comentar</span>
        <span><Repeat2 size={15} /> Compartilhar</span>
        <span><Send size={15} /> Enviar</span>
      </footer>
    </div>
  );
}

function InstagramPost({ text, media }) {
  return (
    <div className="cpp cpp-instagram">
      <header className="cpp-head is-compact">
        <img src={victorPhoto} alt="" />
        <strong>{IG_HANDLE}</strong>
      </header>
      {media.length
        ? <Media media={media} square />
        : <div className="cpp-media is-square is-empty">Sem a imagem do post salva aqui</div>}
      <div className="cpp-ig-actions" aria-hidden="true">
        <Heart size={20} /><MessageCircle size={20} /><Send size={20} /><Bookmark size={20} className="is-end" />
      </div>
      <FoldedText text={text} lines={2} chars={125} prefix={<strong>{IG_HANDLE} </strong>} />
    </div>
  );
}

function YoutubeVideo({ title, text, media, metrics, when }) {
  return (
    <div className="cpp cpp-youtube">
      <Media media={media} />
      <h5 className="cpp-yt-title">{title}</h5>
      <div className="cpp-head is-compact">
        <img src={victorPhoto} alt="" />
        <div>
          <strong>Victor Baggio</strong>
          <small>{metrics?.views != null ? `${fmt(metrics.views)} visualizações · ` : ''}{when}</small>
        </div>
      </div>
      <div className="cpp-yt-desc"><FoldedText text={text} lines={3} chars={180} /></div>
    </div>
  );
}

function CommunityPost({ title, text, media, when }) {
  return (
    <div className="cpp cpp-comunidade">
      <header className="cpp-head">
        <img src={victorPhoto} alt="" />
        <div>
          <strong>Victor Baggio</strong>
          <span>Comunidade Playbook Lab · Whop</span>
          <small>{when}</small>
        </div>
      </header>
      <h5 className="cpp-yt-title">{title}</h5>
      <FoldedText text={text} lines={4} chars={260} />
      <Media media={media} />
    </div>
  );
}

/** item: entrada de calendarItems; media: [{ kind: 'image'|'video', src }]; text: legenda inteira. */
export default function CalendarPostPreview({ item, media, text }) {
  const when = item.status === 'agendado' ? `Agendado ${item.time || ''}`.trim() : item.time || 'Publicado';
  // Onde o título aparece à parte (YouTube, comunidade), a 1ª linha da legenda que o repete sai.
  const lines = String(text || '').split('\n');
  const repeatsTitle = lines[0].replace(/\*\*|__/g, '').trim() === (item.title || '').trim();
  const showsTitle = item.platform === 'youtube' || item.platform === 'comunidade';
  const body = showsTitle && repeatsTitle ? lines.slice(1).join('\n').trim() : text;
  if (item.platform === 'youtube') return <YoutubeVideo title={item.title} text={body} media={media} metrics={item.metrics} when={when} />;
  if (item.platform === 'comunidade') return <CommunityPost title={item.title} text={body} media={media} when={when} />;
  if (item.platform === 'instagram') return <InstagramPost text={body} media={media} />;
  return <LinkedinPost text={body} media={media} when={when} />;
}
