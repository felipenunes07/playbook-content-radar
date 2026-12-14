import React, { useEffect, useState } from 'react';
import { ExternalLink, FileText, Loader2 } from 'lucide-react';
import { referenceInitials, referenceLabel, sortReferences } from './linkedinReferences.js';
import './linkedinReferences.css';

// Referências do LinkedIn da página Transacional: links de perfis e posts que o
// bot do post transacional lê toda semana para trazer ideias adaptadas à Playbook.

const day = (value) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '');
};

// Foto do perfil quando o hub já buscou; sem foto (ou se o link quebrar), as iniciais.
function Avatar({ item, name }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [item.foto_url]);
  if (item.foto_url && !broken) {
    return <span className="lir-avatar has-photo"><img src={item.foto_url} alt={`Foto de ${name}`} referrerPolicy="no-referrer" onError={() => setBroken(true)} /></span>;
  }
  return <span className="lir-avatar" aria-hidden="true">{item.tipo === 'post' ? <FileText size={18} /> : referenceInitials(item)}</span>;
}

function ReferenceRow({ item, onToggle, busy }) {
  const name = item.nome || referenceLabel(item);
  return (
    <li className={`lir-row${item.ativo ? '' : ' is-paused'}`}>
      <Avatar item={item} name={name} />
      <div className="lir-body">
        <strong>{name}</strong>
        <a href={item.url} target="_blank" rel="noreferrer">{item.nome ? referenceLabel(item) : 'Abrir no LinkedIn'} <ExternalLink size={11} /></a>
        {item.observacao && <p>{item.observacao}</p>}
        <small>{item.tipo === 'post' ? 'Post' : 'Perfil'} · salvo por {item.adicionado_por || '—'}{item.created_at ? ` em ${day(item.created_at)}` : ''}</small>
      </div>
      <div className="lir-side">
        {!item.ativo && <span className="lir-tag">pausada</span>}
        <button type="button" className={`lir-toggle${item.ativo ? '' : ' is-activate'}`} disabled={busy} onClick={() => onToggle(item)} aria-label={`${item.ativo ? 'Pausar' : 'Ativar'} ${name}`}>
          {item.ativo ? 'Pausar' : 'Ativar'}
        </button>
      </div>
    </li>
  );
}

export default function LinkedinReferences({ api, currentUser, bot = 'Post LinkedIn' }) {
  const [rows, setRows] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ link: '', nome: '', observacao: '' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let alive = true;
    api.list()
      .then((data) => {
        if (!alive) return;
        setRows(data);
        fetchPhotos(() => alive);
      })
      .catch((err) => { if (alive) setLoadError(err?.message || String(err)); });
    return () => { alive = false; };
  }, [api]);

  // Foto que falta chega pela função linkedin-ref-photos (Bright Data). Sem
  // foto, a linha mostra as iniciais; erro aqui não atrapalha nada.
  async function fetchPhotos(isAlive = () => true) {
    try {
      const { saved } = (await api.refreshPhotos?.()) || {};
      if (saved > 0 && isAlive()) setRows(await api.list());
    } catch { /* fica com as iniciais */ }
  }

  const field = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  const save = async (e) => {
    e.preventDefault();
    if (!form.link.trim()) { setError('Cole o link do LinkedIn.'); return; }
    setSaving(true);
    setError('');
    try {
      const saved = await api.add({ link: form.link.trim(), nome: form.nome, observacao: form.observacao, adicionadoPor: currentUser });
      setRows((list) => sortReferences([saved, ...(list || [])]));
      setForm({ link: '', nome: '', observacao: '' });
      fetchPhotos();
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (item) => {
    setBusyId(item.id);
    try {
      const saved = await api.update(item.id, { ativo: !item.ativo });
      setRows((list) => sortReferences(list.map((r) => (r.id === item.id ? { ...r, ...saved } : r))));
    } catch (err) {
      setError(err?.message || String(err));
    } finally {
      setBusyId(null);
    }
  };

  const active = (rows || []).filter((r) => r.ativo).length;

  return (
    <section className="lir" aria-label="Referências do LinkedIn">
      <div className="lir-main">
        <header className="lir-head">
          <h2>Referências do LinkedIn</h2>
          {rows !== null && !loadError && rows.length > 0 && <p className="lir-count">{active} {active === 1 ? 'ativa' : 'ativas'} de {rows.length}</p>}
        </header>
        {loadError ? (
          <p className="lir-error" role="alert">Não consegui carregar as referências: {loadError}</p>
        ) : rows === null ? (
          <p className="lir-muted"><Loader2 size={14} className="brq-spin" /> Carregando…</p>
        ) : rows.length ? (
          <ul className="lir-list">
            {rows.map((item) => <ReferenceRow key={item.id} item={item} onToggle={toggle} busy={busyId === item.id} />)}
          </ul>
        ) : (
          <div className="lir-empty"><strong>Nenhuma referência salva ainda.</strong><span>Adicione o perfil de quem vale acompanhar ou um post de que você gostou.</span></div>
        )}
      </div>

      <aside className="lir-rail">
        <form className="lir-form" onSubmit={save}>
          <h3>Adicionar referência</h3>
          <label className="lir-field"><span>Link do LinkedIn</span>
            <input aria-label="Link do LinkedIn" placeholder="linkedin.com/in/fulano ou o link de um post" value={form.link} onChange={field('link')} />
          </label>
          <label className="lir-field"><span>Nome (opcional)</span>
            <input aria-label="Nome (opcional)" placeholder="Zane Czepek" value={form.nome} onChange={field('nome')} />
          </label>
          <label className="lir-field"><span>O que o bot deve olhar (opcional)</span>
            <textarea rows={3} aria-label="O que o bot deve olhar (opcional)" placeholder="Listas de ferramentas, ganchos com número…" value={form.observacao} onChange={field('observacao')} />
          </label>
          {error && <p className="lir-error" role="alert">{error}</p>}
          <button type="submit" className="lir-save" disabled={saving}>
            {saving && <Loader2 size={14} className="brq-spin" />} Salvar referência
          </button>
        </form>
        <p className="lir-intro">Toda segunda o {bot} lê as referências ativas desta página e traz ideias adaptadas para a Playbook. Pausar tira a referência da leitura sem apagar.</p>
      </aside>
    </section>
  );
}
