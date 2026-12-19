// Agendar publicação pelo hub, sem bot (Felipe, 14/12/2026): depois de
// aprovado, escolhe LinkedIn e/ou Instagram, o dia e a hora, e a
// production-room agenda no Zernio. "Publicar agora" manda na hora (publishNow).
// Reels editado continua no "Dia e hora do Reels" (o Social Media agenda, por
// causa da DM). Regras no banco: 20261214201708_agendamento_pelo_hub.sql e
// 20261214222853_publicar_agora_pelo_hub.sql.
// Copy por rede (18/12/2026): "Mudar a copy" abre uma caixa por rede escolhida;
// só a que ficou diferente da copy do post vai em captions (20261218220000_copy_por_rede.sql).
import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Check, ExternalLink, Loader2, PenLine, Send, X } from 'lucide-react';
import LinkedinIcon from '../LinkedinIcon.jsx';
import { canReview } from './botReview.js';
import './publishScheduler.css';

const KINDS = ['post_linkedin', 'post_linkedin_fundo', 'carrossel', 'post_tweet'];
export const publishableKind = (kind) => KINDS.includes(kind);

export const NETWORKS = [
  { key: 'linkedin', label: 'LinkedIn', limit: 3000 },
  { key: 'instagram', label: 'Instagram', limit: 2200 },
];
/** Mesmo critério do servidor (mediaFor/checkMedia): o Instagram precisa de imagem ou vídeo e não aceita GIF. */
export function instagramBlock(item) {
  const files = (item.attachments ?? []).filter((a) => a.provider === 'storage' && a.path);
  const final = files.filter((a) => a.role !== 'cover_option');
  const media = final.length ? final : files.filter((a) => a.path === item.cover_path);
  if (!media.length && !item.cover_path) return 'O Instagram precisa de imagem ou vídeo; este post é só texto';
  const isGif = (a) => a.mime === 'image/gif' || /\.gif$/i.test(a.path || '');
  if (media.some(isGif) || /\.gif$/i.test(item.cover_path || '') && !final.length) return 'O Instagram não aceita GIF';
  return null;
}
const label = (key) => NETWORKS.find((n) => n.key === key)?.label ?? key;
const limitOf = (key) => NETWORKS.find((n) => n.key === key)?.limit ?? Infinity;

/** Só as redes cuja copy ficou diferente da copy do post; nenhuma = sem captions. */
export function changedCaptions(networks, texts, caption) {
  const base = (caption ?? '').trim();
  const out = {};
  for (const n of networks) {
    const t = (texts[n] ?? '').trim();
    if (t && t !== base) out[n] = t;
  }
  return Object.keys(out).length ? out : null;
}
const DEFAULT_TIME = '11:00';
const TIMES = Array.from({ length: 36 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const STATUS = { agendado: 'Agendado', publicado: 'Publicado', falhou: 'Não saiu' };

export function InstagramIcon({ size = 14, ...props }) {
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" {...props}>
      <rect x="2" y="2" width="20" height="20" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" y1="6.5" x2="17.51" y2="6.5" />
    </svg>
  );
}
export const NetworkIcon = ({ network, size = 14 }) => (network === 'instagram' ? <InstagramIcon size={size} aria-hidden="true" /> : <LinkedinIcon size={size} aria-hidden="true" />);

/** "10/01/2030 às 09:30", sempre no horário de Brasília. */
export function airTime(iso) {
  const d = new Date(iso);
  const day = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' });
  const hour = d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });
  return `${day} às ${hour}`;
}

export default function PublishScheduler({ item, api, currentUser, onChanged }) {
  const [rows, setRows] = useState(null);
  const [networks, setNetworks] = useState(() => (item.content_kind?.startsWith('post_linkedin') || instagramBlock(item) ? ['linkedin'] : ['instagram']));
  const [date, setDate] = useState('');
  const [time, setTime] = useState(DEFAULT_TIME);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const [canceling, setCanceling] = useState(null);
  const [confirmNow, setConfirmNow] = useState(false);
  const [editing, setEditing] = useState(false);
  const [texts, setTexts] = useState({});
  const can = canReview(currentUser);
  const igBlock = instagramBlock(item);

  const load = useCallback(async () => {
    try {
      setRows(await api.listPublications(item.id));
    } catch (error) {
      setRows([]);
      setNotice({ tone: 'error', text: error.message || 'Não consegui ler os agendamentos.' });
    }
  }, [api, item.id]);
  useEffect(() => { load(); }, [load]);

  const shown = (rows ?? []).filter((r) => r.status !== 'cancelado');
  const taken = new Set(shown.filter((r) => r.status === 'agendado' || r.status === 'publicado').map((r) => r.network));
  const free = NETWORKS.filter((n) => !taken.has(n.key));
  const chosen = networks.filter((n) => !taken.has(n) && !(n === 'instagram' && igBlock));
  const byBot = item.status === 'Agendado' && rows !== null && !shown.some((r) => r.status === 'agendado');
  const canSchedule = can && rows !== null && !byBot && ['Aprovado', 'Agendado'].includes(item.status) && free.length > 0;

  const textOf = (key) => texts[key] ?? item.caption ?? '';
  const captions = editing ? changedCaptions(chosen, { linkedin: textOf('linkedin'), instagram: textOf('instagram') }, item.caption) : null;
  const tooLong = editing && chosen.some((n) => textOf(n).trim().length > limitOf(n));
  const extra = captions ? { captions } : {};
  const resetCopy = () => { setEditing(false); setTexts({}); };

  const toggle = (key) => setNetworks((list) => (list.includes(key) ? list.filter((k) => k !== key) : [...list, key]));

  const schedule = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.schedulePublication({ itemId: item.id, networks: chosen, date, time, reviewer: currentUser, ...extra });
      const failed = (res.results ?? []).filter((r) => !r.ok);
      setNotice(failed.length
        ? { tone: 'warn', text: `Agendado em parte. ${failed.map((r) => `${label(r.network)}: ${r.error}`).join(' · ')}` }
        : { tone: 'ok', text: `Agendado no Zernio para ${date.split('-').reverse().join('/')} às ${time}.` });
      setDate('');
      resetCopy();
      await load();
      onChanged?.();
    } catch (error) {
      setNotice({ tone: 'error', text: error.message || 'Não consegui agendar.' });
    } finally {
      setBusy(false);
    }
  };

  const publishNow = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const res = await api.publishNow({ itemId: item.id, networks: chosen, reviewer: currentUser, ...extra });
      const results = res.results ?? [];
      const failed = results.filter((r) => !r.ok);
      const live = results.filter((r) => r.ok && r.publication?.status === 'publicado').map((r) => label(r.network));
      const going = results.filter((r) => r.ok && r.publication?.status !== 'publicado').map((r) => label(r.network));
      const parts = [];
      if (live.length) parts.push(`Publicado no ${live.join(' e no ')}.`);
      if (going.length) parts.push(`O Zernio está publicando no ${going.join(' e no ')}; o link aparece aqui em seguida.`);
      if (failed.length) parts.push(failed.map((r) => `${label(r.network)}: ${r.error}`).join(' · '));
      setNotice({ tone: failed.length ? 'warn' : 'ok', text: parts.join(' ') });
      setConfirmNow(false);
      resetCopy();
      await load();
      onChanged?.();
    } catch (error) {
      setNotice({ tone: 'error', text: error.message || 'Não consegui publicar.' });
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (row) => {
    setBusy(true);
    setNotice(null);
    try {
      await api.cancelPublication({ id: row.id, reviewer: currentUser });
      setCanceling(null);
      setNotice({ tone: 'ok', text: `Agendamento no ${label(row.network)} cancelado e apagado do Zernio.` });
      await load();
      onChanged?.();
    } catch (error) {
      setNotice({ tone: 'error', text: error.message || 'Não consegui cancelar.' });
    } finally {
      setBusy(false);
    }
  };

  const today = new Date().toLocaleDateString('en-CA');
  return (
    <section className="pbs" aria-label="Agendar publicação">
      <h3 className="pbs-title"><CalendarDays size={14} aria-hidden="true" /> Publicação</h3>
      {rows === null && <p className="pbs-muted"><Loader2 size={13} className="pbs-spin" /> Carregando…</p>}
      {byBot && <p className="pbs-muted">Este conteúdo foi agendado pelo Social Media. Para mudar, fale com ele.</p>}

      {shown.length > 0 && (
        <ul className="pbs-list">
          {shown.map((r) => (
            <li key={r.id} className={`pbs-row is-${r.status}`}>
              <span className={`pbs-net is-${r.network}`}><NetworkIcon network={r.network} /> {label(r.network)}</span>
              <span className="pbs-when">
                <strong>{STATUS[r.status]}</strong> {r.status === 'publicado' && r.published_at ? airTime(r.published_at) : airTime(r.scheduled_for)}
                {r.status === 'falhou' && r.error && <small>{r.error}</small>}
                {r.caption && <span className="pbs-own" title={r.caption}>Copy própria: {r.caption}</span>}
              </span>
              {r.status === 'publicado' && r.post_url && (
                <a className="pbs-link" href={r.post_url} target="_blank" rel="noreferrer">Ver post <ExternalLink size={12} /></a>
              )}
              {r.status === 'agendado' && can && canceling !== r.id && (
                <button type="button" className="pbs-link is-danger" onClick={() => setCanceling(r.id)}>Cancelar</button>
              )}
              {canceling === r.id && (
                <span className="pbs-confirm" role="alert">
                  Apaga do Zernio.
                  <button type="button" className="pbs-pill is-danger" disabled={busy} onClick={() => cancel(r)}>
                    {busy ? <Loader2 size={13} className="pbs-spin" /> : <X size={13} />} Sim, cancelar
                  </button>
                  <button type="button" className="pbs-link" disabled={busy} onClick={() => setCanceling(null)}>Não</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {canSchedule && (
        <div className="pbs-form">
          <div className="pbs-nets" role="group" aria-label="Rede">
            {free.map((n) => {
              const off = n.key === 'instagram' && igBlock;
              return (
                <label key={n.key} className={`pbs-chip${chosen.includes(n.key) ? ' is-on' : ''}${off ? ' is-off' : ''}`} title={off || undefined}>
                  <input type="checkbox" checked={chosen.includes(n.key)} disabled={Boolean(off)} onChange={() => toggle(n.key)} aria-label={n.label} />
                  <NetworkIcon network={n.key} /> {n.label}
                </label>
              );
            })}
          </div>
          {igBlock && free.some((n) => n.key === 'instagram') && <small className="pbs-muted">{igBlock}: este vai só para o LinkedIn.</small>}
          {chosen.length > 0 && (editing ? (
            <div className="pbs-copies">
              {chosen.map((n) => {
                const len = textOf(n).trim().length;
                return (
                  <label key={n} className="pbs-copy">
                    <span className={`pbs-copy-head is-${n}`}>
                      <NetworkIcon network={n} /> Copy no {label(n)}
                      <small className={len > limitOf(n) ? 'is-over' : undefined}>{len} / {limitOf(n)}</small>
                    </span>
                    <textarea rows={6} value={textOf(n)} onChange={(e) => setTexts((t) => ({ ...t, [n]: e.target.value }))} aria-label={`Copy no ${label(n)}`} />
                  </label>
                );
              })}
              <button type="button" className="pbs-link" onClick={resetCopy}>Voltar para a copy do post</button>
            </div>
          ) : (
            <button type="button" className="pbs-link" onClick={() => setEditing(true)}>
              <PenLine size={13} /> Mudar a copy{chosen.length > 1 ? ' de cada rede' : ''}
            </button>
          ))}
          <div className="pbs-when-form">
            <label><span>Dia</span><input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Dia" /></label>
            <label><span>Hora</span>
              <select value={time} onChange={(e) => setTime(e.target.value)} aria-label="Hora">
                {TIMES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <button type="button" className="pbs-pill is-primary" disabled={busy || !date || !chosen.length || tooLong} onClick={schedule}>
              {busy ? <Loader2 size={14} className="pbs-spin" /> : <Check size={14} />} Agendar
            </button>
          </div>
          <small className="pbs-muted">Sai sozinho pelo Zernio no horário de Brasília. Dá para cancelar até lá.</small>
          {api.publishNow && (confirmNow ? (
            <span className="pbs-confirm" role="alert">
              Sai agora no {chosen.map(label).join(' e no ')}, sem volta.
              <button type="button" className="pbs-pill is-primary" disabled={busy || !chosen.length || tooLong} onClick={publishNow}>
                {busy ? <Loader2 size={13} className="pbs-spin" /> : <Send size={13} />} Sim, publicar
              </button>
              <button type="button" className="pbs-link" disabled={busy} onClick={() => setConfirmNow(false)}>Não</button>
            </span>
          ) : (
            <button type="button" className="pbs-pill" disabled={busy || !chosen.length || tooLong} onClick={() => setConfirmNow(true)}>
              <Send size={14} /> Publicar agora
            </button>
          ))}
        </div>
      )}
      {notice && <p className={`pbs-notice is-${notice.tone}`} role="status">{notice.text}</p>}
    </section>
  );
}
