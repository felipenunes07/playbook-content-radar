import React, { useEffect, useMemo, useState } from 'react';
import { ExternalLink, Pause, Play, Plus } from 'lucide-react';
import { createReferenceCreatorsApi, parseCreatorHandle, profileUrl, sortCreators } from './referenceCreators.js';
import './referenceCreators.css';

const IDIOMAS = [['pt', 'Português'], ['en', 'Inglês']];

function CreatorRow({ creator, onSave }) {
  const [observacao, setObservacao] = useState(creator.observacao || '');
  const [link, setLink] = useState('');
  const [error, setError] = useState('');
  useEffect(() => setObservacao(creator.observacao || ''), [creator.observacao]);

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

  return (
    <li className={`creator-row${creator.ativo ? '' : ' is-paused'}`} data-testid="creator-row">
      <div className="creator-head">
        <div className="creator-who">
          <strong>{creator.nome || `@${creator.handle}`}</strong>
          {creator.handle ? (
            <a href={creator.url || profileUrl(creator.handle)} target="_blank" rel="noreferrer">
              @{creator.handle} <ExternalLink size={12} />
            </a>
          ) : <span className="creator-missing">perfil a confirmar</span>}
          {creator.idioma && <span className="creator-tag">{creator.idioma === 'pt' ? 'PT' : 'EN'}</span>}
          {!creator.ativo && <span className="creator-tag paused">pausado</span>}
        </div>
        <button
          type="button"
          className="creator-toggle"
          disabled={!creator.handle}
          title={creator.handle ? undefined : 'Confirme o perfil para ativar'}
          onClick={() => onSave(creator.id, { ativo: !creator.ativo })}
        >
          {creator.ativo ? <><Pause size={14} /> Pausar</> : <><Play size={14} /> Ativar</>}
        </button>
      </div>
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
        aria-label={`Por que acompanhar ${creator.nome || creator.handle}`}
        placeholder="Por que acompanhar (o que os bots devem olhar)"
        rows={2}
        value={observacao}
        onChange={(e) => setObservacao(e.target.value)}
        onBlur={saveNote}
      />
    </li>
  );
}

export default function ReferenceCreators({ client, currentUser, api: givenApi }) {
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
    return () => { alive = false; };
  }, [api]);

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
    } catch (err) {
      setError(err?.code === '23505' ? `@${handle} já está na lista.` : 'Não consegui adicionar. Tente de novo.');
    } finally {
      setSaving(false);
    }
  };

  const ativos = creators.filter((c) => c.ativo).length;

  return (
    <section className="creators-page">
      <header>
        <h1>Criadores de referência</h1>
        <p>Os bots acompanham todo dia quem está ativo aqui. Para tirar alguém, pause: nada é apagado.</p>
      </header>

      <form className="creators-add" onSubmit={add}>
        <input aria-label="Link do Instagram" placeholder="instagram.com/fulano ou @fulano" value={link} onChange={(e) => setLink(e.target.value)} />
        <input aria-label="Nome" placeholder="Nome (opcional)" value={nome} onChange={(e) => setNome(e.target.value)} />
        <select aria-label="Idioma" value={idioma} onChange={(e) => setIdioma(e.target.value)}>
          {IDIOMAS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
        <button type="submit" disabled={saving || !link.trim()}><Plus size={14} /> Adicionar</button>
      </form>
      {error && <p className="creator-error" role="alert">{error}</p>}

      {loading ? <p className="creators-empty">Carregando…</p> : (
        <>
          <p className="creators-count">{ativos} ativo{ativos === 1 ? '' : 's'} de {creators.length}</p>
          <ul className="creators-list">
            {creators.map((creator) => <CreatorRow key={creator.id} creator={creator} onSave={save} />)}
          </ul>
        </>
      )}
    </section>
  );
}
