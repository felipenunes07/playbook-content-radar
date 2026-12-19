import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive, ArrowLeft, Bot, Check, Copy, ExternalLink, FileText, PenLine, RefreshCw, TriangleAlert,
} from 'lucide-react';
import { BOT_REVIEWERS } from '../teamConfig.js';
import {
  DECIDABLE_STATUSES, STATUS_TONE, canReview, chosenCover, coverOptions, decisionBlock, editBlock, editPayload, fileSizeLabel, formatDateTime, groupMedia,
  hostLabel, mediaSrc, nextStep, postMedia, reviewPayload, safeHref, statusLabel, timelineLabel,
} from './botReview.js';
import { BOT_NAME, STAGE_BY_ID, hasMaterial, requestDay } from './leadMagnetBoard.js';
import './leadMagnetPauta.css';
import DownloadButton from './DownloadButton.jsx';

// A pauta numa tela só (pedido do Felipe, 07/12/2026): a referência de um lado e,
// do outro, o que foi feito com ela. Quando o bot Lead Magnet entrega, o post e o
// material aparecem aqui mesmo, com aprovar, pedir ajuste e reprovar; ninguém
// precisa ir à Revisão dos bots nem abrir o estúdio para ver o que o bot fez.
// A entrega vem das ações `get` e `review` da production-room, as mesmas da
// Revisão dos bots, e as regras da decisão são as de botReview.js.

const LONG_TEXT = 900;

const DONE_MESSAGE = {
  approve: 'Entrega aprovada. A pauta foi para Aprovadas; o bot vê a decisão na próxima leitura.',
  adjust: 'Ajuste enviado ao bot. A nova versão aparece aqui quando ele entregar.',
  reject: 'Entrega reprovada. A pauta voltou para Curtidas; o bot vê a decisão na próxima leitura.',
};
const STATUS_AFTER = { approve: 'Aprovado', adjust: 'Ajustar', reject: 'Reprovado' };
const COMMENT_FORM = {
  adjust: { label: 'O que o bot deve ajustar?', submit: 'Enviar ajuste', placeholder: 'Menos jargão no passo 2, exemplo de PME no lugar do de startup' },
  reject: { label: 'Por que reprovar?', submit: 'Confirmar reprovação', placeholder: 'Fora do nosso público, tema já usado' },
};
const VERSION_CONFLICT = 'O bot mandou uma versão nova enquanto você olhava. Confira a versão atual e decida de novo.';

function Reference({ idea }) {
  const [open, setOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const summary = idea.summary || '';
  const long = summary.length > LONG_TEXT;
  return (
    <aside className="lmp-ref" aria-label="Referência original">
      <h2 className="lmp-label">Referência</h2>
      <p className="lmp-ref-author">
        <strong>{idea.sourceAuthor || 'Autor não identificado'}</strong>
        {idea.linkedinUrl && <a href={idea.linkedinUrl} target="_blank" rel="noreferrer">Ver original <ExternalLink size={12} /></a>}
      </p>
      {idea.imageUrl && !imageFailed && (
        <img className="lmp-ref-image" src={idea.imageUrl} alt="Imagem do post original" onError={() => setImageFailed(true)} />
      )}
      <p className={long && !open ? 'lmp-text is-clamped' : 'lmp-text'}>
        {summary || 'Esta referência ainda não tem resumo. Abra o original para ler o post inteiro.'}
      </p>
      {long && (
        <button type="button" className="lmp-link" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
          {open ? 'Ver menos' : 'Ver o post inteiro'}
        </button>
      )}
      {idea.playbookAngle && (
        <div className="lmp-ref-angle">
          <h3 className="lmp-label">Ângulo editorial</h3>
          <p className="lmp-text">{idea.playbookAngle}</p>
        </div>
      )}
    </aside>
  );
}

function RequestNote({ request }) {
  return (
    <div className="lmp-request">
      <p>Pedido por <strong>{request.requested_by}</strong>{request.created_at ? ` em ${requestDay(request.created_at)}` : ''}</p>
      {request.comment && <blockquote>{request.comment}</blockquote>}
    </div>
  );
}

function AskPanel({ busy, onAsk }) {
  const [note, setNote] = useState('');
  return (
    <section className="lmp-card" aria-labelledby="lmp-bot-title">
      <h2 id="lmp-bot-title" className="lmp-card-title"><Bot size={16} /> Bot {BOT_NAME}</h2>
      <p className="lmp-muted">O bot faz a nossa versão deste lead magnet: o post e o material. A entrega aparece aqui, para aprovar ou pedir ajuste.</p>
      <label className="lmp-field">
        Observação para o bot
        <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={3} placeholder="Foco em SDR B2B, formato de checklist" />
      </label>
      <div className="lmp-row">
        <button type="button" className="lmp-btn lmp-btn-primary" disabled={busy} onClick={() => onAsk(note)}>
          <Bot size={14} /> {busy ? 'Pedindo…' : `Pedir ao bot ${BOT_NAME}`}
        </button>
      </div>
    </section>
  );
}

function WaitingPanel({ request }) {
  return (
    <section className="lmp-card" aria-labelledby="lmp-bot-title">
      <h2 id="lmp-bot-title" className="lmp-card-title"><Bot size={16} /> Bot {BOT_NAME}</h2>
      <p className="lmp-waiting"><span className="lmp-pulse" aria-hidden="true" /> O bot ainda não entregou.</p>
      <p className="lmp-muted">Quando ele entregar, o post e o material aparecem aqui e a pauta vai para “Para revisar”.</p>
      <RequestNote request={request} />
    </section>
  );
}

function CopyButton({ text }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return undefined;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch { /* sem permissão de área de transferência: o texto continua selecionável na tela */ }
  };
  return (
    <button type="button" className="lmp-link" onClick={copy}>
      {copied ? <><Check size={13} /> Copiado</> : <><Copy size={13} /> Copiar</>}
    </button>
  );
}

function TextBlock({ title, hint, text, empty }) {
  const [open, setOpen] = useState(false);
  const value = (text || '').trim();
  const long = value.length > LONG_TEXT;
  return (
    <section className="lmp-block">
      <header className="lmp-block-head">
        <div>
          <h3>{title}</h3>
          <span>{hint}</span>
        </div>
        {value && <CopyButton text={value} />}
      </header>
      {value
        ? <p className={long && !open ? 'lmp-text lmp-paper is-clamped' : 'lmp-text lmp-paper'}>{value}</p>
        : <p className="lmp-muted">{empty}</p>}
      {long && (
        <button type="button" className="lmp-link" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          {open ? 'Ver menos' : 'Ver tudo'}
        </button>
      )}
    </section>
  );
}

function Covers({ options, chosen, onChoose }) {
  return (
    <section className="lmp-block">
      <header className="lmp-block-head">
        <div>
          <h3>Capa</h3>
          <span>{chosen ? 'Capa escolhida. Toque em outra para trocar.' : 'Escolha uma antes de aprovar.'}</span>
        </div>
      </header>
      <div className="lmp-covers">
        {options.map((option, index) => (
          <button
            key={option.path}
            type="button"
            className={option.path === chosen ? 'lmp-cover is-chosen' : 'lmp-cover'}
            aria-label={`Capa ${index + 1}`}
            aria-pressed={option.path === chosen}
            onClick={() => onChoose(option.path)}
          >
            <img src={mediaSrc(option)} alt="" />
            {option.path === chosen && <span className="lmp-cover-check"><Check size={13} /></span>}
          </button>
        ))}
      </div>
    </section>
  );
}

function Media({ images, videos }) {
  if (!images.length && !videos.length) return null;
  return (
    <section className="lmp-block">
      <header className="lmp-block-head">
        <div>
          <h3>{videos.length && !images.length ? 'Vídeo' : 'Imagens'}</h3>
          <span>Toque para abrir em tamanho real</span>
        </div>
      </header>
      {videos.map((video) => (
        <div key={video.path || video.url} className="lmp-video-wrap">
          <video className="lmp-video" src={mediaSrc(video)} controls preload="metadata" />
          <DownloadButton file={video} />
        </div>
      ))}
      {images.length > 0 && (
        <div className="lmp-images">
          {images.map((image, index) => (
            <span key={image.path || image.url} className="lmp-image-cell">
              <a href={mediaSrc(image)} target="_blank" rel="noreferrer">
                <img src={mediaSrc(image)} alt={`Imagem ${index + 1} da entrega`} loading="lazy" />
              </a>
              <DownloadButton file={image} compact className="dlb-over" label={`Baixar a imagem ${index + 1}`} />
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

const same = (a, b) => String(a || '').trim() === String(b || '').trim();

/**
 * As versões do post que o bot mandou. A escolhida é a que está na legenda
 * (caption); "Usar esta opção" grava a outra como legenda, numa versão nova.
 */
function PostOptions({ options, caption, canChoose, saving, onChoose }) {
  const chosen = options.findIndex((option) => same(option, caption));
  const [shown, setShown] = useState(chosen >= 0 ? chosen : 0);
  const text = options[shown];
  const isChosen = shown === chosen;
  return (
    <section className="lmp-block" aria-label="Opções de post">
      <header className="lmp-block-head">
        <div>
          <h3>Post</h3>
          <span>{chosen >= 0 ? `O bot mandou ${options.length} opções. Escolha a que vai para o LinkedIn.` : 'O post foi editado. As opções do bot continuam aqui.'}</span>
        </div>
        <CopyButton text={text} />
      </header>
      <div className="lmp-options" role="group" aria-label="Escolher a opção">
        {options.map((option, index) => (
          <button key={index} type="button" aria-pressed={index === shown} className={index === shown ? 'lmp-option is-active' : 'lmp-option'} onClick={() => setShown(index)}>
            Opção {index + 1}{index === chosen && <Check size={12} aria-hidden="true" />}
          </button>
        ))}
      </div>
      <p className="lmp-text lmp-paper">{text}</p>
      <div className="lmp-row lmp-option-foot">
        {isChosen ? <span className="lmp-chosen"><Check size={13} /> Escolhida</span> : <span />}
        {canChoose && !isChosen && (
          <button type="button" className="lmp-btn lmp-btn-primary" disabled={saving} onClick={() => onChoose(text, shown)}>
            {saving ? 'Salvando…' : 'Usar esta opção'}
          </button>
        )}
      </div>
    </section>
  );
}

/** O post e o material em campos, para o time reescrever o que o bot entregou. Salvar vira uma versão nova. */
function TextEditor({ draft, saving, onChange, onCancel, onSave }) {
  const field = (key, title, hint, rows) => (
    <section className="lmp-block">
      <header className="lmp-block-head">
        <div>
          <h3>{title}</h3>
          <span>{hint}</span>
        </div>
      </header>
      <textarea
        className="lmp-edit"
        aria-label={title}
        rows={rows}
        value={draft[key]}
        onChange={(event) => onChange({ ...draft, [key]: event.target.value })}
      />
    </section>
  );
  return (
    <div className="lmp-editing">
      {field('caption', 'Post', 'O texto que oferece o material no LinkedIn', 8)}
      {field('script', 'Material do lead magnet', 'O que o lead recebe', 12)}
      <div className="lmp-row lmp-row-end">
        <button type="button" className="lmp-btn" disabled={saving} onClick={onCancel}>Cancelar edição</button>
        <button type="button" className="lmp-btn lmp-btn-primary" disabled={saving} onClick={onSave}>
          <Check size={14} /> {saving ? 'Salvando…' : 'Salvar texto'}
        </button>
      </div>
    </div>
  );
}

function Pdfs({ documents }) {
  if (!documents.length) return null;
  return (
    <section className="lmp-block" aria-label="PDF do material">
      <header className="lmp-block-head">
        <div>
          <h3>PDF do material</h3>
          <span>O arquivo que o lead recebe</span>
        </div>
      </header>
      {documents.map((doc, index) => {
        const src = mediaSrc(doc);
        const size = fileSizeLabel(doc.size);
        return (
          <div key={doc.path || index} className="lmp-pdf">
            {src && <iframe src={src} title={`PDF do material ${index + 1}`} loading="lazy" />}
            <div className="lmp-pdf-bar">
              <span><FileText size={13} /> PDF{size && <small>{size}</small>}</span>
              {src ? <a href={src} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Abrir o PDF</a>
                : <span className="lmp-muted">Link vencido. Recarregue a página.</span>}
            </div>
          </div>
        );
      })}
    </section>
  );
}

function Links({ links }) {
  if (!links.length) return null;
  return (
    <section className="lmp-block">
      <header className="lmp-block-head">
        <div>
          <h3>Links</h3>
          <span>O que o bot juntou à entrega</span>
        </div>
      </header>
      <ul className="lmp-links">
        {links.map((link) => (
          <li key={link.href}>
            <a href={link.href} target="_blank" rel="noreferrer">
              <ExternalLink size={13} /> {link.label} <small>{hostLabel(link.href)}</small>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Links da entrega, sem repetir: as fontes (source_links) e as mídias que são link (Drive, YouTube). */
function deliveryLinks(item, attachmentLinks) {
  const seen = new Set();
  const out = [];
  const push = (url, label) => {
    const href = safeHref(url);
    if (!href || seen.has(href)) return;
    seen.add(href);
    out.push({ href, label: label || hostLabel(href) });
  };
  (Array.isArray(item.source_links) ? item.source_links : []).forEach((link) => push(link?.url, link?.label));
  attachmentLinks.forEach((link) => push(link.url, null));
  return out;
}

function Timeline({ events }) {
  if (!events?.length) return null;
  return (
    <section className="lmp-block">
      <header className="lmp-block-head">
        <div><h3>Histórico</h3></div>
      </header>
      <ol className="lmp-timeline">
        {events.map((event, index) => {
          const label = timelineLabel(event);
          return (
            <li key={`${event.kind}-${event.at}-${index}`} className={`tone-${label.tone}`}>
              <strong>{label.title}</strong>
              {label.detail && <span>{label.detail}</span>}
              {event.at && <time dateTime={event.at}>{formatDateTime(event.at)}</time>}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

// A barra fica presa no rodapé da tela, então o aviso da decisão gravada (`done`)
// aparece nela: é onde está o olho de quem acabou de clicar.
function DecisionBar({ item, currentUser, cover, saving, problem, done, onDecide, onProblem }) {
  const [mode, setMode] = useState(null); // null | 'adjust' | 'reject'
  const [comment, setComment] = useState('');
  const inputRef = useRef(null);
  useEffect(() => { if (mode) inputRef.current?.focus(); }, [mode]);
  // Versão nova do bot no meio da decisão: o formulário fecha, o comentário era sobre a anterior.
  useEffect(() => { setMode(null); setComment(''); }, [item.version]);

  const doneNote = done && <p className="lmp-done" role="status"><Check size={14} /> {done}</p>;
  if (!DECIDABLE_STATUSES.includes(item.status)) return done ? <div className="lmp-decision">{doneNote}</div> : null;
  if (!canReview(currentUser)) return <p className="lmp-muted lmp-decision-note">Só {BOT_REVIEWERS.join(' ou ')} decidem.</p>;

  const submit = (decision) => {
    const block = decisionBlock(item, decision, comment, currentUser, cover);
    if (block) { onProblem(block); return; }
    onDecide(decision, comment);
  };
  const open = (next) => { onProblem(null); setMode(next); };
  const close = () => { onProblem(null); setMode(null); setComment(''); };
  const form = mode ? COMMENT_FORM[mode] : null;

  return (
    <div className="lmp-decision">
      {doneNote}
      {problem && <p className="lmp-alert" role="alert"><TriangleAlert size={14} /> {problem}</p>}
      {form ? (
        <>
          <label className="lmp-field">
            {form.label}
            <textarea
              ref={inputRef}
              value={comment}
              rows={3}
              placeholder={form.placeholder}
              onChange={(event) => { setComment(event.target.value); if (problem) onProblem(null); }}
              onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } }}
            />
          </label>
          <div className="lmp-row lmp-row-end">
            <button type="button" className="lmp-btn" disabled={saving} onClick={close}>Cancelar</button>
            <button type="button" className={mode === 'reject' ? 'lmp-btn lmp-btn-danger' : 'lmp-btn lmp-btn-primary'} disabled={saving} onClick={() => submit(mode)}>
              {saving ? 'Gravando…' : form.submit}
            </button>
          </div>
        </>
      ) : (
        <div className="lmp-row lmp-row-end">
          <button type="button" className="lmp-btn lmp-btn-quiet-danger" disabled={saving} onClick={() => open('reject')}>Reprovar</button>
          <button type="button" className="lmp-btn" disabled={saving} onClick={() => open('adjust')}>Pedir ajuste</button>
          {item.status !== 'Aprovado' && (
            <button type="button" className="lmp-btn lmp-btn-primary" disabled={saving} onClick={() => submit('approve')}>
              <Check size={14} /> {saving ? 'Gravando…' : 'Aprovar'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function DeliveryPanel({ request, roomApi, currentUser, onStatus }) {
  const itemId = request.delivered.id;
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const [cover, setCover] = useState(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState(null);
  const [done, setDone] = useState(null);
  const [draft, setDraft] = useState(null); // null = lendo; { caption, script } = editando
  // Conta as decisões gravadas: cada uma recomeça a barra (fecha o formulário e limpa o comentário).
  const [round, setRound] = useState(0);
  const alive = useRef(true);

  const load = useCallback(async () => {
    setState((previous) => ({ ...previous, loading: true, error: null }));
    try {
      const data = await roomApi.get(itemId);
      if (!alive.current) return;
      setState({ data, error: null, loading: false });
      setCover(chosenCover(data.item));
    } catch (error) {
      if (alive.current) setState((previous) => ({ ...previous, loading: false, error: error?.message || 'Não consegui carregar a entrega.' }));
    }
  }, [roomApi, itemId]);

  useEffect(() => {
    alive.current = true;
    load();
    return () => { alive.current = false; };
  }, [load]);

  const decide = async (decision, comment) => {
    const { item } = state.data;
    setSaving(true);
    setProblem(null);
    setDone(null);
    try {
      const saved = await roomApi.review(reviewPayload(item, decision, comment, currentUser, cover));
      onStatus(saved?.item?.status || STATUS_AFTER[decision]);
      if (!alive.current) return;
      setDone(DONE_MESSAGE[decision]);
      setRound((value) => value + 1);
      await load();
    } catch (error) {
      if (!alive.current) return;
      if (error?.code === 'version_conflict') {
        setProblem(VERSION_CONFLICT);
        await load();
      } else {
        setProblem(error?.message || 'Não consegui gravar a decisão. Tente de novo.');
      }
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const saveText = async (next = draft, message = 'Texto salvo como versão nova. Agora é só escolher a capa e aprovar.') => {
    const { item } = state.data;
    setSaving(true);
    setProblem(null);
    setDone(null);
    try {
      await roomApi.edit(editPayload(item, next, currentUser));
      if (!alive.current) return;
      setDraft(null);
      setDone(message);
      await load();
    } catch (error) {
      if (!alive.current) return;
      if (error?.code === 'version_conflict') {
        setDraft(null);
        setProblem(VERSION_CONFLICT);
        await load();
      } else {
        setProblem(error?.message || 'Não consegui salvar o texto. Tente de novo.');
      }
    } finally {
      if (alive.current) setSaving(false);
    }
  };

  const { data, error, loading } = state;
  const retry = (
    <p className="lmp-alert" role="alert">
      <TriangleAlert size={14} /> {error}
      <button type="button" className="lmp-link" onClick={load}><RefreshCw size={13} /> Tentar de novo</button>
    </p>
  );

  if (!data) {
    return (
      <section className="lmp-card lmp-delivery" aria-labelledby="lmp-bot-title" aria-busy={loading}>
        <h2 id="lmp-bot-title" className="lmp-card-title"><Bot size={16} /> Entrega do bot {BOT_NAME}</h2>
        {error ? retry : <p className="lmp-muted">Carregando a entrega…</p>}
        <RequestNote request={request} />
      </section>
    );
  }

  const { item } = data;
  const options = coverOptions(item.attachments);
  const postOptions = Array.isArray(item.caption_options) ? item.caption_options.filter((text) => typeof text === 'string' && text.trim()) : [];
  const media = groupMedia(postMedia(item.attachments, cover));
  const links = deliveryLinks(item, media.links);
  const next = nextStep(item);
  const blocked = item.progress?.status === 'bloqueado';

  return (
    <section className="lmp-card lmp-delivery" aria-labelledby="lmp-bot-title" aria-busy={loading}>
      <header className="lmp-delivery-head">
        <div>
          <h2 id="lmp-bot-title" className="lmp-card-title"><Bot size={16} /> Entrega do bot {BOT_NAME}</h2>
          <p className="lmp-delivery-title">{item.title}</p>
          <p className="lmp-muted">
            {[item.code, `versão ${item.version}`, `chegou em ${formatDateTime(item.updated_at || item.created_at)}`].filter(Boolean).join(' · ')}
          </p>
        </div>
        <div className="lmp-delivery-state">
          <span className={`lmp-status ${STATUS_TONE[item.status] || 'waiting'}`}>{statusLabel(item.status)}</span>
          {next && <span className="lmp-muted">{next}</span>}
        </div>
      </header>

      {error && retry}
      {blocked && (
        <p className="lmp-alert" role="alert"><TriangleAlert size={14} /> O bot travou{item.progress.message ? `: ${item.progress.message}` : '.'}</p>
      )}

      {draft ? (
        <TextEditor draft={draft} saving={saving} onChange={setDraft} onCancel={() => { setDraft(null); setProblem(null); }} onSave={() => saveText()} />
      ) : (
        <>
          {!editBlock(item, currentUser) && (
            <div className="lmp-row lmp-row-end">
              <button type="button" className="lmp-btn" onClick={() => { setDone(null); setDraft({ caption: item.caption || '', script: item.script || '' }); }}>
                <PenLine size={14} /> Editar texto
              </button>
            </div>
          )}
          {postOptions.length > 1 ? (
            <PostOptions
              key={`${item.version}-${item.caption}`}
              options={postOptions}
              caption={item.caption}
              canChoose={!editBlock(item, currentUser)}
              saving={saving}
              onChoose={(text, index) => saveText({ caption: text, script: item.script || '' }, `Opção ${index + 1} escolhida. Agora é só escolher a capa e aprovar.`)}
            />
          ) : (
            <TextBlock title="Post" hint="O texto que oferece o material no LinkedIn" text={item.caption} empty="O bot não mandou o texto do post." />
          )}
          <TextBlock title="Material do lead magnet" hint="O que o lead recebe" text={item.script} empty="O bot não mandou o material em texto." />
        </>
      )}
      {options.length > 0 && <Covers options={options} chosen={cover} onChoose={(path) => { setCover(path); setProblem(null); }} />}
      <Pdfs documents={media.documents} />
      <Media images={media.images} videos={media.videos} />
      <Links links={links} />
      <RequestNote request={request} />
      <Timeline events={data.timeline} />

      {draft ? (
        <p className="lmp-muted lmp-decision-note">Salve ou cancele a edição do texto antes de decidir.</p>
      ) : (
      <DecisionBar
        key={round}
        item={item}
        currentUser={currentUser}
        cover={cover}
        saving={saving}
        problem={problem}
        done={done}
        onDecide={decide}
        onProblem={setProblem}
      />
      )}
    </section>
  );
}

function BotPanel({ request, roomApi, currentUser, canAskBot, asking, onAskBot, onDeliveryStatus, scheduled }) {
  if (request?.delivered && roomApi) {
    return <DeliveryPanel request={request} roomApi={roomApi} currentUser={currentUser} onStatus={onDeliveryStatus} />;
  }
  if (request?.delivered) {
    return (
      <section className="lmp-card" aria-labelledby="lmp-bot-title">
        <h2 id="lmp-bot-title" className="lmp-card-title"><Bot size={16} /> Bot {BOT_NAME}</h2>
        <p className="lmp-muted">O bot entregou {request.delivered.title || 'o material'}. Abra Aprovar › Instagram para ver.</p>
        <RequestNote request={request} />
      </section>
    );
  }
  if (request) return <WaitingPanel request={request} />;
  if (canAskBot && !scheduled) return <AskPanel busy={asking} onAsk={onAskBot} />;
  return null;
}

export default function LeadMagnetPauta({
  idea, stage, request, currentUser, canAskBot, asking, onAskBot, roomApi, actions, archivable, onBack, onArchive, onDeliveryStatus,
}) {
  const titleRef = useRef(null);
  useEffect(() => { titleRef.current?.focus(); }, [idea.id]);
  useEffect(() => {
    const onKey = (event) => { if (event.key === 'Escape') onBack(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onBack]);

  return (
    <section className="lmp" aria-labelledby="lmp-title">
      <div className="lmp-top">
        <button type="button" className="lmp-back" onClick={onBack}><ArrowLeft size={15} /> Voltar ao quadro</button>
        <span className={`pqb-stage ${stage}`}>{STAGE_BY_ID[stage].label}</span>
      </div>
      {idea.category && <span className="lmp-eyebrow">{idea.category}</span>}
      <h1 id="lmp-title" ref={titleRef} tabIndex={-1}>{idea.title}</h1>

      <div className={request?.delivered ? 'lmp-grid has-delivery' : 'lmp-grid'}>
        <Reference idea={idea} />
        <div className="lmp-work">
          <BotPanel
            request={request}
            roomApi={roomApi}
            currentUser={currentUser}
            canAskBot={canAskBot}
            asking={asking}
            onAskBot={onAskBot}
            onDeliveryStatus={onDeliveryStatus}
            scheduled={Boolean(idea.scheduledAt)}
          />
          {hasMaterial(idea) && (
            <section className="lmp-card" aria-labelledby="lmp-material-title">
              <h2 id="lmp-material-title" className="lmp-card-title">Material feito no studio</h2>
              {idea.finalPostText && <p className="lmp-text lmp-paper">{idea.finalPostText}</p>}
              {idea.finalImageUrl && <img className="lmp-material-image" src={idea.finalImageUrl} alt="Criativo do post" />}
            </section>
          )}
          <div className="lmp-actions">
            {actions.map((action) => {
              const Icon = action.icon;
              return (
                <button key={action.label} type="button" className={action.primary ? 'lmp-btn lmp-btn-primary' : 'lmp-btn'} onClick={() => action.run(idea)}>
                  <Icon size={14} /> {action.label}
                </button>
              );
            })}
            {archivable && (
              <button type="button" className="lmp-btn lmp-btn-quiet-danger lmp-actions-end" onClick={() => onArchive(idea)}>
                <Archive size={14} /> Descartar
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
