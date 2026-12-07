import { describe, expect, it, vi } from 'vitest';
import { putWithProgress, RoomApiError } from './productionRoomApi.js';

// XMLHttpRequest falso: guarda o que a tela mandou e deixa o teste responder.
function fakeXhr() {
  const sent = [];
  class Xhr {
    constructor() {
      this.headers = {};
      this.upload = {};
      sent.push(this);
    }
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(k, v) { this.headers[k] = v; }
    send(body) { this.body = body; }
    abort() { this.aborted = true; this.onabort?.(); }
    respond(status, text = '') { this.status = status; this.responseText = text; this.onload?.(); }
  }
  return { Xhr, sent };
}

const LINK = { upload_url: 'https://storage/upload?token=t', method: 'PUT', headers: { 'content-type': 'video/mp4' } };

describe('putWithProgress: PUT do vídeo no link assinado, com progresso', () => {
  it('manda o arquivo com o content-type do link, sem sobrescrever, e conta o progresso', async () => {
    const { Xhr, sent } = fakeXhr();
    const onProgress = vi.fn();
    const file = { name: 'a.mp4' };
    const done = putWithProgress(LINK, file, onProgress, undefined, Xhr);
    const [xhr] = sent;
    expect(xhr).toMatchObject({ method: 'PUT', url: LINK.upload_url, body: file, headers: { 'content-type': 'video/mp4', 'x-upsert': 'false' } });
    xhr.upload.onprogress({ lengthComputable: true, loaded: 25, total: 100 });
    xhr.upload.onprogress({ lengthComputable: false, loaded: 1, total: 0 });
    expect(onProgress.mock.calls).toEqual([[25]]);
    xhr.respond(200);
    await expect(done).resolves.toBeUndefined();
    expect(onProgress).toHaveBeenLastCalledWith(100);
  });

  it('Storage recusou: erro com a mensagem dele e o status', async () => {
    const { Xhr, sent } = fakeXhr();
    const done = putWithProgress(LINK, {}, undefined, undefined, Xhr);
    sent[0].respond(400, JSON.stringify({ statusCode: '413', error: 'Payload too large', message: 'The object exceeded the maximum allowed size' }));
    await expect(done).rejects.toMatchObject({ name: 'RoomApiError', status: 400, code: 'upload_failed', message: expect.stringContaining('maximum allowed size') });
  });

  it('rede caiu ou cancelou: erros diferentes, e o cancelamento aborta o XHR', async () => {
    const queda = fakeXhr();
    const p1 = putWithProgress(LINK, {}, undefined, undefined, queda.Xhr);
    queda.sent[0].onerror();
    await expect(p1).rejects.toMatchObject({ code: 'upload_failed', message: expect.stringMatching(/conexão caiu/) });

    const cancel = fakeXhr();
    const controller = new AbortController();
    const p2 = putWithProgress(LINK, {}, undefined, controller.signal, cancel.Xhr);
    controller.abort();
    await expect(p2).rejects.toBeInstanceOf(RoomApiError);
    await expect(p2).rejects.toMatchObject({ code: 'upload_aborted', message: 'Envio cancelado.' });
    expect(cancel.sent[0].aborted).toBe(true);
  });
});
