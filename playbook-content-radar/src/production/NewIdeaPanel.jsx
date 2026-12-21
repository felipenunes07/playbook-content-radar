import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Archive, ArrowRight, Check, FileText, Loader2, Mic, Pencil, Send, Square } from 'lucide-react';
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
  youtube: {
    kind: 'capa_youtube', bot: 'YouTube', what: 'as capas', label: 'Qual é o vídeo?',
    placeholder: 'Cole o link do vídeo (YouTube, mesmo não listado, ou Google Drive) e diga do que ele fala. O YouTube faz 5 capas e 5 títulos.',
  },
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

/** Onde a ideia está: rascunho, com o bot, ou o post já voltou. */
function SavedStatus({ entry, bot, what }) {
  if (entry.draft) return <span className="brq-saved-chip is-draft"><Pencil size={12} /> Rascunho</span>;
  if (entry.delivered) return <span className="brq-saved-chip is-ready"><Check size={12} /> Post pronto</span>;
  return <span className="brq-saved-chip is-working"><Loader2 size={12} className="brq-spin" /> {bot} fazendo {what}</span>;
}

const URL_PIECE = /(https?:\/\/[^\s]*[^\s.,;:!?)])/;

/** Texto com os links clicáveis, abrindo em outra aba. */
function withLinks(text) {
  return String(text || '').split(URL_PIECE).map((piece, i) => (i % 2
    ? <a key={i} href={piece} target="_blank" rel="noreferrer">{piece}</a>
    : piece));
}

/**
 * A ideia no cartão de Salvas: a primeira linha é o título, o resto um trecho
 * de 2 linhas, e "Ver mais" abre tudo (Felipe, 18/12).
 */
function SavedIdeaText({ idea }) {
  const titleRef = useRef(null);
  const bodyRef = useRef(null);
  const [full, setFull] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const text = String(idea || '').trim();
  const cut = text.indexOf('\n');
  const title = cut < 0 ? text : text.slice(0, cut).trim();
  const body = cut < 0 ? '' : text.slice(cut + 1).trim();
  useLayoutEffect(() => {
    if (full) return;
    const over = (el) => Boolean(el) && el.scrollHeight > el.clientHeight + 1;
    setOverflows(over(titleRef.current) || over(bodyRef.current));
  }, [idea, full]);
  return (
    <div className="brq-saved-text">
      <p ref={titleRef} className={`brq-saved-title${full ? ' is-full' : ''}`}>{withLinks(title)}</p>
      {body && <p ref={bodyRef} className={`brq-saved-body${full ? ' is-full' : ''}`}>{withLinks(full ? body : body.replace(/\n\s*\n+/g, '\n'))}</p>}
      {(overflows || full) && (
        <button type="button" className="brq-idea-link brq-idea-more" aria-expanded={full} onClick={() => setFull((v) => !v)}>
          {full ? 'Ver menos' : 'Ver mais'}
        </button>
      )}
    </div>
  );
}

/** Quantas ideias a aba Salvas tem (rascunhos e mandadas não arquivadas). O painel corrige com `set`. */
export function useIdeaSavedCount(api, kind) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!api || !kind) return undefined;
    let alive = true;
    (async () => {
      try {
        const { items, drafts } = await api.listNewIdeasAndDrafts(kind);
        if (alive) setCount(items.length + drafts.length);
      } catch { /* sem contador: a aba abre e carrega de novo */ }
    })();
    return () => { alive = false; };
  }, [api, kind]);
  return [count, setCount];
}

/** Rascunhos e mandadas numa lista só, mais novas primeiro. */
export function savedEntries(items, drafts) {
  return [...drafts.map((d) => ({ ...d, draft: true })), ...items]
    .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
}

/**
 * Nova ideia: escrever ou falar a ideia e mandar ao bot, ou salvar para depois.
 * `view="drafts"` é a aba Salvas (Felipe, 18/12): tudo o que o Victor escreveu,
 * rascunho ou mandada, fica ali até ele arquivar. O bot só lê as mandadas.
 * Continuar pede `onView('new')` e abre o rascunho na caixa; salvar ou mandar
 * pede `onView('drafts')`, para ele ver a ideia guardada.
 */
export default function NewIdeaPanel({ api, currentUser, target, onOpenItem, onSent, view = 'new', onView, onSavedCount }) {
  const [idea, setIdea] = useState('');
  const [base, setBase] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  // Rascunho aberto na caixa (Victor, 14/12: anotar agora e mandar depois). null = ideia nova.
  const [draftId, setDraftId] = useState(null);
  const [list, setList] = useState({ items: [], drafts: [], loading: true, error: '' });
  const dictation = useDictation((spoken) => setIdea(joinSpoken(base, spoken)));
  // Em ref: a função do pai muda a cada render e não pode recarregar a lista.
  const countRef = useRef(onSavedCount);
  countRef.current = onSavedCount;

  const load = useCallback(async () => {
    try {
      const { items, drafts } = await api.listNewIdeasAndDrafts(target.kind);
      setList({ items, drafts, loading: false, error: '' });
      countRef.current?.(items.length + drafts.length);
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

  /** Manda ao bot (`send`) ou só guarda como rascunho (`draft`). Nos dois casos a ideia vai para Salvas. */
  const run = async (mode) => {
    if (!idea.trim() || sending) return;
    if (dictation.listening) dictation.stop();
    setSending(mode);
    setError('');
    try {
      if (mode === 'draft') {
        await api.saveIdeaDraft({ id: draftId, targetKind: target.kind, idea, reviewer: currentUser });
        clearBox();
      } else {
        const result = draftId
          ? await api.sendIdeaDraft({ id: draftId, idea, reviewer: currentUser })
          : await api.sendNewIdea({ targetKind: target.kind, idea, reviewer: currentUser });
        clearBox();
        onSent?.(result.request, result.notified);
      }
      await load();
      onView?.('drafts');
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
    setError('');
    onView?.('new');
  };

  const archive = async (entry) => {
    setError('');
    try {
      await api.archiveIdea({ id: entry.id, reviewer: currentUser });
      if (draftId === entry.id) clearBox();
      await load();
    } catch (err) {
      setError(`Não consegui arquivar. ${err?.message || 'Tente de novo.'}`);
    }
  };

  if (view === 'drafts') {
    const entries = savedEntries(list.items, list.drafts);
    return (
      <div className="brq-idea">
        <section className="brq-idea-list" aria-label="Salvas">
          <h3>Salvas</h3>
          <p className="brq-idea-hint">Ficam aqui até você arquivar. O {target.bot} só lê as que você mandou.</p>
          {error && <p className="brq-idea-error" role="alert">{error}</p>}
          {list.loading ? (
            <p className="brq-idea-empty"><Loader2 size={14} className="brq-spin" /> Carregando…</p>
          ) : list.error ? (
            <p className="brq-idea-error" role="alert">{list.error}</p>
          ) : entries.length ? (
            <ul>
              {entries.map((entry) => (
                <li key={entry.id} className={`brq-saved${entry.id === draftId ? ' is-open' : ''}`}>
                  <div className="brq-saved-top">
                    <SavedStatus entry={entry} bot={target.bot} what={target.what} />
                    <time dateTime={entry.created_at}>{formatWhen(entry.created_at)}</time>
                  </div>
                  <SavedIdeaText idea={entry.idea} />
                  <div className="brq-saved-foot">
                    <span className="brq-saved-by">
                      {entry.delivered?.title ? <>Virou o post <strong>{entry.delivered.title}</strong></> : <>Por {entry.requested_by}</>}
                    </span>
                    <span className="brq-saved-actions">
                      <button type="button" className="brq-saved-btn is-quiet" onClick={() => archive(entry)}><Archive size={14} /> Arquivar</button>
                      {entry.draft ? (
                        <button type="button" className="brq-saved-btn is-main" onClick={() => openDraft(entry)}><Pencil size={14} /> Continuar</button>
                      ) : entry.delivered ? (
                        <button type="button" className="brq-saved-btn is-main" onClick={() => onOpenItem?.(entry.delivered.id)}>Abrir o post <ArrowRight size={14} /></button>
                      ) : null}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="brq-idea-empty">Nada salvo ainda. Em Nova ideia, salve um rascunho ou mande ao bot: a ideia fica aqui até você arquivar.</p>
          )}
        </section>
      </div>
    );
  }

  return (
    <div className="brq-idea">
      <form className="brq-idea-card" onSubmit={submit}>
        <div className="brq-idea-head">
          <label htmlFor="brq-idea-text" className="brq-idea-label">{target.label || 'Qual é a ideia?'}</label>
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
          placeholder={target.placeholder || `Escreva do seu jeito, ou clique em Falar. O ${target.bot} transforma em ${target.what === 'o post' ? 'post' : 'roteiro'}.`}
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
      </form>
      {onView && (
        <p className="brq-idea-hint">
          Rascunhos e ideias mandadas ficam em <button type="button" className="brq-idea-link" onClick={() => onView('drafts')}>Salvas</button> até você arquivar.
        </p>
      )}
    </div>
  );
}
