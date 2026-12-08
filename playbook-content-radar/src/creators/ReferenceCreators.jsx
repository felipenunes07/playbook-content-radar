import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ExternalLink, Pause, Play, Plus } from 'lucide-react';
import { createReferenceCreatorsApi, parseCreatorHandle, profileUrl, sortCreators } from './referenceCreators.js';
import './referenceCreators.css';

const IDIOMAS = [['pt', 'Português'], ['en', 'Inglês']];
const IDIOMA_LABEL = Object.fromEntries(IDIOMAS);

const DAY = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });
const formatDay = (iso) => (iso ? DAY.format(new Date(iso)) : '');
const initials = (text) => String(text || '?').replace(/^@/, '').split(/[\s._]+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

function Avatar({ creator }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [creator.foto_url]);
  const name = creator.nome || creator.handle;
  return (
    <span className={`creator-avatar${creator.foto_url && !broken ? ' has-photo' : ''}`}>
      {creator.foto_url && !broken
        ? <img src={creator.foto_url} alt={`Foto de ${name}`} referrerPolicy="no-referrer" onError={() => setBroken(true)} />
        : <span aria-hidden="true">{initials(name)}</span>}
    </span>
  );
}

function CreatorRow({ creator, onSave }) {
  const [observacao, setObservacao] = useState(creator.observacao || '');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setObservacao(creator.observacao || ''), [creator.observacao]);
  // o campo cresce com o texto, sem barra de rolagem dentro da linha
  const noteRef = useRef(null);
  useLayoutEffect(() => {
    const el = noteRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [observacao]);

  const saveNote = () => {
    const next = observacao.trim() || null;
    if (next !== (creator.observacao || null)) onSave(creator.id, { observacao: next });
  };
  const confirmHandle = () => {
    const handle = parseCreatorHandle(link);
    if (!handle) { setError('Não reconheci esse perfil. Cole o link do Instagram ou o @.'); return; }
    setError('');
    const patch = { handle, url: profileUrl(handle), ativo: true };
    // a nota do cadastro inicial ("a confirmar") perde o sentido quando o perfil chega
    if ((creator.observacao || '').startsWith('Perfil do Instagram a confirmar')) patch.observacao = null;
    onSave(creator.id, patch);
  };
  const name = creator.nome || `@${creator.handle}`;

  return (
    <tr className={`creator-row${creator.ativo ? '' : ' is-paused'}`} data-testid="creator-row">
      <td className="creator-who-cell">
        <div className="creator-who">
        <Avatar creator={creator} />
        <div className="creator-who-text">
          <strong>{name}</strong>
          {creator.handle ? (
            <a href={creator.url || profileUrl(creator.handle)} target="_blank" rel="noreferrer">
              @{creator.handle} <ExternalLink size={11} />
            </a>
          ) : <span className="creator-missing">perfil a confirmar</span>}
        </div>
        </div>
      </td>
      <td className="creator-lang" data-label="Idioma">{IDIOMA_LABEL[creator.idioma] || '—'}</td>
      <td className="creator-note" data-label="O que os bots devem olhar">
        {!creator.handle && (
          <div className="creator-confirm">
            <input
              aria-label={`Link do Instagram de ${creator.nome || 'criador'}`}
              placeholder="Cole o link do Instagram para ativar"
              value={link}
              onChange={(e) => setLink(e.target.value)}
            />
            <button type="button" onClick={confirmHandle}>Confirmar</button>
            {error && <p className="creator-error" role="alert">{error}</p>}
          </div>
        )}
        <textarea
          ref={noteRef}
          aria-label={`Por que acompanhar ${creator.nome || creator.handle}`}
          placeholder="Escreva o que os bots devem olhar: tema, formato, gancho…"
          rows={2}
          value={observacao}
          onChange={(e) => setObservacao(e.target.value)}
          onBlur={saveNote}
        />
      </td>
      <td className="creator-by" data-label="Adicionado por">
        {creator.adicionado_por || '—'}
        {creator.created_at && <small>{formatDay(creator.created_at)}</small>}
      </td>
      <td className="creator-action">
        {!creator.ativo && <span className="creator-tag paused">pausado</span>}
        <button
          type="button"
          className={`creator-toggle${creator.ativo ? '' : ' is-activate'}`}
          disabled={!creator.handle}
          title={creator.handle ? undefined : 'Confirme o perfil para ativar'}
          onClick={() => onSave(creator.id, { ativo: !creator.ativo })}
        >
          {creator.ativo ? <><Pause size={13} /> Pausar</> : <><Play size={13} /> Ativar</>}
        </button>
      </td>
    </tr>
  );
}

export default function ReferenceCreators({ client, currentUser, api: givenApi, embedded = false }) {
  const api = useMemo(() => givenApi || createReferenceCreatorsApi(client), [givenApi, client]);
  const [creators, setCreators] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [link, setLink] = useState('');
  const [nome, setNome] = useState('');
  const [idioma, setIdioma] = useState('en');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    api.list()
      .then((rows) => { if (alive) setCreators(rows); })
      .catch(() => { if (alive) setError('Não consegui carregar a lista. Recarregue a página.'); })
      .finally(() => { if (alive) setLoading(false); });
    fetchPhotos(() => alive);
    return () => { alive = false; };
  }, [api]);

  // Foto que falta chega pela função creator-photos (Bright Data). Sem foto, a
  // tela mostra as iniciais; erro aqui não atrapalha nada.
  async function fetchPhotos(isAlive = () => true) {
    try {
      const { saved } = (await api.refreshPhotos?.()) || {};
      if (saved > 0 && isAlive()) setCreators(await api.list());
    } catch { /* fica com as iniciais */ }
  }

  const replace = (row) => setCreators((prev) => sortCreators(prev.map((c) => (c.id === row.id ? row : c))));

  const save = async (id, patch) => {
    setError('');
    try { replace(await api.update(id, patch)); }
    catch (err) {
      setError(err?.code === '23505' ? 'Esse perfil já está na lista.' : 'Não consegui salvar. Tente de novo.');
    }
  };

  const add = async (event) => {
    event.preventDefault();
    const handle = parseCreatorHandle(link);
    if (!handle) { setError('Não reconheci esse perfil. Cole o link do Instagram (instagram.com/fulano) ou o @fulano.'); return; }
    const existing = creators.find((c) => c.handle === handle);
    if (existing) {
      if (existing.ativo) setError(`@${handle} já está na lista.`);
      else { await save(existing.id, { ativo: true }); setLink(''); }
      return;
    }
    setSaving(true);
    setError('');
    try {
      const row = await api.add({ handle, nome: nome.trim(), idioma, adicionadoPor: currentUser });
      setCreators((prev) => sortCreators([...prev, row]));
      setLink('');
      setNome('');
      fetchPhotos();
    } catch (err) {
      setError(err?.code === '23505' ? `@${handle} já está na lista.` : 'Não consegui adicionar. Tente de novo.');
    } finally {
      setSaving(false);
    }
  };

  const ativos = creators.filter((c) => c.ativo).length;
  const pausados = creators.length - ativos;
  const count = `${ativos} ativo${ativos === 1 ? '' : 's'}${pausados ? ` · ${pausados} pausado${pausados === 1 ? '' : 's'}` : ''}`;

  return (
    <section className={`creators-page${embedded ? ' is-embedded' : ''}`}>
      {embedded ? (
        <p className="creators-intro">Perfis do Instagram que os bots leem todo dia para trazer ideias de roteiro. Diga o que olhar em cada um; para tirar alguém, pause, nada é apagado.</p>
      ) : (
        <header className="creators-head">
          <h1>Criadores de referência</h1>
          <p>Perfis do Instagram que os bots leem todo dia para trazer ideias de roteiro. Diga o que olhar em cada um; para tirar alguém, pause, nada é apagado.</p>
        </header>
      )}

      <form className="creators-add" onSubmit={add}>
        <span className="creators-add-label">Adicionar criador</span>
        <input aria-label="Link do Instagram" placeholder="instagram.com/fulano ou @fulano" value={link} onChange={(e) => setLink(e.target.value)} />
        <input aria-label="Nome" placeholder="Nome (opcional)" value={nome} onChange={(e) => setNome(e.target.value)} />
        <select aria-label="Idioma" value={idioma} onChange={(e) => setIdioma(e.target.value)}>
          {IDIOMAS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="submit" disabled={saving || !link.trim()}><Plus size={14} /> Adicionar</button>
      </form>
      {error && <p className="creator-error" role="alert">{error}</p>}

      {loading ? <p className="creators-empty">Carregando…</p> : creators.length === 0 ? (
        <p className="creators-empty">Nenhum criador ainda. Cole o link do Instagram acima.</p>
      ) : (
        <div className="creators-table-wrap">
          <div className="creators-table-head">
            <h2>Acompanhados</h2>
            <span>{count}</span>
          </div>
          <table className="creators-table" aria-label="Criadores acompanhados">
            <thead>
              <tr>
                <th scope="col">Criador</th>
                <th scope="col">Idioma</th>
                <th scope="col">O que os bots devem olhar</th>
                <th scope="col">Adicionado por</th>
                <th scope="col" aria-label="Ação" />
              </tr>
            </thead>
            <tbody>
              {creators.map((creator) => <CreatorRow key={creator.id} creator={creator} onSave={save} />)}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
