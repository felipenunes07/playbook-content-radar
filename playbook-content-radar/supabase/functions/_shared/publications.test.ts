import { describe, expect, it, vi } from 'vitest';
import {
  checkMedia, handlePublication, isPublicationAction, mediaFor, zernioClient,
  type PublicationDeps, type PublicationRow, type PublishItem, type ZernioClient,
} from './publications.ts';

const REVIEWERS = ['Victor', 'Felipe'] as const;
const ACCOUNTS = { linkedin: 'li-acc', instagram: 'ig-acc' };

const gif = { kind: 'image', mime: 'image/gif', path: 'items/t9/v5/final.gif', provider: 'storage', order: 0, size: 900_000 };
const opcao = (n: number) => ({ kind: 'image', mime: 'image/png', path: `items/t9/v1/op${n}.png`, provider: 'storage', role: 'cover_option', order: n });

const item = (over: Partial<PublishItem> = {}): PublishItem => ({
  id: 'i1', code: 'T09', title: 'T09', status: 'Aprovado', content_kind: 'post_linkedin',
  caption: 'Copy aprovada', cover_path: null, attachments: [opcao(1), gif, opcao(2)], ...over,
});

const row = (over: Partial<PublicationRow> = {}): PublicationRow => ({
  id: 'p1', item_id: 'i1', network: 'linkedin', scheduled_for: '2030-01-10T12:30:00Z', status: 'agendado',
  zernio_post_id: null, post_url: null, error: null, created_by: 'Victor', created_at: '2026-12-14T20:00:00Z', published_at: null, ...over,
});

function setup(over: Partial<PublicationDeps> = {}, zOver: Partial<ZernioClient> = {}) {
  let n = 0;
  const deps: PublicationDeps = {
    getItem: vi.fn(async () => item()),
    listForItem: vi.fn(async () => []),
    getPublication: vi.fn(async () => row()),
    listDue: vi.fn(async () => []),
    reserve: vi.fn(async (_id, network, scheduled_for) => row({ id: `p${++n}`, network, scheduled_for })),
    reserveNow: vi.fn(async (_id, network) => row({ id: `p${++n}`, network, scheduled_for: '2026-12-14T23:00:00Z' })),
    attachZernio: vi.fn(async (id, zid) => row({ id, zernio_post_id: zid })),
    drop: vi.fn(async () => undefined),
    cancel: vi.fn(async (id) => row({ id, status: 'cancelado' })),
    mark: vi.fn(async (id, status) => row({ id, status })),
    download: vi.fn(async () => new Uint8Array([1, 2, 3])),
    ...over,
  };
  const zernio: ZernioClient = {
    upload: vi.fn(async (f) => `https://media.zernio.com/temp/${f.filename}`),
    createPost: vi.fn(async () => ({ id: 'zp_1' })),
    deletePost: vi.fn(async () => undefined),
    getPost: vi.fn(async () => ({ status: 'scheduled', platforms: [] })),
    listScheduled: vi.fn(async () => []),
    ...zOver,
  };
  const ctx = { reviewers: REVIEWERS, zernio, accounts: ACCOUNTS, warn: vi.fn() };
  return { deps, zernio, ctx };
}

const schedule = (extra: Record<string, unknown> = {}) => ({
  action: 'schedule_publication', item_id: 'i1', networks: ['linkedin'], date: '2030-01-10', time: '09:30', reviewer: 'Victor', ...extra,
});

it('reconhece só as ações do agendamento', () => {
  expect(isPublicationAction('schedule_publication')).toBe(true);
  expect(isPublicationAction('sync_publications')).toBe(true);
  expect(isPublicationAction('zernio_scheduled')).toBe(true);
  expect(isPublicationAction('publish_now')).toBe(true);
  expect(isPublicationAction('set_publish_slot')).toBe(false);
});

describe('mídia do post', () => {
  it('usa a mídia final, sem as opções de estilo', () => {
    expect(mediaFor(item())).toEqual([{ path: gif.path, mime: 'image/gif', type: 'image', size: 900_000 }]);
  });
  it('sem mídia final, usa o estilo escolhido; sem nada, post só de texto', () => {
    expect(mediaFor(item({ attachments: [opcao(1), opcao(2)], cover_path: 'items/t9/v1/op2.png' })))
      .toEqual([{ path: 'items/t9/v1/op2.png', mime: 'image/png', type: 'image', size: null }]);
    expect(mediaFor(item({ attachments: [], cover_path: null }))).toEqual([]);
  });
  it('carrossel sai na ordem das imagens', () => {
    const slides = [2, 0, 1].map((o) => ({ kind: 'image', mime: 'image/png', path: `s${o}.png`, provider: 'storage', order: o }));
    expect(mediaFor(item({ content_kind: 'carrossel', attachments: slides })).map((m) => m.path)).toEqual(['s0.png', 's1.png', 's2.png']);
  });
  it('o Instagram recusa GIF e post sem imagem; o LinkedIn aceita os dois', () => {
    const g = mediaFor(item());
    expect(checkMedia('instagram', g, 'copy')).toMatch(/Instagram não aceita GIF/);
    expect(checkMedia('instagram', [], 'copy')).toMatch(/Instagram precisa de imagem ou vídeo/);
    expect(checkMedia('linkedin', g, 'copy')).toBeNull();
    expect(checkMedia('linkedin', [], 'copy')).toBeNull();
  });
  it('o LinkedIn recusa imagem acima de 5 MB, vídeo com imagem e texto acima de 3.000 caracteres', () => {
    expect(checkMedia('linkedin', [{ path: 'a.gif', mime: 'image/gif', type: 'image', size: 6 * 1024 * 1024 }], 'x')).toMatch(/5 MB/);
    expect(checkMedia('linkedin', [{ path: 'a.mp4', mime: 'video/mp4', type: 'video', size: 1 }, { path: 'b.png', mime: 'image/png', type: 'image', size: 1 }], 'x')).toMatch(/vídeo e imagem/);
    expect(checkMedia('linkedin', [], 'x'.repeat(3001))).toMatch(/3000/);
  });
});

describe('schedule_publication', () => {
  it('reserva, sobe a mídia uma vez e agenda no Zernio no horário de Brasília', async () => {
    const { deps, zernio, ctx } = setup();
    const res = await handlePublication(schedule({ networks: ['linkedin'] }), deps, ctx);
    expect(res.status).toBe(200);
    expect(deps.reserve).toHaveBeenCalledWith('i1', 'linkedin', '2030-01-10T09:30:00-03:00', 'Victor');
    expect(deps.download).toHaveBeenCalledWith(gif.path);
    expect(zernio.createPost).toHaveBeenCalledWith({
      content: 'Copy aprovada',
      mediaItems: [{ type: 'image', url: 'https://media.zernio.com/temp/final.gif' }],
      platforms: [{ platform: 'linkedin', accountId: 'li-acc' }],
      scheduledFor: '2030-01-10T09:30:00',
      timezone: 'America/Sao_Paulo',
    }, 'p1');
    expect(deps.attachZernio).toHaveBeenCalledWith('p1', 'zp_1', null);
    expect(res.body).toMatchObject({ ok: true, results: [{ network: 'linkedin', ok: true }] });
  });

  it('duas redes: um post por rede no Zernio, a mídia sobe uma vez só', async () => {
    const png = { kind: 'image', mime: 'image/png', path: 'items/x/final.png', provider: 'storage', order: 0, size: 1 };
    const { deps, zernio, ctx } = setup({ getItem: vi.fn(async () => item({ attachments: [png] })) });
    const res = await handlePublication(schedule({ networks: ['linkedin', 'instagram'] }), deps, ctx);
    expect(res.body).toMatchObject({ ok: true });
    expect(zernio.createPost).toHaveBeenCalledTimes(2);
    expect(zernio.upload).toHaveBeenCalledTimes(1);
    expect(vi.mocked(zernio.createPost).mock.calls[1][0].platforms).toEqual([{ platform: 'instagram', accountId: 'ig-acc' }]);
  });

  it('copy por rede: cada post sai com a sua e a linha guarda só a que mudou', async () => {
    const png = { kind: 'image', mime: 'image/png', path: 'items/x/final.png', provider: 'storage', order: 0, size: 1 };
    const { deps, zernio, ctx } = setup({ getItem: vi.fn(async () => item({ attachments: [png] })) });
    const res = await handlePublication(schedule({
      networks: ['linkedin', 'instagram'],
      captions: { linkedin: '  Copy aprovada ', instagram: 'Copy do Instagram\n\nLink na bio' },
    }), deps, ctx);
    expect(res.body).toMatchObject({ ok: true });
    const sent = vi.mocked(zernio.createPost).mock.calls.map(([b]) => [b.platforms[0].platform, b.content]);
    expect(sent).toEqual([['linkedin', 'Copy aprovada'], ['instagram', 'Copy do Instagram\n\nLink na bio']]);
    expect(deps.attachZernio).toHaveBeenCalledWith('p1', 'zp_1', null);
    expect(deps.attachZernio).toHaveBeenCalledWith('p2', 'zp_1', 'Copy do Instagram\n\nLink na bio');
  });

  it('copy por rede em branco usa a copy do post', async () => {
    const { deps, zernio, ctx } = setup();
    await handlePublication(schedule({ captions: { linkedin: '   ' } }), deps, ctx);
    expect(vi.mocked(zernio.createPost).mock.calls[0][0].content).toBe('Copy aprovada');
    expect(deps.attachZernio).toHaveBeenCalledWith('p1', 'zp_1', null);
  });

  it('confere o limite de caracteres com a copy de cada rede, antes de reservar', async () => {
    const png = { kind: 'image', mime: 'image/png', path: 'items/x/final.png', provider: 'storage', order: 0, size: 1 };
    const { deps, ctx } = setup({ getItem: vi.fn(async () => item({ attachments: [png] })) });
    const res = await handlePublication(schedule({ networks: ['linkedin', 'instagram'], captions: { instagram: 'x'.repeat(2201) } }), deps, ctx);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/2200/);
    expect(deps.reserve).not.toHaveBeenCalled();
  });

  it('valida a copy por rede: objeto, rede escolhida e texto', async () => {
    const { deps, ctx } = setup();
    expect((await handlePublication(schedule({ captions: 'oi' }), deps, ctx)).status).toBe(400);
    expect((await handlePublication(schedule({ captions: { instagram: 'oi' } }), deps, ctx)).status).toBe(400);
    expect((await handlePublication(schedule({ captions: { linkedin: 3 } }), deps, ctx)).status).toBe(400);
  });

  it('mídia que a rede não aceita: recusa antes de reservar', async () => {
    const { deps, zernio, ctx } = setup();
    const res = await handlePublication(schedule({ networks: ['instagram'] }), deps, ctx);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/Instagram não aceita GIF/);
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(zernio.createPost).not.toHaveBeenCalled();
  });

  it('o Zernio recusou: desfaz a reserva e diz o motivo', async () => {
    const { deps, ctx } = setup({}, { createPost: vi.fn(async () => { throw new Error('Zernio 400: account disconnected'); }) });
    const res = await handlePublication(schedule(), deps, ctx);
    expect(res.status).toBe(502);
    expect(deps.drop).toHaveBeenCalledWith('p1', 'Victor');
    expect(res.body).toMatchObject({ ok: false, error: 'Zernio 400: account disconnected', results: [{ network: 'linkedin', ok: false }] });
  });

  it('regra do banco (já agendado, não aprovado) volta como 409 sem chamar o Zernio', async () => {
    const { deps, zernio, ctx } = setup({ reserve: vi.fn(async () => { throw { code: '23505', message: 'o T09 já está agendado no LinkedIn' }; }) });
    const res = await handlePublication(schedule(), deps, ctx);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('o T09 já está agendado no LinkedIn');
    expect(zernio.createPost).not.toHaveBeenCalled();
  });

  it('valida a entrada: rede, dia, hora e revisor', async () => {
    const { deps, ctx } = setup();
    expect((await handlePublication(schedule({ networks: [] }), deps, ctx)).status).toBe(400);
    expect((await handlePublication(schedule({ networks: ['tiktok'] }), deps, ctx)).status).toBe(400);
    expect((await handlePublication(schedule({ date: '10/01/2030' }), deps, ctx)).status).toBe(400);
    expect((await handlePublication(schedule({ time: '25:00' }), deps, ctx)).status).toBe(400);
    expect((await handlePublication(schedule({ reviewer: 'Bot' }), deps, ctx)).status).toBe(403);
    expect((await handlePublication(schedule({ extra: 1 }), deps, ctx)).status).toBe(400);
  });

  it('sem a chave do Zernio: 503 e nada reservado', async () => {
    const { deps, ctx } = setup();
    const res = await handlePublication(schedule(), deps, { ...ctx, zernio: undefined });
    expect(res.status).toBe(503);
    expect(deps.reserve).not.toHaveBeenCalled();
  });
});

describe('publish_now', () => {
  const now = (extra: Record<string, unknown> = {}) => ({ action: 'publish_now', item_id: 'i1', networks: ['linkedin'], reviewer: 'Victor', ...extra });

  it('reserva com o horário de agora, manda com publishNow e já marca publicado com o link', async () => {
    const { deps, zernio, ctx } = setup({}, {
      createPost: vi.fn(async () => ({ id: 'zp_9', platforms: [{ platform: 'linkedin', status: 'published', platformPostUrl: 'https://li/9' }] })),
    });
    const res = await handlePublication(now(), deps, ctx);
    expect(res.status).toBe(200);
    expect(deps.reserveNow).toHaveBeenCalledWith('i1', 'linkedin', 'Victor');
    expect(deps.reserve).not.toHaveBeenCalled();
    expect(zernio.createPost).toHaveBeenCalledWith({
      content: 'Copy aprovada',
      mediaItems: [{ type: 'image', url: 'https://media.zernio.com/temp/final.gif' }],
      platforms: [{ platform: 'linkedin', accountId: 'li-acc' }],
      publishNow: true,
    }, 'p1');
    expect(deps.mark).toHaveBeenCalledWith('p1', 'publicado', 'https://li/9', null);
    expect(res.body).toMatchObject({ ok: true, results: [{ network: 'linkedin', ok: true, publication: { status: 'publicado' } }] });
  });

  it('a rede recusou na hora: marca "não saiu" com o motivo do Zernio', async () => {
    const { deps, ctx } = setup({}, {
      createPost: vi.fn(async () => ({ id: 'zp_9', platforms: [{ platform: 'linkedin', status: 'failed', errorMessage: 'token expirado' }] })),
    });
    const res = await handlePublication(now(), deps, ctx);
    expect(deps.mark).toHaveBeenCalledWith('p1', 'falhou', null, 'token expirado');
    expect(res.status).toBe(502);
    expect(res.body).toMatchObject({ ok: false, error: 'token expirado', results: [{ network: 'linkedin', ok: false }] });
  });

  it('o Zernio ainda está publicando: fica agendado e o sync confere depois', async () => {
    const { deps, ctx } = setup({}, { createPost: vi.fn(async () => ({ id: 'zp_9', platforms: [{ platform: 'linkedin', status: 'publishing' }] })) });
    const res = await handlePublication(now(), deps, ctx);
    expect(deps.mark).not.toHaveBeenCalled();
    expect(deps.attachZernio).toHaveBeenCalledWith('p1', 'zp_9', null);
    expect(res.body).toMatchObject({ ok: true, results: [{ network: 'linkedin', ok: true }] });
  });

  it('aceita copy por rede', async () => {
    const { deps, zernio, ctx } = setup();
    await handlePublication(now({ captions: { linkedin: 'Copy nova' } }), deps, ctx);
    expect(vi.mocked(zernio.createPost).mock.calls[0][0].content).toBe('Copy nova');
    expect(deps.attachZernio).toHaveBeenCalledWith('p1', 'zp_1', 'Copy nova');
  });

  it('não aceita dia nem hora', async () => {
    const { deps, ctx } = setup();
    expect((await handlePublication(now({ date: '2030-01-10' }), deps, ctx)).status).toBe(400);
  });
});

describe('cancel_publication', () => {
  it('apaga no Zernio e marca cancelado', async () => {
    const { deps, zernio, ctx } = setup({ listForItem: vi.fn(async () => []) });
    deps.getPublication = vi.fn(async () => row({ zernio_post_id: 'zp_9' }));
    const res = await handlePublication({ action: 'cancel_publication', id: 'p1', reviewer: 'Felipe' }, deps, ctx);
    expect(zernio.deletePost).toHaveBeenCalledWith('zp_9');
    expect(deps.cancel).toHaveBeenCalledWith('p1', 'Felipe');
    expect(res.status).toBe(200);
  });

  it('o Zernio não apagou: não marca cancelado', async () => {
    const { deps, ctx } = setup({}, { deletePost: vi.fn(async () => { throw new Error('Zernio 409: already publishing'); }) });
    deps.getPublication = vi.fn(async () => row({ zernio_post_id: 'zp_9' }));
    const res = await handlePublication({ action: 'cancel_publication', id: 'p1', reviewer: 'Felipe' }, deps, ctx);
    expect(res.status).toBe(502);
    expect(deps.cancel).not.toHaveBeenCalled();
  });
});

describe('sync_publications', () => {
  it('marca publicado com o link e falhou com o motivo, e deixa o que ainda está saindo', async () => {
    const due = [row({ id: 'a', zernio_post_id: 'za' }), row({ id: 'b', network: 'instagram', zernio_post_id: 'zb' }), row({ id: 'c', zernio_post_id: 'zc' })];
    const posts: Record<string, unknown> = {
      za: { status: 'published', platforms: [{ platform: 'linkedin', status: 'published', platformPostUrl: 'https://li/1' }] },
      zb: { status: 'failed', platforms: [{ platform: 'instagram', status: 'failed', errorMessage: 'video too short' }] },
      zc: { status: 'publishing', platforms: [{ platform: 'linkedin', status: 'processing' }] },
    };
    const { deps, ctx } = setup({ listDue: vi.fn(async () => due) }, { getPost: vi.fn(async (id: string) => posts[id] as never) });
    const res = await handlePublication({ action: 'sync_publications' }, deps, ctx);
    expect(deps.mark).toHaveBeenCalledWith('a', 'publicado', 'https://li/1', null);
    expect(deps.mark).toHaveBeenCalledWith('b', 'falhou', null, 'video too short');
    expect(deps.mark).toHaveBeenCalledTimes(2);
    expect(res.body).toMatchObject({ ok: true, checked: 3, published: 1, failed: 1 });
  });
});

describe('zernio_scheduled', () => {
  it('devolve uma linha por rede nas contas do Victor, com a copy cortada', async () => {
    const { deps, ctx } = setup({}, {
      listScheduled: vi.fn(async () => [
        { _id: 'z1', content: 'a'.repeat(400), scheduledFor: '2030-01-10T12:30:00.000Z', status: 'scheduled',
          platforms: [{ platform: 'linkedin', accountId: 'li-acc' }, { platform: 'instagram', accountId: 'ig-acc' }] },
        { _id: 'z2', content: 'de outra conta', scheduledFor: '2030-01-11T12:30:00.000Z', status: 'scheduled',
          platforms: [{ platform: 'linkedin', accountId: 'outra' }] },
        { _id: 'z3', content: 'sem hora', status: 'scheduled', platforms: [{ platform: 'linkedin', accountId: 'li-acc' }] },
      ]),
    });
    const res = await handlePublication({ action: 'zernio_scheduled' }, deps, ctx);
    expect(res.status).toBe(200);
    expect(res.body.posts).toEqual([
      { id: 'z1-linkedin', zernio_post_id: 'z1', network: 'linkedin', scheduled_for: '2030-01-10T12:30:00.000Z', caption: 'a'.repeat(280) },
      { id: 'z1-instagram', zernio_post_id: 'z1', network: 'instagram', scheduled_for: '2030-01-10T12:30:00.000Z', caption: 'a'.repeat(280) },
    ]);
  });

  it('Zernio fora do ar: lista vazia e aviso, sem quebrar o calendário', async () => {
    const { deps, ctx } = setup({}, { listScheduled: vi.fn(async () => { throw new Error('Zernio 500: down'); }) });
    const res = await handlePublication({ action: 'zernio_scheduled' }, deps, ctx);
    expect(res).toEqual({ status: 200, body: { ok: true, posts: [], error: 'Zernio 500: down' } });
    expect(ctx.warn).toHaveBeenCalled();
  });
});

describe('cliente do Zernio', () => {
  it('lista os agendados das duas redes, do mais cedo para o mais tarde', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ posts: [{ _id: 'z1' }] })));
    const z = zernioClient('sk_test', fetcher as unknown as typeof fetch);
    expect(await z.listScheduled()).toEqual([{ _id: 'z1' }]);
    const [url] = fetcher.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://zernio.com/api/v1/posts?status=scheduled&platform=linkedin%2Cinstagram&sortBy=scheduled-asc&limit=200');
  });

  it('cria o post com a chave e o Idempotency-Key, e lê o id', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ post: { _id: 'zp_7', status: 'scheduled' } }), { status: 201 }));
    const z = zernioClient('sk_test', fetcher as unknown as typeof fetch);
    expect(await z.createPost({ content: 'x', platforms: [], scheduledFor: '2030-01-10T09:30:00', timezone: 'America/Sao_Paulo' }, 'p1')).toEqual({ id: 'zp_7', platforms: [] });
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://zernio.com/api/v1/posts');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer sk_test', 'Idempotency-Key': 'p1' });
  });

  it('erro do Zernio vira mensagem legível com o status', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ error: 'Account disconnected' }), { status: 400 }));
    const z = zernioClient('sk_test', fetcher as unknown as typeof fetch);
    await expect(z.createPost({ content: 'x', platforms: [] }, 'p1')).rejects.toThrow('Zernio 400: Account disconnected');
  });

  it('sobe o arquivo pelo link assinado e devolve o publicUrl', async () => {
    const fetcher = vi.fn(async (url: string) => url.endsWith('/media/presign')
      ? new Response(JSON.stringify({ uploadUrl: 'https://r2/put', publicUrl: 'https://media.zernio.com/temp/a.gif' }))
      : new Response(null, { status: 200 }));
    const z = zernioClient('sk_test', fetcher as unknown as typeof fetch);
    expect(await z.upload({ bytes: new Uint8Array([1]), mime: 'image/gif', filename: 'a.gif' })).toBe('https://media.zernio.com/temp/a.gif');
    const put = fetcher.mock.calls[1] as unknown as [string, RequestInit];
    expect(put[0]).toBe('https://r2/put');
    expect(put[1]).toMatchObject({ method: 'PUT', headers: { 'Content-Type': 'image/gif' } });
  });
});
