// Quando publicar: o que acontece com o post (post tweet, carrossel e Reels com
// avatar) depois de aprovado. Quem revisa escolhe "Publicar agora" ou "Agendar";
// sem escolha, nada sai. Quem publica é o Social Media; a tela mostra a espera e,
// no fim, "Publicado" com o link.
import React, { useEffect, useRef, useState } from 'react';
import { CalendarDays, Check, CheckCircle2, ExternalLink, Loader2, Send } from 'lucide-react';
import { airLabel, airSlot, canReview, formatDateTime, safeHref, slotPassed } from './botReview.js';
import { BOT_REVIEWERS } from '../teamConfig.js';

export const SLOT_DEFAULT_TIME = '11:00';
// Horários de 30 em 30 min: uma lista curta é mais fácil que o relógio do navegador.
const SLOT_TIMES = Array.from({ length: 36 }, (_, i) => `${String(6 + Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`);
const POLL_MS = 15_000;
const clock = (d) => d.toLocaleTimeString('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' });

/** Dia, hora e o botão Agendar. Usado pelo Reels (bloco Material) e pelos posts. */
export function SlotForm({ date, setDate, time, setTime, busy, onSave, onBack = null, problem = null }) {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  const times = SLOT_TIMES.includes(time) ? SLOT_TIMES : [...SLOT_TIMES, time].sort();
  return (
    <>
      <div className="brq-mat-slot-form">
        <label><span>Dia</span><input type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} aria-label="Dia" /></label>
        <label><span>Hora</span>
          <select value={time} onChange={(e) => setTime(e.target.value)} aria-label="Hora">
            {times.map((t) => <option key={t} value={t}>{t}</option>)}
          </select>
        </label>
        <button type="button" className="ipw-primary-action" disabled={busy || !date || !time || Boolean(problem)} onClick={onSave}>
          {busy ? <Loader2 size={14} className="brq-spin" /> : <Check size={14} />} Agendar
        </button>
        {onBack && <button type="button" className="ipw-secondary-action" disabled={busy} onClick={onBack}>Voltar</button>}
      </div>
      {problem && <small className="brq-material-note is-error" role="alert">{problem}</small>}
    </>
  );
}

function Published({ item }) {
  const href = safeHref(item.published_url);
  return (
    <section className="brq-mat-slot brq-post-pub is-done" aria-label="Publicado">
      <span className="brq-mat-panel-label"><CheckCircle2 size={14} /> Publicado</span>
      {href
        ? <a className="brq-mat-link-btn" href={href} target="_blank" rel="noreferrer noopener">Ver o post no ar <ExternalLink size={13} /></a>
        : <small className="brq-mat-hint">Já está no ar, mas o link ainda não foi informado.</small>}
    </section>
  );
}

export default function PostPublish({ item, currentUser, api, onChanged, onStatus }) {
  const [view, setView] = useState(null); // null | 'agendar' | 'agora' | 'cancelar'
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);
  const [date, setDate] = useState('');
  const [time, setTime] = useState(SLOT_DEFAULT_TIME);
  const mode = item.publish_mode ?? null;
  const scheduled = item.status === 'Agendado';
  const waiting = item.status === 'Aprovado' && Boolean(mode);

  // Enquanto o Social Media trabalha, a tela confere sozinha se já agendou ou publicou.
  useEffect(() => {
    if (!waiting || !onChanged) return undefined;
    const timer = setInterval(() => { onChanged(); }, POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, onChanged]);
  // Mudou de aba ou de escolha: a lista do lado mostra os dois, então precisa saber.
  // Se o bot andou com o post (Agendado, Publicado), o aviso antigo já não vale; voltar para
  // Aprovado é ação de quem está na tela, e o aviso dela ("Agendamento cancelado") fica.
  const choice = [mode, item.publish_date, item.publish_time].join('|');
  const last = useRef({ status: item.status, choice });
  useEffect(() => {
    const before = last.current;
    if (before.status === item.status && before.choice === choice) return;
    last.current = { status: item.status, choice };
    if (before.status !== item.status && item.status !== 'Aprovado') { setNote(null); setView(null); }
    onStatus?.();
  }, [item.status, choice, onStatus]);

  if (item.status === 'Published') return <Published item={item} />;

  const run = async (call, ok, fail) => {
    setBusy(true);
    try {
      const res = await call();
      await onChanged?.();
      setView(null);
      setNote(res?.notified === false
        ? { tone: 'error', text: `${fail} Use "Avisar de novo".${res.notify_error ? ` Motivo: ${res.notify_error}` : ''}` }
        : { tone: 'ok', text: ok });
    } catch (err) {
      setNote({ tone: 'error', text: err?.message || 'Não consegui salvar agora.' });
    } finally {
      setBusy(false);
    }
  };
  const who = { id: item.id, reviewer: currentUser };
  const openForm = () => {
    const slot = airSlot(item);
    setDate(slot?.day || '');
    setTime(slot?.time || SLOT_DEFAULT_TIME);
    setNote(null);
    setView('agendar');
  };
  const save = () => run(() => api.setPublishSlot({ ...who, publish_date: date, publish_time: time }),
    `Dia salvo e Social Media avisado às ${clock(new Date())}.`, 'Dia salvo, mas o Social Media não respondeu agora.');
  const now = () => run(() => api.publishNow(who),
    `Social Media avisado às ${clock(new Date())}. Quando publicar, o link aparece aqui.`, 'A ordem foi salva, mas o Social Media não respondeu agora.');
  const again = () => run(() => api.requestSchedule(who),
    `Social Media avisado de novo às ${clock(new Date())}.`, 'O Social Media não respondeu agora.');
  const cancel = () => run(() => api.cancelPublishSlot(who),
    scheduled ? `Agendamento cancelado. O Social Media foi avisado às ${clock(new Date())} para apagar do Zernio.` : 'Cancelado. O post fica aqui até você escolher de novo.',
    'Cancelado no hub, mas o Social Media não respondeu agora. Confira no Zernio se o post saiu da fila.');

  const can = canReview(currentUser);
  const when = airLabel(item);
  const late = waiting && mode === 'agendar' && slotPassed(item.publish_date, item.publish_time);
  // O bot travou depois desta escolha: o motivo fica à vista até alguém avisar de novo ou trocar.
  const lastStep = item.schedule_progress?.at(-1);
  const blocked = waiting && lastStep?.status === 'bloqueado' && new Date(lastStep.created_at) > new Date(item.publish_chosen_at || 0) ? lastStep : null;
  const by = item.publish_chosen_by ? `${item.publish_chosen_by} escolheu${item.publish_chosen_at ? ` em ${formatDateTime(item.publish_chosen_at)}` : ''}` : null;
  let title = 'Nada sai sem a sua escolha.';
  let hint = 'Publicar agora manda o Social Media postar já. Agendar escolhe o dia e a hora, no horário de Brasília.';
  if (scheduled) { title = `Agendado para ${when || 'o dia marcado no Zernio'}`; hint = by; }
  else if (mode === 'agora') { title = 'Mandado publicar agora'; hint = `Esperando o Social Media publicar.${by ? ` ${by}.` : ''}`; }
  else if (mode === 'agendar') { title = `Escolhido: ${when}`; hint = `Esperando o Social Media agendar no Zernio.${by ? ` ${by}.` : ''}`; }
  const link = (label, onClick, danger = false) => (
    <button type="button" className={`brq-mat-link-btn${danger ? ' is-danger' : ''}`} disabled={busy} onClick={onClick}>{label}</button>
  );
  const ask = (next) => () => { setNote(null); setView(next); };

  return (
    <section className={`brq-mat-slot brq-post-pub${!mode && !scheduled ? ' is-now' : ''}`} aria-label="Quando publicar">
      <span className="brq-mat-panel-label"><CalendarDays size={13} /> Quando publicar</span>
      <div className="brq-post-pub-state">
        <strong>{title}</strong>
        {hint && <small className="brq-mat-hint">{hint}</small>}
        {blocked && <small className="brq-material-note is-error" role="alert">O Social Media travou: {blocked.message || 'sem motivo informado'} Resolva e use Avisar de novo.</small>}
        {late && <small className="brq-material-note is-error" role="alert">Esse horário já passou e o post não foi agendado. Escolha outro ou use Publicar agora.</small>}
      </div>
      {!can && <small className="brq-mat-hint">Só {BOT_REVIEWERS.join(' ou ')} escolhem quando publicar.</small>}
      {can && view === null && !mode && !scheduled && (
        <div className="brq-mat-actions">
          <button type="button" className="ipw-primary-action" disabled={busy} onClick={ask('agora')}><Send size={14} /> Publicar agora</button>
          <button type="button" className="ipw-secondary-action" disabled={busy} onClick={openForm}><CalendarDays size={14} /> Agendar</button>
        </div>
      )}
      {can && view === null && (mode || scheduled) && (
        <div className="brq-post-pub-links">
          {waiting && link('Avisar de novo', again)}
          {link(mode === 'agora' ? 'Agendar em vez disso' : 'Trocar dia', openForm)}
          {mode !== 'agora' && link('Publicar agora', ask('agora'))}
          {link(scheduled ? 'Cancelar agendamento' : 'Cancelar', ask('cancelar'), true)}
        </div>
      )}
      {can && view === 'agendar' && (
        <SlotForm date={date} setDate={setDate} time={time} setTime={setTime} busy={busy} onSave={save} onBack={() => setView(null)}
          problem={date && slotPassed(date, time) ? 'Esse horário já passou. Escolha outro ou use Publicar agora.' : null} />
      )}
      {can && view === 'agora' && (
        <div className="brq-mat-slot-confirm is-go" role="alert">
          <span>{scheduled ? 'O Social Media tira o agendamento do Zernio e publica já no Instagram.' : 'O post vai para o Instagram assim que o Social Media receber o aviso.'}</span>
          <button type="button" className="ipw-primary-action" disabled={busy} onClick={now}>{busy ? <Loader2 size={14} className="brq-spin" /> : <Send size={14} />} Sim, publicar agora</button>
          {link('Não', () => setView(null))}
        </div>
      )}
      {can && view === 'cancelar' && (
        <div className="brq-mat-slot-confirm" role="alert">
          <span>{scheduled ? 'O Social Media apaga o post do Zernio e ele volta a esperar a sua escolha.'
            : mode === 'agora' ? 'Só dá tempo se o Social Media ainda não publicou. O post volta a esperar a sua escolha.'
              : 'O dia é apagado e o post volta a esperar a sua escolha.'}</span>
          <button type="button" className="ipw-secondary-action is-danger" disabled={busy} onClick={cancel}>{busy ? <Loader2 size={14} className="brq-spin" /> : null} Sim, cancelar</button>
          {link('Não', () => setView(null))}
        </div>
      )}
      {note && <p className={`brq-material-note is-${note.tone}`} role="status">{note.text}</p>}
    </section>
  );
}
