import React, { useMemo, useState } from 'react';
import { Sparkles, Star } from 'lucide-react';
import ContentReferences from './ContentReferences.jsx';
import ReferenceCreators from '../creators/ReferenceCreators.jsx';
import { createReferencesApi } from './referencesApi.js';

const TABS = [
  { id: 'conteudos', label: 'Conteúdos', icon: Sparkles },
  { id: 'criadores', label: 'Criadores', icon: Star },
];

/** Referências: conteúdos mandados à mão para virar roteiro e criadores que os bots acompanham. */
/** embedded: dentro da página Instagram (aba Referências), sem o título próprio. */
export default function ReferencesPage({ client, currentUser, onOpenReview, referencesApi, creatorsApi, embedded = false }) {
  const api = useMemo(() => referencesApi || createReferencesApi(client), [referencesApi, client]);
  const [tab, setTab] = useState('conteudos');
  return (
    <section className={`ref-page${embedded ? ' is-embedded' : ''}`}>
      <header className="ref-head">
        {!embedded && <h1>Referências</h1>}
        <p>
          O que alimenta os roteiros. Em <strong>Conteúdos</strong>, cole um vídeo ou post de que você gostou e o Showrunner faz a nossa versão;
          em <strong>Criadores</strong>, os perfis que os bots leem todo dia.
        </p>
      </header>
      <div className="ref-tabs" role="tablist" aria-label="Referências">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} className={tab === id ? 'is-on' : ''} onClick={() => setTab(id)}>
            <Icon size={14} /> {label}
          </button>
        ))}
      </div>
      {tab === 'conteudos'
        ? <ContentReferences api={api} currentUser={currentUser} onOpenReview={onOpenReview} />
        : <ReferenceCreators client={client} api={creatorsApi} currentUser={currentUser} embedded />}
    </section>
  );
}
