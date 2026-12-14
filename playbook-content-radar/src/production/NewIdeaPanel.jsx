import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Loader2, Mic, Send, Square } from 'lucide-react';
import { canReview } from './botReview.js';

// Nova ideia (pedido do Felipe, 14/12/2026): o Victor escreve ou fala uma ideia
// do zero e manda para o bot da página. A regra fica em
// supabase/functions/_shared/newIdeas.ts; aqui é só a tela.

/** Destino de cada página: o tipo que o bot entrega e o nome dele. Espelho de NEW_IDEA_BOTS. */
export const NEW_IDEA_TARGETS = {
  linkedin: { kind: 'post_linkedin', bot: 'Post LinkedIn', what: 'o post' },
  'linkedin-fundo': { kind: 'post_linkedin_fundo', bot: 'LinkedIn Fundo de Funil', what: 'o post' },
  revisao: { kind: 'roteiro', bot: 'Showrunner', what: 'o roteiro' },
};

const formatWhen = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
};

/** Ditado pelo navegador (Chrome e Edge). null onde não existe: o botão Falar some. */
function speechRecognition() {
  if (typeof window === 'undefined') return null;
  return window.SpeechRecognition || window.webkitSpeechRecognition || null;
}

/** Junta o que já estava escrito com o que foi falado, com um espaço no meio. */
export function joinSpoken(before, spoken) {
  const a = String(before || '').trimEnd();
  const b = String(spoken || '').trim();
  if (!b) return a;
  return a ? `${a} ${b}` : b;
}

function useDictation(onText) {
  const Recognition = speechRecognition();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState('');
  const rec = useRef(null);
  const onTextRef = useRef(onText);
  onTextRef.current = onText;

  const stop = useCallback(() => rec.current?.stop(), []);
  const start = useCallback(() => {
    if (!Recognition || rec.current) return;
    const r = new Recognition();
    r.lang = 'pt-BR';
    r.continuous = true;
    r.interimResults = true;
    // O texto que já estava na caixa quando começou a falar; o falado entra depois dele.
    let finals = '';
    r.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const piece = event.results[i][0].transcript;
        if (event.results[i].isFinal) finals = joinSpoken(finals, piece);
        else interim = joinSpoken(interim, piece);
      }
      onTextRef.current(joinSpoken(finals, interim));
    };
    r.onerror = (event) => {
      setError(event.error === 'not-allowed' ? 'O navegador bloqueou o microfone. Libere no cadeado da barra de endereço.' : 'Não consegui ouvir. Tente de novo.');
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
    };
    rec.current = r;
    setError('');
    setListening(true);
    r.start();
  }, [Recognition]);

  useEffect(() => () => rec.current?.abort?.(), []);
  return { supported: Boolean(Recognition), listening, start, stop, error };
}

function IdeaState({ entry, bot, what, onOpenItem }) {
  if (entry.delivered) {
    return (
      <button type="button" className="brq-idea-state is-ready" onClick={() => onOpenItem?.(entry.delivered.id)}>
        <Check size={13} /> Pronto · abrir
      </button>
    );
  }
  return <span className="brq-idea-state is-working"><Loader2 size={13} className="brq-spin" /> {bot} fazendo {what}</span>;
}

/** Aba Nova ideia: escrever ou falar a ideia, mandar ao bot e acompanhar até ficar pronto. */
export default function NewIdeaPanel({ api, currentUser, target, onOpenItem, onSent }) {
  const [idea, setIdea] = useState('');
  const [base, setBase] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [list, setList] = useState({ items: [], loading: true, error: '' });
  const dictation = useDictation((spoken) => setIdea(joinSpoken(base, spoken)));

  const load = useCallback(async () => {
    try {
      const items = await api.listNewIdeas(target.kind);
      setList({ items, loading: false, error: '' });
    } catch (err) {
      setList((l) => ({ ...l, loading: false, error: err?.message || 'Não consegui carregar.' }));
    }
  }, [api, target.kind]);

  useEffect(() => { load(); }, [load]);

  if (!canReview(currentUser)) {
    return <p className="brq-idea-locked">Só o Victor e o Felipe mandam ideia para o bot.</p>;
  }

  const toggleMic = () => {
    if (dictation.listening) {
      dictation.stop();
      return;
    }
    setBase(idea);
    dictation.start();
  };

  const submit = async (event) => {
    event.preventDefault();
    if (!idea.trim() || sending) return;
    if (dictation.listening) dictation.stop();
    setSending(true);
    setError('');
    try {
      const result = await api.sendNewIdea({ targetKind: target.kind, idea, reviewer: currentUser });
      setIdea('');
      setBase('');
      onSent?.(result.request, result.notified);
      await load();
    } catch (err) {
      setError(`Não consegui mandar. ${err?.message || 'Tente de novo.'}`);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="brq-idea">
      <form className="brq-idea-card" onSubmit={submit}>
        <label htmlFor="brq-idea-text" className="brq-idea-label">Qual é a ideia?</label>
        <textarea
          id="brq-idea-text"
          rows={5}
          autoFocus
          placeholder={`Escreva do seu jeito, ou clique em Falar. O ${target.bot} transforma em ${target.what === 'o post' ? 'post' : 'roteiro'}.`}
          value={idea}
          onChange={(e) => { setIdea(e.target.value); setBase(e.target.value); }}
        />
        <div className="brq-idea-foot">
          {dictation.supported && (
            <button type="button" className={`brq-idea-mic${dictation.listening ? ' is-on' : ''}`} aria-pressed={dictation.listening} onClick={toggleMic}>
              {dictation.listening ? <><Square size={13} /> Parar</> : <><Mic size={15} /> Falar</>}
            </button>
          )}
          {dictation.listening && <span className="brq-idea-listening" role="status">Ouvindo…</span>}
          <button type="submit" className="brq-idea-send" disabled={!idea.trim() || sending}>
            {sending ? <Loader2 size={14} className="brq-spin" /> : <Send size={14} />} Mandar para o {target.bot}
          </button>
        </div>
        {(error || dictation.error) && <p className="brq-idea-error" role="alert">{error || dictation.error}</p>}
      </form>

      <section className="brq-idea-list" aria-label="Ideias mandadas">
        <h3>Ideias mandadas</h3>
        {list.loading ? (
          <p className="brq-idea-empty"><Loader2 size={14} className="brq-spin" /> Carregando…</p>
        ) : list.error ? (
          <p className="brq-idea-error" role="alert">{list.error}</p>
        ) : list.items.length ? (
          <ul>
            {list.items.map((entry) => (
              <li key={entry.id}>
                <p className="brq-idea-text">{entry.idea}</p>
                <div className="brq-idea-meta">
                  <span>{entry.requested_by} · {formatWhen(entry.created_at)}</span>
                  <IdeaState entry={entry} bot={target.bot} what={target.what} onOpenItem={onOpenItem} />
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="brq-idea-empty">Nenhuma ideia mandada ainda. Quando o bot entregar, ela fica com “Pronto”.</p>
        )}
      </section>
    </div>
  );
}
