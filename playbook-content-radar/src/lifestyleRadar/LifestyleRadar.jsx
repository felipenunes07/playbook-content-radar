import React, { useEffect, useMemo, useState } from 'react';
import { Archive, ArchiveRestore, ChevronDown, MessageSquare, Search, ThumbsDown, ThumbsUp } from 'lucide-react';
import {
  createLifestyleRadarApi, engagement, FILTERS, FORMAT_LABELS, formatCount, formatDay, matchesSearch, parseGuide, PLATFORM_LABELS, postEmbed, SORTS,
} from './lifestyleRadar.js';
import '../youtubeRadar/youtubeRadar.css';
import './lifestyleRadar.css';

const COLUMNS = 7;

function VoteButtons({ idea, onVote }) {
  const vote = (value) => onVote(idea.id, idea.vote === value ? null : value);
  return (
    <div className="yt-vote-cell">
      <div className="yt-votes">
        <button type="button" aria-label="Gostei" title="Gostei: vira pauta de vídeo" aria-pressed={idea.vote === 'gostei'}
          className={`yt-vote like${idea.vote === 'gostei' ? ' is-on' : ''}`} onClick={() => vote('gostei')}>
          <ThumbsUp size={15} />
        </button>
        <button type="button" aria-label="Não gostei" title="Não gostei" aria-pressed={idea.vote === 'nao_gostei'}
          className={`yt-vote dislike${idea.vote === 'nao_gostei' ? ' is-on' : ''}`} onClick={() => vote('nao_gostei')}>
          <ThumbsDown size={15} />
        </button>
      </div>
      {idea.vote && idea.voted_by && <small>{idea.voted_by}</small>}
    </div>
  );
}

function Details({ idea, onComment, onStatus }) {
  const [comment, setComment] = useState(idea.vote_comment || '');
  useEffect(() => setComment(idea.vote_comment || ''), [idea.vote_comment]);
  const saveComment = () => {
    const next = comment.trim() || null;
    if (next !== (idea.vote_comment || null)) onComment(idea.id, next);
  };
  const archived = idea.status === 'arquivada';
  const embed = postEmbed(idea);
  const guide = parseGuide(idea.proposed_angle);
  const network = PLATFORM_LABELS[idea.platform] || idea.platform;
  return (
    <tr className="yt-detail-row">
      <td colSpan={COLUMNS}>
        <div className="ls-detail">
        {embed && (
          <div className={`ls-embed${embed.tall ? ' is-tall' : ''}`}>
            <iframe title={`Post no ${network}`} src={embed.src} loading="lazy" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen />
          </div>
        )}
        <div className="yt-detail">
          <section className="ls-guide">
            <h3>Como o Victor grava</h3>
            <p>{guide.idea || 'O bot não mandou ângulo.'}</p>
            {guide.steps.length > 0 && (
              <dl>
                {guide.steps.map((step) => (
                  <div key={step.label} className={step.label === 'Victor completa' ? 'is-todo' : undefined}>
                    <dt>{step.label}</dt>
                    <dd>{step.text}</dd>
                  </div>
                ))}
              </dl>
            )}
          </section>
          <section>
            <h3>Gancho do post</h3>
            <p>{idea.hook || 'O bot não mandou o gancho.'}</p>
          </section>
          <section>
            <h3>Por que viralizou</h3>
            <p>{idea.why_it_worked || 'O bot não explicou.'}</p>
          </section>
          <section className="yt-detail-comment">
            <h3>Comentário para o bot</h3>
            <textarea
              aria-label={`Comentário sobre ${idea.title}`}
              placeholder="O que fez gostar ou não. O bot lê e ajusta o que procura."
              rows={3}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              onBlur={saveComment}
            />
          </section>
        </div>
        </div>
        <div className="yt-detail-foot">
          <span>
            Chegou em {formatDay(idea.created_at)}
            {idea.vote && idea.voted_by ? ` · voto de ${idea.voted_by}${idea.voted_at ? ` em ${formatDay(idea.voted_at)}` : ''}` : ''}
          </span>
          <button type="button" className="yt-ghost" onClick={() => onStatus(idea.id, archived ? 'ativa' : 'arquivada')}>
            {archived ? <><ArchiveRestore size={14} /> Desarquivar</> : <><Archive size={14} /> Arquivar</>}
          </button>
        </div>
      </td>
    </tr>
  );
}

function IdeaRow({ idea, open, onToggle, onVote, onComment, onStatus }) {
  const platform = PLATFORM_LABELS[idea.platform] || idea.platform;
  const total = formatCount(engagement(idea));
  const detail = [idea.likes != null && `${formatCount(idea.likes)} curtidas`, idea.comments != null && `${formatCount(idea.comments)} coment.`]
    .filter(Boolean).join(' · ');
  return (
    <>
      <tr className={open ? 'yt-row is-open' : 'yt-row'}>
        <td className="yt-video-cell">
          <div className="yt-video">
            <a className="yt-thumb" href={idea.post_url} target="_blank" rel="noreferrer" aria-label={`Abrir ${idea.title} no ${platform}`}>
              {idea.thumbnail_url ? <img src={idea.thumbnail_url} alt="" loading="lazy" /> : <span>{platform}</span>}
            </a>
            <div className="yt-video-text">
              <a className="yt-title" data-title="1" href={idea.post_url} target="_blank" rel="noreferrer">{idea.title}</a>
              <div className="yt-channel">
                {idea.author_name && (idea.author_url
                  ? <a href={idea.author_url} target="_blank" rel="noreferrer">{idea.author_name}</a>
                  : <span>{idea.author_name}</span>)}
                {idea.vote_comment && <MessageSquare size={12} aria-label="Tem comentário" role="img" />}
              </div>
            </div>
          </div>
        </td>
        <td data-label="Rede">
          <div className="ls-net">
            <span className={`ls-pill is-${idea.platform}`}>{platform}</span>
            {idea.format && <small>{FORMAT_LABELS[idea.format] || idea.format}</small>}
          </div>
        </td>
        <td className="yt-num" data-label="Engajamento">
          {total ? <div className="ls-eng"><span>{total}</span>{detail && <small>{detail}</small>}</div> : '—'}
          {idea.views != null && <div className="ls-eng"><small>{formatCount(idea.views)} views</small></div>}
        </td>
        <td className="yt-date" data-label="Publicado">{idea.published_at ? formatDay(idea.published_at) : '—'}</td>
        <td className="yt-angle" data-label="Como o Victor grava"><span>{parseGuide(idea.proposed_angle).idea || '—'}</span></td>
        <td data-label="Voto"><VoteButtons idea={idea} onVote={onVote} /></td>
        <td className="yt-toggle-cell">
          <button type="button" className="yt-toggle" aria-label={`Detalhes de ${idea.title}`} aria-expanded={open} onClick={onToggle}>
            <ChevronDown size={16} />
          </button>
        </td>
      </tr>
      {open && <Details idea={idea} onComment={onComment} onStatus={onStatus} />}
    </>
  );
}

const EMPTY = {
  pending: 'Nada para votar agora.',
  gostei: 'Nenhuma ideia com Gostei ainda.',
  nao_gostei: 'Nenhuma ideia com Não gostei ainda.',
  all: 'Nada aqui.',
  archived: 'Nada arquivado.',
};

export default function LifestyleRadar({ client, currentUser, api: givenApi }) {
  const api = useMemo(() => givenApi || createLifestyleRadarApi(client), [givenApi, client]);
  const [ideas, setIdeas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('pending');
  const [platform, setPlatform] = useState('');
  const [sort, setSort] = useState(SORTS[0].id);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState(null);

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

  const pickFilter = (id) => { setFilter(id); setOpenId(null); };
  const onNetwork = ideas.filter((i) => !platform || i.platform === platform);
  const counts = Object.fromEntries(FILTERS.map((f) => [f.id, onNetwork.filter(f.match).length]));
  const networks = Object.keys(PLATFORM_LABELS).filter((p) => ideas.some((i) => i.platform === p));
  const compare = SORTS.find((s) => s.id === sort).compare;
  const shown = onNetwork
    .filter(FILTERS.find((f) => f.id === filter).match)
    .filter((idea) => matchesSearch(idea, query))
    .sort(compare);

  const emptyText = ideas.length === 0 ? 'Nenhuma ideia ainda. O Radar Lifestyle manda as próximas.'
    : query.trim() ? 'Nada com essa busca.' : EMPTY[filter];

  return (
    <section className="yt-page ls-page">
      <header className="yt-head">
        <h1>Radar Lifestyle</h1>
        <p>Posts de lifestyle que viralizaram no LinkedIn, no X, no Instagram e no TikTok, com a ideia de como o Victor grava a versão dele. Gostei vira pauta de vídeo; o bot aprende com os votos e os comentários.</p>
      </header>

      <div className="yt-toolbar">
        <div className="yt-filters" role="tablist" aria-label="Filtrar ideias">
          {FILTERS.map((f) => (
            <button key={f.id} type="button" role="tab" aria-selected={filter === f.id} className={filter === f.id ? 'is-on' : ''} onClick={() => pickFilter(f.id)}>
              {f.label} <span>{counts[f.id]}</span>
            </button>
          ))}
        </div>
        <div className="yt-tools">
          <label className="yt-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" aria-label="Buscar" placeholder="Buscar post, autor ou ângulo" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {networks.length > 1 && (
            <label className="yt-sort">
              <span>Rede</span>
              <select aria-label="Rede" value={platform} onChange={(e) => setPlatform(e.target.value)}>
                <option value="">Todas</option>
                {networks.map((p) => <option key={p} value={p}>{PLATFORM_LABELS[p]}</option>)}
              </select>
            </label>
          )}
          <label className="yt-sort">
            <span>Ordenar</span>
            <select aria-label="Ordenar" value={sort} onChange={(e) => setSort(e.target.value)}>
              {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
          </label>
        </div>
      </div>

      {error && <p className="yt-error" role="alert">{error}</p>}

      {loading ? <p className="yt-empty">Carregando…</p> : shown.length === 0 ? (
        <p className="yt-empty">{emptyText}</p>
      ) : (
        <div className="yt-table-wrap">
          <table className="yt-table" aria-label="Ideias de lifestyle">
            <thead>
              <tr>
                <th scope="col">Post</th>
                <th scope="col">Rede</th>
                <th scope="col" className="yt-num">Engajamento</th>
                <th scope="col">Publicado</th>
                <th scope="col">Como o Victor grava</th>
                <th scope="col">Voto</th>
                <th scope="col" aria-label="Detalhes" />
              </tr>
            </thead>
            <tbody>
              {shown.map((idea) => (
                <IdeaRow
                  key={idea.id}
                  idea={idea}
                  open={openId === idea.id}
                  onToggle={() => setOpenId(openId === idea.id ? null : idea.id)}
                  onVote={(id, v) => run(() => api.vote(id, v, currentUser))}
                  onComment={(id, c) => run(() => api.comment(id, c, currentUser))}
                  onStatus={(id, s) => run(() => api.setStatus(id, s))}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
