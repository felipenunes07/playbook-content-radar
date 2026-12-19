// Cliente da Edge Function production-room (chave anon, como o
// notion-development-board). A tela só fala com o banco por aqui; a decisão é
// gravada pela função, nunca direto do navegador.

export class RoomApiError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message);
    this.name = 'RoomApiError';
    this.status = status;
    this.code = code;
  }
}

export async function readError(error) {
  // supabase-js põe a Response em error.context quando a função responde != 2xx.
  const response = error?.context;
  let body = null;
  if (response && typeof response.json === 'function') {
    try {
      body = await response.clone().json();
    } catch {
      body = null;
    }
  }
  return new RoomApiError(body?.error || error?.message || 'Não consegui falar com a Sala de Produção.', {
    status: response?.status ?? 0,
    code: body?.code ?? null,
  });
}

function storageMessage(xhr) {
  try {
    const body = JSON.parse(xhr.responseText || '{}');
    if (body.message || body.error) return `O Storage recusou o vídeo: ${body.message || body.error}`;
  } catch {
    // corpo não é JSON: fica a mensagem com o status
  }
  return `O Storage recusou o vídeo (HTTP ${xhr.status}).`;
}

/**
 * PUT do arquivo no link assinado de upload (recording_upload), direto no
 * Storage, sem passar pela função. XMLHttpRequest porque o fetch não conta o
 * progresso do envio. Nunca sobrescreve um arquivo que já está lá.
 */
export function putWithProgress(link, file, onProgress, signal, Xhr = globalThis.XMLHttpRequest) {
  return new Promise((resolve, reject) => {
    const xhr = new Xhr();
    xhr.open(link.method || 'PUT', link.upload_url);
    for (const [name, value] of Object.entries(link.headers || {})) xhr.setRequestHeader(name, value);
    xhr.setRequestHeader('x-upsert', 'false');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total) onProgress?.(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100);
        resolve();
      } else {
        reject(new RoomApiError(storageMessage(xhr), { status: xhr.status, code: 'upload_failed' }));
      }
    };
    xhr.onerror = () => reject(new RoomApiError('A conexão caiu durante o envio do vídeo. Tente de novo.', { code: 'upload_failed' }));
    xhr.onabort = () => reject(new RoomApiError('Envio cancelado.', { code: 'upload_aborted' }));
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });
}

export function createProductionRoomApi(client) {
  const call = async (body) => {
    const { data, error } = await client.functions.invoke('production-room', { body });
    if (error) throw await readError(error);
    if (!data?.ok) throw new RoomApiError(data?.error || 'A operação não foi concluída.', { code: data?.code ?? null });
    return data;
  };
  return {
    list: (filters = {}) => call({ action: 'list', ...filters }),
    get: (id) => call({ action: 'get', id }),
    review: (payload) => call({ action: 'review', ...payload }),
    requestDerivative: (payload) => call({ action: 'request_derivative', ...payload }),
    notifyRequest: (payload) => call({ action: 'notify_request', ...payload }),
    recordingUpload: (payload) => call({ action: 'recording_upload', ...payload }),
    upload: putWithProgress,
    requestRecording: (payload) => call({ action: 'request_recording', ...payload }),
    requestRecordingLink: (payload) => call({ action: 'request_recording_link', ...payload }),
    resetRecording: (payload) => call({ action: 'reset_recording', ...payload }),
    reopenEdit: (payload) => call({ action: 'reopen_edit', ...payload }),
    requestMaterial: (payload) => call({ action: 'request_material', ...payload }),
    adjustMaterial: (payload) => call({ action: 'adjust_material', ...payload }),
    editMaterial: (payload) => call({ action: 'edit_material', ...payload }),
    requestSchedule: (payload) => call({ action: 'request_schedule', ...payload }),
    setPublishSlot: (payload) => call({ action: 'set_publish_slot', ...payload }),
    cancelPublishSlot: (payload) => call({ action: 'cancel_publish_slot', ...payload }),
    scheduleVideo: (payload) => call({ action: 'schedule_video', ...payload }),
    cancelVideoSchedule: (payload) => call({ action: 'cancel_video_schedule', ...payload }),
    retryVideoNotice: (payload) => call({ action: 'retry_video_notice', ...payload }),
    approveDm: (payload) => call({ action: 'approve_dm', ...payload }),
    adjustDm: (payload) => call({ action: 'adjust_dm', ...payload }),
    setDmAutopilot: (payload) => call({ action: 'set_dm_autopilot', ...payload }),
    addEditNote: (payload) => call({ action: 'add_edit_note', ...payload }),
    editNoteUpload: (payload) => call({ action: 'edit_note_upload', ...payload }),
    deleteEditNote: (payload) => call({ action: 'delete_edit_note', ...payload }),
    sendEditNotes: (payload) => call({ action: 'send_edit_notes', ...payload }),
    news: (since) => call({ action: 'news', since }),
    edit: (payload) => call({ action: 'edit', ...payload }),
    setResult: (payload) => call({ action: 'set_result', ...payload }),
    markPublished: (payload) => call({ action: 'mark_published', ...payload }),
    unmarkPublished: (payload) => call({ action: 'unmark_published', ...payload }),
    /** Nova ideia do zero para o bot da página. Devolve { notified, request }. */
    sendNewIdea: ({ targetKind, idea, reviewer }) => call({ action: 'send_new_idea', target_kind: targetKind, idea, reviewer }),
    /** Ideias mandadas para um destino, mais novas primeiro, com o conteúdo quando o bot entregou. */
    listNewIdeas: async (targetKind) => (await call({ action: 'new_ideas', target_kind: targetKind })).items || [],
    /** Ideias mandadas e rascunhos de um destino: { items, drafts }. */
    listNewIdeasAndDrafts: async (targetKind) => {
      const res = await call({ action: 'new_ideas', target_kind: targetKind });
      return { items: res.items || [], drafts: res.drafts || [] };
    },
    /** Rascunho: anota a ideia sem mandar ao bot. Com id, atualiza o mesmo rascunho. */
    saveIdeaDraft: ({ id = null, targetKind, idea, reviewer }) => call({ action: 'save_idea_draft', id, target_kind: targetKind, idea, reviewer }),
    sendIdeaDraft: ({ id, idea, reviewer }) => call({ action: 'send_idea_draft', id, idea, reviewer }),
    deleteIdeaDraft: ({ id, reviewer }) => call({ action: 'delete_idea_draft', id, reviewer }),
    /** Arquiva rascunho ou mandada: some de Salvas e o bot deixa de ver. */
    archiveIdea: ({ id, reviewer }) => call({ action: 'archive_idea', id, reviewer }),
    /** Agenda no Zernio pelo hub. Devolve { results: [{ network, ok, publication|error }], partial }. */
    /** captions: { linkedin?, instagram? } só com a copy que mudou naquela rede. */
    schedulePublication: ({ itemId, networks, date, time, reviewer, captions }) => call({ action: 'schedule_publication', item_id: itemId, networks, date, time, reviewer, ...(captions ? { captions } : {}) }),
    publishNow: ({ itemId, networks, reviewer, captions }) => call({ action: 'publish_now', item_id: itemId, networks, reviewer, ...(captions ? { captions } : {}) }),
    cancelPublication: ({ id, reviewer }) => call({ action: 'cancel_publication', id, reviewer }),
    listPublications: async (itemId) => (await call({ action: 'publications', item_id: itemId })).publications || [],
    /** Lê no Zernio o resultado do que já passou do horário. */
    syncPublications: () => call({ action: 'sync_publications' }),
    /** Página Mídia: pede a um bot mídia para um post do hub. */
    requestMedia: ({ itemId, bot, note, reviewer }) => call({ action: 'request_media', item_id: itemId, target_bot: bot, note: note || null, reviewer }),
    /** Pedidos de mídia (de um post ou todos), com link dos arquivos entregues. */
    listMediaRequests: async (itemId) => (await call({ action: 'media_requests', ...(itemId ? { item_id: itemId } : {}) })).requests || [],
    /** Tudo que os bots já criaram, com o feedback de cada arquivo. */
    mediaLibrary: () => call({ action: 'media_library' }),
    /** Todos os posts do hub, para escolher a quem pedir mídia. */
    mediaPosts: () => call({ action: 'media_posts' }),
    mediaFeedback: ({ path, itemId, bot, verdict, comment, reviewer }) => call({ action: 'media_feedback', path, item_id: itemId || null, maker_bot: bot || null, verdict, comment: comment || null, reviewer }),
    /** Põe a imagem entregue como capa do post. */
    useMedia: ({ requestId, path, reviewer }) => call({ action: 'use_media', request_id: requestId, path, reviewer }),
  };
}
