// Dia e hora do vídeo longo do Repositórios da Semana: a pessoa escolhe aqui e,
// na hora marcada, o hub avisa o bot, que publica na comunidade. Regras no
// banco: 20261218210000_agendar_video_longo.sql.
import React, { useState } from 'react';
import { CalendarDays, Check, Loader2, RefreshCw, X } from 'lucide-react';
import { airTime } from './PublishScheduler.jsx';
import { canReview, REPOS_BOT } from './botReview.js';
import './publishScheduler.css';

const DEFAULT_TIME = '11:00';
const TIMES = Array.from({ length: 36 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
/** O servidor trava o horário por meia hora depois de chamar o bot. */
const PUBLISHING_MS = 30 * 60_000;
const same = (a, b) => Boolean(a && b) && new Date(a).getTime() === new Date(b).getTime();

/** video_schedule só vem da função nova: sem ele, o hub ainda não agenda vídeo. */
export const schedulesVideo = (item) => item?.origin_bot === REPOS_BOT && item.content_kind === 'video_longo'
  && 'video_schedule' in item && ['Aprovado', 'Agendado'].includes(item.status);

const brasilia = (iso) => {
  const [date, time] = new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().split('T');
  return { date, time: time.slice(0, 5) };
};

export default function VideoSchedule({ item, api, currentUser, onChanged }) {
  const scheduled = item.status === 'Agendado';
  const row = scheduled && same(item.video_schedule?.scheduled_at, item.scheduled_at) ? item.video_schedule : null;
  const saved = row ? brasilia(row.scheduled_at) : { date: '', time: DEFAULT_TIME };
  const [date, setDate] = useState(saved.date);
  const [time, setTime] = useState(saved.time);
  const [editing, setEditing] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState(null);
  const can = canReview(currentUser);

  const failed = Boolean(row?.failed_at);
  const sent = Boolean(row?.sent_at);
  const calling = Boolean(row && !failed && !sent && row.attempts > 0);
  const publishing = calling || (sent && Date.now() - new Date(row.sent_at).getTime() < PUBLISHING_MS);
  const open = !scheduled || editing;
  const past = Boolean(date) && new Date(`${date}T${time}:00-03:00`).getTime() <= Date.now();
  const times = TIMES.includes(time) ? TIMES : [...TIMES, time].sort();

  const run = async (call, done) => {
    setBusy(true);
    setNotice(null);
    try {
      done(await call());
      onChanged?.();
    } catch (error) {
      setNotice({ tone: 'error', text: error.message || 'Não consegui mudar o agendamento.' });
    } finally {
      setBusy(false);
    }
  };
  const save = () => run(() => api.scheduleVideo({ id: item.id, reviewer: currentUser, date, time }), () => setEditing(false));
  const cancel = () => run(() => api.cancelVideoSchedule({ id: item.id, reviewer: currentUser }), () => setCanceling(false));
  const again = () => run(() => api.retryVideoNotice({ id: item.id, reviewer: currentUser }), (res) => setNotice(res.notified
    ? { tone: 'ok', text: 'Bot avisado. Ele publica em seguida.' }
    : { tone: 'error', text: `O bot ainda não respondeu: ${res.notify_error || 'sem motivo'}.` }));

  return (
    <section className="pbs" aria-label="Agendar vídeo">
      <h3 className="pbs-title"><CalendarDays size={14} aria-hidden="true" /> Publicação na comunidade</h3>

      {scheduled && !editing && (
        <div className={`pbs-row${failed ? ' is-falhou' : ''}`}>
          <span className="pbs-when"><span><strong>Agendado</strong> {item.scheduled_at ? airTime(item.scheduled_at) : 'sem horário'}</span></span>
          {row && can && !publishing && !canceling && (
            <>
              <button type="button" className="pbs-link" onClick={() => setEditing(true)}>Mudar horário</button>
              <button type="button" className="pbs-link is-danger" onClick={() => setCanceling(true)}>Cancelar agendamento</button>
            </>
          )}
          {canceling && (
            <span className="pbs-confirm" role="alert">
              O vídeo volta para Aprovado, sem data.
              <button type="button" className="pbs-pill is-danger" disabled={busy} onClick={cancel}>
                {busy ? <Loader2 size={13} className="pbs-spin" /> : <X size={13} />} Sim, cancelar
              </button>
              <button type="button" className="pbs-link" disabled={busy} onClick={() => setCanceling(false)}>Não</button>
            </span>
          )}
        </div>
      )}
      {scheduled && !row && <small className="pbs-muted">O próprio bot agendou este vídeo; o horário não muda por aqui.</small>}
      {calling && <small className="pbs-muted"><Loader2 size={13} className="pbs-spin" /> Chamando o bot…{row.last_error ? ` Ele ainda não respondeu (${row.last_error}); o hub tenta de novo por 15 minutos.` : ''}</small>}
      {sent && publishing && <small className="pbs-muted"><Check size={13} /> Bot avisado em {airTime(row.sent_at)}. O vídeo vai para Publicado quando sair.</small>}
      {sent && !publishing && !editing && <p className="pbs-notice is-warn" role="alert">O bot foi avisado em {airTime(row.sent_at)}, mas o vídeo ainda não saiu. Confira com ele ou marque outro horário.</p>}
      {failed && !editing && (
        <div className="pbs-notice is-error" role="alert">
          <p className="pbs-fail">O bot não foi avisado, então o vídeo não saiu. Motivo: {row.last_error || 'sem resposta'}.</p>
          {can && (
            <button type="button" className="pbs-pill is-danger" disabled={busy} onClick={again}>
              {busy ? <Loader2 size={13} className="pbs-spin" /> : <RefreshCw size={13} />} Avisar de novo e publicar agora
            </button>
          )}
        </div>
      )}

      {open && can && (
        <div className="pbs-form">
          <div className="pbs-when-form">
            <label><span>Dia</span><input type="date" min={brasilia(new Date()).date} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Dia" /></label>
            <label><span>Hora</span>
              <select value={time} onChange={(e) => setTime(e.target.value)} aria-label="Hora">
                {times.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <button type="button" className="pbs-pill is-primary" disabled={busy || !date || past} onClick={save}>
              {busy ? <Loader2 size={14} className="pbs-spin" /> : <Check size={14} />} {editing ? 'Salvar horário' : 'Agendar'}
            </button>
            {editing && <button type="button" className="pbs-link" disabled={busy} onClick={() => setEditing(false)}>Voltar</button>}
          </div>
          {past
            ? <p className="pbs-notice is-error" role="alert">Esse horário já passou. Escolha outro.</p>
            : <small className="pbs-muted">Horário de Brasília. Na hora marcada o bot publica sozinho.</small>}
        </div>
      )}
      {open && !can && <small className="pbs-muted">Aprovado, sem horário marcado.</small>}
      {notice && <p className={`pbs-notice is-${notice.tone}`} role="status">{notice.text}</p>}
    </section>
  );
}
