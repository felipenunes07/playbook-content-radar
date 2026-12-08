// Estúdio da pauta: o post de referência de um lado e o nosso post do outro,
// do jeito que vai sair (texto e imagem no mesmo cartão). O resto (material do
// lead magnet, apoio para a IA, comentários) fica recolhido embaixo.
// As regras e o formato do que é gravado estão em studioWorkspace.js.
import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowLeft, CalendarDays, Check, ChevronDown, CircleCheck, Copy, ExternalLink, FileText, ImagePlus,
  Link2, MessageSquare, Paperclip, Plus, Save, Send, Sparkles, Trash2, Upload, X,
} from 'lucide-react';
import './studio.css';
import { BOT_REVIEWERS } from '../teamConfig.js';
import { canReview } from './botReview.js';
import { extractSourceMaterial } from './extractSourceMaterial.js';
import {
  PRODUCTION_STATUS, REVIEW_STATUS, WORKSPACE_TABLE, aiExtraSources, aiRequestBody, approvalOf, blankWorkspace,
  copiesOf, creativesOf, deliveryOf, hasRealTally, humanSize, initialStatus, linkUrl, newVersion,
  notesOf, nowIso, safeFileName, selectedCopy, selectedCreative, shortDate, studioStage, supportCount, toPayload, uid,
} from './studioWorkspace.js';
import victorPhoto from '../assets/victor.png';

const BUCKET = 'content-production';
const MAX_BYTES = 25 * 1024 * 1024;
const LONG_TEXT = 900;
const TAB_STOPS = 'a[href], button:not(:disabled), input:not(:disabled), textarea:not(:disabled)';
const STAGE_LABEL = { production: 'Em produção', review: 'Para revisar', approved: 'Aprovado', scheduled: 'Programado' };

const imageName = (creative, index) => creative.title || `Imagem ${index + 1}`;

/** Excluir pede um segundo clique: o arquivo sai do Storage na hora. */
function DeleteButton({ label, onConfirm }) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return undefined;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  return (
    <button
      type="button"
      className={armed ? 'st-delete is-armed' : 'st-delete'}
      aria-label={armed ? `Confirmar: ${label}` : label}
      title={armed ? 'Clique de novo para excluir' : label}
      onClick={() => { if (armed) { setArmed(false); onConfirm(); } else setArmed(true); }}
    >
      {armed ? 'Excluir?' : <Trash2 size={13} />}
    </button>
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
    } catch {
      // Sem permissão de área de transferência: o texto continua selecionável na tela.
    }
  };
  return (
    <button type="button" className="st-btn is-quiet" onClick={copy} disabled={!text}>
      {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? 'Copiado' : 'Copiar texto'}
    </button>
  );
}

function Avatar({ src, name }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="st-avatar" aria-hidden="true">
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> : (name || '?').slice(0, 1).toUpperCase()}
    </span>
  );
}

function Reference({ idea }) {
  const [open, setOpen] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);
  const text = idea.summary || '';
  const long = text.length > LONG_TEXT;
  return (
    <aside className="st-ref" aria-label="Post de referência">
      <h3 className="st-label">Post de referência</h3>
      <article className="st-post">
        <header className="st-post-head">
          <Avatar src={idea.authorAvatar} name={idea.sourceAuthor} />
          <div className="st-post-author">
            <strong>{idea.sourceAuthor || 'Autor não identificado'}</strong>
            {idea.authorHeadline && <span>{idea.authorHeadline}</span>}
          </div>
          {idea.linkedinUrl && (
            <a className="st-link" href={idea.linkedinUrl} target="_blank" rel="noreferrer">Ver original <ExternalLink size={12} /></a>
          )}
        </header>
        <p className={long && !open ? 'st-post-text is-clamped' : 'st-post-text'}>
          {text || 'Esta referência não tem o texto salvo. Abra o original para ler o post inteiro.'}
        </p>
        {long && (
          <button type="button" className="st-link" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
            {open ? 'Ver menos' : 'Ver o post inteiro'}
          </button>
        )}
        {idea.imageUrl && !imageFailed && (
          <img className="st-post-image" src={idea.imageUrl} alt="Imagem do post original" onError={() => setImageFailed(true)} />
        )}
      </article>
      {idea.playbookAngle && (
        <div className="st-angle">
          <h3 className="st-label">Ângulo editorial</h3>
          <p>{idea.playbookAngle}</p>
        </div>
      )}
    </aside>
  );
}

/** Bloco recolhido: uma linha com o nome e quanto tem dentro. */
function Section({ icon: Icon, title, count, hint, startOpen = false, children }) {
  const [open, setOpen] = useState(startOpen);
  const id = useId();
  return (
    <section className={open ? 'st-section is-open' : 'st-section'}>
      <button type="button" className="st-section-head" aria-expanded={open} aria-controls={id} onClick={() => setOpen((value) => !value)}>
        <Icon size={15} />
        <strong>{title}</strong>
        {count > 0 ? <span className="st-count">{count}</span> : <span className="st-section-hint">{hint}</span>}
        <ChevronDown size={15} className="st-chevron" />
      </button>
      {open && <div className="st-section-body" id={id}>{children}</div>}
    </section>
  );
}

/** Passo do lead magnet: sempre aberto, numerado, na ordem de trabalho. */
function Step({ n, title, hint, children }) {
  return (
    <section className="st-step" aria-label={`Passo ${n}: ${title}`}>
      <header className="st-step-head">
        <span className="st-step-n" aria-hidden="true">{n}</span>
        <div>
          <h3>{title}</h3>
          {hint && <p>{hint}</p>}
        </div>
      </header>
      <div className="st-step-body">{children}</div>
    </section>
  );
}

function FileRow({ name, detail, href, image, onRemove, removeLabel }) {
  return (
    <li className="st-file">
      <span className="st-file-icon">{image ? <img src={image} alt="" /> : <FileText size={15} />}</span>
      <div className="st-file-text">
        {href ? <a href={href} target="_blank" rel="noreferrer">{name}</a> : <strong>{name}</strong>}
        {detail && <small>{detail}</small>}
      </div>
      {onRemove && <DeleteButton label={removeLabel} onConfirm={onRemove} />}
    </li>
  );
}

function UploadButton({ label, busyLabel, busy, accept, multiple = true, onFiles }) {
  return (
    <label className={busy ? 'st-btn is-busy' : 'st-btn'}>
      <input type="file" className="st-file-input" accept={accept} multiple={multiple} disabled={busy} aria-label={label} onChange={onFiles} />
      <Upload size={14} /> {busy ? busyLabel : label}
    </label>
  );
}

const fileDetail = (file) => (file.extractionStatus === 'ready' ? 'Texto lido pela IA' : humanSize(file.size));

function DeliverySection({ workspace, busy, onChange, onUploadFiles, onRemoveFile }) {
  const delivery = deliveryOf(workspace);
  return (
    <>
      <div className="st-fields">
        <label className="st-field">
          <span>Link do material (Notion)</span>
          <input type="url" value={delivery.notionMaterialUrl} onChange={(event) => onChange('notionMaterialUrl', event.target.value)} placeholder="https://www.notion.so/…" />
        </label>
        <label className="st-field">
          <span>Formulário de entrega (Tally)</span>
          <input type="url" value={hasRealTally(delivery) ? delivery.tallyUrl : ''} onChange={(event) => onChange('tallyUrl', event.target.value)} placeholder="https://tally.so/r/…" />
        </label>
      </div>
      {delivery.materials.length > 0 && (
        <ul className="st-files">
          {delivery.materials.map((file) => (
            <FileRow key={file.id} name={file.name} detail={fileDetail(file)} href={file.url} removeLabel={`Excluir ${file.name}`} onRemove={() => onRemoveFile(file)} />
          ))}
        </ul>
      )}
      <div className="st-row">
        <UploadButton label="Subir arquivo do material" busyLabel="Enviando…" busy={busy === 'delivery'} accept=".pdf,.doc,.docx,.ppt,.pptx,.xls,.xlsx,.csv,.txt,.md,.zip" onFiles={onUploadFiles} />
      </div>
    </>
  );
}

/** A capa do material (Notion e Tally) e as imagens do post, num lugar só. */
function CoverAndImages({ coverUrl, busy, onUploadCover, creatives, chosenId, onChoose, onRemove, onUploadImages }) {
  return (
    <div className="st-cover-images">
      <div className="st-cover-block">
        <h4 className="st-label">Capa do material</h4>
        <p className="st-help">Usada no Notion e no Tally.</p>
        {coverUrl && (
          <a className="st-cover-preview" href={coverUrl} target="_blank" rel="noreferrer"><img src={coverUrl} alt="Capa do material" /></a>
        )}
        <UploadButton label={coverUrl ? 'Trocar a capa' : 'Subir a capa'} busyLabel="Enviando…" busy={busy === 'cover'} accept="image/*" multiple={false} onFiles={onUploadCover} />
      </div>
      <div className="st-images">
        <h4 className="st-label">Imagens do post</h4>
        <p className="st-help">A marcada vai no post do LinkedIn.</p>
        <ul>
          {creatives.map((item, index) => {
            const name = imageName(item, index);
            const chosen = item.id === chosenId;
            return (
              <li key={item.id} className={chosen ? 'st-thumb is-chosen' : 'st-thumb'}>
                <button type="button" className="st-thumb-pick" aria-pressed={chosen} aria-label={`Usar ${name}`} title={name} onClick={() => onChoose(item.id)}>
                  <img src={item.imageUrl} alt="" />
                  {chosen && <span className="st-thumb-check"><Check size={12} /></span>}
                </button>
                <DeleteButton label={`Excluir ${name}`} onConfirm={() => onRemove(item)} />
              </li>
            );
          })}
          <li className="st-thumb is-add">
            <label className={busy === 'image' ? 'is-busy' : undefined}>
              <input type="file" className="st-file-input" multiple accept="image/*" aria-label="Subir imagem do post" disabled={busy === 'image'} onChange={onUploadImages} />
              <Plus size={16} />
              <span>{busy === 'image' ? 'Enviando…' : 'Subir'}</span>
            </label>
          </li>
        </ul>
      </div>
    </div>
  );
}

function SupportSection({ workspace, busy, onUpload, onRemoveFile, onAddLink, onRemoveLink }) {
  const [url, setUrl] = useState('');
  const [problem, setProblem] = useState(null);
  const files = [
    ...(workspace.source_materials || []).map((file) => ({ file, list: 'source_materials' })),
    ...(workspace.attachments || []).map((file) => ({ file, list: 'attachments' })),
  ];
  const links = workspace.reference_links || [];
  const notes = notesOf(workspace);
  const addLink = (event) => {
    event.preventDefault();
    const result = onAddLink(url);
    setProblem(result === true ? null : result);
    if (result === true) setUrl('');
  };
  return (
    <>
      <p className="st-help">Arquivos e links que a IA lê antes de escrever: provas, prints, o material do autor.</p>
      {(files.length > 0 || links.length > 0) && (
        <ul className="st-files">
          {links.map((link) => (
            <FileRow key={link.id || linkUrl(link)} name={link.title || linkUrl(link)} detail={link.title ? linkUrl(link) : null} href={linkUrl(link)} removeLabel="Excluir o link" onRemove={() => onRemoveLink(link)} />
          ))}
          {files.map(({ file, list }) => (
            <FileRow
              key={file.id}
              name={file.name}
              detail={fileDetail(file)}
              href={file.url}
              image={file.type?.startsWith('image/') ? file.url : null}
              removeLabel={`Excluir ${file.name}`}
              onRemove={() => onRemoveFile(file, list)}
            />
          ))}
        </ul>
      )}
      {notes.length > 0 && (
        <ul className="st-notes" aria-label="Anotações">
          {notes.map((note) => <li key={note.id}>{note.content}</li>)}
        </ul>
      )}
      <form className="st-row" onSubmit={addLink}>
        <input className="st-input" type="text" inputMode="url" aria-label="Link de apoio" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="Cole um link" />
        <button type="submit" className="st-btn"><Link2 size={14} /> Adicionar link</button>
        <UploadButton label="Subir arquivo" busyLabel="Lendo…" busy={busy === 'support'} accept="image/*,.pdf,.txt,.md,.csv,.json,.doc,.docx,.ppt,.pptx,.xls,.xlsx" onFiles={onUpload} />
      </form>
      {problem && <p className="st-alert" role="alert">{problem}</p>}
    </>
  );
}

function CommentsSection({ feedback, onAdd }) {
  const [message, setMessage] = useState('');
  const submit = (event) => {
    event.preventDefault();
    if (!message.trim()) return;
    onAdd(message.trim());
    setMessage('');
  };
  return (
    <>
      {feedback.length > 0 && (
        <ul className="st-comments">
          {feedback.slice().reverse().map((item) => (
            <li key={item.id}>
              <p className="st-comment-meta"><strong>{item.author}</strong> <span>{shortDate(item.createdAt)}</span></p>
              <p>{item.message}</p>
            </li>
          ))}
        </ul>
      )}
      <form className="st-comment-form" onSubmit={submit}>
        <textarea aria-label="Novo comentário" value={message} onChange={(event) => setMessage(event.target.value)} placeholder="O que ajustar ou o que ficou bom" rows={2} />
        <button type="submit" className="st-btn" disabled={!message.trim()}>Comentar</button>
      </form>
    </>
  );
}

export default function CollaborativeStudioModal({ idea, currentUser, client, onClose, onSchedule, updateState, addToast }) {
  // O workspace em branco nasce uma vez: a pauta muda de objeto a cada gravação.
  const [blank] = useState(() => blankWorkspace(idea, currentUser));
  const [workspace, setWorkspace] = useState(blank);
  const [status, setStatus] = useState(() => initialStatus(idea));
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busy, setBusy] = useState(null);
  const [dirty, setDirty] = useState(false);
  const [problem, setProblem] = useState(null);
  const rootRef = useRef(null);
  const textRef = useRef(null);
  // Conta as edições: uma gravação só limpa o "não salvo" se nada mudou enquanto ela rodava.
  const editsRef = useRef(0);
  const dirtyRef = useRef(false);
  dirtyRef.current = dirty;

  const copies = copiesOf(workspace).length ? copiesOf(workspace) : blank.copy_variants;
  const current = { ...workspace, copy_variants: copies };
  const copy = selectedCopy(current);
  const creatives = creativesOf(current);
  const creative = selectedCreative(current);
  const text = copy?.text || '';
  const stage = studioStage(idea, current, status);
  const approval = approvalOf(current);
  const reviewer = canReview(currentUser);
  const feedback = workspace.feedback || [];

  const edit = (updater) => {
    editsRef.current += 1;
    setDirty(true);
    setWorkspace((previous) => {
      const base = { ...previous, copy_variants: copiesOf(previous).length ? copiesOf(previous) : blank.copy_variants };
      return typeof updater === 'function' ? updater(base) : { ...base, ...updater };
    });
  };
  /** Troca o workspace inteiro por um que vai ser gravado em seguida; se a gravação falhar, fica como não salvo. */
  const replace = (next) => {
    editsRef.current += 1;
    setDirty(true);
    setWorkspace(next);
  };

  useEffect(() => {
    let active = true;
    client.from(WORKSPACE_TABLE).select('*').eq('idea_id', idea.id).maybeSingle().then(({ data, error }) => {
      if (!active) return;
      if (data) setWorkspace({ ...blank, ...data });
      if (error && error.code !== 'PGRST116' && error.code !== '42P01') console.error('Development workspace load:', error);
      setLoading(false);
    });
    // Outra pessoa salvou: a tela acompanha, a não ser que haja edição minha por gravar.
    const channel = client.channel(`idea-workspace-${idea.id}`).on('postgres_changes', { event: '*', schema: 'public', table: WORKSPACE_TABLE, filter: `idea_id=eq.${idea.id}` }, (payload) => {
      if (!dirtyRef.current && payload.new?.idea_id) setWorkspace((previous) => ({ ...previous, ...payload.new }));
    }).subscribe();
    return () => { active = false; client.removeChannel(channel); };
  }, [client, idea.id, blank]);

  // O campo do post cresce com o texto: nada de rolagem dentro do cartão.
  useLayoutEffect(() => {
    const field = textRef.current;
    if (!field) return undefined;
    const fit = () => {
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight + field.offsetHeight - field.clientHeight}px`;
    };
    fit();
    // A largura muda sem a janela mudar (coluna única, barra de rolagem): refaz a conta.
    if (typeof ResizeObserver === 'undefined') return undefined;
    let width = field.offsetWidth;
    const observer = new ResizeObserver(() => {
      if (field.offsetWidth === width) return;
      width = field.offsetWidth;
      fit();
    });
    observer.observe(field);
    return () => observer.disconnect();
  }, [text, copy?.id, loading]);

  const save = async ({ next = current, nextStatus = status, quiet = false } = {}) => {
    const editsAtStart = editsRef.current;
    setSaving(true);
    setProblem(null);
    const { error } = await client.from(WORKSPACE_TABLE).upsert(toPayload(idea, next, currentUser), { onConflict: 'idea_id' });
    setSaving(false);
    if (error) {
      console.error('Development workspace save:', error);
      setProblem('Não consegui salvar. Confira a conexão e tente de novo.');
      return false;
    }
    if (editsRef.current === editsAtStart) setDirty(false);
    setStatus(nextStatus);
    setWorkspace((previous) => ({ ...previous, updated_by: currentUser }));
    updateState((previous) => ({
      ...previous,
      ideas: previous.ideas.map((item) => (item.id === idea.id ? { ...item, finalPostText: selectedCopy(next)?.text || '', manualStatus: nextStatus } : item)),
    }));
    if (!quiet) addToast('Salvo para o time.', 'success');
    return true;
  };

  const close = async () => {
    if (dirty && !(await save({ quiet: true }))) return;
    onClose();
  };

  // Esc fecha (salvando antes), Ctrl+S salva e o Tab dá a volta dentro do estúdio, sem
  // cair na tela de trás. A ref evita religar o ouvinte a cada tecla.
  const keysRef = useRef(null);
  keysRef.current = { close, save, dirty };
  useEffect(() => {
    const root = rootRef.current;
    root?.focus();
    const onKey = (event) => {
      if (event.key === 'Tab' && root) {
        // Filtra na ordem da tela: uma lista de seletores nem sempre volta nessa ordem.
        const stops = Array.from(root.querySelectorAll('*')).filter((el) => el.matches(TAB_STOPS));
        const first = stops[0];
        const last = stops[stops.length - 1];
        const at = document.activeElement;
        if (event.shiftKey && (at === first || at === root)) { event.preventDefault(); last?.focus(); }
        if (!event.shiftKey && (at === last || !root.contains(at))) { event.preventDefault(); first?.focus(); }
      }
      if (event.key === 'Escape') { event.preventDefault(); keysRef.current.close(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (keysRef.current.dirty) keysRef.current.save();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ─── texto ────────────────────────────────────────────────────────────────

  const changeCopy = (patch) => edit((ws) => ({
    ...ws,
    copy_variants: ws.copy_variants.map((item) => (item.id === copy.id ? { ...item, ...patch, updatedBy: currentUser, updatedAt: nowIso() } : item)),
  }));
  const addVersion = () => edit((ws) => {
    const version = newVersion({ ...ws, selected_copy_id: copy.id }, currentUser);
    return { ...ws, copy_variants: [...ws.copy_variants, version], selected_copy_id: version.id };
  });
  const deleteVersion = () => edit((ws) => {
    const rest = ws.copy_variants.filter((item) => item.id !== copy.id);
    return { ...ws, copy_variants: rest, selected_copy_id: rest[0]?.id || null };
  });

  const writeWithAi = async () => {
    setBusy('ai');
    try {
      const { data, error } = await client.functions.invoke('generate-linkedin-copy', { body: aiRequestBody(idea, current) });
      if (error) {
        let detail = error.message || 'A função de IA devolveu um erro.';
        try {
          const body = await error.context?.json?.();
          detail = body?.error || body?.message || detail;
        } catch {
          // O corpo do erro pode já ter sido lido pelo cliente; fica a mensagem original.
        }
        throw new Error(detail);
      }
      if (!data?.success || !data.result?.post) throw new Error(data?.error || 'A IA não devolveu um post completo.');
      const result = data.result;
      const version = {
        id: uid(),
        title: `IA • ${result.framework} • ${new Date().toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' })}`,
        text: result.post,
        status: 'draft',
        ai: result,
        updatedBy: currentUser,
        updatedAt: nowIso(),
      };
      const next = { ...current, copy_variants: [...copies, version], selected_copy_id: version.id };
      replace(next);
      if (await save({ next, quiet: true })) addToast(`A IA escreveu uma versão (${result.framework}). Revise e ajuste à vontade.`, 'success');
    } catch (error) {
      console.error('LinkedIn Writer generation:', error);
      addToast(`A IA não escreveu o post: ${error?.message || 'erro desconhecido.'}`, 'error');
    } finally {
      setBusy(null);
    }
  };

  // ─── arquivos ─────────────────────────────────────────────────────────────

  /** Envia ao Storage o que couber. `read` extrai o texto do arquivo para a IA. */
  const sendFiles = async (files, { folder = '', tag = '', read = false }) => {
    const sent = [];
    for (const file of files) {
      if (file.size > MAX_BYTES) { addToast(`${file.name} passa de 25 MB.`, 'error'); continue; }
      const extraction = read ? await extractSourceMaterial(file) : {};
      const path = `${idea.id}/${folder}${Date.now()}-${uid().slice(0, 8)}-${tag}${safeFileName(file.name)}`;
      const { error } = await client.storage.from(BUCKET).upload(path, file, { contentType: file.type || undefined, upsert: false });
      if (error) { addToast(`Não consegui enviar ${file.name}.`, 'error'); continue; }
      const { data } = client.storage.from(BUCKET).getPublicUrl(path);
      sent.push({ id: uid(), name: file.name, path, url: data.publicUrl, type: file.type, size: file.size, uploadedBy: currentUser, createdAt: nowIso(), ...extraction });
    }
    return sent;
  };

  /** Liga um <input type="file"> a um envio, com o "enviando" da área certa. */
  const picker = (area, handler) => async (event) => {
    const input = event.target;
    const files = Array.from(input.files || []);
    if (!files.length) return;
    setBusy(area);
    try {
      await handler(files);
    } finally {
      input.value = '';
      setBusy(null);
    }
  };

  const removeFromStorage = async (item) => {
    if (!item.path) return true;
    const { error } = await client.storage.from(BUCKET).remove([item.path]);
    if (error) addToast(`Não consegui excluir ${item.name || 'o arquivo'}.`, 'error');
    return !error;
  };

  const uploadImages = picker('image', async (files) => {
    const sent = await sendFiles(files.filter((file) => file.type.startsWith('image/')), { tag: 'creative-' });
    if (!sent.length) return;
    edit((ws) => {
      const existing = creativesOf(ws);
      const added = sent.map((file, index) => ({ id: file.id, title: `Imagem ${existing.length + index + 1}`, description: '', imageUrl: file.url, path: file.path, createdBy: currentUser, createdAt: file.createdAt }));
      // A primeira imagem enviada já entra no post; depois disso, vale a escolha de quem está editando.
      return { ...ws, creative_variants: [...existing, ...added], selected_creative_id: selectedCreative(ws) ? ws.selected_creative_id : added[0].id };
    });
  });
  const chooseImage = (id) => edit({ selected_creative_id: id });
  const removeImage = async (item) => {
    if (!(await removeFromStorage({ ...item, name: item.title }))) return;
    edit((ws) => ({
      ...ws,
      creative_variants: creativesOf(ws).filter((other) => other.id !== item.id),
      selected_creative_id: ws.selected_creative_id === item.id ? null : ws.selected_creative_id,
    }));
  };

  const editDelivery = (patch) => edit((ws) => ({ ...ws, brief: { ...(ws.brief || {}), delivery: { ...deliveryOf(ws), ...patch(deliveryOf(ws)) } } }));
  const uploadDeliveryFiles = picker('delivery', async (files) => {
    const sent = await sendFiles(files, { folder: 'delivery/', read: true });
    if (sent.length) editDelivery((delivery) => ({ materials: [...delivery.materials, ...sent] }));
  });
  const uploadCover = picker('cover', async ([file]) => {
    if (!file.type.startsWith('image/')) { addToast('A capa precisa ser uma imagem.', 'error'); return; }
    const [sent] = await sendFiles([file], { tag: 'delivery-cover-' });
    if (!sent) return;
    const previousPath = deliveryOf(current).coverPath;
    editDelivery(() => ({ coverUrl: sent.url, coverPath: sent.path }));
    if (previousPath) await client.storage.from(BUCKET).remove([previousPath]);
  });
  const removeDeliveryFile = async (file) => {
    if (!(await removeFromStorage(file))) return;
    editDelivery((delivery) => ({ materials: delivery.materials.filter((item) => item.id !== file.id) }));
  };

  const uploadSupport = picker('support', async (files) => {
    const sent = await sendFiles(files, { read: true });
    if (sent.length) edit((ws) => ({ ...ws, attachments: [...(ws.attachments || []), ...sent] }));
  });
  const removeSupportFile = async (file, list) => {
    if (!(await removeFromStorage(file))) return;
    edit((ws) => ({ ...ws, [list]: (ws[list] || []).filter((item) => item.id !== file.id) }));
  };
  /** Devolve true ou a frase do problema. */
  const addLink = (raw) => {
    let url;
    try {
      url = new URL(raw.trim());
    } catch {
      return 'Cole um link que comece com http:// ou https://.';
    }
    if (!['http:', 'https:'].includes(url.protocol)) return 'Cole um link que comece com http:// ou https://.';
    if ((workspace.reference_links || []).some((link) => linkUrl(link) === url.href)) return 'Esse link já está na lista.';
    edit((ws) => ({ ...ws, reference_links: [...(ws.reference_links || []), { id: uid(), url: url.href, title: url.hostname.replace(/^www\./, '') }] }));
    return true;
  };
  const removeLink = (link) => edit((ws) => ({ ...ws, reference_links: (ws.reference_links || []).filter((item) => (item.id || linkUrl(item)) !== (link.id || linkUrl(link))) }));

  const addComment = (message) => edit((ws) => ({ ...ws, feedback: [...(ws.feedback || []), { id: uid(), author: currentUser, message, reaction: 'comment', createdAt: nowIso() }] }));

  // ─── andamento ────────────────────────────────────────────────────────────

  const sendToReview = async () => {
    setBusy('review');
    if (await save({ nextStatus: REVIEW_STATUS, quiet: true })) addToast('Enviado para a revisão do Victor.', 'success');
    setBusy(null);
  };
  const backToProduction = async () => {
    setBusy('review');
    await save({ nextStatus: PRODUCTION_STATUS, quiet: true });
    setBusy(null);
  };
  const approve = async () => {
    setBusy('review');
    const record = { id: uid(), copyId: copy.id, copyTitle: copy.title, creativeId: creative?.id || null, creativeTitle: creative?.title || null, approver: currentUser, decision: 'approved', createdAt: nowIso() };
    const next = { ...current, approvals: [...(current.approvals || []), record] };
    replace(next);
    if (await save({ next, quiet: true })) addToast('Post aprovado. Agora é só programar.', 'success');
    setBusy(null);
  };
  const schedule = async () => {
    if (dirty && !(await save({ quiet: true }))) return;
    onSchedule?.({ ...idea, finalPostText: text });
  };

  const extraSources = aiExtraSources(current);
  const saveState = saving ? 'Salvando…' : dirty ? 'Alterações não salvas' : `Tudo salvo${workspace.updated_by ? ` · última edição por ${workspace.updated_by}` : ''}`;

  return (
    <div className="st-root" role="dialog" aria-modal="true" aria-label={`Estúdio: ${idea.title}`} tabIndex={-1} ref={rootRef}>
      <header className="st-head">
        <button type="button" className="st-btn is-quiet" onClick={close}><ArrowLeft size={15} /> Voltar</button>
        <div className="st-head-title">
          <p className="st-label">Estúdio{idea.category ? ` · ${idea.category}` : ''}</p>
          <h2>{idea.title}</h2>
        </div>
        <span className={`st-chip is-${stage}`}>{STAGE_LABEL[stage]}</span>
      </header>

      <div className="st-body">
        <div className="st-grid">
          <Reference idea={idea} />

          <main className="st-main">
            {loading ? <p className="st-loading" role="status">Abrindo o que já foi feito…</p> : (
              <>
                <Step n={1} title="Material do lead magnet" hint="O que a pessoa recebe quando comenta no post: o material no Notion e o formulário do Tally.">
                  <DeliverySection
                    workspace={current}
                    busy={busy}
                    onChange={(field, value) => editDelivery(() => ({ [field]: value }))}
                    onUploadFiles={uploadDeliveryFiles}
                    onRemoveFile={removeDeliveryFile}
                  />
                </Step>

                <Step n={2} title="Post do LinkedIn" hint="O texto que vai no LinkedIn. Escreva, ou peça à IA a primeira versão; cada versão vira uma opção.">
                <section className="st-ours" aria-label="Nosso post">
                  <div className="st-ours-head">
                    <h3 className="st-label">Nosso post</h3>
                    {copies.length > 1 && (
                      <div className="st-versions">
                        {copies.map((item, index) => (item.id === copy.id ? (
                          <input
                            key={item.id}
                            className="st-version is-active"
                            aria-label="Nome da versão"
                            value={item.title || ''}
                            size={Math.max(8, (item.title || '').length)}
                            onChange={(event) => changeCopy({ title: event.target.value })}
                          />
                        ) : (
                          <button type="button" key={item.id} className="st-version" onClick={() => edit({ selected_copy_id: item.id })}>
                            {item.title || `Versão ${index + 1}`}
                          </button>
                        )))}
                      </div>
                    )}
                    <button type="button" className="st-btn is-quiet" onClick={addVersion}><Plus size={14} /> Nova versão</button>
                  </div>

                  <article className="st-post is-ours">
                    <header className="st-post-head">
                      <Avatar src={victorPhoto} name="Victor" />
                      <div className="st-post-author">
                        <strong>Victor Baggio</strong>
                        <span>Founder da Playbook Lab</span>
                      </div>
                    </header>
                    <textarea
                      ref={textRef}
                      className="st-post-input"
                      aria-label="Texto do post"
                      value={text}
                      onChange={(event) => changeCopy({ text: event.target.value })}
                      placeholder="Escreva o post aqui, ou peça para a IA escrever a primeira versão."
                      rows={6}
                    />
                    {creative ? (
                      <figure className="st-post-figure">
                        <img src={creative.imageUrl} alt={imageName(creative, creatives.indexOf(creative))} />
                        <button type="button" className="st-figure-remove" onClick={() => chooseImage(null)} aria-label="Tirar a imagem do post">
                          <X size={13} /> Tirar do post
                        </button>
                      </figure>
                    ) : (
                      <label className={busy === 'image' ? 'st-image-drop is-busy' : 'st-image-drop'}>
                        <input type="file" className="st-file-input" multiple accept="image/*" aria-label="Adicionar imagem" disabled={busy === 'image'} onChange={uploadImages} />
                        <ImagePlus size={18} />
                        <span>{busy === 'image' ? 'Enviando a imagem…' : creatives.length ? 'Post sem imagem. Escolha uma abaixo ou suba outra.' : 'Adicionar imagem'}</span>
                      </label>
                    )}
                    <footer className="st-post-foot">
                      <p>
                        {text.length} caracteres
                        {copy?.updatedBy && text ? ` · ${copy.updatedBy}, ${shortDate(copy.updatedAt)}` : ''}
                      </p>
                      <div className="st-row">
                        {copies.length > 1 && <DeleteButton label="Excluir esta versão" onConfirm={deleteVersion} />}
                        <CopyButton text={text} />
                        <button type="button" className="st-btn is-soft" onClick={writeWithAi} disabled={busy === 'ai'} title={extraSources ? `A IA lê a referência e mais ${extraSources} ${extraSources === 1 ? 'material' : 'materiais'}` : 'A IA lê o post de referência'}>
                          <Sparkles size={14} /> {busy === 'ai' ? 'Escrevendo…' : 'Escrever com IA'}
                        </button>
                      </div>
                    </footer>
                    {copy?.ai && (
                      <dl className="st-ai-why">
                        <div><dt>Objetivo</dt><dd>{copy.ai.outcome}</dd></div>
                        <div><dt>Estrutura</dt><dd>{copy.ai.framework}</dd></div>
                        <div><dt>Gancho</dt><dd>{copy.ai.hook}</dd></div>
                      </dl>
                    )}
                  </article>

                </section>
                </Step>

                <Step n={3} title="Capa e imagens" hint="A capa do material e a imagem que acompanha o post.">
                  <CoverAndImages
                    coverUrl={deliveryOf(current).coverUrl}
                    busy={busy}
                    onUploadCover={uploadCover}
                    creatives={creatives}
                    chosenId={creative?.id}
                    onChoose={chooseImage}
                    onRemove={removeImage}
                    onUploadImages={uploadImages}
                  />
                </Step>

                <Section icon={Paperclip} title="Apoio para a IA" count={supportCount(current)} hint="arquivos e links">
                  <SupportSection workspace={current} busy={busy} onUpload={uploadSupport} onRemoveFile={removeSupportFile} onAddLink={addLink} onRemoveLink={removeLink} />
                </Section>
                <Section icon={MessageSquare} title="Comentários" count={feedback.length} hint="nenhum" startOpen={feedback.length > 0}>
                  <CommentsSection feedback={feedback} onAdd={addComment} />
                </Section>
              </>
            )}
          </main>
        </div>
      </div>

      <footer className="st-bar">
        <div className="st-bar-state">
          <p role="status" className={dirty ? 'is-dirty' : undefined}>{saveState}</p>
          {problem && <p className="st-alert" role="alert">{problem}</p>}
          {stage === 'review' && !reviewer && <p className="st-muted">Só {BOT_REVIEWERS.join(' ou ')} aprovam.</p>}
        </div>
        <div className="st-row">
          <button type="button" className="st-btn" onClick={() => save()} disabled={saving || !dirty}>
            <Save size={14} /> {saving ? 'Salvando…' : 'Salvar'}
          </button>
          {stage === 'production' && (
            <button type="button" className="st-btn is-primary" onClick={sendToReview} disabled={!text.trim() || busy === 'review' || loading}>
              <Send size={14} /> Enviar para revisão
            </button>
          )}
          {stage === 'review' && <button type="button" className="st-btn" onClick={backToProduction} disabled={busy === 'review'}>Voltar para produção</button>}
          {stage === 'review' && reviewer && (
            <button type="button" className="st-btn is-primary" onClick={approve} disabled={busy === 'review'}>
              <CircleCheck size={14} /> Aprovar
            </button>
          )}
          {(stage === 'approved' || (stage === 'scheduled' && approval)) && (
            <button type="button" className="st-btn is-primary" onClick={schedule}>
              <CalendarDays size={14} /> Programar publicação
            </button>
          )}
        </div>
      </footer>
    </div>
  );
}
