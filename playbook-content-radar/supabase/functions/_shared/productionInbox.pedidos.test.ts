// Ação `requests` da production-inbox: o bot lê os pedidos que o Victor fez a
// partir de um roteiro. O ciclo contra um Postgres de verdade está em
// supabase/tests/salaProducaoPedidos.ciclo.test.ts.
import { describe, expect, it } from 'vitest';
import {
  handleInbox,
  InboxError,
  type InboxDeps,
  parseBotKeys,
  parseInboxRequest,
  type RequestFeedRow,
  SIGNED_URL_TTL_SECONDS,
} from './productionInbox.ts';

const KEY_CARROSSEL = 'carrossel-twitter-chave-de-teste-01';
const KEY_AVATAR = 'reels-avatar-chave-de-teste-000001';
const KEY_EDITOR = 'reels-editor-chave-de-teste-000001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_CARROSSEL]: 'Carrossel Twitter', [KEY_AVATAR]: 'Reels Avatar', [KEY_EDITOR]: 'Reels Editor' }));
const ROTEIRO = '11111111-1111-4111-8111-111111111111';

const row = (n: number, over: Partial<RequestFeedRow> = {}): RequestFeedRow => ({
  request_id: `p${n}`, created_at: `2026-12-0${n}T10:00:00.123456+00:00`, target_kind: 'carrossel', target_bot: 'Carrossel Twitter',
  comment: 'Foco no slide 3', requested_by: 'Victor', source_item_id: ROTEIRO, code: 'R03', title: 'R03 - Cursor 3',
  script: 'GANCHO: ...', caption: 'Legenda', source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio' }], inspiration: null,
  version: 1, status: 'Aprovado', delivered: false, ...over,
});

const FEED = [
  row(1),
  row(2, { request_id: 'p2', target_kind: 'reels_avatar', target_bot: 'Reels Avatar', comment: null }),
  row(3, { request_id: 'p3', target_kind: 'post_tweet', code: 'R04', delivered: true }),
];

function fakeDeps(feed: RequestFeedRow[] = FEED) {
  const calls: Array<{ since: string; targetBot: string; limit: number }> = [];
  const signed: Array<{ paths: string[]; expiresIn: number }> = [];
  const unused = async () => { throw new Error('não usado aqui'); };
  const deps: InboxDeps = {
    keys: KEYS,
    findItem: async () => null,
    upsertItem: unused,
    createSignedUploadUrl: unused,
    statObject: async () => null,
    uuid: () => 'x',
    feed: async () => [],
    requests: async (since, targetBot, limit) => {
      calls.push({ since, targetBot, limit });
      // Como a view: só do bot, depois do since, em ordem.
      return feed.filter((r) => r.target_bot === targetBot && r.created_at > since).slice(0, limit);
    },
    listApproved: async () => [],
    createSignedUrls: async (paths, expiresIn) => {
      signed.push({ paths, expiresIn });
      return Object.fromEntries(paths.filter((p) => !p.includes('sem-link')).map((p) => [p, `https://signed/${p}`]));
    },
    markScheduled: unused,
    markPublished: unused,
  };
  return { deps, calls, signed };
}

const call = (deps: InboxDeps, body: unknown, botKey: string | null = KEY_CARROSSEL) =>
  handleInbox({ method: 'POST', botKey, body: JSON.stringify(body) }, deps);

describe('productionInbox: requests', () => {
  it('sem chave ou com chave errada → 401, sem ler o banco', async () => {
    const { deps, calls } = fakeDeps();
    expect((await call(deps, { action: 'requests', since: '2026-12-01' }, null)).status).toBe(401);
    expect((await call(deps, { action: 'requests', since: '2026-12-01' }, 'chave-que-nao-existe-000000000')).status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('só os pedidos do bot da chave, com o roteiro junto e o delivered', async () => {
    const { deps, calls } = fakeDeps();
    const res = await call(deps, { action: 'requests', since: '2026-12-01T00:00:00Z' });
    expect(res.status).toBe(200);
    expect(calls[0]).toEqual({ since: '2026-12-01T00:00:00Z', targetBot: 'Carrossel Twitter', limit: 50 });
    expect(res.body.items).toEqual([
      {
        request_id: 'p1', created_at: FEED[0].created_at, target_kind: 'carrossel', comment: 'Foco no slide 3', requested_by: 'Victor', delivered: false,
        roteiro: {
          code: 'R03', title: 'R03 - Cursor 3', script: 'GANCHO: ...', caption: 'Legenda',
          source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio' }], inspiration: [], version: 1, status: 'Aprovado',
        },
      },
      expect.objectContaining({ request_id: 'p3', target_kind: 'post_tweet', delivered: true, roteiro: expect.objectContaining({ code: 'R04' }) }),
    ]);
    expect(res.body.next_since).toBe(FEED[2].created_at);
    expect(res.body.has_more).toBe(false);

    const avatar = fakeDeps();
    const res2 = await call(avatar.deps, { action: 'requests', since: '2026-12-01' }, KEY_AVATAR);
    expect(avatar.calls[0].targetBot).toBe('Reels Avatar');
    expect((res2.body.items as Array<{ request_id: string }>).map((r) => r.request_id)).toEqual(['p2']);
  });

  it('o bot vem da chave: mandar bot ou all no corpo não lê pedidos de outro bot', async () => {
    const { deps, calls } = fakeDeps();
    const res = await call(deps, { action: 'requests', since: '2026-12-01', bot: 'Reels Avatar', all: true });
    expect(res.status).toBe(200);
    expect(calls[0].targetBot).toBe('Carrossel Twitter');
    expect((res.body.items as Array<{ request_id: string }>).map((r) => r.request_id)).toEqual(['p1', 'p3']);
  });

  it('paginação igual ao feed: página cheia → has_more; next_since continua de onde parou', async () => {
    const { deps } = fakeDeps();
    const p1 = await call(deps, { action: 'requests', since: '2026-12-01', limit: 1 });
    expect(p1.body.has_more).toBe(true);
    expect(p1.body.next_since).toBe(FEED[0].created_at);
    const p2 = await call(deps, { action: 'requests', since: p1.body.next_since, limit: 1 });
    expect((p2.body.items as Array<{ request_id: string }>).map((r) => r.request_id)).toEqual(['p3']);
    const p3 = await call(deps, { action: 'requests', since: p2.body.next_since, limit: 1 });
    expect(p3.body).toEqual({ ok: true, items: [], next_since: FEED[2].created_at, has_more: false });
  });

  it('valida since e limit (máximo 200)', () => {
    const rejects = (payload: unknown, message: RegExp) => {
      expect(() => parseInboxRequest(payload)).toThrow(InboxError);
      expect(() => parseInboxRequest(payload)).toThrow(message);
    };
    rejects({ action: 'requests' }, /since deve ser uma data ISO/);
    rejects({ action: 'requests', since: 'ontem' }, /since/);
    rejects({ action: 'requests', since: '2026-12-01', limit: 0 }, /limit deve ser/);
    rejects({ action: 'requests', since: '2026-12-01', limit: 201 }, /limit deve ser/);
    expect(parseInboxRequest({ action: 'requests', since: '2026-12-01', limit: 200 })).toEqual({ action: 'requests', since: '2026-12-01', limit: 200 });
  });

  it('Reels Editor: o pedido traz o vídeo que o Victor gravou, com link de leitura', async () => {
    const VIDEO = `recordings/${ROTEIRO}/8c1f3e2a-5b4d-4c6e-9f70-1a2b3c4d5e6f.mov`;
    const PERDIDO = `recordings/${ROTEIRO}/sem-link-5b4d-4c6e-9f70-1a2b3c4d5e6f.mp4`;
    const { deps, signed } = fakeDeps([
      ...FEED,
      row(4, { request_id: 'p4', target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: 'Corta o começo', recording_path: VIDEO }),
      row(5, { request_id: 'p5', target_kind: 'reels_editado', target_bot: 'Reels Editor', code: 'R05', recording_path: PERDIDO }),
    ]);
    const res = await call(deps, { action: 'requests', since: '2026-12-01' }, KEY_EDITOR);
    expect(signed).toEqual([{ paths: [VIDEO, PERDIDO], expiresIn: SIGNED_URL_TTL_SECONDS }]);
    const [p4, p5] = res.body.items as any[];
    expect(p4).toMatchObject({ request_id: 'p4', target_kind: 'reels_editado', comment: 'Corta o começo', roteiro: { code: 'R03' } });
    expect(p4.recording).toEqual({ path: VIDEO, url: `https://signed/${VIDEO}`, mime: 'video/quicktime', expires_in: SIGNED_URL_TTL_SECONDS });
    // Link que falhou: o path vem, a url não; o bot pede de novo na próxima leitura.
    expect(p5.recording).toEqual({ path: PERDIDO, url: null, mime: 'video/mp4', expires_in: SIGNED_URL_TTL_SECONDS });
  });

  it('Reels Editor: vídeo grande vem pelo link do Drive, com link de download direto e sem assinar nada', async () => {
    const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view';
    const { deps, signed } = fakeDeps([
      row(6, { request_id: 'p6', target_kind: 'reels_editado', target_bot: 'Reels Editor', recording_path: null, recording_url: DRIVE }),
    ]);
    const res = await call(deps, { action: 'requests', since: '2026-12-01' }, KEY_EDITOR);
    expect(signed).toEqual([]);
    expect((res.body.items as any[])[0].recording).toEqual({
      source: 'drive',
      url: DRIVE,
      download_url: 'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQr&export=download&confirm=t',
    });
  });

  it('pedido sem vídeo não ganha campo recording nem assina nada', async () => {
    const { deps, signed } = fakeDeps();
    const res = await call(deps, { action: 'requests', since: '2026-12-01' });
    expect(signed).toEqual([]);
    for (const item of res.body.items as any[]) expect(item).not.toHaveProperty('recording');
  });

  it('a ação aparece na lista de ações conhecidas', () => {
    expect(() => parseInboxRequest({ action: 'pedidos' })).toThrow(/requests/);
  });
});
