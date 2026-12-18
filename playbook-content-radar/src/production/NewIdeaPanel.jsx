import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, FileText, Loader2, Mic, Pencil, Send, Square, Trash2 } from 'lucide-react';
import { canReview } from './botReview.js';

// Nova ideia (pedido do Felipe, 14/12/2026): o Victor escreve ou fala uma ideia
// do zero e manda para o bot da página. A regra fica em
// supabase/functions/_shared/newIdeas.ts; aqui é só a tela.

/** Destino de cada página: o tipo que o bot entrega e o nome dele. Espelho de NEW_IDEA_BOTS. */
export const NEW_IDEA_TARGETS = {
  linkedin: { kind: 'post_linkedin', bot: 'Post LinkedIn', what: 'o post' },
  'linkedin-fundo': { kind: 'post_linkedin_fundo', bot: 'LinkedIn Fundo de Funil', what: 'o post' },
  revisao: { kind: 'roteiro', bot: 'Showrunner', what: 'o roteiro' },
  'lead-magnet': { kind: 'lead_magnet', bot: 'Lead Magnet', what: 'o roteiro' },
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

/** Quantos rascunhos a página tem, para o contador da aba Salvas. O painel corrige com `set` quando salva ou apaga. */
export function useIdeaDraftCount(api, kind) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!api || !kind) return undefined;
    let alive = true;
    (async () => {
      try {
        const { drafts } = await api.listNewIdeasAndDrafts(kind);
        if (alive) setCount(drafts.length);
      } catch { /* sem contador: a aba abre e carrega de novo */ }
    })();
    return () => { alive = false; };
  }, [api, kind]);
  return [count, setCount];
}

/**
 * Nova ideia: escrever ou falar a ideia, mandar ao bot e acompanhar até ficar pronto.
 * `view="drafts"` (aba Salvas, Felipe 18/12: o que o Victor salvou à vista para usar depois)
 * mostra só os rascunhos; Continuar pede `onView('new')` e abre o rascunho na caixa.
 */
export default function NewIdeaPanel({ api, currentUser, target, onOpenItem, onSent, view = 'new', onView, onDraftsCount }) {
  const [idea, setIdea] = useState('');
  const [base, setBase] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  // Rascunho aberto na caixa (Victor, 14/12: anotar agora e mandar depois). null = ideia nova.
  const [draftId, setDraftId] = useState(null);
  const [list, setList] = useState({ items: [], drafts: [], loading: true, error: '' });
  const dictation = useDictation((spoken) => setIdea(joinSpoken(base, spoken)));
  // Em ref: a função do pai muda a cada render e não pode recarregar a lista.
  const countRef = useRef(onDraftsCount);
  countRef.current = onDraftsCount;

  const load = useCallback(async () => {
    try {
      const { items, drafts } = await api.listNewIdeasAndDrafts(target.kind);
      setList({ items, drafts, loading: false, error: '' });
      countRef.current?.(drafts.length);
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

  const clearBox = () => {
    setIdea('');
    setBase('');
    setDraftId(null);
  };

  /** Manda ao bot (`send`) ou só guarda como rascunho (`draft`). */
  const run = async (mode) => {
    if (!idea.trim() || sending) return;
    if (dictation.listening) dictation.stop();
    setSending(mode);
    setError('');
    setNotice('');
    try {
      if (mode === 'draft') {
        await api.saveIdeaDraft({ id: draftId, targetKind: target.kind, idea, reviewer: currentUser });
        clearBox();
        setNotice('Rascunho salvo. Fica aqui embaixo até você mandar.');
      } else {
        const result = draftId
          ? await api.sendIdeaDraft({ id: draftId, idea, reviewer: currentUser })
          : await api.sendNewIdea({ targetKind: target.kind, idea, reviewer: currentUser });
        clearBox();
        onSent?.(result.request, result.notified);
      }
      await load();
    } catch (err) {
      setError(`Não consegui ${mode === 'draft' ? 'salvar' : 'mandar'}. ${err?.message || 'Tente de novo.'}`);
    } finally {
      setSending(false);
    }
  };

  const submit = (event) => {
    event.preventDefault();
    run('send');
  };

  const openDraft = (draft) => {
    if (dictation.listening) dictation.stop();
    setDraftId(draft.id);
    setIdea(draft.idea);
    setBase(draft.idea);
    setNotice('');
    setError('');
    onView?.('new');
  };

  const removeDraft = async (draft) => {
    setError('');
    try {
      await api.deleteIdeaDraft({ id: draft.id, reviewer: currentUser });
      if (draftId === draft.id) clearBox();
      await load();
    } catch (err) {
      setError(`Não consegui apagar. ${err?.message || 'Tente de novo.'}`);
    }
  };

  const draftsTitle = view === 'drafts' ? 'Salvas para depois' : 'Rascunhos';
  const drafts = (
    <section className="brq-idea-list" aria-label={draftsTitle}>
      <h3>{draftsTitle}</h3>
      {view === 'drafts' && list.loading ? (
        <p className="brq-idea-empty"><Loader2 size={14} className="brq-spin" /> Carregando…</p>
      ) : list.drafts.length ? (
        <ul>
          {list.drafts.map((draft) => (
            <li key={draft.id} className={draft.id === draftId ? 'is-open' : undefined}>
              <p className="brq-idea-text">{draft.idea}</p>
              <div className="brq-idea-meta">
                <span>{draft.requested_by} · {formatWhen(draft.created_at)}</span>
                <span className="brq-idea-draft-actions">
                  <button type="button" onClick={() => openDraft(draft)}>Continuar</button>
                  <button type="button" aria-label="Apagar" title="Apagar rascunho" onClick={() => removeDraft(draft)}><Trash2 size={13} /></button>
                </span>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="brq-idea-empty">Nada salvo ainda. Em Nova ideia, use Salvar rascunho para guardar uma ideia e mandar depois.</p>
      )}
    </section>
  );

  if (view === 'drafts') {
    return (
      <div className="brq-idea">
        {error && <p className="brq-idea-error" role="alert">{error}</p>}
        {list.error && <p className="brq-idea-error" role="alert">{list.error}</p>}
        {drafts}
      </div>
    );
  }

  return (
    <div className="brq-idea">
      <form className="brq-idea-card" onSubmit={submit}>
        <div className="brq-idea-head">
          <label htmlFor="brq-idea-text" className="brq-idea-label">Qual é a ideia?</label>
          {draftId && (
            <span className="brq-idea-editing">
              <Pencil size={12} /> Rascunho aberto
              <button type="button" onClick={clearBox}>Nova</button>
            </span>
          )}
        </div>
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
          <button type="button" className="brq-idea-draft" disabled={!idea.trim() || Boolean(sending)} onClick={() => run('draft')}>
            {sending === 'draft' ? <Loader2 size={14} className="brq-spin" /> : <FileText size={14} />} Salvar rascunho
          </button>
          <button type="submit" className="brq-idea-send" disabled={!idea.trim() || Boolean(sending)}>
            {sending === 'send' ? <Loader2 size={14} className="brq-spin" /> : <Send size={14} />} Mandar para o {target.bot}
          </button>
        </div>
        {(error || dictation.error) && <p className="brq-idea-error" role="alert">{error || dictation.error}</p>}
        {notice && !error && <p className="brq-idea-notice" role="status">{notice}</p>}
      </form>

      {list.drafts.length > 0 && drafts}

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
