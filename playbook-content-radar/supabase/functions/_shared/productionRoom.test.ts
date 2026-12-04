import { describe, expect, it, vi } from 'vitest';
import { BOT_REVIEWERS, TEAM_MEMBERS } from '../../../src/teamConfig.js';
import {
  DERIVATIVE_BOTS,
  DERIVATIVE_KINDS,
  coverSource,
  chosenCoverPath,
  toCard,
  excerpt,
  handleRoom,
  type ItemRow,
  LIST_LIMIT,
  mediaKind,
  parseRoomRequest,
  REVIEWERS,
  reviewErrorToResponse,
  RoomError,
  type RoomDeps,
  SIGNED_URL_TTL_SECONDS,
  sortedAttachments,
  summarizeFacets,
} from './productionRoom.ts';

const ID = '3ea01014-39a4-4def-997f-77b76b069fcd';
const PARENT = '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e';
const CHILD = '0f8fad5b-d9cb-469f-a165-70867728950e';

const row = (over: Partial<ItemRow> = {}): ItemRow => ({
  id: ID,
  code: 'R03',
  content_kind: 'reels_editado',
  origin_bot: 'Reels Editor',
  title: 'R03 reels',
  status: 'Aguardando Victor',
  platform: 'Instagram',
  version: 2,
  publish_date: '2026-12-10',
  created_at: '2026-12-02T10:00:00Z',
  updated_at: '2026-12-02T11:00:00Z',
  parent_id: PARENT,
  attachments: [],
  ...over,
});

function fakeDeps(over: Partial<RoomDeps> = {}): RoomDeps {
  return {
    listItems: vi.fn(async () => []),
    facetRows: vi.fn(async () => []),
    reviewItemIds: vi.fn(async () => []),
    getItem: vi.fn(async () => null),
    getChildren: vi.fn(async () => []),
    getVersions: vi.fn(async () => []),
    getReviews: vi.fn(async () => []),
    signUrls: vi.fn(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed/${p}`]))),
    reviewItem: vi.fn(async () => row({ status: 'Aprovado' })),
    getRequests: vi.fn(async () => []),
    requestDerivative: vi.fn(async (input) => ({
      id: 'req-1', source_item_id: input.item_id, target_kind: input.target_kind, target_bot: 'Carrossel Twitter',
      comment: input.comment, requested_by: input.reviewer, created_at: '2026-12-04T10:00:00Z', created: true,
    })),
    ...over,
  };
}

const call = (body: unknown, deps: RoomDeps, method = 'POST') =>
  handleRoom({ method, body: typeof body === 'string' ? body : JSON.stringify(body) }, deps);

const rejects = (payload: unknown, message: RegExp) => {
  expect(() => parseRoomRequest(payload)).toThrow(RoomError);
  expect(() => parseRoomRequest(payload)).toThrow(message);
};

describe('lista de revisores', () => {
  it('é a mesma do app (src/teamConfig.js) e está dentro do time', () => {
    expect([...REVIEWERS]).toEqual(BOT_REVIEWERS);
    for (const name of REVIEWERS) expect(TEAM_MEMBERS).toContain(name);
  });
});

describe('parseRoomRequest', () => {
  it('ação desconhecida, corpo que não é objeto e campo extra são recusados', () => {
    rejects({ action: 'delete' }, /Ação desconhecida/);
    rejects({}, /Ação desconhecida/);
    rejects([], /objeto JSON/);
    rejects({ action: 'list', owner: 'x' }, /Campo não aceito em list: owner/);
    rejects({ action: 'get', id: ID, status: 'x' }, /Campo não aceito/);
  });

  it('list aceita os quatro filtros e ignora vazio', () => {
    expect(parseRoomRequest({ action: 'list' })).toEqual({ action: 'list', filters: {} });
    expect(parseRoomRequest({ action: 'list', status: '', platform: null })).toEqual({ action: 'list', filters: {} });
    expect(parseRoomRequest({
      action: 'list', status: 'Aguardando Victor', content_kind: 'carrossel', origin_bot: ' Showrunner ', platform: 'Instagram',
    })).toEqual({
      action: 'list',
      filters: { status: 'Aguardando Victor', content_kind: 'carrossel', origin_bot: 'Showrunner', platform: 'Instagram' },
    });
  });

  it('list recusa status e tipo fora da lista', () => {
    rejects({ action: 'list', status: 'Qualquer' }, /status deve ser um destes/);
    rejects({ action: 'list', content_kind: 'podcast' }, /content_kind deve ser um destes/);
    rejects({ action: 'list', origin_bot: 3 }, /origin_bot deve ser texto/);
    rejects({ action: 'list', platform: 'x'.repeat(41) }, /platform inválido/);
  });

  it('get exige uuid', () => {
    expect(parseRoomRequest({ action: 'get', id: ID.toUpperCase() })).toEqual({ action: 'get', id: ID });
    rejects({ action: 'get' }, /id deve ser um uuid/);
    rejects({ action: 'get', id: '1; drop table' }, /id deve ser um uuid/);
  });

  const review = { action: 'review', id: ID, version: 2, decision: 'approve', reviewer: 'Victor' };

  it('review aprovado não exige comentário', () => {
    expect(parseRoomRequest(review)).toEqual({ ...review, comment: null, cover_path: null });
    expect(parseRoomRequest({ ...review, comment: '  Ótimo  ' })).toMatchObject({ comment: 'Ótimo' });
  });

  it('review: comentário obrigatório em adjust e reject (espaço não conta)', () => {
    rejects({ ...review, decision: 'adjust' }, /Comentário obrigatório/);
    rejects({ ...review, decision: 'reject', comment: '   ' }, /Comentário obrigatório/);
    expect(parseRoomRequest({ ...review, decision: 'adjust', comment: 'Corta o início' })).toMatchObject({
      decision: 'adjust', comment: 'Corta o início',
    });
  });

  it('review: revisor precisa estar na lista do time (403)', () => {
    for (const reviewer of ['Junior', 'victor', '', undefined, 'Anônimo']) {
      try {
        parseRoomRequest({ ...review, reviewer });
        throw new Error('devia recusar');
      } catch (e) {
        expect(e).toBeInstanceOf(RoomError);
        expect((e as RoomError).status).toBe(403);
      }
    }
    expect(parseRoomRequest({ ...review, reviewer: 'Felipe' })).toMatchObject({ reviewer: 'Felipe' });
  });

  it('review: versão, decisão e tamanho do comentário', () => {
    rejects({ ...review, version: 0 }, /version/);
    rejects({ ...review, version: '2' }, /version/);
    rejects({ ...review, version: 1.5 }, /version/);
    rejects({ ...review, decision: 'publish' }, /decision deve ser/);
    rejects({ ...review, comment: 3 }, /comment deve ser texto/);
    rejects({ ...review, comment: 'x'.repeat(5001) }, /comment passa de 5000/);
  });
});

describe('mídia e capa', () => {
  it('ordena pela ordem e mantém a ordem de chegada no empate', () => {
    const atts = sortedAttachments([{ order: 2, path: 'c' }, { order: 0, path: 'a' }, { order: 2, path: 'd' }, 'lixo', { path: 'b', order: 1 }]);
    expect(atts.map((a) => a.path)).toEqual(['a', 'b', 'c', 'd']);
    expect(sortedAttachments(null)).toEqual([]);
  });

  it('review: cover_path opcional, só path do bucket', () => {
    const review = { action: 'review', id: ID, version: 2, decision: 'approve', reviewer: 'Victor' };
    expect(parseRoomRequest({ ...review, cover_path: 'items/a/v1/capa.png' })).toMatchObject({ cover_path: 'items/a/v1/capa.png' });
    expect(parseRoomRequest({ ...review, cover_path: '' })).toMatchObject({ cover_path: null });
    rejects({ ...review, cover_path: 'https://evil/x.png' }, /cover_path/);
    rejects({ ...review, cover_path: 3 }, /cover_path/);
  });

  it('capa escolhida tem prioridade; opções não contam como mídia do post', () => {
    const attachments = [
      { kind: 'image', provider: 'storage', path: 'card1', order: 1 },
      { kind: 'image', provider: 'storage', path: 'capaA', order: 1, role: 'cover_option' },
      { kind: 'image', provider: 'storage', path: 'capaB', order: 2, role: 'cover_option' },
    ];
    expect(coverSource({ attachments, cover_path: 'capaB' })).toEqual({ path: 'capaB' });
    expect(coverSource({ attachments, cover_path: 'card1' })).toEqual({ path: 'card1' });
    expect(coverSource({ attachments: attachments.slice(1) })).toEqual({ path: 'capaA' });
    expect(chosenCoverPath({ attachments, cover_path: 'sumiu' })).toBeNull();
    expect(toCard({ id: ID, attachments, cover_path: 'capaA' } as any, null, 0))
      .toMatchObject({ media_kind: 'image', media_count: 1, cover_option_count: 2, cover_path: 'capaA' });
  });

  it('capa: primeira imagem do bucket; senão cover_url; vídeo sozinho não tem capa', () => {
    expect(coverSource({ attachments: [
      { kind: 'image', provider: 'storage', path: 'p2', order: 1 },
      { kind: 'image', provider: 'storage', path: 'p1', order: 0 },
    ] })).toEqual({ path: 'p1' });
    expect(coverSource({ attachments: [
      { kind: 'link', provider: 'youtube', url: 'https://youtu.be/x', cover_url: 'https://i.ytimg.com/x.jpg', order: 0 },
    ] })).toEqual({ url: 'https://i.ytimg.com/x.jpg' });
    expect(coverSource({ attachments: [{ kind: 'video', provider: 'storage', path: 'v.mp4', order: 0 }] })).toBeNull();
    expect(coverSource({ attachments: [{ kind: 'link', cover_url: 'javascript:alert(1)' }] })).toBeNull();
  });

  it('trecho do cartão: começo do roteiro, senão da legenda, sem quebras e cortado', () => {
    expect(excerpt({ script: 'Linha 1\n\n  Linha 2', caption: 'legenda' })).toBe('Linha 1 Linha 2');
    expect(excerpt({ script: '   ', caption: 'Só legenda' })).toBe('Só legenda');
    expect(excerpt({ script: null, caption: null })).toBeNull();
    const long = excerpt({ script: 'palavra '.repeat(100), caption: null }) as string;
    expect(long.length).toBeLessThanOrEqual(241);
    expect(long.endsWith('…')).toBe(true);
  });

  it('tipo de prévia', () => {
    expect(mediaKind([])).toBe('none');
    expect(mediaKind([{ kind: 'video' }])).toBe('video');
    expect(mediaKind([{ kind: 'image' }, { kind: 'image' }])).toBe('carousel');
    expect(mediaKind([{ kind: 'image' }])).toBe('image');
    expect(mediaKind([{ kind: 'link' }])).toBe('link');
  });

  it('facetas: contagem por status e listas de bots, plataformas e tipos', () => {
    expect(summarizeFacets([
      { status: 'Aguardando Victor', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram' },
      { status: 'Aguardando Victor', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', platform: 'Instagram' },
      { status: 'Aprovado', content_kind: 'video_longo', origin_bot: 'Showrunner', platform: 'YouTube' },
    ])).toEqual({
      counts: { 'Aguardando Victor': 2, Aprovado: 1 },
      total: 3,
      origin_bots: ['Carrossel Twitter', 'Showrunner'],
      platforms: ['Instagram', 'YouTube'],
      content_kinds: ['carrossel', 'roteiro', 'video_longo'],
    });
  });
});

describe('handleRoom', () => {
  it('só POST; JSON inválido, corpo grande e ação desconhecida são 400/413', async () => {
    const deps = fakeDeps();
    expect((await call({ action: 'list' }, deps, 'GET')).status).toBe(405);
    expect((await call('{', deps)).status).toBe(400);
    expect((await call('x'.repeat(40_000), deps)).status).toBe(413);
    const unknown = await call({ action: 'approve_all' }, deps);
    expect(unknown).toEqual({ status: 400, body: { ok: false, error: expect.stringMatching(/Ação desconhecida/) } });
    expect(deps.listItems).not.toHaveBeenCalled();
  });

  it('list: repassa filtros, conta revisões e assina só a capa', async () => {
    const deps = fakeDeps({
      listItems: vi.fn(async () => [
        row({ id: ID, attachments: [{ kind: 'video', provider: 'storage', path: 'items/a/v1/video.mp4', order: 0 }] }),
        row({
          id: CHILD, content_kind: 'carrossel', attachments: [
            { kind: 'image', provider: 'storage', path: 'items/b/v1/2.png', order: 1 },
            { kind: 'image', provider: 'storage', path: 'items/b/v1/1.png', order: 0 },
          ],
        }),
      ]),
      facetRows: vi.fn(async () => [{ status: 'Aguardando Victor', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', platform: 'Instagram' }]),
      reviewItemIds: vi.fn(async () => [{ item_id: ID }, { item_id: ID }]),
    });
    const res = await call({ action: 'list', status: 'Aguardando Victor', origin_bot: 'Reels Editor' }, deps);
    expect(res.status).toBe(200);
    expect(deps.listItems).toHaveBeenCalledWith({ status: 'Aguardando Victor', origin_bot: 'Reels Editor' }, LIST_LIMIT);
    expect(deps.signUrls).toHaveBeenCalledTimes(1);
    expect(deps.signUrls).toHaveBeenCalledWith(['items/b/v1/1.png'], SIGNED_URL_TTL_SECONDS);
    const items = res.body.items as Array<Record<string, unknown>>;
    expect(items[0]).toMatchObject({ id: ID, media_kind: 'video', media_count: 1, cover_url: null, review_count: 2 });
    expect(items[1]).toMatchObject({ id: CHILD, media_kind: 'carousel', media_count: 2, cover_url: 'https://signed/items/b/v1/1.png', review_count: 0 });
    // Lista leve: sem script, legenda, mídias nem URLs assinadas das mídias.
    expect(items[0]).not.toHaveProperty('attachments');
    expect(items[0]).not.toHaveProperty('script');
    expect(res.body.facets).toMatchObject({ counts: { 'Aguardando Victor': 1 }, total: 1 });
  });

  it('list vazia não consulta revisões nem assina nada', async () => {
    const deps = fakeDeps();
    const res = await call({ action: 'list' }, deps);
    expect(res.body).toMatchObject({ ok: true, items: [] });
    expect(deps.reviewItemIds).not.toHaveBeenCalled();
    expect(deps.signUrls).not.toHaveBeenCalled();
  });

  it('get: item completo, mídias assinadas por 1 h, versões, revisões, pai e filhos', async () => {
    const item = row({
      script: 'Roteiro', caption: 'Legenda',
      source_links: [{ url: 'https://cursor.com', label: 'Blog' }],
      inspiration: [{ url: 'https://instagram.com/reel/x', platform: 'Instagram', posted_at: '2026-11-28', views: 182000 }],
      attachments: [
        { kind: 'video', provider: 'storage', path: 'items/a/v2/novo.mp4', order: 0 },
        { kind: 'link', provider: 'youtube', url: 'https://youtu.be/abcdefghijk', order: 1 },
      ],
    });
    const deps = fakeDeps({
      getItem: vi.fn(async (id: string) => (id === ID ? item : row({ id: PARENT, content_kind: 'roteiro', parent_id: null, origin_bot: 'Showrunner' }))),
      getChildren: vi.fn(async () => [row({ id: CHILD, parent_id: ID, content_kind: 'reels_avatar' })]),
      getVersions: vi.fn(async () => [{
        version: 1, created_by: 'Reels Editor', created_at: '2026-12-01T10:00:00Z',
        snapshot: { caption: 'Legenda antiga', attachments: [{ kind: 'video', provider: 'storage', path: 'items/a/v1/velho.mp4', order: 0 }] },
      }]),
      getReviews: vi.fn(async () => [
        { id: 'r1', version: 1, decision: 'adjust', comment: 'Corta o início', reviewer: 'Victor', created_at: '2026-12-01T12:00:00Z' },
        { id: 'r0', version: 1, decision: 'approve', comment: null, reviewer: 'Victor', created_at: '2026-12-01T11:00:00Z' },
      ]),
    });
    const res = await call({ action: 'get', id: ID }, deps);
    expect(res.status).toBe(200);
    expect(deps.signUrls).toHaveBeenCalledWith(['items/a/v2/novo.mp4', 'items/a/v1/velho.mp4'], 3600);
    const body = res.body as any;
    expect(body.item).toMatchObject({ script: 'Roteiro', caption: 'Legenda', review_count: 2, version: 2 });
    expect(body.item.attachments).toEqual([
      { kind: 'video', provider: 'storage', path: 'items/a/v2/novo.mp4', order: 0, signed_url: 'https://signed/items/a/v2/novo.mp4' },
      { kind: 'link', provider: 'youtube', url: 'https://youtu.be/abcdefghijk', order: 1 },
    ]);
    expect(body.item.source_links).toHaveLength(1);
    expect(body.item.inspiration[0].views).toBe(182000);
    expect(body.versions[0].snapshot.attachments[0].signed_url).toBe('https://signed/items/a/v1/velho.mp4');
    expect(body.reviews.map((r: any) => r.id)).toEqual(['r1', 'r0']);
    expect(body.parent).toMatchObject({ id: PARENT, content_kind: 'roteiro' });
    expect(body.children).toEqual([expect.objectContaining({ id: CHILD, content_kind: 'reels_avatar' })]);
  });

  it('get: mídia que não assinou fica com signed_url null', async () => {
    const deps = fakeDeps({
      getItem: vi.fn(async () => row({ parent_id: null, attachments: [{ kind: 'image', provider: 'storage', path: 'sumiu.png' }] })),
      signUrls: vi.fn(async () => ({})),
    });
    const body = (await call({ action: 'get', id: ID }, deps)).body as any;
    expect(body.item.attachments[0].signed_url).toBeNull();
    expect(body.parent).toBeNull();
  });

  it('get: item inexistente ou feito à mão é 404', async () => {
    expect((await call({ action: 'get', id: ID }, fakeDeps())).status).toBe(404);
    const manual = fakeDeps({ getItem: vi.fn(async () => row({ origin_bot: null })) });
    expect((await call({ action: 'get', id: ID }, manual)).status).toBe(404);
  });

  it('review: chama a RPC com o payload validado', async () => {
    const deps = fakeDeps();
    const res = await call({ action: 'review', id: ID, version: 2, decision: 'adjust', comment: ' Mais curto ', reviewer: 'Victor' }, deps);
    expect(deps.reviewItem).toHaveBeenCalledWith({ id: ID, version: 2, decision: 'adjust', comment: 'Mais curto', reviewer: 'Victor', cover_path: null });
    expect(res).toMatchObject({ status: 200, body: { ok: true, item: { status: 'Aprovado' } } });
  });

  it('review sem comentário em ajuste nem chega na RPC', async () => {
    const deps = fakeDeps();
    const res = await call({ action: 'review', id: ID, version: 2, decision: 'reject', reviewer: 'Victor' }, deps);
    expect(res.status).toBe(400);
    expect(deps.reviewItem).not.toHaveBeenCalled();
  });

  it('review: erros do banco viram status HTTP com código para a tela', async () => {
    const withError = (code: string) => fakeDeps({ reviewItem: vi.fn(async () => { throw { code, message: `erro ${code}` }; }) });
    const body = { action: 'review', id: ID, version: 1, decision: 'approve', reviewer: 'Felipe' };
    expect(await call(body, withError('PV409'))).toEqual({ status: 409, body: { ok: false, error: 'erro PV409', code: 'version_conflict' } });
    expect((await call(body, withError('55000'))).body).toMatchObject({ code: 'status_locked' });
    expect((await call(body, withError('P0002'))).status).toBe(404);
    expect((await call(body, withError('42501'))).status).toBe(403);
    expect((await call(body, withError('22023'))).status).toBe(400);
    const unknown = await call(body, withError('XX000'));
    expect(unknown).toEqual({ status: 500, body: { ok: false, error: 'Erro interno ao gravar a decisão' } });
  });

  it('reviewErrorToResponse com erro sem código é 500', () => {
    expect(reviewErrorToResponse(new Error('rede')).status).toBe(500);
    expect(reviewErrorToResponse(null).status).toBe(500);
  });
});

// ─── pedidos a partir do roteiro ────────────────────────────────────────────

describe('request_derivative: o Victor pede carrossel, Reels com avatar ou post tweet', () => {
  const ROTEIRO = PARENT;
  const roteiro = (over: Partial<ItemRow> = {}) =>
    row({ id: ROTEIRO, code: 'R03', content_kind: 'roteiro', origin_bot: 'Showrunner', parent_id: null, status: 'Aprovado', version: 1, ...over });

  it('tipos e bots: carrossel e post tweet com o Carrossel Twitter; Reels com avatar com o Reels Avatar', () => {
    expect(DERIVATIVE_KINDS).toEqual(['carrossel', 'reels_avatar', 'post_tweet']);
    expect(DERIVATIVE_BOTS).toEqual({ carrossel: 'Carrossel Twitter', reels_avatar: 'Reels Avatar', post_tweet: 'Carrossel Twitter' });
  });

  it('valida item_id, target_kind, comentário e campo extra', () => {
    rejects({ action: 'request_derivative', item_id: 'x', target_kind: 'carrossel', reviewer: 'Victor' }, /item_id deve ser um uuid/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'video_longo', reviewer: 'Victor' }, /target_kind deve ser um destes/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, reviewer: 'Victor' }, /target_kind/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'carrossel', reviewer: 'Victor', comment: 'x'.repeat(5001) }, /5000/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'carrossel', reviewer: 'Victor', id: ROTEIRO }, /Campo não aceito em request_derivative: id/);
    expect(parseRoomRequest({ action: 'request_derivative', item_id: ROTEIRO.toUpperCase(), target_kind: 'post_tweet', reviewer: 'Felipe', comment: '  ' }))
      .toEqual({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'post_tweet', comment: null, reviewer: 'Felipe' });
  });

  it('só quem decide pode pedir (403, sem chegar na RPC)', async () => {
    for (const reviewer of ['Ana', undefined, 'victor']) {
      const deps = fakeDeps();
      const res = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'carrossel', reviewer }, deps);
      expect(res.status).toBe(403);
      expect(deps.requestDerivative).not.toHaveBeenCalled();
    }
  });

  it('pedido novo é 201; pedir de novo o mesmo tipo devolve o existente com 200 (sem erro)', async () => {
    const deps = fakeDeps();
    const novo = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'carrossel', comment: ' Foco no slide 3 ', reviewer: 'Victor' }, deps);
    expect(deps.requestDerivative).toHaveBeenCalledWith({ item_id: ROTEIRO, target_kind: 'carrossel', comment: 'Foco no slide 3', reviewer: 'Victor' });
    expect(novo).toEqual({
      status: 201,
      body: { ok: true, created: true, request: {
        id: 'req-1', target_kind: 'carrossel', target_bot: 'Carrossel Twitter', comment: 'Foco no slide 3', requested_by: 'Victor', created_at: '2026-12-04T10:00:00Z',
      } },
    });
    const existente = fakeDeps({ requestDerivative: vi.fn(async () => ({
      id: 'req-1', source_item_id: ROTEIRO, target_kind: 'carrossel', target_bot: 'Carrossel Twitter', comment: 'Foco no slide 3',
      requested_by: 'Victor', created_at: '2026-12-04T10:00:00Z', created: false,
    })) });
    const repetido = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'carrossel', reviewer: 'Felipe' }, existente);
    expect(repetido.status).toBe(200);
    expect(repetido.body).toMatchObject({ ok: true, created: false, request: { id: 'req-1', requested_by: 'Victor' } });
  });

  it('erros do banco: não é roteiro → 400, não existe → 404, não é de bot → 403, outro → 500 com mensagem do pedido', async () => {
    const withError = (code: string) => fakeDeps({ requestDerivative: vi.fn(async () => { throw { code, message: `erro ${code}` }; }) });
    const body = { action: 'request_derivative', item_id: ROTEIRO, target_kind: 'reels_avatar', reviewer: 'Victor' };
    expect(await call(body, withError('22023'))).toEqual({ status: 400, body: { ok: false, error: 'erro 22023', code: 'invalid' } });
    expect((await call(body, withError('P0002'))).status).toBe(404);
    expect((await call(body, withError('42501'))).status).toBe(403);
    expect(await call(body, withError('XX000'))).toEqual({ status: 500, body: { ok: false, error: 'Erro interno ao gravar o pedido' } });
  });

  it('get do roteiro: para cada tipo, o pedido e a entrega (filho de mesmo code e tipo)', async () => {
    const carrossel = row({ id: CHILD, code: 'R03', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', parent_id: ROTEIRO, status: 'Aguardando Victor', version: 1 });
    const reels = row({ id: ID, code: 'R03', content_kind: 'reels_editado', parent_id: ROTEIRO });
    const deps = fakeDeps({
      getItem: vi.fn(async () => roteiro()),
      getChildren: vi.fn(async () => [reels, carrossel]),
      getRequests: vi.fn(async () => [
        { id: 'q1', source_item_id: ROTEIRO, target_kind: 'carrossel', target_bot: 'Carrossel Twitter', comment: null, requested_by: 'Victor', created_at: '2026-12-03T10:00:00Z' },
        { id: 'q2', source_item_id: ROTEIRO, target_kind: 'reels_avatar', target_bot: 'Reels Avatar', comment: 'Mais leve', requested_by: 'Felipe', created_at: '2026-12-04T09:00:00Z' },
      ]),
    });
    const body = (await call({ action: 'get', id: ROTEIRO }, deps)).body as any;
    expect(deps.getRequests).toHaveBeenCalledWith(ROTEIRO);
    expect(body.derivatives).toEqual([
      {
        target_kind: 'carrossel', target_bot: 'Carrossel Twitter',
        request: { id: 'q1', target_kind: 'carrossel', target_bot: 'Carrossel Twitter', comment: null, requested_by: 'Victor', created_at: '2026-12-03T10:00:00Z' },
        delivered: expect.objectContaining({ id: CHILD, code: 'R03', content_kind: 'carrossel', status: 'Aguardando Victor' }),
      },
      {
        target_kind: 'reels_avatar', target_bot: 'Reels Avatar',
        request: expect.objectContaining({ id: 'q2', comment: 'Mais leve', requested_by: 'Felipe' }),
        delivered: null,
      },
      { target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', request: null, delivered: null },
    ]);
  });

  it('entrega sem pedido também aparece (o bot pode ter feito por conta própria); filho de outro code não conta', async () => {
    const deps = fakeDeps({
      getItem: vi.fn(async () => roteiro()),
      getChildren: vi.fn(async () => [
        row({ id: CHILD, code: 'R03', content_kind: 'post_tweet', parent_id: ROTEIRO }),
        row({ id: ID, code: 'R99', content_kind: 'carrossel', parent_id: ROTEIRO }),
      ]),
    });
    const body = (await call({ action: 'get', id: ROTEIRO }, deps)).body as any;
    const byKind = Object.fromEntries(body.derivatives.map((d: any) => [d.target_kind, d]));
    expect(byKind.post_tweet.delivered).toMatchObject({ id: CHILD });
    expect(byKind.post_tweet.request).toBeNull();
    expect(byKind.carrossel.delivered).toBeNull();
  });

  it('get de item que não é roteiro: derivatives vazio e não lê pedidos', async () => {
    const deps = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null })) });
    const body = (await call({ action: 'get', id: ID }, deps)).body as any;
    expect(body.derivatives).toEqual([]);
    expect(deps.getRequests).not.toHaveBeenCalled();
  });
});
