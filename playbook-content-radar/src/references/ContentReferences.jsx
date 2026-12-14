import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Clock3, ExternalLink } from 'lucide-react';
import ReferenceForm from './ReferenceForm.jsx';
import { FORMAT_LABEL, PLATFORM_LABEL } from './referencesApi.js';

const DAY = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' });
const when = (iso) => (iso ? DAY.format(new Date(iso)).replace(',', ' às') : '');
const shortUrl = (url) => String(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');

function Source({ reference }) {
  return (
    <div className="ref-source">
      <span className={`ref-platform is-${reference.platform}`}>{PLATFORM_LABEL[reference.platform] || reference.platform}</span>
      <div className="ref-source-text">
        {reference.url && (
          <a href={reference.url} target="_blank" rel="noreferrer">{shortUrl(reference.url)} <ExternalLink size={11} /></a>
        )}
        {reference.pasted_text && <p>{reference.pasted_text}</p>}
      </div>
    </div>
  );
}

function Delivery({ reference, onOpenReview }) {
  const d = reference.delivered;
  if (!d) return <span className="ref-pending"><Clock3 size={13} /> Com o Showrunner</span>;
  return (
    <button type="button" className="ref-delivered" onClick={() => onOpenReview?.(d.id)} disabled={!onOpenReview}>
      <span className="ref-delivered-title">{d.title || 'Roteiro'} <ArrowUpRight size={13} /></span>
      {d.status && <small>{d.status}</small>}
    </button>
  );
}

/** Aba Conteúdos da página Referências: mandar e acompanhar. */
export default function ContentReferences({ api, currentUser, onOpenReview }) {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');

  useEffect(() => {
    let alive = true;
    api.list()
      .then((rows) => { if (alive) setItems(rows); })
      .catch(() => { if (alive) setError('Não consegui carregar as referências. Recarregue a página.'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [api]);

  const onSent = (reference, notified) => {
    setItems((prev) => [reference, ...prev]);
    setToast(notified
      ? `${reference.code} mandada. O Showrunner foi avisado; o roteiro chega no Instagram, em Aprovar.`
      : `${reference.code} mandada. O Showrunner vê na próxima rodada; o roteiro chega no Instagram, em Aprovar.`);
  };

  return (
    <div className="ref-content">
      <section className="ref-panel" aria-label="Mandar referência">
        <ReferenceForm api={api} currentUser={currentUser} onSent={onSent} />
      </section>
      {toast && <p className="ref-toast" role="status">{toast}</p>}
      {error && <p className="ref-error" role="alert">{error}</p>}

      {loading ? <p className="ref-empty">Carregando…</p> : items.length === 0 ? (
        <p className="ref-empty">Nenhuma referência ainda. Cole acima um conteúdo de que você gostou.</p>
      ) : (
        <div className="ref-table-wrap">
          <div className="ref-table-head"><h2>Mandadas</h2><span>{items.length}</span></div>
          <table className="ref-table" aria-label="Referências mandadas">
            <thead>
              <tr>
                <th scope="col">Referência</th>
                <th scope="col">O que gostou</th>
                <th scope="col">Formato</th>
                <th scope="col">Mandada por</th>
                <th scope="col">Roteiro</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.id}>
                  <td className="ref-cell-source"><Source reference={r} /></td>
                  <td className="ref-cell-note" data-label="O que gostou">{r.note || <span className="ref-muted">—</span>}</td>
                  <td data-label="Formato"><span className="ref-format">{FORMAT_LABEL[r.target_format] || r.target_format}</span></td>
                  <td className="ref-cell-by" data-label="Mandada por">{r.requested_by}<small>{when(r.created_at)}</small></td>
                  <td className="ref-cell-delivery" data-label="Roteiro"><Delivery reference={r} onOpenReview={onOpenReview} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
