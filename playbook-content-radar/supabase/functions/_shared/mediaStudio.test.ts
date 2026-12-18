import { describe, expect, it, vi } from 'vitest';
import {
  handleMedia, handleMediaInbox, libraryEntries, mediaRequestForBot, MEDIA_BOTS,
  type LibraryItem, type MediaDeps, type MediaFeedRow, type MediaInboxDeps, type MediaRequestRow,
} from './mediaStudio.ts';
import { MAX_UPLOAD_BYTES, MIME_EXT } from './productionInbox.ts';

const REVIEWERS = ['Victor', 'Felipe'] as const;
const ITEM = '6f1c2b3a-0000-4000-8000-000000000001';
const REQ = '6f1c2b3a-0000-4000-8000-0000000000aa';
const FILE = '6f1c2b3a-0000-4000-8000-0000000000bb';

const request = (over: Partial<MediaRequestRow> = {}): MediaRequestRow => ({
  id: REQ, item_id: ITEM, target_bot: 'Carrossel Twitter', note: null, requested_by: 'Victor', created_at: '2026-12-18T10:00:00Z',
  files: [], bot_note: null, delivered_at: null, used_path: null, used_by: null, used_at: null, ...over,
});

const item = (over: Partial<LibraryItem> = {}): LibraryItem => ({
  id: ITEM, code: 'T03', title: 'T03 - Agente de vendas', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', status: 'Aguardando Victor',
  version: 2, cover_path: null, attachments: [], updated_at: '2026-12-18T09:00:00Z', ...over,
});

function roomDeps(over: Partial<MediaDeps> = {}): MediaDeps {
  return {
    create: vi.fn(async (itemId, bot, note, by) => request({ item_id: itemId, target_bot: bot, note, requested_by: by })),
    listRequests: vi.fn(async () => []),
    posts: vi.fn(async () => []),
    libraryItems: vi.fn(async () => []),
    versions: vi.fn(async () => []),
    feedback: vi.fn(async () => []),
    setFeedback: vi.fn(async (row) => ({ ...row, updated_at: '2026-12-18T11:00:00Z' })),
    use: vi.fn(async () => ({ id: ITEM, code: 'T03', cover_path: 'media/x.png' })),
    signUrls: vi.fn(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed/${p}`]))),
    ...over,
  };
}

const FEED_ROW: MediaFeedRow = {
  request_id: REQ, created_at: 'x', target_bot: 'Carrossel Twitter', note: 'imagem estilo tweet', requested_by: 'Victor', delivered: false,
  item_id: ITEM, code: 'T03', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'T03', caption: 'Texto do post', script: null,
  cover_path: null, attachments: [{ kind: 'image', provider: 'storage', path: 'items/i/v1/a.png' }],
};
const ctx = (notify = vi.fn(async () => true)) => ({ reviewers: REVIEWERS, notify, feedRow: async () => FEED_ROW, warn: vi.fn() });

describe('pedir mídia (production-room)', () => {
  it('grava o pedido e acorda o bot escolhido com o código do post', async () => {
    const deps = roomDeps();
    const notify = vi.fn(async () => true);
    const res = await handleMedia({ action: 'request_media', item_id: ITEM, target_bot: 'Carrossel Twitter', note: '  imagem estilo tweet ', reviewer: 'Victor' }, deps, ctx(notify));
    expect(res.status).toBe(200);
    expect(deps.create).toHaveBeenCalledWith(ITEM, 'Carrossel Twitter', 'imagem estilo tweet', 'Victor');
    expect(notify).toHaveBeenCalledWith('Carrossel Twitter', expect.objectContaining({ event: 'pedido_midia', request_id: REQ, item_code: 'T03' }));
    expect(res.body.notified).toBe(true);
    // O aviso já leva o post e o passo a passo: o bot não precisa conhecer o pedido de mídia.
    const payload = notify.mock.calls[0][1];
    expect(payload.pedido).toMatchObject({ tipo: 'midia', post: { caption: 'Texto do post', midia_atual: [{ path: 'items/i/v1/a.png', url: 'https://signed/items/i/v1/a.png' }] } });
    expect(payload.instrucoes).toContain('deliver_media');
  });

  it('avisar de novo: só pedido aberto', async () => {
    const notify = vi.fn(async () => true);
    const open = await handleMedia({ action: 'notify_media', request_id: REQ, reviewer: 'Felipe' }, roomDeps({ listRequests: vi.fn(async () => [request()]) }), ctx(notify));
    expect(open).toMatchObject({ status: 200, body: { notified: true } });
    expect(notify).toHaveBeenCalledWith('Carrossel Twitter', expect.objectContaining({ request_id: REQ, item_code: 'T03' }));
    const done = await handleMedia({ action: 'notify_media', request_id: REQ, reviewer: 'Felipe' }, roomDeps({ listRequests: vi.fn(async () => [request({ delivered_at: 'x' })]) }), ctx());
    expect(done.status).toBe(409);
  });

  it('qualquer bot que faz mídia serve, e só eles', async () => {
    for (const bot of MEDIA_BOTS) {
      const res = await handleMedia({ action: 'request_media', item_id: ITEM, target_bot: bot, reviewer: 'Victor' }, roomDeps(), ctx());
      expect(res.status).toBe(200);
    }
    const res = await handleMedia({ action: 'request_media', item_id: ITEM, target_bot: 'Social Media', reviewer: 'Victor' }, roomDeps(), ctx());
    expect(res.status).toBe(400);
  });

  it('só Victor e Felipe pedem', async () => {
    const res = await handleMedia({ action: 'request_media', item_id: ITEM, target_bot: 'Post LinkedIn', reviewer: 'Zé' }, roomDeps(), ctx());
    expect(res.status).toBe(403);
  });

  it('post agendado não troca de mídia: o erro do banco vira 409', async () => {
    const use = vi.fn(async () => { throw Object.assign(new Error('o T03 já está agendado'), { code: '55000' }); });
    const res = await handleMedia({ action: 'use_media', request_id: REQ, path: `media/${REQ}/${FILE}.png`, reviewer: 'Victor' }, roomDeps({ use }), ctx());
    expect(res.status).toBe(409);
    expect(res.body.error).toContain('agendado');
  });

  it('feedback aceita só gostei ou não gostei', async () => {
    const deps = roomDeps();
    const ok = await handleMedia({ action: 'media_feedback', path: 'items/a/v1/b.png', item_id: ITEM, maker_bot: 'Post LinkedIn', verdict: 'nao_gostei', comment: 'Fonte pequena', reviewer: 'Victor' }, deps, ctx());
    expect(ok.status).toBe(200);
    expect(deps.setFeedback).toHaveBeenCalledWith(expect.objectContaining({ verdict: 'nao_gostei', comment: 'Fonte pequena', maker_bot: 'Post LinkedIn' }));
    const bad = await handleMedia({ action: 'media_feedback', path: 'items/a/v1/b.png', verdict: 'talvez', reviewer: 'Victor' }, deps, ctx());
    expect(bad.status).toBe(400);
  });
});

describe('biblioteca', () => {
  it('junta mídia do post, capa que ficou de fora, versão antiga e entrega de pedido, sem repetir arquivo', () => {
    const items = [item({
      cover_path: 'items/i/v2/capa-a.png',
      attachments: [
        { kind: 'image', provider: 'storage', path: 'items/i/v2/card.png' },
        { kind: 'image', provider: 'storage', path: 'items/i/v2/capa-a.png', role: 'cover_option' },
        { kind: 'image', provider: 'storage', path: 'items/i/v2/capa-b.png', role: 'cover_option' },
        { kind: 'link', provider: 'youtube', url: 'https://youtu.be/x' },
      ],
    })];
    const versions = [{ item_id: ITEM, version: 1, created_at: '2026-12-17T09:00:00Z', attachments: [
      { kind: 'image', provider: 'storage', path: 'items/i/v1/velha.png' },
      { kind: 'image', provider: 'storage', path: 'items/i/v2/card.png' },
    ] }];
    const reqs = [request({ delivered_at: '2026-12-18T12:00:00Z', files: [{ path: `media/${REQ}/${FILE}.png`, kind: 'image', mime: 'image/png', size: 10, order: 0 }] })];
    const entries = libraryEntries(items, versions, reqs);
    const state = Object.fromEntries(entries.map((e) => [e.path, e.state]));
    expect(state).toEqual({
      'items/i/v2/card.png': 'no_post',
      'items/i/v2/capa-a.png': 'no_post',
      'items/i/v2/capa-b.png': 'opcao',
      'items/i/v1/velha.png': 'antiga',
      [`media/${REQ}/${FILE}.png`]: 'pedido',
    });
    expect(entries[0].path).toBe(`media/${REQ}/${FILE}.png`);
    expect(entries.find((e) => e.state === 'pedido')!.maker_bot).toBe('Carrossel Twitter');
  });

  it('a imagem usada no post diz qual bot fez, não o dono do post', () => {
    const entries = libraryEntries([item({
      cover_path: 'media/r/f.png',
      attachments: [{ kind: 'image', provider: 'storage', path: 'media/r/f.png', role: 'cover_option', made_by: 'Carrossel Twitter' }],
    })], [], []);
    expect(entries[0]).toMatchObject({ state: 'no_post', maker_bot: 'Carrossel Twitter' });
  });

  it('a resposta traz link assinado e o feedback de cada arquivo', async () => {
    const deps = roomDeps({
      libraryItems: vi.fn(async () => [item({ attachments: [{ kind: 'image', provider: 'storage', path: 'items/i/v2/card.png' }] })]),
      feedback: vi.fn(async () => [{ path: 'items/i/v2/card.png', item_id: ITEM, maker_bot: 'Post LinkedIn', verdict: 'gostei' as const, comment: null, reviewer: 'Victor', updated_at: 'x' }]),
    });
    const res = await handleMedia({ action: 'media_library' }, deps, ctx());
    const [entry] = res.body.entries as Array<Record<string, unknown>>;
    expect(entry.url).toBe('https://signed/items/i/v2/card.png');
    expect(entry.feedback).toMatchObject({ verdict: 'gostei', reviewer: 'Victor' });
  });
});

it('a lista de posts diz quem é só texto e traz a miniatura', async () => {
  const deps = roomDeps({
    posts: vi.fn(async () => [
      { ...item({ attachments: [{ kind: 'image', provider: 'storage', path: 'items/i/v1/a.png' }] }), caption: 'Texto' },
      { ...item({ id: 'b', code: 'T04' }), caption: 'Só texto' },
    ]),
  });
  const res = await handleMedia({ action: 'media_posts' }, deps, ctx());
  const posts = res.body.posts as Array<Record<string, unknown>>;
  expect(posts.map((p) => [p.code, p.media_count, p.thumb_url])).toEqual([['T03', 1, 'https://signed/items/i/v1/a.png'], ['T04', 0, null]]);
});

describe('bot entrega a mídia (production-inbox)', () => {
  const limits = { mimeExt: MIME_EXT, fileExts: { 'image/png': ['png'], 'image/jpeg': ['jpg', 'jpeg'], 'video/mp4': ['mp4'], 'image/webp': ['webp'], 'image/gif': ['gif'], 'application/pdf': ['pdf'] }, maxBytes: MAX_UPLOAD_BYTES, uploadTtl: 7200 };
  const inboxDeps = (over: Partial<MediaInboxDeps> = {}): MediaInboxDeps => ({
    getRequest: vi.fn(async () => ({ id: REQ, target_bot: 'Carrossel Twitter' })),
    createSignedUploadUrl: vi.fn(async () => ({ signedUrl: 'https://upload', token: 't' })),
    statObject: vi.fn(async () => ({ size: 1234, mime: 'image/png' })),
    deliver: vi.fn(async (_bot, _id, files) => request({ files, delivered_at: '2026-12-18T12:00:00Z' })),
    uuid: () => FILE,
    ...over,
  });

  it('media_upload dá um link no caminho do pedido', async () => {
    const res = await handleMediaInbox('Carrossel Twitter', { action: 'media_upload', request_id: REQ, file_name: 'a.png', mime: 'image/png', size: 1234 }, inboxDeps(), limits);
    expect(res.status).toBe(200);
    expect(res.body.path).toBe(`media/${REQ}/${FILE}.png`);
  });

  it('outro bot não mexe no pedido', async () => {
    const res = await handleMediaInbox('Post LinkedIn', { action: 'media_upload', request_id: REQ, file_name: 'a.png', mime: 'image/png', size: 1 }, inboxDeps(), limits);
    expect(res.status).toBe(403);
  });

  it('deliver_media confere que o arquivo é do pedido e está no bucket', async () => {
    const deps = inboxDeps();
    const ok = await handleMediaInbox('Carrossel Twitter', { action: 'deliver_media', request_id: REQ, files: [{ path: `media/${REQ}/${FILE}.png`, width: 1080, height: 1350 }] }, deps, limits);
    expect(ok.status).toBe(200);
    expect(deps.deliver).toHaveBeenCalledWith('Carrossel Twitter', REQ, [expect.objectContaining({ kind: 'image', mime: 'image/png', size: 1234, width: 1080, order: 0 })], null);

    const alien = await handleMediaInbox('Carrossel Twitter', { action: 'deliver_media', request_id: REQ, files: [{ path: `items/${ITEM}/v1/${FILE}.png` }] }, deps, limits);
    expect(alien.status).toBe(403);

    const missing = await handleMediaInbox('Carrossel Twitter', { action: 'deliver_media', request_id: REQ, files: [{ path: `media/${REQ}/${FILE}.png` }] }, inboxDeps({ statObject: vi.fn(async () => null) }), limits);
    expect(missing.status).toBe(404);
  });

  it('o bot vê o post inteiro e como entregar', () => {
    const row: MediaFeedRow = {
      request_id: REQ, created_at: 'x', target_bot: 'Carrossel Twitter', note: 'Quero imagem', requested_by: 'Victor', delivered: false,
      item_id: ITEM, code: 'T03', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'T03', caption: 'Texto do post', script: null,
      cover_path: 'items/i/v1/a.png',
      attachments: [
        { kind: 'image', provider: 'storage', path: 'items/i/v1/a.png', role: 'cover_option' },
        { kind: 'image', provider: 'storage', path: 'items/i/v1/b.png', role: 'cover_option' },
      ],
    };
    const out = mediaRequestForBot(row, { 'items/i/v1/a.png': 'https://signed/a' });
    expect(out).toMatchObject({ tipo: 'midia', observacao: 'Quero imagem', post: { code: 'T03', caption: 'Texto do post' } });
    expect(out.post.midia_atual).toEqual([{ path: 'items/i/v1/a.png', url: 'https://signed/a' }]);
  });
});
