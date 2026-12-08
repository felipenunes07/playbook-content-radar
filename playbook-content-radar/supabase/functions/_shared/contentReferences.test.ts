import { describe, expect, it, vi } from 'vitest';
import {
  detectPlatform, handleReference, isReferenceAction, REFERENCE_BOT, referenceForBot,
  type ReferenceDeps, type ReferenceFeedRow, type SavedReference,
} from './contentReferences.ts';

const REVIEWERS = ['Victor', 'Felipe'] as const;
const VICTOR_TEXT = 'Meu bot dizia "tá pronto". Não estava. Até eu instalar um plugin chamado pstack.';

describe('detectPlatform', () => {
  it.each([
    ['https://www.youtube.com/watch?v=abc', 'youtube'],
    ['https://youtu.be/abc', 'youtube'],
    ['https://www.linkedin.com/posts/fulano_x', 'linkedin'],
    ['https://lnkd.in/p/de24Enz9', 'linkedin'],
    ['https://www.instagram.com/reel/xyz/', 'instagram'],
    ['https://x.com/fulano/status/1', 'x'],
    ['https://twitter.com/fulano/status/1', 'x'],
    ['https://www.tiktok.com/@fulano/video/1', 'tiktok'],
    ['https://blog.qualquer.com/post', 'outro'],
    [null, 'texto'],
  ])('%s → %s', (url, platform) => expect(detectPlatform(url)).toBe(platform));
});

it('reconhece só as ações de referência', () => {
  expect(isReferenceAction('send_reference')).toBe(true);
  expect(isReferenceAction('references')).toBe(true);
  expect(isReferenceAction('request_idea')).toBe(false);
});

const saved = (over: Partial<SavedReference> = {}): SavedReference => ({
  id: 'r1', code: 'RF-0A1B2C3D', url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', pasted_text: VICTOR_TEXT,
  note: 'Dá um bom roteiro de vídeo curto', target_format: 'reels', target_bot: REFERENCE_BOT, requested_by: 'Victor',
  created_at: '2026-12-08T18:47:00Z', ...over,
});

const feedRow = (over: Partial<ReferenceFeedRow> = {}): ReferenceFeedRow => ({
  ...saved(), request_id: 'r1', delivered: false, delivered_item_id: null, delivered_status: null, delivered_title: null, ...over,
} as ReferenceFeedRow);

function setup(over: Partial<ReferenceDeps> = {}) {
  const deps: ReferenceDeps = {
    create: vi.fn(async () => saved()),
    list: vi.fn(async () => [feedRow()]),
    ...over,
  };
  const ctx = { reviewers: REVIEWERS, notify: vi.fn(async () => true), warn: vi.fn() };
  return { deps, ctx };
}

describe('send_reference', () => {
  it('grava o link, o texto colado, o que gostou e o formato, e acorda o Showrunner', async () => {
    const { deps, ctx } = setup();
    const res = await handleReference({
      action: 'send_reference', url: ' https://lnkd.in/p/de24Enz9 ', pasted_text: VICTOR_TEXT,
      note: ' Dá um bom roteiro de vídeo curto ', target_format: 'reels', reviewer: 'Victor',
    }, deps, ctx);
    expect(res.status).toBe(201);
    expect(deps.create).toHaveBeenCalledWith({
      url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', pasted_text: VICTOR_TEXT,
      note: 'Dá um bom roteiro de vídeo curto', target_format: 'reels', reviewer: 'Victor',
    });
    expect(ctx.notify).toHaveBeenCalledWith('Showrunner', expect.objectContaining({
      type: 'pedido_de_referencia', event: 'pedido_de_referencia', request_id: 'r1', code: 'RF-0A1B2C3D',
      url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', target_format: 'reels', requested_by: 'Victor',
    }));
    expect(res.body).toMatchObject({ ok: true, notified: true, reference: { id: 'r1', code: 'RF-0A1B2C3D', delivered: null } });
  });

  it('aceita só o texto, sem link', async () => {
    const { deps, ctx } = setup();
    const res = await handleReference({ action: 'send_reference', pasted_text: VICTOR_TEXT, reviewer: 'Felipe' }, deps, ctx);
    expect(res.status).toBe(201);
    expect(deps.create).toHaveBeenCalledWith(expect.objectContaining({ url: null, platform: 'texto', target_format: 'reels', note: null }));
  });

  it.each([
    [{}, 'link ou o texto'],
    [{ url: 'ftp://x' }, 'link'],
    [{ url: 'https://x.com/a', target_format: 'podcast' }, 'target_format'],
    [{ url: 'https://x.com/a', pasted_text: 'x'.repeat(20_001) }, 'pasted_text'],
    [{ url: 'https://x.com/a', extra: 1 }, 'Campo não aceito'],
  ])('recusa %j', async (body, message) => {
    const { deps, ctx } = setup();
    const res = await handleReference({ action: 'send_reference', reviewer: 'Victor', ...body }, deps, ctx);
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toContain(message);
    expect(deps.create).not.toHaveBeenCalled();
  });

  it('só o Victor e o Felipe mandam', async () => {
    const { deps, ctx } = setup();
    const res = await handleReference({ action: 'send_reference', url: 'https://x.com/a', reviewer: 'Zé' }, deps, ctx);
    expect(res.status).toBe(403);
  });

  it('se o webhook falhar a referência fica gravada e o bot vê na próxima consulta', async () => {
    const { deps, ctx } = setup();
    ctx.notify.mockResolvedValueOnce(false);
    const res = await handleReference({ action: 'send_reference', url: 'https://x.com/a', reviewer: 'Victor' }, deps, ctx);
    expect(res.status).toBe(201);
    expect(res.body.notified).toBe(false);
  });
});

describe('references', () => {
  it('lista com o roteiro entregue quando o bot já mandou', async () => {
    const { deps, ctx } = setup({
      list: vi.fn(async () => [feedRow({ delivered: true, delivered_item_id: 'it9', delivered_status: 'Aguardando Victor', delivered_title: 'R16 — pstack' })]),
    });
    const res = await handleReference({ action: 'references' }, deps, ctx);
    expect(res.status).toBe(200);
    expect((res.body.items as any[])[0]).toMatchObject({
      id: 'r1', code: 'RF-0A1B2C3D', platform: 'linkedin', pasted_text: VICTOR_TEXT,
      delivered: { id: 'it9', status: 'Aguardando Victor', title: 'R16 — pstack' },
    });
  });
});

it('o bot lê a referência inteira e sabe com que code entregar', () => {
  expect(referenceForBot(feedRow())).toEqual({
    request_id: 'r1', created_at: '2026-12-08T18:47:00Z', target_kind: 'referencia', requested_by: 'Victor',
    comment: 'Dá um bom roteiro de vídeo curto', delivered: false,
    deliver_as: { code: 'RF-0A1B2C3D', content_kind: 'roteiro' },
    referencia: {
      url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', pasted_text: VICTOR_TEXT, target_format: 'reels',
    },
  });
});
