import React, { useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, ExternalLink, ThumbsDown, ThumbsUp } from 'lucide-react';
import { createYoutubeRadarApi, FILTERS, formatDay, formatFactor, formatViews } from './youtubeRadar.js';
import './youtubeRadar.css';

function IdeaCard({ idea, onVote, onComment, onStatus }) {
  const [comment, setComment] = useState(idea.vote_comment || '');
  useEffect(() => setComment(idea.vote_comment || ''), [idea.vote_comment]);
  const saveComment = () => {
    const next = comment.trim() || null;
    if (next !== (idea.vote_comment || null)) onComment(idea.id, next);
  };
  const vote = (value) => onVote(idea.id, idea.vote === value ? null : value);
  const views = formatViews(idea.views);
  const factor = formatFactor(idea.outlier_factor);

  return (
    <li className="yt-card" data-testid="yt-card">
      <a className="yt-thumb" href={idea.video_url} target="_blank" rel="noreferrer" aria-label={`Abrir ${idea.title} no YouTube`}>
        {idea.thumbnail_url ? <img src={idea.thumbnail_url} alt="" loading="lazy" /> : <span>YouTube</span>}
      </a>
      <div className="yt-body">
        <a className="yt-title" href={idea.video_url} target="_blank" rel="noreferrer">
          {idea.title} <ExternalLink size={13} />
        </a>
        <div className="yt-meta">
          {idea.channel_name && (idea.channel_url
            ? <a href={idea.channel_url} target="_blank" rel="noreferrer">{idea.channel_name}</a>
            : <span>{idea.channel_name}</span>)}
          {views && <span>{views}</span>}
          {factor && <span className="yt-factor">{factor}</span>}
          <span>Entrou em {formatDay(idea.created_at)}</span>
        </div>
        {idea.proposed_angle && (
          <p className="yt-angle"><strong>Ângulo para o Victor:</strong> {idea.proposed_angle}</p>
        )}
        {idea.why_it_worked && <p className="yt-why"><strong>Por que funcionou:</strong> {idea.why_it_worked}</p>}
        <div className="yt-actions">
          <button type="button" className={`yt-vote like${idea.vote === 'gostei' ? ' is-on' : ''}`} aria-pressed={idea.vote === 'gostei'} onClick={() => vote('gostei')}>
            <ThumbsUp size={15} /> Gostei
          </button>
          <button type="button" className={`yt-vote dislike${idea.vote === 'nao_gostei' ? ' is-on' : ''}`} aria-pressed={idea.vote === 'nao_gostei'} onClick={() => vote('nao_gostei')}>
            <ThumbsDown size={15} /> Não gostei
          </button>
          <button type="button" className="yt-archive" onClick={() => onStatus(idea.id, idea.status === 'arquivada' ? 'ativa' : 'arquivada')}>
            {idea.status === 'arquivada' ? <><ArchiveRestore size={15} /> Desarquivar</> : <><Archive size={15} /> Arquivar</>}
          </button>
        </div>
        <textarea
          aria-label={`Comentário sobre ${idea.title}`}
          placeholder="Comentário para o bot (opcional): o que fez gostar ou não"
          rows={2}
          value={comment}
          onChange={(e) => setComment(e.target.value)}
          onBlur={saveComment}
        />
      </div>
    </li>
  );
}

export default function YouTubeRadar({ client, currentUser, api: givenApi }) {
  const api = useMemo(() => givenApi || createYoutubeRadarApi(client), [givenApi, client]);
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('pending');

  useEffect(() => {
    let alive = true;
    api.list()
      .then((rows) => { if (alive) setIdeas(rows); })
      .catch(() => { if (alive) setError('Não consegui carregar as ideias. Recarregue a página.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [api]);

  const run = async (action) => {
    setError('');
    try {
      const row = await action();
      setIdeas((prev) => prev.map((i) => (i.id === row.id ? row : i)));
    } catch {
      setError('Não consegui salvar. Tente de novo.');
    }
  };

  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, ideas.filter(f.match).length]));
  const shown = ideas.filter(FILTERS.find((f) => f.id === filter).match);

  return (
    <section className="yt-page">
      <header>
        <h1>Radar Conteúdo YouTube</h1>
        <p>Vídeos que o Radar de Conteúdo achou. Marque se gostou: o bot aprende com os votos e os comentários.</p>
      </header>
      <div className="yt-filters" role="tablist">
        {FILTERS.map((f) => (
          <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'is-on' : ''} onClick={() => setFilter(f.id)}>
            {f.label} <span>{counts[f.id]}</span>
          </button>
        ))}
      </div>
      {error && <p className="yt-error" role="alert">{error}</p>}
      {loading ? <p className="yt-empty">Carregando…</p> : shown.length === 0 ? (
        <p className="yt-empty">{ideas.length === 0 ? 'Nenhuma ideia ainda. O Radar de Conteúdo manda as próximas.' : 'Nada aqui.'}</p>
      ) : (
        <ul className="yt-list">
          {shown.map((idea) => (
            <IdeaCard
              key={idea.id}
              idea={idea}
              onVote={(id, v) => run(() => api.vote(id, v, currentUser))}
              onComment={(id, c) => run(() => api.comment(id, c, currentUser))}
              onStatus={(id, s) => run(() => api.setStatus(id, s))}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
