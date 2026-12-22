import { describe, expect, it, vi } from 'vitest';
import { BOT_REVIEWERS, TEAM_MEMBERS } from '../../../src/teamConfig.js';
import {
  DERIVATIVE_BOTS,
  DERIVATIVE_KINDS,
  coverSource,
  chosenCoverPath,
  currentProgress,
  type ProgressRow,
  timelineOf,
  toCard,
  excerpt,
  handleRoom,
  type ItemRow,
  LIST_LIMIT,
  mediaKind,
  parseBotWebhooks,
  parseRoomRequest,
  REVIEWERS,
  signWebhook,
  reviewErrorToResponse,
  RoomError,
  type RoomDeps,
  type RoomResponse,
  SIGNED_URL_TTL_SECONDS,
  sortedAttachments,
  summarizeFacets,
  WEBHOOK_TIMEOUT_MS,
  RECORDING_BOT,
  RECORDING_KIND,
  botWebhooksFromEnv,
  optionsAfterEdit,
} from './productionRoom.ts';
import { MAX_UPLOAD_BYTES, UPLOAD_URL_TTL_SECONDS } from './productionInbox.ts';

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
    getProgress: vi.fn(async () => []),
    news: vi.fn(async () => []),
    signUrls: vi.fn(async (paths: string[]) => Object.fromEntries(paths.map((p) => [p, `https://signed/${p}`]))),
    reviewItem: vi.fn(async () => row({ status: 'Aprovado' })),
    getRequests: vi.fn(async () => []),
    requestDerivative: vi.fn(async (input) => ({
      id: 'req-1', source_item_id: input.item_id, target_kind: input.target_kind, target_bot: 'Carrossel Twitter',
      comment: input.comment, requested_by: input.reviewer, created_at: '2026-12-04T10:00:00Z', created: true,
    })),
    getRequest: vi.fn(async () => null),
    webhooks: {},
    postWebhook: vi.fn(async () => ({ status: 200 })),
    sleep: vi.fn(async () => {}),
    warn: vi.fn(),
    editText: vi.fn(async () => row({ version: 3 })),
    createSignedUploadUrl: vi.fn(async (path: string) => ({ signedUrl: `https://upload/${path}?token=t`, token: 't' })),
    statObject: vi.fn(async () => ({ size: 30 * 1024 * 1024, mime: 'video/mp4' })),
    requestRecording: vi.fn(async (input) => ({
      id: 'req-9', source_item_id: input.item_id, target_kind: 'reels_editado', target_bot: 'Reels Editor',
      comment: input.comment, requested_by: input.reviewer, created_at: '2026-12-07T10:00:00Z', recording_path: input.recording_path, created: true,
    })),
    requestRecordingLink: vi.fn(async () => { throw new Error('requestRecordingLink não esperado'); }),
    recordedItemIds: vi.fn(async () => []),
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

  it('list aceita a fila de gravação e recusa outra fila', () => {
    expect(parseRoomRequest({ action: 'list', queue: 'gravacao', origin_bot: 'Showrunner' }))
      .toEqual({ action: 'list', filters: { queue: 'gravacao', origin_bot: 'Showrunner' } });
    rejects({ action: 'list', queue: 'outra' }, /queue deve ser um destes/);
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
    expect(mediaKind([{ kind: 'document' }, { kind: 'image' }])).toBe('document');
  });

  it('facetas: contagem por status e listas de bots, plataformas e tipos', () => {
    expect(summarizeFacets([
      { status: 'Aguardando Victor', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram' },
      { status: 'Aguardando Victor', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', platform: 'Instagram' },
      { status: 'Aprovado', content_kind: 'video_longo', origin_bot: 'Showrunner', platform: 'YouTube' },
    ])).toEqual({
      counts: { 'Aguardando Victor': 2, Aprovado: 1 },
      total: 3,
      to_record: 0,
      in_edit: 0,
      in_material: 0,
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
        // Reels com avatar: o Reels editado em revisão vai para a aba Edição, não para o status.
        row({ id: ID, content_kind: 'reels_avatar', attachments: [{ kind: 'video', provider: 'storage', path: 'items/a/v1/video.mp4', order: 0 }] }),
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

  it('list da Gravação: roteiro aprovado que ainda não teve o vídeo enviado (Lead Magnet não grava)', async () => {
    const GRAVADO = '55555555-5555-4555-8555-555555555555';
    const LM = '66666666-6666-4666-8666-666666666666';
    const roteiro = (id: string, over: Partial<ItemRow> = {}) => row({ id, content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado', ...over });
    const deps = fakeDeps({
      listItems: vi.fn(async () => [roteiro(ID), roteiro(GRAVADO), roteiro(LM, { origin_bot: 'Lead Magnet' })]),
      facetRows: vi.fn(async () => [
        { id: ID, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram' },
        { id: GRAVADO, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram' },
        { id: LM, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Lead Magnet', platform: 'LinkedIn' },
        { id: CHILD, status: 'Aprovado', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', platform: 'Instagram' },
        { id: PARENT, status: 'Aguardando Victor', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram' },
      ]),
      recordedItemIds: vi.fn(async () => [GRAVADO]),
    });
    const res = await call({ action: 'list', queue: 'gravacao', platform: 'Instagram' }, deps);
    expect(res.status).toBe(200);
    expect(deps.listItems).toHaveBeenCalledWith({ status: 'Aprovado', content_kind: 'roteiro', platform: 'Instagram' }, LIST_LIMIT);
    expect((res.body.items as Array<{ id: string }>).map((i) => i.id)).toEqual([ID]);
    expect(res.body.facets).toMatchObject({ counts: { Aprovado: 2, 'Aguardando Victor': 1 }, total: 5, to_record: 1, in_edit: 1 });
  });

  it('list: roteiro que já virou vídeo editado sai da lista e das contagens; o vídeo é a continuação', async () => {
    const VIDEO = '77777777-7777-4777-8777-777777777777';
    const ESPERA = '88888888-8888-4888-8888-888888888888';
    const GRAVADO = '99999999-9999-4999-8999-999999999999';
    const roteiro = (id: string, over: Partial<ItemRow> = {}) => row({ id, content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado', parent_id: null, ...over });
    const deps = fakeDeps({
      listItems: vi.fn(async () => [
        roteiro(PARENT), row({ id: VIDEO, parent_id: PARENT }), roteiro(ESPERA, { status: 'Aguardando Victor' }), roteiro(GRAVADO), roteiro(ID),
      ]),
      facetRows: vi.fn(async () => [
        { id: PARENT, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram', parent_id: null },
        { id: VIDEO, status: 'Aguardando Victor', content_kind: 'reels_editado', origin_bot: 'Reels Editor', platform: 'Instagram', parent_id: PARENT },
        { id: ESPERA, status: 'Aguardando Victor', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram', parent_id: null },
        { id: GRAVADO, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram', parent_id: null },
        { id: ID, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram', parent_id: null },
      ]),
      recordedItemIds: vi.fn(async () => [PARENT, GRAVADO]),
    });
    const res = await call({ action: 'list' }, deps);
    const items = res.body.items as Array<{ id: string; journey: string | null }>;
    expect(items.map((i) => [i.id, i.journey])).toEqual([
      [VIDEO, 'video'], [ESPERA, 'roteiro'], [GRAVADO, 'edicao'], [ID, 'gravacao'],
    ]);
    expect(res.body.facets).toMatchObject({ counts: { 'Aguardando Victor': 1 }, total: 4, to_record: 1, in_edit: 2 });
  });

  it('get: vídeo editado traz o texto do roteiro de onde veio e a etapa', async () => {
    const deps = fakeDeps({
      getItem: vi.fn(async (id: string) => (id === PARENT
        ? row({ id: PARENT, content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado', parent_id: null, script: 'Gancho: hackers de IA' })
        : row())),
    });
    const res = await call({ action: 'get', id: ID }, deps);
    expect(res.body.item).toMatchObject({ journey: 'video' });
    expect(res.body.parent).toMatchObject({ id: PARENT, script: 'Gancho: hackers de IA' });
  });

  describe('voltar para Gravação', () => {
    const VIDEO = '77777777-7777-4777-8777-777777777777';
    const rot = () => row({ id: PARENT, content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado', parent_id: null });
    const facets = (videoVersion: number) => [
      { id: PARENT, status: 'Aprovado', content_kind: 'roteiro', origin_bot: 'Showrunner', platform: 'Instagram', parent_id: null, version: 2 },
      { id: VIDEO, status: 'Aguardando Victor', content_kind: 'reels_editado', origin_bot: 'Reels Editor', platform: 'Instagram', parent_id: PARENT, version: videoVersion },
    ];
    const listed = async (videoVersion: number, requested: string[]) => {
      const deps = fakeDeps({
        listItems: vi.fn(async () => [rot(), row({ id: VIDEO, parent_id: PARENT, version: videoVersion })]),
        facetRows: vi.fn(async () => facets(videoVersion)),
        recordedItemIds: vi.fn(async () => requested),
        recordingResets: vi.fn(async () => [{ source_item_id: PARENT, video_version: 1, reset_at: '2026-12-09T10:00:00Z' }]),
      });
      const res = await call({ action: 'list' }, deps);
      return { items: (res.body.items as Array<{ id: string; journey: string }>).map((i) => [i.id, i.journey]), facets: res.body.facets };
    };

    it('depois de voltar, o roteiro aparece na Gravação e o vídeo antigo some', async () => {
      const { items, facets: f } = await listed(1, []);
      expect(items).toEqual([[PARENT, 'gravacao']]);
      expect(f).toMatchObject({ total: 1, to_record: 1 });
    });

    it('gravou de novo: o roteiro fica em Edição até o vídeo novo chegar', async () => {
      expect((await listed(1, [PARENT])).items).toEqual([[PARENT, 'edicao']]);
    });

    it('o Reels Editor entregou a versão nova: o vídeo volta a ser o card', async () => {
      expect((await listed(2, [PARENT])).items).toEqual([[VIDEO, 'video']]);
    });

    it('reset_recording: grava a volta e avisa o Reels Editor para parar a edição', async () => {
      const reset = { id: 'rs-1', source_item_id: PARENT, code: 'R08', title: 'R08 Strix', request_id: 'req-9', video_item_id: VIDEO, video_version: 1, reset_by: 'Victor', reset_at: '2026-12-09T10:00:00Z' };
      const deps = fakeDeps({
        resetRecording: vi.fn(async () => reset),
        webhooks: { 'Reels Editor': { url: 'https://hooks.test/reels', secret: 'whsec_' + btoa('segredo-do-reels-editor-123') } },
      });
      const res = await call({ action: 'reset_recording', item_id: PARENT, reviewer: 'Victor' }, deps);
      expect(res.status).toBe(200);
      expect(deps.resetRecording).toHaveBeenCalledWith({ item_id: PARENT, reviewer: 'Victor' });
      expect(res.body).toMatchObject({ ok: true, notified: true, reset: { code: 'R08' } });
      const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
      expect(body).toMatchObject({ type: 'gravacao_cancelada', event: 'gravacao_cancelada', request_id: 'req-9', code: 'R08', title: 'R08 Strix', reset_by: 'Victor' });
    });

    it('reset_recording: sem pedido aberto (só o vídeo) não avisa ninguém; erro do banco vira 409', async () => {
      const deps = fakeDeps({ resetRecording: vi.fn(async () => ({ source_item_id: PARENT, code: 'R08', request_id: null })) });
      const res = await call({ action: 'reset_recording', item_id: PARENT, reviewer: 'Victor' }, deps);
      expect(res.body).toMatchObject({ ok: true, notified: false });
      expect(deps.postWebhook).not.toHaveBeenCalled();
      const travado = fakeDeps({ resetRecording: vi.fn(async () => { throw { code: '55000', message: 'o vídeo deste roteiro já está agendado ou publicado' }; }) });
      const r2 = await call({ action: 'reset_recording', item_id: PARENT, reviewer: 'Victor' }, travado);
      expect(r2.status).toBe(409);
      expect(r2.body.error).toMatch(/agendado/);
      await expect(call({ action: 'reset_recording', item_id: PARENT, reviewer: 'Junior' }, deps)).resolves.toMatchObject({ status: 403 });
    });
  });

  describe('fase Material', () => {
    const PRONTO = '99999999-9999-4999-8999-999999999999';
    const COM = '77777777-7777-4777-8777-777777777777';
    const rows = [row({ id: PRONTO, status: 'Aprovado', parent_id: null }), row({ id: COM, code: 'R04', status: 'Aprovado', parent_id: null })];
    const deps = () => fakeDeps({
      listItems: vi.fn(async (f: Record<string, string>) => rows.filter((r) => Object.entries(f).every(([k, v]) => (r as any)[k] === v))),
      facetRows: vi.fn(async () => rows.map((r) => ({ id: r.id, status: r.status, content_kind: r.content_kind, origin_bot: r.origin_bot, platform: r.platform, parent_id: r.parent_id, version: r.version }))),
      materialItemIds: vi.fn(async () => [COM]),
      getItem: vi.fn(async (id: string) => rows.find((r) => r.id === id) ?? null),
      getMaterial: vi.fn(async (id: string) => (id === COM ? { notion_url: 'https://notion.so/r04', keyword: 'CURSOR', version: 2, delivered_at: '2026-12-09T15:00:00Z', delivered_by: 'Instagram Magnet' } : null)),
    });

    it('aba Material: vídeo aprovado com e sem material, e a contagem', async () => {
      const d = deps();
      const res = await call({ action: 'list', queue: 'material' }, d);
      expect((res.body.items as any[]).map((i) => [i.id, i.material_ready])).toEqual([[PRONTO, false], [COM, true]]);
      const facets = await call({ action: 'list', status: 'Aprovado' }, d);
      expect(facets.body.facets).toMatchObject({ in_material: 2 });
      expect((facets.body.facets as any).counts.Aprovado).toBeUndefined();
    });

    it('get: o vídeo traz o material (link do Notion e palavra-chave)', async () => {
      const res = await call({ action: 'get', id: COM }, deps());
      expect((res.body.item as any).material).toEqual({ notion_url: 'https://notion.so/r04', keyword: 'CURSOR', version: 2, delivered_at: '2026-12-09T15:00:00Z', delivered_by: 'Instagram Magnet' });
      expect(((await call({ action: 'get', id: PRONTO }, deps())).body.item as any).material).toBeNull();
    });
  });

  describe('acompanhar o material', () => {
    const URL_MAG = 'https://bots.example/rotinas/instagram-magnet';
    const URL_SOC = 'https://hooks.test/social';
    const hooks = {
      'Instagram Magnet': { url: URL_MAG, secret: 'segredo-do-instagram-magnet-01' },
      'Social Media': { url: URL_SOC, secret: 'whsec_' + btoa('segredo-do-social-media-123') },
    };
    const MAT = { notion_url: 'https://notion.so/r03', keyword: 'CURSOR', version: 1, delivered_at: '2026-12-09T15:00:00Z', delivered_by: 'Instagram Magnet' };
    const sent = (deps: any, url: string) => (deps.postWebhook as any).mock.calls.filter((c: any) => c[0] === url).map((c: any) => JSON.parse(c[1].body));

    it('aprovar de novo um vídeo que já tem material acorda o Social Media, não o Instagram Magnet', async () => {
      const add = vi.fn(async () => undefined);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, reviewItem: vi.fn(async () => row({ status: 'Aprovado', version: 2 })), getMaterial: vi.fn(async () => MAT) });
      const res = await call({ action: 'review', id: ID, version: 2, decision: 'approve', comment: null, reviewer: 'Victor' }, deps);
      expect(res.body).toMatchObject({ ok: true, notified: { 'Social Media': true } });
      expect((res.body as any).notified).not.toHaveProperty('Instagram Magnet');
      expect(sent(deps, URL_MAG)).toEqual([]);
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'aprovado_para_agendar', notion_url: 'https://notion.so/r03', keyword: 'CURSOR' });
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'agendar', actor: 'Victor', comment: null, notified: true, notify_error: null });
    });

    it('aviso que falha grava o motivo no histórico e devolve na resposta', async () => {
      const add = vi.fn(async () => undefined);
      const item = vi.fn(async () => row({ status: 'Aprovado' }));
      const recusou = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: item, getMaterial: vi.fn(async () => MAT),
        postWebhook: vi.fn(async () => ({ status: 409, detail: 'Rotina ocupada' })) });
      const r1 = await call({ action: 'request_schedule', id: ID, reviewer: 'Victor' }, recusou);
      expect(r1.body).toMatchObject({ ok: true, notified: false, notify_error: 'HTTP 409: Rotina ocupada' });
      expect(add).toHaveBeenLastCalledWith({ item_id: ID, kind: 'agendar', actor: 'Victor', comment: null, notified: false, notify_error: 'HTTP 409: Rotina ocupada' });

      const semRotina = fakeDeps({ webhooks: {}, addMaterialEvent: add, getItem: item });
      const r2 = await call({ action: 'request_material', id: ID, reviewer: 'Victor' }, semRotina);
      expect(r2.body).toMatchObject({ notified: false, notify_error: 'O hub não tem a rotina de webhook deste bot' });

      const caiu = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: item, postWebhook: vi.fn(async () => { throw new TypeError('fetch failed'); }) });
      const r3 = await call({ action: 'request_material', id: ID, reviewer: 'Victor' }, caiu);
      expect(r3.body).toMatchObject({ notified: false, notify_error: 'Falha de rede (TypeError)' });

      const ok = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: item });
      const r4 = await call({ action: 'request_material', id: ID, reviewer: 'Victor' }, ok);
      expect(r4.body).toEqual({ ok: true, notified: true });
      expect(add).toHaveBeenLastCalledWith({ item_id: ID, kind: 'pedido', actor: 'Victor', comment: null, notified: true, notify_error: null });
    });

    it('get: traz o histórico do material e o andamento só do Instagram Magnet', async () => {
      const events = [{ kind: 'pedido', actor: 'Victor', comment: null, notion_url: null, keyword: null, notified: true, created_at: '2026-12-09T14:00:00Z' }];
      const deps = fakeDeps({
        getItem: vi.fn(async () => row({ status: 'Aprovado' })),
        getMaterial: vi.fn(async () => null),
        getMaterialEvents: vi.fn(async () => events),
        getProgress: vi.fn(async () => [
          { item_id: ID, version: 1, bot: 'Instagram Magnet', status: 'em_producao', message: null, created_at: '2026-12-09T14:01:00Z' },
          { item_id: ID, version: 1, bot: 'Reels Editor', status: 'recebido', message: null, created_at: '2026-12-08T10:00:00Z' },
        ]),
      });
      const item = (await call({ action: 'get', id: ID }, deps)).body.item as any;
      expect(item.material_events).toEqual(events);
      expect(item.material_progress).toEqual([{ status: 'em_producao', message: null, created_at: '2026-12-09T14:01:00Z' }]);
    });

    it('pedir o material (no botão ou na aprovação) vai para o histórico, com se o bot respondeu', async () => {
      const add = vi.fn(async () => undefined);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => row({ status: 'Aprovado' })) });
      await call({ action: 'request_material', id: ID, reviewer: 'Felipe' }, deps);
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'pedido', actor: 'Felipe', comment: null, notified: true, notify_error: null });
      const add2 = vi.fn(async () => undefined);
      const aprovou = fakeDeps({ webhooks: {}, addMaterialEvent: add2, reviewItem: vi.fn(async () => row({ status: 'Aprovado' })) });
      await call({ action: 'review', id: ID, version: 1, decision: 'approve', comment: null, reviewer: 'Victor' }, aprovou);
      expect(add2).toHaveBeenCalledWith({ item_id: ID, kind: 'pedido', actor: 'Victor', comment: null, notified: false, notify_error: expect.any(String) });
    });

    it('adjust_material: manda o ajuste ao Instagram Magnet com o link atual e grava no histórico', async () => {
      const add = vi.fn(async () => undefined);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => row({ status: 'Aprovado' })), getMaterial: vi.fn(async () => MAT) });
      const res = await call({ action: 'adjust_material', id: ID, reviewer: 'Victor', comment: '  Troca o prompt por um mais curto ' }, deps);
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true } });
      expect(sent(deps, URL_MAG)[0]).toMatchObject({
        type: 'material_para_ajustar', event: 'material_para_ajustar', code: 'R03', reviewer: 'Victor',
        comment: 'Troca o prompt por um mais curto', notion_url: 'https://notion.so/r03', keyword: 'CURSOR',
      });
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'ajuste', actor: 'Victor', comment: 'Troca o prompt por um mais curto', notified: true, notify_error: null });
      expect((await call({ action: 'adjust_material', id: ID, reviewer: 'Victor', comment: '  ' }, deps)).status).toBe(400);
      const emRevisao = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row()) });
      expect((await call({ action: 'adjust_material', id: ID, reviewer: 'Victor', comment: 'x' }, emRevisao)).status).toBe(409);
    });

    it('request_schedule: acorda o Social Media com o material e grava no histórico', async () => {
      const add = vi.fn(async () => undefined);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => row({ status: 'Aprovado' })), getMaterial: vi.fn(async () => MAT) });
      const res = await call({ action: 'request_schedule', id: ID, reviewer: 'Felipe' }, deps);
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true } });
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'aprovado_para_agendar', item_id: ID, code: 'R03', content_kind: 'reels_editado', notion_url: 'https://notion.so/r03', keyword: 'CURSOR' });
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'agendar', actor: 'Felipe', comment: null, notified: true, notify_error: null });
      const semMaterial = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ status: 'Aprovado' })), getMaterial: vi.fn(async () => null) });
      expect(await call({ action: 'request_schedule', id: ID, reviewer: 'Felipe' }, semMaterial)).toMatchObject({ status: 409, body: { code: 'no_material' } });
      const agendado = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ status: 'Agendado' })), getMaterial: vi.fn(async () => MAT) });
      expect((await call({ action: 'request_schedule', id: ID, reviewer: 'Felipe' }, agendado)).status).toBe(409);
      expect(sent(semMaterial, URL_SOC)).toEqual([]);
    });

    it('set_publish_slot: grava o dia e a hora e, com a DM ligada, acorda o Social Media', async () => {
      const add = vi.fn(async () => undefined);
      const slot = vi.fn(async () => row({ status: 'Aprovado', publish_date: '2026-12-12', publish_time: '11:00' }));
      const ligada = fakeDeps({ webhooks: hooks, addMaterialEvent: add, setPublishSlot: slot, getMaterial: vi.fn(async () => MAT), getAutomation: vi.fn(async () => ({ status: 'ligado' })) });
      const res = await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '2026-12-12', publish_time: '11:00' }, ligada);
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true, publish_date: '2026-12-12', publish_time: '11:00' } });
      expect(slot).toHaveBeenCalledWith({ id: ID, reviewer: 'Felipe', publish_date: '2026-12-12', publish_time: '11:00' });
      expect(sent(ligada, URL_SOC)[0]).toMatchObject({ event: 'aprovado_para_agendar', item_id: ID, publish_date: '2026-12-12', publish_time: '11:00', notion_url: 'https://notion.so/r03' });
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'agendar', actor: 'Felipe', comment: '2026-12-12 11:00', notified: true, notify_error: null });
    });

    it('set_publish_slot: sem material só guarda o dia; com material acorda o Social Media mesmo sem DM', async () => {
      const add = vi.fn(async () => undefined);
      const slot = vi.fn(async () => row({ status: 'Aprovado', publish_date: '2026-12-12', publish_time: '09:30' }));
      const semMaterial = fakeDeps({ webhooks: hooks, addMaterialEvent: add, setPublishSlot: slot, getMaterial: vi.fn(async () => null) });
      const res = await call({ action: 'set_publish_slot', id: ID, reviewer: 'Victor', publish_date: '2026-12-12', publish_time: '09:30' }, semMaterial);
      expect(res).toMatchObject({ status: 200, body: { ok: true, publish_date: '2026-12-12', publish_time: '09:30' } });
      expect(res.body).not.toHaveProperty('notified');
      expect(sent(semMaterial, URL_SOC)).toEqual([]);
      expect(add).not.toHaveBeenCalled();
      const semDm = fakeDeps({ webhooks: hooks, addMaterialEvent: add, setPublishSlot: slot, getMaterial: vi.fn(async () => MAT), getAutomation: vi.fn(async () => null) });
      const r2 = await call({ action: 'set_publish_slot', id: ID, reviewer: 'Victor', publish_date: '2026-12-12', publish_time: '09:30' }, semDm);
      expect(r2.body).toMatchObject({ ok: true, notified: true });
      expect(sent(semDm, URL_SOC)[0]).toMatchObject({ event: 'aprovado_para_agendar', publish_date: '2026-12-12', publish_time: '09:30' });
    });

    it('set_publish_slot: recusa dia ou hora fora do formato e devolve o erro do banco', async () => {
      const deps = fakeDeps({ webhooks: hooks, setPublishSlot: vi.fn(async () => { throw Object.assign(new Error('o R03 está Agendado; o dia já foi marcado'), { code: '55000' }); }) });
      expect((await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '12/12/2026', publish_time: '11:00' }, deps)).status).toBe(400);
      expect((await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '2026-12-12', publish_time: '25:00' }, deps)).status).toBe(400);
      expect((await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '2026-12-12' }, deps)).status).toBe(400);
      expect(await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '2026-12-12', publish_time: '11:00' }, deps)).toMatchObject({ status: 409, body: { code: 'status_locked' } });
      expect((await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '2026-12-12', publish_time: '11:00' }, fakeDeps({ webhooks: hooks }))).status).toBe(501);
    });

    it('set_publish_slot em Reels já agendado: avisa o Social Media para reagendar no dia novo', async () => {
      const add = vi.fn(async () => undefined);
      const antes = row({ status: 'Agendado', scheduled_at: '2026-12-11T14:00:00+00:00' });
      const depois = row({ status: 'Aprovado', scheduled_at: null, publish_date: '2026-12-15', publish_time: '11:00' });
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => antes), setPublishSlot: vi.fn(async () => depois), getMaterial: vi.fn(async () => MAT) });
      const res = await call({ action: 'set_publish_slot', id: ID, reviewer: 'Felipe', publish_date: '2026-12-15', publish_time: '11:00' }, deps);
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true, publish_date: '2026-12-15' } });
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'aprovado_para_agendar', publish_date: '2026-12-15', publish_time: '11:00', reagendar: true, scheduled_before: '2026-12-11T14:00:00+00:00' });
    });

    it('cancel_publish_slot em Reels agendado: limpa o dia e manda o Social Media apagar no Zernio', async () => {
      const add = vi.fn(async () => undefined);
      const antes = row({ status: 'Agendado', scheduled_at: '2026-12-11T14:00:00+00:00', publish_date: '2026-12-11', publish_time: '11:00' });
      const depois = row({ status: 'Aprovado', scheduled_at: null, publish_date: null, publish_time: null });
      const clear = vi.fn(async () => depois);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => antes), clearPublishSlot: clear, getMaterial: vi.fn(async () => MAT) });
      const res = await call({ action: 'cancel_publish_slot', id: ID, reviewer: 'Felipe' }, deps);
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true, publish_date: null } });
      expect(clear).toHaveBeenCalledWith({ id: ID, reviewer: 'Felipe' });
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'cancelar_agendamento', code: 'R03', content_kind: 'reels_editado', scheduled_before: '2026-12-11T14:00:00+00:00' });
      expect(add).toHaveBeenCalledWith(expect.objectContaining({ kind: 'agendar', actor: 'Felipe', comment: 'cancelado' }));
    });

    it('cancel_publish_slot sem material: só limpa o dia, sem avisar ninguém', async () => {
      const deps = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ status: 'Aprovado', publish_date: '2026-12-12' })), clearPublishSlot: vi.fn(async () => row({ status: 'Aprovado', publish_date: null })), getMaterial: vi.fn(async () => null) });
      const res = await call({ action: 'cancel_publish_slot', id: ID, reviewer: 'Victor' }, deps);
      expect(res).toMatchObject({ status: 200, body: { ok: true, publish_date: null } });
      expect(sent(deps, URL_SOC)).toHaveLength(0);
    });

    it('toCard: o cartão traz quando vai ao ar (calendário do Agendado)', () => {
      const card = toCard(row({ status: 'Agendado', publish_date: '2026-12-11', publish_time: '11:00', scheduled_at: '2026-12-11T14:00:00+00:00' }), null, 0);
      expect(card).toMatchObject({ publish_date: '2026-12-11', publish_time: '11:00', scheduled_at: '2026-12-11T14:00:00+00:00' });
    });

    it('get: o vídeo traz o dia e a hora escolhidos no hub', async () => {
      const deps = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ status: 'Aprovado', publish_date: '2026-12-12', publish_time: '09:30' })), getMaterial: vi.fn(async () => MAT) });
      const res = await call({ action: 'get', id: ID }, deps);
      expect(res.body.item).toMatchObject({ publish_date: '2026-12-12', publish_time: '09:30' });
    });

    it('a DM aprovada leva o dia e a hora do hub para o Social Media agendar', async () => {
      const deps = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ status: 'Aprovado', publish_date: '2026-12-12', publish_time: '11:00' })),
        getAutomation: vi.fn(async () => ({ tool: 'gaio', workflow_id: 'w1', keyword: 'CURSOR', dm_text: 'Oi', button_label: 'Abrir material', button_url: 'https://notion.so/r03', comment_reply: null, scope: 'qualquer_post', status: 'rascunho' })) });
      await call({ action: 'approve_dm', id: ID, reviewer: 'Victor' }, deps);
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'dm_aprovada', publish_date: '2026-12-12', publish_time: '11:00' });
    });

    const AUTO = {
      tool: 'Gaio', workflow_id: 'wf-1', keyword: 'CURSOR', dm_text: 'Oi, {{first_name}}! Aqui está.', button_label: 'Abrir material',
      button_url: 'https://notion.so/r03', comment_reply: null, scope: 'qualquer_post', status: 'rascunho', reported_by: 'Social Media',
      updated_at: '2026-12-09T16:00:00Z',
    };

    it('get: traz a regra do Gaio que o Social Media montou', async () => {
      const deps = fakeDeps({ getItem: vi.fn(async () => row({ status: 'Aprovado' })), getMaterial: vi.fn(async () => MAT), getAutomation: vi.fn(async () => AUTO) });
      expect(((await call({ action: 'get', id: ID }, deps)).body.item as any).automation).toEqual(AUTO);
    });

    it('approve_dm e adjust_dm: acordam o Social Media com a regra e gravam no histórico', async () => {
      const add = vi.fn(async () => undefined);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => row({ status: 'Aprovado' })), getAutomation: vi.fn(async () => AUTO) });
      const ok = await call({ action: 'approve_dm', id: ID, reviewer: 'Victor' }, deps);
      expect(ok).toMatchObject({ status: 200, body: { ok: true, notified: true } });
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'dm_aprovada', code: 'R03', workflow_id: 'wf-1', keyword: 'CURSOR', dm_text: 'Oi, {{first_name}}! Aqui está.', approved_by: 'Victor' });
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'dm_aprovada', actor: 'Victor', comment: null, notified: true, notify_error: null });

      const fix = await call({ action: 'adjust_dm', id: ID, reviewer: 'Victor', comment: 'Chama a pessoa pelo nome' }, deps);
      expect(fix.status).toBe(200);
      expect(sent(deps, URL_SOC)[1]).toMatchObject({ event: 'dm_para_ajustar', comment: 'Chama a pessoa pelo nome', workflow_id: 'wf-1' });
      expect(add).toHaveBeenLastCalledWith({ item_id: ID, kind: 'dm_ajuste', actor: 'Victor', comment: 'Chama a pessoa pelo nome', notified: true, notify_error: null });

      expect((await call({ action: 'adjust_dm', id: ID, reviewer: 'Victor', comment: ' ' }, deps)).status).toBe(400);
      const semRegra = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ status: 'Aprovado' })), getAutomation: vi.fn(async () => null) });
      expect(await call({ action: 'approve_dm', id: ID, reviewer: 'Victor' }, semRegra)).toMatchObject({ status: 409, body: { code: 'no_automation' } });
    });

    it('approve_dm com o texto editado no hub: o Social Media recebe o texto exato e o histórico guarda', async () => {
      const add = vi.fn(async () => undefined);
      const deps = fakeDeps({ webhooks: hooks, addMaterialEvent: add, getItem: vi.fn(async () => row({ status: 'Aprovado' })), getAutomation: vi.fn(async () => AUTO) });
      const ok = await call({ action: 'approve_dm', id: ID, reviewer: 'Victor', dm_text: '  Oi, {{first_name}}! Tá aqui o que eu mostrei.  ', comment_reply: ' Te mandei no Direct! ' }, deps);
      expect(ok.status).toBe(200);
      expect(sent(deps, URL_SOC)[0]).toMatchObject({
        event: 'dm_aprovada', edited_by_victor: true, dm_text: 'Oi, {{first_name}}! Tá aqui o que eu mostrei.', comment_reply: 'Te mandei no Direct!', approved_by: 'Victor',
      });
      expect(add).toHaveBeenCalledWith({ item_id: ID, kind: 'dm_aprovada', actor: 'Victor', comment: 'Oi, {{first_name}}! Tá aqui o que eu mostrei.', notified: true, notify_error: null });
      // Resposta pública apagada vira null; texto vazio ou longo demais dá 400.
      await call({ action: 'approve_dm', id: ID, reviewer: 'Victor', dm_text: 'Oi!', comment_reply: '  ' }, deps);
      expect(sent(deps, URL_SOC)[1]).toMatchObject({ dm_text: 'Oi!', comment_reply: null, edited_by_victor: true });
      expect((await call({ action: 'approve_dm', id: ID, reviewer: 'Victor', dm_text: '   ' }, deps)).status).toBe(400);
      expect((await call({ action: 'approve_dm', id: ID, reviewer: 'Victor', dm_text: 'x'.repeat(1001) }, deps)).status).toBe(400);
      expect((await call({ action: 'approve_dm', id: ID, reviewer: 'Victor', dm_text: 'Oi', comment_reply: 'x'.repeat(501) }, deps)).status).toBe(400);
    });

    it('get: traz o andamento do Social Media separado', async () => {
      const deps = fakeDeps({
        getItem: vi.fn(async () => row({ status: 'Aprovado' })),
        getMaterial: vi.fn(async () => MAT),
        getMaterialEvents: vi.fn(async () => []),
        getProgress: vi.fn(async () => [{ item_id: ID, version: 1, bot: 'Social Media', status: 'bloqueado', message: 'Zernio fora', created_at: '2026-12-09T16:00:00Z' }]),
      });
      const item = (await call({ action: 'get', id: ID }, deps)).body.item as any;
      expect(item.schedule_progress).toEqual([{ status: 'bloqueado', message: 'Zernio fora', created_at: '2026-12-09T16:00:00Z' }]);
      expect(item.material_progress).toEqual([]);
    });

    it('edit_material: grava o link e a palavra-chave e avisa o Social Media com o material novo', async () => {
      const edit = vi.fn(async () => ({ ...MAT, notion_url: 'https://notion.so/manual', keyword: 'RETRO', delivered_by: 'Victor' }));
      const deps = fakeDeps({ webhooks: hooks, editMaterial: edit, getItem: vi.fn(async () => row({ status: 'Aprovado' })) });
      const res = await call({ action: 'edit_material', id: ID, reviewer: 'Victor', notion_url: 'https://notion.so/manual', keyword: 'retro' }, deps);
      expect(edit).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor', notion_url: 'https://notion.so/manual', keyword: 'retro' });
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true, material: { notion_url: 'https://notion.so/manual', keyword: 'RETRO' } } });
      expect(sent(deps, URL_SOC)[0]).toMatchObject({ event: 'aprovado_para_agendar', item_id: ID, code: 'R03', notion_url: 'https://notion.so/manual', keyword: 'RETRO' });
      const recusa = fakeDeps({ webhooks: hooks, editMaterial: vi.fn(async () => { throw { code: '22023', message: 'o link do Notion deve começar com https://' }; }) });
      const r = await call({ action: 'edit_material', id: ID, reviewer: 'Victor', notion_url: 'https://x.so', keyword: null }, recusa);
      expect(r.status).toBe(400);
      expect(sent(recusa, URL_SOC)).toEqual([]);
      expect((await call({ action: 'edit_material', id: ID, reviewer: 'Victor', notion_url: 'http://x.so' }, deps)).status).toBe(400);
    });
  });

  describe('voltar para Edição', () => {
    const social = { 'Social Media': { url: 'https://hooks.test/social', secret: 'whsec_' + btoa('segredo-do-social-media-123') } };

    it('reopen_edit: volta o vídeo aprovado para a revisão e avisa o Social Media para não agendar', async () => {
      const deps = fakeDeps({
        reopenEdit: vi.fn(async () => row({ id: ID, status: 'Aguardando Victor', code: 'R19', title: 'R19 Claude Wrapped', version: 1 })),
        webhooks: social,
      });
      const res = await call({ action: 'reopen_edit', id: ID, reviewer: 'Felipe' }, deps);
      expect(res.status).toBe(200);
      expect(deps.reopenEdit).toHaveBeenCalledWith({ id: ID, reviewer: 'Felipe' });
      expect(res.body).toMatchObject({ ok: true, notified: true, item: { id: ID, status: 'Aguardando Victor' } });
      const [url, init] = (deps.postWebhook as any).mock.calls[0];
      expect(url).toBe('https://hooks.test/social');
      expect(JSON.parse(init.body)).toMatchObject({
        type: 'voltou_para_edicao', event: 'voltou_para_edicao', item_id: ID, code: 'R19', title: 'R19 Claude Wrapped', version: 1, reopened_by: 'Felipe',
      });
    });

    it('reopen_edit: erro do banco vira 409 e só quem revisa pode voltar', async () => {
      const travado = fakeDeps({ reopenEdit: vi.fn(async () => { throw { code: '55000', message: 'só vídeo aprovado volta para a Edição (este está Agendado)' }; }) });
      const res = await call({ action: 'reopen_edit', id: ID, reviewer: 'Victor' }, travado);
      expect(res.status).toBe(409);
      expect(res.body.error).toMatch(/Agendado/);
      expect(travado.postWebhook).not.toHaveBeenCalled();
      await expect(call({ action: 'reopen_edit', id: ID, reviewer: 'Junior' }, travado)).resolves.toMatchObject({ status: 403 });
      await expect(call({ action: 'reopen_edit', id: 'x', reviewer: 'Victor' }, travado)).resolves.toMatchObject({ status: 400 });
    });
  });

  describe('aba Edição e ajustes de edição', () => {
    const GRAVADO = '55555555-5555-4555-8555-555555555555';
    const NOVO = '66666666-6666-4666-8666-666666666666';
    const AJUSTAR = '88888888-8888-4888-8888-888888888888';
    const PRONTO = '99999999-9999-4999-8999-999999999999';
    const roteiro = (id: string, over: Partial<ItemRow> = {}) => row({ id, content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado', parent_id: null, ...over });
    const fr = (r: ItemRow) => ({ id: r.id, status: r.status, content_kind: r.content_kind, origin_bot: r.origin_bot, platform: r.platform, parent_id: r.parent_id, version: r.version });
    const rows = [
      roteiro(GRAVADO), roteiro(NOVO),
      row({ id: ID, parent_id: null }), row({ id: AJUSTAR, status: 'Ajustar', parent_id: null }), row({ id: PRONTO, status: 'Aprovado', parent_id: null }),
      roteiro(PARENT, { status: 'Aguardando Victor' }),
    ];
    const listDeps = () => fakeDeps({
      listItems: vi.fn(async (f: Record<string, string>) => rows.filter((r) => Object.entries(f).every(([k, v]) => (r as any)[k] === v))),
      facetRows: vi.fn(async () => rows.map(fr)),
      recordedItemIds: vi.fn(async () => [GRAVADO]),
    });
    const ids = (res: RoomResponse) => (res.body.items as Array<{ id: string }>).map((i) => i.id);

    it('Edição junta o gravado esperando o Reels Editor e o vídeo em revisão ou ajuste; eles saem das abas de status', async () => {
      const deps = listDeps();
      const edicao = await call({ action: 'list', queue: 'edicao' }, deps);
      expect(ids(edicao)).toEqual([GRAVADO, ID, AJUSTAR]);
      expect(ids(await call({ action: 'list', status: 'Aguardando Victor' }, deps))).toEqual([PARENT]);
      // Vídeo aprovado vai para a aba Material (esperando o Instagram Magnet), não para Aprovado.
      expect(ids(await call({ action: 'list', status: 'Aprovado' }, deps))).toEqual([]);
      expect(ids(await call({ action: 'list', queue: 'material' }, deps))).toEqual([PRONTO]);
      expect(ids(await call({ action: 'list', queue: 'gravacao' }, deps))).toEqual([NOVO]);
      expect(ids(await call({ action: 'list' }, deps))).toHaveLength(6);
      expect(edicao.body.facets).toMatchObject({ counts: { 'Aguardando Victor': 1 }, total: 6, to_record: 1, in_edit: 3, in_material: 1 });
    });

    const noteDeps = (over: Partial<RoomDeps> = {}) => fakeDeps({
      getItem: vi.fn(async () => row({ id: ID, version: 2 })),
      addEditNote: vi.fn(async (n) => ({ id: 'n1', ...n, created_at: '2026-12-09T12:00:00Z' })),
      ...over,
    });

    it('add_edit_note grava o ajuste da versão que está sendo vista, com minuto e print', async () => {
      const deps = noteDeps();
      const path = `edit-notes/${ID}/11111111-2222-4333-8444-555555555555.png`;
      const res = await call({ action: 'add_edit_note', item_id: ID, version: 2, at_seconds: 4, comment: '  Corta o respiro  ', image_path: path, reviewer: 'Felipe' }, deps);
      expect(res.status).toBe(201);
      expect(deps.addEditNote).toHaveBeenCalledWith({ item_id: ID, version: 2, at_seconds: 4, comment: 'Corta o respiro', image_path: path, author: 'Felipe' });
    });

    it('add_edit_note recusa versão velha, vídeo que não espera revisão, item que não é vídeo editado e print de outro item', async () => {
      const ask = (deps: RoomDeps, over: Record<string, unknown> = {}) => call({ action: 'add_edit_note', item_id: ID, version: 2, comment: 'x', reviewer: 'Victor', ...over }, deps);
      expect((await ask(noteDeps(), { version: 1 })).body).toMatchObject({ code: 'version_conflict' });
      expect((await ask(noteDeps({ getItem: vi.fn(async () => row({ id: ID, version: 2, status: 'Ajustar' })) }))).body).toMatchObject({ code: 'status_locked' });
      expect((await ask(noteDeps({ getItem: vi.fn(async () => row({ id: ID, version: 2, content_kind: 'carrossel' })) }))).status).toBe(400);
      expect((await ask(noteDeps(), { image_path: `edit-notes/${PARENT}/a.png` })).status).toBe(400);
      expect((await ask(noteDeps(), { comment: '   ' })).status).toBe(400);
    });

    it('edit_note_upload dá o link para subir o print na pasta do vídeo', async () => {
      const deps = noteDeps();
      const res = await call({ action: 'edit_note_upload', item_id: ID, mime: 'image/png', size: 200_000, reviewer: 'Victor' }, deps);
      expect(res.status).toBe(200);
      expect(res.body.path).toMatch(new RegExp(`^edit-notes/${ID}/[0-9a-f-]{36}\\.png$`));
      expect((await call({ action: 'edit_note_upload', item_id: ID, mime: 'image/gif', size: 10, reviewer: 'Victor' }, deps)).status).toBe(400);
      expect((await call({ action: 'edit_note_upload', item_id: ID, mime: 'image/png', size: 9 * 1024 * 1024, reviewer: 'Victor' }, deps)).status).toBe(413);
    });

    it('delete_edit_note apaga só ajuste ainda não mandado', async () => {
      const deps = noteDeps({ deleteEditNote: vi.fn(async () => false) });
      expect((await call({ action: 'delete_edit_note', note_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', reviewer: 'Victor' }, deps)).status).toBe(404);
    });

    it('send_edit_notes manda tudo como pedido de ajuste e avisa o Showrunner com os prints', async () => {
      const saved = row({ id: ID, version: 2, status: 'Ajustar' });
      const deps = noteDeps({
        sendEditNotes: vi.fn(async () => ({ item: saved, comment: 'Ajustes da edição (v2):\n1. [0:04] Corta — Victor', review_id: 'rv-1' })),
        sentEditNotes: vi.fn(async () => [{ review_id: 'rv-1', at_seconds: 4, comment: 'Corta', author: 'Victor', image_path: `edit-notes/${ID}/a.png` }]),
        webhooks: { Showrunner: { url: 'https://hooks.test/show', secret: 'whsec_' + btoa('segredo-do-showrunner-12345') } },
      });
      const res = await call({ action: 'send_edit_notes', id: ID, version: 2, reviewer: 'Victor' }, deps);
      expect(res.status).toBe(200);
      expect(deps.sendEditNotes).toHaveBeenCalledWith({ id: ID, version: 2, reviewer: 'Victor' });
      const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
      expect(body).toMatchObject({ event: 'decisao_do_victor', decision: 'adjust', version: 2, comment: 'Ajustes da edição (v2):\n1. [0:04] Corta — Victor' });
      expect(body.notes).toEqual([{ at_seconds: 4, at: '0:04', comment: 'Corta', author: 'Victor', image_url: `https://signed/edit-notes/${ID}/a.png` }]);
    });

    it('get do vídeo editado traz os ajustes pendentes da versão, com o print assinado', async () => {
      const deps = noteDeps({
        getItem: vi.fn(async (id: string) => (id === ID ? row({ id: ID, version: 2 }) : null)),
        getEditNotes: vi.fn(async () => [{ id: 'n1', version: 2, at_seconds: 65, comment: 'Sobe a legenda', author: 'Felipe', image_path: `edit-notes/${ID}/b.png`, created_at: '2026-12-09T12:00:00Z' }]),
      });
      const res = await call({ action: 'get', id: ID }, deps);
      expect(deps.getEditNotes).toHaveBeenCalledWith(ID, 2);
      expect(res.body.edit_notes).toEqual([{ id: 'n1', version: 2, at_seconds: 65, at: '1:05', comment: 'Sobe a legenda', author: 'Felipe', created_at: '2026-12-09T12:00:00Z', image_url: `https://signed/edit-notes/${ID}/b.png` }]);
    });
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

  it('get: devolve as opções de post do bot (vazio quando não tem)', async () => {
    const com = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null, caption_options: ['Post A', 'Post B'] })) });
    expect(((await call({ action: 'get', id: ID }, com)).body as any).item.caption_options).toEqual(['Post A', 'Post B']);
    const sem = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null })) });
    expect(((await call({ action: 'get', id: ID }, sem)).body as any).item.caption_options).toEqual([]);
  });

  it('get: devolve meta e conversas abertas (fundo de funil), com padrão {} e null', async () => {
    const com = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null, meta: { angulo: 'objeção', pedido: 'DM' }, conversations_opened: 4 })) });
    const a = ((await call({ action: 'get', id: ID }, com)).body as any).item;
    expect(a).toMatchObject({ meta: { angulo: 'objeção', pedido: 'DM' }, conversations_opened: 4 });
    const sem = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null })) });
    const b = ((await call({ action: 'get', id: ID }, sem)).body as any).item;
    expect(b).toMatchObject({ meta: {}, conversations_opened: null });
  });

  it('set_result: grava conversas e link; valida o pedido e traduz o erro do banco', async () => {
    const setResult = vi.fn(async () => row({ conversations_opened: 3, published_url: 'https://www.linkedin.com/feed/update/x' }));
    const res = await call({ action: 'set_result', id: ID, reviewer: 'Victor', conversations_opened: 3, published_url: ' https://www.linkedin.com/feed/update/x ' }, fakeDeps({ setResult }));
    expect(res.status).toBe(200);
    expect(setResult).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor', conversations_opened: 3, published_url: 'https://www.linkedin.com/feed/update/x' });
    expect(res.body).toMatchObject({ ok: true, conversations_opened: 3 });
    for (const bad of [{ conversations_opened: -1 }, { conversations_opened: 1.5 }, { conversations_opened: '3' }, { published_url: 'http://x' }]) {
      expect((await call({ action: 'set_result', id: ID, reviewer: 'Victor', ...bad }, fakeDeps({ setResult }))).status).toBe(400);
    }
    expect((await call({ action: 'set_result', id: ID, reviewer: 'Bot', conversations_opened: 1 }, fakeDeps({ setResult }))).status).toBe(403);
    const travado = fakeDeps({ setResult: vi.fn(async () => { throw Object.assign(new Error('o F01 está Aguardando Victor'), { code: '55000' }); }) });
    expect((await call({ action: 'set_result', id: ID, reviewer: 'Felipe', conversations_opened: 1 }, travado)).status).toBe(409);
  });

  it('mark_published: o Victor postou fora do hub e marca como publicado com o link', async () => {
    const markPublished = vi.fn(async () => row({ status: 'Published', published_url: 'https://www.linkedin.com/feed/update/x' }));
    const res = await call({ action: 'mark_published', id: ID, reviewer: 'Victor', published_url: ' https://www.linkedin.com/feed/update/x ' }, fakeDeps({ markPublished }));
    expect(res.status).toBe(200);
    expect(markPublished).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor', published_url: 'https://www.linkedin.com/feed/update/x' });
    expect(res.body).toMatchObject({ ok: true, status: 'Published', published_url: 'https://www.linkedin.com/feed/update/x' });
    for (const bad of [{}, { published_url: '' }, { published_url: 'http://x' }, { published_url: 3 }]) {
      expect((await call({ action: 'mark_published', id: ID, reviewer: 'Victor', ...bad }, fakeDeps({ markPublished }))).status).toBe(400);
    }
    expect((await call({ action: 'mark_published', id: ID, reviewer: 'Bot', published_url: 'https://x.com/p' }, fakeDeps({ markPublished }))).status).toBe(403);
    const reprovado = fakeDeps({ markPublished: vi.fn(async () => { throw Object.assign(new Error('o T01 está Reprovado'), { code: '55000' }); }) });
    expect((await call({ action: 'mark_published', id: ID, reviewer: 'Victor', published_url: 'https://x.com/p' }, reprovado)).status).toBe(409);
  });

  it('unmark_published: desfaz o Já publiquei e devolve a etapa de volta', async () => {
    const unmarkPublished = vi.fn(async () => row({ status: 'Aguardando Victor', published_url: null }));
    const res = await call({ action: 'unmark_published', id: ID, reviewer: 'Victor' }, fakeDeps({ unmarkPublished }));
    expect(res.status).toBe(200);
    expect(unmarkPublished).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor' });
    expect(res.body).toMatchObject({ ok: true, status: 'Aguardando Victor' });
    expect((await call({ action: 'unmark_published', id: ID, reviewer: 'Bot' }, fakeDeps({ unmarkPublished }))).status).toBe(403);
    const peloBot = fakeDeps({ unmarkPublished: vi.fn(async () => { throw Object.assign(new Error('o T01 não foi marcado no hub'), { code: '55000' }); }) });
    expect((await call({ action: 'unmark_published', id: ID, reviewer: 'Victor' }, peloBot)).status).toBe(409);
  });

  it('get: diz se o post foi marcado à mão (para o Desfazer)', async () => {
    const deps = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null, status: 'Published', published_by_hand_from: 'Aguardando Victor' })) });
    expect(((await call({ action: 'get', id: ID }, deps)).body as any).item.published_by_hand).toBe(true);
    const bot = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null, status: 'Published' })) });
    expect(((await call({ action: 'get', id: ID }, bot)).body as any).item.published_by_hand).toBe(false);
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

  it('edit: chama a RPC com texto aparado; vazio vira null', async () => {
    const deps = fakeDeps();
    const res = await call({ action: 'edit', id: ID, version: 2, script: '  Meu texto  ', caption: '   ', editor: 'Victor' }, deps);
    expect(deps.editText).toHaveBeenCalledWith({ id: ID, version: 2, script: 'Meu texto', caption: null, editor: 'Victor' });
    expect(res).toMatchObject({ status: 200, body: { ok: true, item: { version: 3 } } });
  });

  it('edit: exige script e caption no corpo, editor do time e versão', async () => {
    const deps = fakeDeps();
    const base = { action: 'edit', id: ID, version: 2, script: 'a', caption: null, editor: 'Victor' };
    expect((await call({ ...base, caption: undefined }, deps)).status).toBe(400);
    expect((await call({ ...base, script: 7 }, deps)).status).toBe(400);
    expect((await call({ ...base, script: 'x'.repeat(12_001) }, deps)).status).toBe(400);
    expect((await call({ ...base, editor: 'Arthur' }, deps)).status).toBe(403);
    expect((await call({ ...base, version: 0 }, deps)).status).toBe(400);
    expect((await call({ ...base, decision: 'approve' }, deps)).status).toBe(400);
    expect(deps.editText).not.toHaveBeenCalled();
  });

  it('edit: conflito de versão e status travado chegam à tela com código', async () => {
    const withError = (code: string) => fakeDeps({ editText: vi.fn(async () => { throw { code, message: `erro ${code}` }; }) });
    const body = { action: 'edit', id: ID, version: 1, script: 'a', caption: 'b', editor: 'Felipe' };
    expect((await call(body, withError('PV409'))).body).toMatchObject({ code: 'version_conflict' });
    expect((await call(body, withError('55000'))).body).toMatchObject({ code: 'status_locked' });
  });

  it('reviewErrorToResponse com erro sem código é 500', () => {
    expect(reviewErrorToResponse(new Error('rede')).status).toBe(500);
    expect(reviewErrorToResponse(null).status).toBe(500);
  });
});

// ─── pedidos a partir do roteiro ────────────────────────────────────────────

describe('request_derivative: o Victor pede post tweet ou Reels com avatar', () => {
  const ROTEIRO = PARENT;
  const roteiro = (over: Partial<ItemRow> = {}) =>
    row({ id: ROTEIRO, code: 'R03', content_kind: 'roteiro', origin_bot: 'Showrunner', parent_id: null, status: 'Aprovado', version: 1, ...over });

  it('tipos e bots: post tweet com o Carrossel Twitter e Reels com avatar com o Reels Avatar; carrossel saiu', () => {
    expect(DERIVATIVE_KINDS).toEqual(['post_tweet', 'reels_avatar']);
    expect(DERIVATIVE_BOTS).toEqual({ post_tweet: 'Carrossel Twitter', reels_avatar: 'Reels Avatar' });
  });

  it('valida item_id, target_kind, comentário e campo extra', () => {
    rejects({ action: 'request_derivative', item_id: 'x', target_kind: 'post_tweet', reviewer: 'Victor' }, /item_id deve ser um uuid/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'video_longo', reviewer: 'Victor' }, /target_kind deve ser um destes: post_tweet, reels_avatar/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, reviewer: 'Victor' }, /target_kind/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'post_tweet', reviewer: 'Victor', comment: 'x'.repeat(5001) }, /5000/);
    rejects({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'post_tweet', reviewer: 'Victor', id: ROTEIRO }, /Campo não aceito em request_derivative: id/);
    expect(parseRoomRequest({ action: 'request_derivative', item_id: ROTEIRO.toUpperCase(), target_kind: 'post_tweet', reviewer: 'Felipe', comment: '  ' }))
      .toEqual({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'post_tweet', comment: null, reviewer: 'Felipe' });
  });

  it('pedir carrossel não dá mais (400, sem chegar na RPC), mesmo o banco ainda aceitando', async () => {
    const deps = fakeDeps();
    const res = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'carrossel', reviewer: 'Victor' }, deps);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/target_kind deve ser um destes: post_tweet, reels_avatar/);
    expect(deps.requestDerivative).not.toHaveBeenCalled();
  });

  it('só quem decide pode pedir (403, sem chegar na RPC)', async () => {
    for (const reviewer of ['Ana', undefined, 'victor']) {
      const deps = fakeDeps();
      const res = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'reels_avatar', reviewer }, deps);
      expect(res.status).toBe(403);
      expect(deps.requestDerivative).not.toHaveBeenCalled();
    }
  });

  it('pedido novo é 201; pedir de novo o mesmo tipo devolve o existente com 200 (sem erro)', async () => {
    const deps = fakeDeps();
    const novo = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'post_tweet', comment: ' Só a frase do gancho ', reviewer: 'Victor' }, deps);
    expect(deps.requestDerivative).toHaveBeenCalledWith({ item_id: ROTEIRO, target_kind: 'post_tweet', comment: 'Só a frase do gancho', reviewer: 'Victor' });
    expect(novo).toEqual({
      status: 201,
      body: { ok: true, created: true, notified: false, request: {
        id: 'req-1', target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: 'Só a frase do gancho', requested_by: 'Victor', created_at: '2026-12-04T10:00:00Z',
      } },
    });
    const existente = fakeDeps({ requestDerivative: vi.fn(async () => ({
      id: 'req-1', source_item_id: ROTEIRO, target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: 'Só a frase do gancho',
      requested_by: 'Victor', created_at: '2026-12-04T10:00:00Z', created: false,
    })) });
    const repetido = await call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: 'post_tweet', reviewer: 'Felipe' }, existente);
    expect(repetido.status).toBe(200);
    expect(repetido.body).toMatchObject({ ok: true, created: false, notified: false, request: { id: 'req-1', requested_by: 'Victor' } });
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
    const tweet = row({ id: CHILD, code: 'R03', content_kind: 'post_tweet', origin_bot: 'Carrossel Twitter', parent_id: ROTEIRO, status: 'Aguardando Victor', version: 1 });
    const reels = row({ id: ID, code: 'R03', content_kind: 'reels_editado', parent_id: ROTEIRO });
    const deps = fakeDeps({
      getItem: vi.fn(async () => roteiro()),
      getChildren: vi.fn(async () => [reels, tweet]),
      getRequests: vi.fn(async () => [
        { id: 'q1', source_item_id: ROTEIRO, target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: null, requested_by: 'Victor', created_at: '2026-12-03T10:00:00Z' },
        { id: 'q2', source_item_id: ROTEIRO, target_kind: 'reels_avatar', target_bot: 'Reels Avatar', comment: 'Mais leve', requested_by: 'Felipe', created_at: '2026-12-04T09:00:00Z' },
      ]),
    });
    const body = (await call({ action: 'get', id: ROTEIRO }, deps)).body as any;
    expect(deps.getRequests).toHaveBeenCalledWith(ROTEIRO);
    expect(body.derivatives).toEqual([
      {
        target_kind: 'post_tweet', target_bot: 'Carrossel Twitter',
        request: { id: 'q1', target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: null, requested_by: 'Victor', created_at: '2026-12-03T10:00:00Z' },
        delivered: expect.objectContaining({ id: CHILD, code: 'R03', content_kind: 'post_tweet', status: 'Aguardando Victor' }),
      },
      {
        target_kind: 'reels_avatar', target_bot: 'Reels Avatar',
        request: expect.objectContaining({ id: 'q2', comment: 'Mais leve', requested_by: 'Felipe' }),
        delivered: null,
      },
      { target_kind: 'reels_editado', target_bot: 'Reels Editor', request: null, delivered: expect.objectContaining({ id: ID }), recording: null },
    ]);
  });

  it('entrega sem pedido também aparece (o bot pode ter feito por conta própria); filho de outro code não conta; carrossel antigo não vira linha', async () => {
    const deps = fakeDeps({
      getItem: vi.fn(async () => roteiro()),
      getChildren: vi.fn(async () => [
        row({ id: CHILD, code: 'R03', content_kind: 'post_tweet', parent_id: ROTEIRO }),
        row({ id: ID, code: 'R99', content_kind: 'reels_avatar', parent_id: ROTEIRO }),
        row({ id: ID, code: 'R03', content_kind: 'carrossel', parent_id: ROTEIRO }),
      ]),
    });
    const body = (await call({ action: 'get', id: ROTEIRO }, deps)).body as any;
    expect(body.derivatives.map((d: any) => d.target_kind)).toEqual(['post_tweet', 'reels_avatar', 'reels_editado']);
    const byKind = Object.fromEntries(body.derivatives.map((d: any) => [d.target_kind, d]));
    expect(byKind.post_tweet.delivered).toMatchObject({ id: CHILD });
    expect(byKind.post_tweet.request).toBeNull();
    expect(byKind.reels_avatar.delivered).toBeNull();
  });

  it('get de item que não é roteiro: derivatives vazio e não lê pedidos', async () => {
    const deps = fakeDeps({ getItem: vi.fn(async () => row({ parent_id: null })) });
    const body = (await call({ action: 'get', id: ID }, deps)).body as any;
    expect(body.derivatives).toEqual([]);
    expect(deps.getRequests).not.toHaveBeenCalled();
  });
});

// ─── aviso ao bot pela rotina de webhook ────────────────────────────────────

describe('aviso ao bot (rotina de webhook)', () => {
  const ROTEIRO = PARENT;
  const REQ = 'c2b7e7a4-1f0e-4c3a-9d2b-5e6f7a8b9c0d';
  const KEY_TWEET = 'whsec_c2VncmVkby1kZS1hc3NpbmF0dXJhLWNhcnJvc3NlbA==';
  const KEY_AVATAR = 'segredo-de-assinatura-avatar-0002';
  const URL_TWEET = 'https://bots.example/rotinas/carrossel-twitter';
  const URL_AVATAR = 'https://bots.example/rotinas/reels-avatar';
  const WEBHOOKS = {
    'Carrossel Twitter': { url: URL_TWEET, secret: KEY_TWEET },
    'Reels Avatar': { url: URL_AVATAR, secret: KEY_AVATAR },
  };
  // Confere que o POST foi assinado com o segredo do bot sobre exatamente o corpo enviado, sem mandar o segredo.
  const assinado = async (init: any, secret: string) => {
    expect(Object.keys(init.headers).sort()).toEqual(['Content-Type', 'webhook-id', 'webhook-signature', 'webhook-timestamp']);
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers['webhook-id']).toMatch(/^msg_[0-9a-f-]{36}$/);
    expect(init.headers['webhook-timestamp']).toMatch(/^\d{10}$/);
    const esperado = await signWebhook(init.body, secret, Number(init.headers['webhook-timestamp']) * 1000, init.headers['webhook-id']);
    expect(init.headers['webhook-signature']).toBe(esperado['webhook-signature']);
    semSegredo(JSON.stringify(init.headers));
  };
  const roteiro = () => row({ id: ROTEIRO, code: 'R10', content_kind: 'roteiro', origin_bot: 'Showrunner', parent_id: null, status: 'Aprovado', version: 1, title: 'R10 - Claude Code em 60s' });
  const pedido = (over = {}) => ({
    id: REQ, source_item_id: ROTEIRO, target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: 'Só o gancho',
    requested_by: 'Victor', created_at: '2026-12-04T10:00:00Z', ...over,
  });
  const novoPedido = (input: any) => ({
    ...pedido({ target_kind: input.target_kind, target_bot: DERIVATIVE_BOTS[input.target_kind as 'post_tweet'], comment: input.comment, requested_by: input.reviewer }),
    created: true,
  });
  const withHooks = (over: Partial<RoomDeps> = {}) => fakeDeps({
    webhooks: WEBHOOKS, getItem: vi.fn(async () => roteiro()), requestDerivative: vi.fn(async (input) => novoPedido(input)), ...over,
  });
  const pedir = (deps: RoomDeps, kind = 'post_tweet') =>
    call({ action: 'request_derivative', item_id: ROTEIRO, target_kind: kind, comment: 'Só o gancho', reviewer: 'Victor' }, deps);
  const logged = (deps: RoomDeps) => (deps.warn as any).mock.calls.map((c: unknown[]) => String(c[0])).join('\n');
  const semSegredo = (text: string) => {
    for (const secret of [KEY_TWEET, KEY_AVATAR, URL_TWEET, URL_AVATAR]) expect(text).not.toContain(secret);
  };

  describe('signWebhook (esquema Standard Webhooks; confirmar com a tela da rotina do OpenBot)', () => {
    it('vetor fixo do Standard Webhooks: segredo whsec_ em base64', async () => {
      expect(await signWebhook('{"test": 2432232314}', 'whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw', 1614265330_000, 'msg_p5jXN8AQM9LWM0D4loKWxJek')).toEqual({
        'webhook-id': 'msg_p5jXN8AQM9LWM0D4loKWxJek',
        'webhook-timestamp': '1614265330',
        'webhook-signature': 'v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=',
      });
    });

    it('segredo sem prefixo vira a chave em UTF-8; o timestamp vai em segundos (arredonda para baixo)', async () => {
      expect(await signWebhook('{"a":1}', 'segredo-sem-prefixo', 1765000000_999, 'id-1')).toEqual({
        'webhook-id': 'id-1',
        'webhook-timestamp': '1765000000',
        'webhook-signature': 'v1,gkddCNWjhXYHwxoakQdm2Ywjmw0e4Ah0w57tkMsdJYM=',
      });
    });

    it('qualquer byte a mais no corpo muda a assinatura', async () => {
      const a = await signWebhook('{"a":1}', 'segredo-sem-prefixo', 1765000000_000, 'id-1');
      const b = await signWebhook('{"a": 1}', 'segredo-sem-prefixo', 1765000000_000, 'id-1');
      expect(a['webhook-signature']).not.toBe(b['webhook-signature']);
    });
  });

  describe('parseBotWebhooks (segredo BOT_WEBHOOKS)', () => {
    it('lê url e secret por bot; ausente ou vazio = nenhum bot, sem aviso', () => {
      const warn = vi.fn();
      expect(parseBotWebhooks(JSON.stringify(WEBHOOKS), warn)).toEqual(WEBHOOKS);
      expect(parseBotWebhooks(undefined, warn)).toEqual({});
      expect(parseBotWebhooks('  ', warn)).toEqual({});
      expect(warn).not.toHaveBeenCalled();
    });

    it('JSON inválido ou não-objeto: nenhum bot, com aviso (nunca lança)', () => {
      const warn = vi.fn();
      expect(parseBotWebhooks(`{"Carrossel Twitter": {"url": "${URL_TWEET}", "secret": "${KEY_TWEET}"`, warn)).toEqual({});
      expect(parseBotWebhooks('[1, 2]', warn)).toEqual({});
      expect(warn).toHaveBeenCalledTimes(2);
      semSegredo(warn.mock.calls.join('\n'));
    });

    it('entrada sem url https ou sem secret válido: só esse bot fica de fora, e o log não mostra o segredo', () => {
      const warn = vi.fn();
      const hooks = parseBotWebhooks(JSON.stringify({
        'Carrossel Twitter': { url: URL_TWEET, secret: KEY_TWEET },
        'Reels Avatar': { url: 'http://inseguro.example/x', secret: KEY_AVATAR },
        Showrunner: { url: URL_AVATAR, secret: '  ' },
        'Reels Editor': { url: URL_AVATAR, secret: 'whsec_%%nao-e-base64%%' },
        Antigo: { url: URL_AVATAR, key: KEY_AVATAR },
        Outro: 'texto',
      }), warn);
      expect(hooks).toEqual({ 'Carrossel Twitter': { url: URL_TWEET, secret: KEY_TWEET } });
      expect(warn).toHaveBeenCalledTimes(5);
      expect(warn.mock.calls.join('\n')).toMatch(/"Reels Avatar"/);
      semSegredo(warn.mock.calls.join('\n'));
    });
  });

  describe('request_derivative avisa o bot do pedido novo', () => {
    it('POST assinado na rotina do bot certo, com corpo exato; responde notified true sem vazar segredo nem URL', async () => {
      const deps = withHooks();
      const res = await pedir(deps);
      expect(res.status).toBe(201);
      expect(res.body.notified).toBe(true);
      expect(deps.getItem).toHaveBeenCalledWith(ROTEIRO);
      expect(deps.postWebhook).toHaveBeenCalledTimes(1);
      const [url, init] = (deps.postWebhook as any).mock.calls[0];
      expect(url).toBe(URL_TWEET);
      expect(init.method).toBe('POST');
      await assinado(init, KEY_TWEET);
      expect(init.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.parse(init.body)).toEqual({
        type: 'pedido_do_roteiro', timestamp: expect.any(String), event: 'pedido_do_roteiro', request_id: REQ, code: 'R10', target_kind: 'post_tweet', title: 'R10 - Claude Code em 60s',
        comment: 'Só o gancho', requested_by: 'Victor',
      });
      semSegredo(JSON.stringify(res));
      expect(deps.warn).not.toHaveBeenCalled();
    });

    it('Reels com avatar vai para a rotina do Reels Avatar, assinado com o segredo dele', async () => {
      const deps = withHooks();
      await pedir(deps, 'reels_avatar');
      const [url, init] = (deps.postWebhook as any).mock.calls[0];
      expect(url).toBe(URL_AVATAR);
      await assinado(init, KEY_AVATAR);
      expect(JSON.parse(init.body)).toMatchObject({ target_kind: 'reels_avatar' });
    });

    it('sem rotina configurada: o pedido continua 201, notified false e um aviso no log', async () => {
      const deps = withHooks({ webhooks: {} });
      const res = await pedir(deps);
      expect(res).toMatchObject({ status: 201, body: { ok: true, created: true, notified: false } });
      expect(deps.postWebhook).not.toHaveBeenCalled();
      expect(logged(deps)).toMatch(/sem rotina de webhook para "Carrossel Twitter"/);
    });

    it('rotina responde erro (não-2xx): notified false, log com o status e sem segredo', async () => {
      const deps = withHooks({ postWebhook: vi.fn(async () => ({ status: 500 })) });
      const res = await pedir(deps);
      expect(res).toMatchObject({ status: 201, body: { notified: false } });
      expect(logged(deps)).toMatch(/HTTP 500/);
      semSegredo(logged(deps));
    });

    // R10 (14/12/2026): a rotina do Reels Editor respondeu 503 e o Victor viu
    // "Não consegui avisar o bot agora". Erro passageiro do OpenBot: tenta de novo.
    it('rotina fora do ar por um instante (503): tenta de novo e avisa', async () => {
      const postWebhook = vi.fn().mockResolvedValueOnce({ status: 503 }).mockResolvedValueOnce({ status: 200 });
      const deps = withHooks({ postWebhook });
      const res = await pedir(deps);
      expect(res).toMatchObject({ status: 201, body: { notified: true } });
      expect(postWebhook).toHaveBeenCalledTimes(2);
      expect(deps.sleep).toHaveBeenCalledWith(3000);
    });

    it('503 nas 3 tentativas: notified false, e o log diz quantas foram', async () => {
      const postWebhook = vi.fn(async () => ({ status: 503 }));
      const deps = withHooks({ postWebhook });
      const res = await pedir(deps);
      expect(res).toMatchObject({ status: 201, body: { notified: false } });
      expect(postWebhook).toHaveBeenCalledTimes(3);
      expect((deps.sleep as any).mock.calls.map((c: number[]) => c[0])).toEqual([3000, 8000]);
      expect(logged(deps)).toMatch(/HTTP 503.*3 tentativas/);
    });

    it('429 e rede fora também tentam de novo', async () => {
      for (const first of [async () => ({ status: 429 }), async () => { throw new TypeError('rede'); }]) {
        const postWebhook = vi.fn().mockImplementationOnce(first).mockResolvedValueOnce({ status: 200 });
        const res = await pedir(withHooks({ postWebhook }));
        expect(res.body).toMatchObject({ notified: true });
        expect(postWebhook).toHaveBeenCalledTimes(2);
      }
    });

    it('recusa de verdade (401, 400) não tenta de novo', async () => {
      for (const status of [400, 401, 404]) {
        const postWebhook = vi.fn(async () => ({ status }));
        await pedir(withHooks({ postWebhook }));
        expect(postWebhook).toHaveBeenCalledTimes(1);
      }
    });

    it('rede fora: notified false; o log não repete a mensagem do fetch (ela traz a URL)', async () => {
      const deps = withHooks({ postWebhook: vi.fn(async () => { throw new TypeError(`error sending request for url (${URL_TWEET}) secret=${KEY_TWEET}`); }) });
      const res = await pedir(deps);
      expect(res).toMatchObject({ status: 201, body: { notified: false } });
      expect(logged(deps)).toMatch(/falhou \(TypeError\)/);
      semSegredo(logged(deps));
    });

    it('rotina que não responde em 20 s: aborta, notified false e o pedido continua gravado', async () => {
      // Só o relógio do setTimeout é falso: a assinatura (crypto.subtle) roda de verdade.
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      try {
        let signal: AbortSignal | undefined;
        const deps = withHooks({ postWebhook: vi.fn((_url, init) => { signal = init.signal; return new Promise<{ status: number }>(() => {}); }) });
        expect(WEBHOOK_TIMEOUT_MS).toBe(20000);
        const pending = pedir(deps);
        while (!signal) await new Promise((r) => setImmediate(r)); // espera o POST sair
        await vi.advanceTimersByTimeAsync(WEBHOOK_TIMEOUT_MS - 1);
        expect(signal?.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        const res = await pending;
        expect(signal?.aborted).toBe(true);
        expect(res).toMatchObject({ status: 201, body: { created: true, notified: false } });
        expect(logged(deps)).toMatch(/passou de 20 s/);
      } finally {
        vi.useRealTimers();
      }
    });

    it('pedido repetido (created false): não avisa de novo', async () => {
      const deps = withHooks({ requestDerivative: vi.fn(async (input) => ({ ...novoPedido(input), created: false })) });
      const res = await pedir(deps);
      expect(res).toMatchObject({ status: 200, body: { created: false, notified: false } });
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });
  });

  describe('decisão do Victor acorda os bots na hora', () => {
    const KEY_SHOW = 'segredo-de-assinatura-showrunner-03';
    const KEY_SOCIAL = 'segredo-de-assinatura-social-media-04';
    const URL_SHOW = 'https://bots.example/rotinas/showrunner';
    const URL_SOCIAL = 'https://bots.example/rotinas/social-media';
    const HOOKS = { ...WEBHOOKS, Showrunner: { url: URL_SHOW, secret: KEY_SHOW }, 'Social Media': { url: URL_SOCIAL, secret: KEY_SOCIAL } };
    const decidir = (deps: RoomDeps, over: Record<string, unknown> = {}) =>
      call({ action: 'review', id: ID, version: 2, decision: 'adjust', comment: 'Gancho mais curto', reviewer: 'Victor', ...over }, deps);
    const posts = (deps: RoomDeps) => (deps.postWebhook as any).mock.calls.map(([url, init]: [string, any]) => ({ url, init, body: JSON.parse(init.body) }));
    const semSegredos = (text: string) => {
      semSegredo(text);
      for (const s of [KEY_SHOW, KEY_SOCIAL, URL_SHOW, URL_SOCIAL]) expect(text).not.toContain(s);
    };

    it('ajuste: acorda o Showrunner (ele refaz ou repassa ao bot dono) com a decisão e o comentário', async () => {
      const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => row({ status: 'Ajustar' })) });
      const res = await decidir(deps);
      expect(res).toMatchObject({ status: 200, body: { ok: true, item: { status: 'Ajustar' }, notified: { Showrunner: true } } });
      const [post] = posts(deps);
      expect(posts(deps)).toHaveLength(1);
      expect(post.url).toBe(URL_SHOW);
      await assinado(post.init, KEY_SHOW);
      expect(post.body).toEqual({
        type: 'decisao_do_victor', timestamp: expect.any(String), event: 'decisao_do_victor', item_id: ID, code: 'R03',
        content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03 reels', version: 2,
        decision: 'adjust', comment: 'Gancho mais curto', reviewer: 'Victor',
      });
      semSegredos(JSON.stringify(res));
    });

    it('aprovar carrossel ou post tweet: acorda só o Showrunner; o Victor agenda pelo hub, não o Social Media', async () => {
      for (const kind of ['carrossel', 'post_tweet']) {
        const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => row({ content_kind: kind, status: 'Aprovado' })) });
        const res = await decidir(deps, { decision: 'approve', comment: null });
        expect(res.body.notified).toEqual({ Showrunner: true });
        expect(posts(deps).some((p: any) => p.url === URL_SOCIAL)).toBe(false);
      }
    });

    it('aprovar Reels com avatar: acorda o Showrunner e o Social Media, que vai agendar', async () => {
      const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => row({ content_kind: 'reels_avatar', status: 'Aprovado', cover_path: 'items/x/capa2.png' } as Partial<ItemRow>)) });
      const res = await decidir(deps, { decision: 'approve', comment: null, cover_path: 'items/x/capa2.png' });
      expect(res.body.notified).toEqual({ Showrunner: true, 'Social Media': true });
      const social = posts(deps).find((p: any) => p.url === URL_SOCIAL);
      await assinado(social.init, KEY_SOCIAL);
      expect(social.body).toEqual({
        type: 'aprovado_para_agendar', timestamp: expect.any(String), event: 'aprovado_para_agendar', item_id: ID, code: 'R03',
        content_kind: 'reels_avatar', title: 'R03 reels', version: 2, publish_date: '2026-12-10', cover_path: 'items/x/capa2.png',
      });
      expect(posts(deps).find((p: any) => p.url === URL_SHOW).body).toMatchObject({ decision: 'approve', comment: null });
    });

    it('aprovar o Repositórios da Semana: acorda só o Showrunner; quem posta é o bot dele, não o Social Media', async () => {
      const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => row({ content_kind: 'video_longo', origin_bot: 'Repositórios da Semana', platform: 'YouTube', status: 'Aprovado' })) });
      const res = await decidir(deps, { decision: 'approve', comment: null });
      expect(res.body.notified).toEqual({ Showrunner: true });
      expect(posts(deps).some((p: any) => p.url === URL_SOCIAL)).toBe(false);
    });

    it('aprovar o vídeo editado: acorda o Instagram Magnet com o roteiro e os links, não o Social Media', async () => {
      const URL_MAG = 'https://bots.example/rotinas/instagram-magnet';
      const deps = fakeDeps({
        webhooks: { ...HOOKS, 'Instagram Magnet': { url: URL_MAG, secret: 'segredo-do-instagram-magnet-01' } },
        reviewItem: vi.fn(async () => row({ status: 'Aprovado', caption: 'Comenta CURSOR', source_links: [{ url: 'https://github.com/a/b', label: 'Repo' }] })),
        getItem: vi.fn(async (id: string) => (id === PARENT
          ? row({ id: PARENT, content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado', parent_id: null, script: 'GANCHO... Comenta CURSOR',
            source_links: [{ url: 'https://instagram.com/p/ref', label: 'Referência' }, { url: 'https://github.com/a/b', label: 'Repo' }] })
          : null)),
      });
      const res = await decidir(deps, { decision: 'approve', comment: null });
      expect(res.body.notified).toEqual({ Showrunner: true, 'Instagram Magnet': true });
      expect(posts(deps).map((p: any) => p.url)).not.toContain(URL_SOCIAL);
      expect(posts(deps).find((p: any) => p.url === URL_MAG).body).toEqual({
        type: 'material_para_criar', timestamp: expect.any(String), event: 'material_para_criar', item_id: ID, code: 'R03', title: 'R03 reels',
        roteiro: 'GANCHO... Comenta CURSOR', legenda: 'Comenta CURSOR', reviewer: 'Victor',
        links: [{ url: 'https://instagram.com/p/ref', label: 'Referência' }, { url: 'https://github.com/a/b', label: 'Repo' }],
      });
    });

    it('request_material: acorda o Instagram Magnet de novo; só vídeo editado aprovado', async () => {
      const URL_MAG = 'https://bots.example/rotinas/instagram-magnet';
      const hooks = { 'Instagram Magnet': { url: URL_MAG, secret: 'segredo-do-instagram-magnet-01' } };
      const ok = fakeDeps({ webhooks: hooks, getItem: vi.fn(async (id: string) => (id === ID ? row({ status: 'Aprovado' }) : null)) });
      const res = await call({ action: 'request_material', id: ID, reviewer: 'Felipe' }, ok);
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: true } });
      expect(JSON.parse((ok.postWebhook as any).mock.calls[0][1].body)).toMatchObject({ event: 'material_para_criar', code: 'R03', reviewer: 'Felipe' });
      const emRevisao = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row()) });
      expect((await call({ action: 'request_material', id: ID, reviewer: 'Victor' }, emRevisao)).status).toBe(409);
      const roteiro = fakeDeps({ webhooks: hooks, getItem: vi.fn(async () => row({ content_kind: 'roteiro', status: 'Aprovado' })) });
      expect((await call({ action: 'request_material', id: ID, reviewer: 'Victor' }, roteiro)).status).toBe(400);
      expect((await call({ action: 'request_material', id: ID, reviewer: 'Junior' }, ok)).status).toBe(403);
    });

    it('aprovar um roteiro: só o Showrunner (roteiro não vai para o Instagram)', async () => {
      const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => row({ content_kind: 'roteiro', origin_bot: 'Showrunner', status: 'Aprovado' })) });
      const res = await decidir(deps, { decision: 'approve', comment: null });
      expect(res.body.notified).toEqual({ Showrunner: true });
      expect(posts(deps).map((p: any) => p.url)).toEqual([URL_SHOW]);
    });

    it('rotina fora do ar ou sem rotina: a decisão fica gravada (200) e notified diz quem não foi avisado', async () => {
      const semRotina = fakeDeps({ webhooks: {} });
      const res = await decidir(semRotina, { decision: 'approve', comment: null });
      expect(res).toMatchObject({ status: 200, body: { ok: true, notified: { Showrunner: false, 'Instagram Magnet': false } } });
      expect(logged(semRotina)).toMatch(/sem rotina de webhook para "Showrunner"/);

      const fora = fakeDeps({ webhooks: HOOKS, postWebhook: vi.fn(async () => { throw new TypeError(`falhou ${URL_SHOW} ${KEY_SHOW}`); }) });
      const res2 = await decidir(fora);
      expect(res2).toMatchObject({ status: 200, body: { ok: true, notified: { Showrunner: false } } });
      semSegredos(logged(fora));
    });

    it('decisão que o banco recusa não acorda ninguém', async () => {
      const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => { throw { code: 'PV409', message: 'versão desatualizada' }; }) });
      expect((await decidir(deps)).status).toBe(409);
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });
  });

  describe('notify_request: avisar o bot de novo', () => {
    const avisar = (deps: RoomDeps, over: Record<string, unknown> = {}) =>
      call({ action: 'notify_request', request_id: REQ, reviewer: 'Victor', ...over }, deps);

    it('valida request_id, campo extra e quem pode avisar (403 sem ler nada)', async () => {
      rejects({ action: 'notify_request', request_id: 'x', reviewer: 'Victor' }, /request_id deve ser um uuid/);
      rejects({ action: 'notify_request', request_id: REQ, reviewer: 'Victor', target_kind: 'post_tweet' }, /Campo não aceito em notify_request: target_kind/);
      expect(parseRoomRequest({ action: 'notify_request', request_id: REQ.toUpperCase(), reviewer: 'Felipe' }))
        .toEqual({ action: 'notify_request', request_id: REQ, reviewer: 'Felipe' });
      for (const reviewer of ['Ana', undefined]) {
        const deps = withHooks();
        expect((await avisar(deps, { reviewer })).status).toBe(403);
        expect(deps.getRequest).not.toHaveBeenCalled();
        expect(deps.postWebhook).not.toHaveBeenCalled();
      }
    });

    it('pedido que não existe: 404', async () => {
      const deps = withHooks();
      expect(await avisar(deps)).toEqual({ status: 404, body: { ok: false, error: 'Pedido não encontrado', code: 'not_found' } });
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });

    it('pedido já entregue (filho com o code do roteiro e o tipo pedido): 409 e não avisa', async () => {
      const deps = withHooks({
        getRequest: vi.fn(async () => pedido()),
        getChildren: vi.fn(async () => [row({ id: CHILD, code: 'R10', content_kind: 'post_tweet', parent_id: ROTEIRO })]),
      });
      const res = await avisar(deps);
      expect(res).toMatchObject({ status: 409, body: { ok: false, code: 'delivered' } });
      expect(deps.getChildren).toHaveBeenCalledWith(ROTEIRO);
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });

    it('pedido aberto: manda o mesmo aviso do pedido novo e responde { ok, notified }', async () => {
      const deps = withHooks({
        getRequest: vi.fn(async () => pedido()),
        // Filho de outro tipo ou outro code não conta como entrega.
        getChildren: vi.fn(async () => [
          row({ id: CHILD, code: 'R10', content_kind: 'reels_avatar', parent_id: ROTEIRO }),
          row({ id: ID, code: 'R99', content_kind: 'post_tweet', parent_id: ROTEIRO }),
        ]),
      });
      const res = await avisar(deps);
      expect(res).toEqual({ status: 200, body: { ok: true, notified: true } });
      expect(deps.getRequest).toHaveBeenCalledWith(REQ);
      const [url, init] = (deps.postWebhook as any).mock.calls[0];
      expect(url).toBe(URL_TWEET);
      await assinado(init, KEY_TWEET);
      expect(JSON.parse(init.body)).toEqual({
        type: 'pedido_do_roteiro', timestamp: expect.any(String), event: 'pedido_do_roteiro', request_id: REQ, code: 'R10', target_kind: 'post_tweet', title: 'R10 - Claude Code em 60s',
        comment: 'Só o gancho', requested_by: 'Victor',
      });
    });

    it('sem rotina ou rotina com erro: 200 com notified false', async () => {
      const semRotina = withHooks({ webhooks: {}, getRequest: vi.fn(async () => pedido()) });
      expect(await avisar(semRotina)).toEqual({ status: 200, body: { ok: true, notified: false } });
      const comErro = withHooks({ getRequest: vi.fn(async () => pedido()), postWebhook: vi.fn(async () => ({ status: 401 })) });
      expect(await avisar(comErro)).toEqual({ status: 200, body: { ok: true, notified: false } });
      semSegredo(logged(comErro));
    });
  });

  // R09 e R10 (09/12 a 14/12/2026): o Reels Editor parou no meio e ninguém avisou
  // de novo por 5 dias. O pg_cron chama nudge_stuck a cada 30 min.
  describe('nudge_stuck: avisar de novo o pedido parado', () => {
    const CRON = 'chave-do-cron-de-teste-000000001';
    const cutucar = (deps: RoomDeps, cron_key: unknown = CRON) => call({ action: 'nudge_stuck', cron_key }, deps);
    const comCron = (over: Partial<RoomDeps> = {}) => withHooks({
      cronKey: CRON,
      stuckRequests: vi.fn(async () => [REQ]),
      logNudge: vi.fn(async () => {}),
      getRequest: vi.fn(async () => pedido()),
      ...over,
    });

    it('sem a chave do cron, ou com a errada: 401 e ninguém é avisado', async () => {
      for (const key of [null, '', 'errada']) {
        const deps = comCron();
        expect((await cutucar(deps, key)).status).toBe(401);
        expect(deps.stuckRequests).not.toHaveBeenCalled();
        expect(deps.postWebhook).not.toHaveBeenCalled();
      }
      const semSegredo = comCron({ cronKey: undefined });
      expect((await cutucar(semSegredo)).status).toBe(401);
    });

    it('avisa o bot de cada pedido parado e anota a tentativa', async () => {
      const deps = comCron();
      const res = await cutucar(deps);
      expect(res).toEqual({ status: 200, body: { ok: true, nudged: [{ request_id: REQ, bot: 'Carrossel Twitter', ok: true }] } });
      expect(JSON.parse((deps.postWebhook as any).mock.calls[0][1].body)).toMatchObject({ event: 'pedido_do_roteiro', request_id: REQ, code: 'R10' });
      expect(deps.logNudge).toHaveBeenCalledWith(REQ, true, null);
    });

    it('bot fora do ar: anota a falha com o motivo e segue para o próximo', async () => {
      const OUTRO = '22222222-2222-4222-8222-222222222222';
      const postWebhook = vi.fn(async () => ({ status: 503 }));
      const deps = comCron({ stuckRequests: vi.fn(async () => [REQ, OUTRO]), postWebhook });
      const res = await cutucar(deps);
      expect(res.body.nudged).toHaveLength(2);
      expect(deps.logNudge).toHaveBeenCalledWith(REQ, false, 'HTTP 503');
      expect(deps.logNudge).toHaveBeenCalledWith(OUTRO, false, 'HTTP 503');
    });

    it('pedido que sumiu ou já foi entregue no meio do caminho: pula sem avisar', async () => {
      const deps = comCron({ getRequest: vi.fn(async () => null) });
      expect((await cutucar(deps)).body).toEqual({ ok: true, nudged: [] });
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });
  });

  // R10 (18/12/2026): o Reels foi ao ar com a regra em rascunho no Gaio.
  describe('check_dm_rules: conferir a regra no Gaio', () => {
    const CRON = 'chave-do-cron-de-teste-000000001';
    const WF = '33333333-3333-4333-8333-333333333333';
    const regra = (over = {}) => ({ item_id: ID, code: 'R10', title: 'R10 reels', scheduled_at: new Date(Date.now() + 24 * 3600_000).toISOString(),
      keyword: 'REPOS', workflow_id: WF, problem: null, alerted_at: null, ...over });
    const gaio = (status: string) => ({ ok: true as const, workflow: { status, has_unpublished_changes: false, trigger: { events: ['comment'], match: 'equals', keywords: ['REPOS'], posts: null } } });
    const conferir = (deps: RoomDeps, cron_key: unknown = CRON) => call({ action: 'check_dm_rules', cron_key }, deps);
    const comGaio = (over: Partial<RoomDeps> = {}) => withHooks({
      webhooks: { 'Social Media': { url: 'https://hook.test/social', secret: 'segredo-do-social-media-123' } },
      cronKey: CRON, rulesToCheck: vi.fn(async () => [regra()]), readGaioRule: vi.fn(async () => gaio('draft')), saveRuleCheck: vi.fn(async () => {}), ...over,
    });

    it('sem a chave do cron: 401, e sem a chave do Gaio: 501; nada é lido', async () => {
      const deps = comGaio();
      expect((await conferir(deps, 'errada')).status).toBe(401);
      expect(deps.rulesToCheck).not.toHaveBeenCalled();
      expect((await conferir(comGaio({ readGaioRule: undefined }))).status).toBe(501);
    });

    it('regra em rascunho na véspera: guarda o problema e avisa o Social Media', async () => {
      const deps = comGaio();
      const res = await conferir(deps);
      expect(res.body).toEqual({ ok: true, built: [], skipped: 0, checked: [{ code: 'R10', problem: 'A regra está desligada no Gaio.', alerted: true }] });
      expect(JSON.parse((deps.postWebhook as any).mock.calls[0][1].body)).toMatchObject({ event: 'regra_dm_com_problema', item_id: ID, workflow_id: WF, keyword: 'REPOS' });
      expect(deps.saveRuleCheck).toHaveBeenCalledWith(expect.objectContaining({ item_id: ID, problem: 'A regra está desligada no Gaio.', alerted_at: expect.any(String) }));
    });

    it('aviso que não chegou não conta: alerted_at fica vazio para tentar de novo', async () => {
      const deps = comGaio({ postWebhook: vi.fn(async () => ({ status: 401 })) });
      expect((await conferir(deps)).body.checked).toEqual([expect.objectContaining({ alerted: false })]);
      expect(deps.saveRuleCheck).toHaveBeenCalledWith(expect.objectContaining({ alerted_at: null }));
    });

    it('regra certa: limpa o problema e não avisa', async () => {
      const deps = comGaio({ rulesToCheck: vi.fn(async () => [regra({ problem: 'A regra está desligada no Gaio.', alerted_at: '2026-12-18T10:00:00Z' })]), readGaioRule: vi.fn(async () => gaio('published')) });
      await conferir(deps);
      expect(deps.saveRuleCheck).toHaveBeenCalledWith(expect.objectContaining({ problem: null, alerted_at: null }));
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });

    it('Gaio fora do ar: pula, sem apagar a última conferência nem avisar', async () => {
      const deps = comGaio({ readGaioRule: vi.fn(async () => ({ ok: false as const, reason: 'unavailable' as const })) });
      expect((await conferir(deps)).body).toEqual({ ok: true, built: [], checked: [], skipped: 1 });
      expect(deps.saveRuleCheck).not.toHaveBeenCalled();
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });

    // O hub liga a regra da DM aprovada (Felipe, 18/12/2026).
    const AUTO = { tool: 'Gaio', workflow_id: null as string | null, keyword: 'REPOS', dm_text: 'Oi, {{first_name}}!', button_label: 'Abrir', button_url: 'https://notion.so/x', comment_reply: 'Te mandei!', scope: 'qualquer_post', status: 'rascunho', reported_by: 'Social Media', updated_at: '2026-12-18T10:00:00Z' };
    const aLigar = (over = {}) => ({ ...AUTO, item_id: ID, code: 'R12', title: 'R12 reels', scheduled_at: null, published_url: null, caption: null,
      material_keyword: 'REPOS', approved_at: '2026-12-18T11:00:00Z', rule_stage: null, problem: null, alerted_at: null, ...over });
    const aprovada = (over = {}) => ({ item_id: ID, keyword: 'REPOS', dm_text: 'Texto do Victor', button_label: 'Abrir', button_url: 'https://notion.so/x', comment_reply: null,
      approved_by: 'Victor', approved_at: '2026-12-18T11:00:00Z', rule_stage: null, revoked_at: null, ...over });
    const piloto = (over = {}, enabled = true) => ({
      autopilot: vi.fn(async () => ({ enabled, updated_by: null, updated_at: '2026-12-18T10:00:00Z' })),
      setAutopilot: vi.fn(async (on: boolean, by: string) => ({ enabled: on, updated_by: by, updated_at: '2026-12-18T12:00:00Z' })),
      getApproval: vi.fn(async () => null), saveApproval: vi.fn(async () => {}), revokeApproval: vi.fn(async () => {}), releaseApprovals: vi.fn(async () => []),
      rulesToBuild: vi.fn(async () => [aLigar()]), build: vi.fn(async () => ({ kind: 'ready', workflow_id: WF, stage: 'qualquer_post' })), saveLive: vi.fn(async () => true), ...over,
    }) as any;
    const comPiloto = (dmBuilder: any, over: Partial<RoomDeps> = {}) => comGaio({
      dmBuilder, rulesToCheck: vi.fn(async () => []), addMaterialEvent: vi.fn(async () => undefined),
      getItem: vi.fn(async () => row({ code: 'R12', status: 'Aprovado' })), getAutomation: vi.fn(async () => AUTO), ...over,
    });
    const avisos = (deps: RoomDeps) => (deps.postWebhook as any).mock.calls.map((c: any) => JSON.parse(c[1].body));

    it('piloto: regra ligada e conferida avisa o Social Media uma vez e entra no histórico', async () => {
      const deps = comPiloto(piloto());
      expect((await conferir(deps)).body.built).toEqual([{ code: 'R12', result: 'ready', problem: null }]);
      expect(avisos(deps)).toEqual([expect.objectContaining({ event: 'regra_dm_ligada', item_id: ID, workflow_id: WF, scope: 'qualquer_post' })]);
      expect(deps.saveRuleCheck).toHaveBeenCalledWith(expect.objectContaining({ problem: null }));
      expect(deps.addMaterialEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'automacao', actor: 'Hub', comment: 'ligado', notified: true }));
      // Segunda etapa (limitar ao Reels) não avisa de novo.
      const etapa2 = comPiloto(piloto({ rulesToBuild: vi.fn(async () => [aLigar({ rule_stage: 'qualquer_post' })]), build: vi.fn(async () => ({ kind: 'ready', workflow_id: WF, stage: 'post' })) }));
      await conferir(etapa2);
      expect(etapa2.postWebhook).not.toHaveBeenCalled();
    });

    it('piloto: falhou, o motivo fica no card, o Social Media é avisado e a conferência não troca o motivo', async () => {
      const deps = comPiloto(piloto({ build: vi.fn(async () => ({ kind: 'problem', problem: 'O link do botão não abre.' })) }), { rulesToCheck: vi.fn(async () => [regra()]) });
      const { body } = await conferir(deps);
      expect(body).toMatchObject({ built: [{ result: 'problem', problem: 'O link do botão não abre.' }], checked: [] });
      expect(deps.saveRuleCheck).toHaveBeenCalledTimes(1);
      expect(deps.saveRuleCheck).toHaveBeenCalledWith(expect.objectContaining({ problem: 'O link do botão não abre.', alerted_at: expect.any(String) }));
      expect(avisos(deps)).toEqual([expect.objectContaining({ event: 'regra_dm_com_problema', problem: 'O link do botão não abre.' })]);
    });

    it('piloto: aprovação mudou no meio não conta como ligada; erro em uma não para as outras', async () => {
      const mudou = comPiloto(piloto({ saveLive: vi.fn(async () => false) }));
      await conferir(mudou);
      expect(mudou.postWebhook).not.toHaveBeenCalled();
      const build = vi.fn().mockRejectedValueOnce(new Error('caiu')).mockResolvedValueOnce({ kind: 'waiting' });
      const deps = comPiloto(piloto({ rulesToBuild: vi.fn(async () => [aLigar(), aLigar({ code: 'R13' })]), build }));
      expect((await conferir(deps)).body.built).toEqual([{ code: 'R12', result: 'retry', problem: null }, { code: 'R13', result: 'waiting', problem: null }]);
    });

    it('approve_dm com o piloto ligado: guarda o texto exato, avisa que o hub liga e começa na hora', async () => {
      const b = piloto();
      const background = vi.fn();
      const deps = comPiloto(b, { background });
      const res = await call({ action: 'approve_dm', id: ID, reviewer: 'Victor', dm_text: 'Texto do Victor', comment_reply: null }, deps);
      expect(res.body).toMatchObject({ ok: true, hub_liga_regra: true });
      expect(b.saveApproval).toHaveBeenCalledWith(expect.objectContaining({ item_id: ID, keyword: 'REPOS', dm_text: 'Texto do Victor', comment_reply: null, approved_by: 'Victor' }));
      expect(avisos(deps)[0]).toMatchObject({ event: 'dm_aprovada', hub_liga_regra: true });
      await background.mock.calls[0][0];
      expect(b.build).toHaveBeenCalledTimes(1);
    });

    it('approve_dm com o piloto desligado, ou no R10 e no R19: continua com o Social Media', async () => {
      const protegida = { ...AUTO, workflow_id: 'ca03a1b1-b81e-402e-ad0a-7b21b374c681' };
      for (const [b, auto] of [[piloto({}, false), AUTO], [piloto(), protegida]] as const) {
        const deps = comPiloto(b, { background: vi.fn(), getAutomation: vi.fn(async () => auto) });
        expect((await call({ action: 'approve_dm', id: ID, reviewer: 'Victor' }, deps)).body.hub_liga_regra).toBe(false);
        expect(b.saveApproval).not.toHaveBeenCalled();
        expect(deps.background).not.toHaveBeenCalled();
        expect(avisos(deps)[0]).toMatchObject({ event: 'dm_aprovada', hub_liga_regra: false });
      }
    });

    it('adjust_dm: o hub larga a regra até a próxima aprovação', async () => {
      const b = piloto({ getApproval: vi.fn(async () => aprovada()) });
      await call({ action: 'adjust_dm', id: ID, reviewer: 'Victor', comment: 'Encurta' }, comPiloto(b));
      expect(b.revokeApproval).toHaveBeenCalledWith(ID);
    });

    it('set_dm_autopilot: desligar devolve ao Social Media o texto aprovado; ligar não mexe em nada', async () => {
      const b = piloto({ releaseApprovals: vi.fn(async () => [aprovada()]) });
      const deps = comPiloto(b);
      const off = await call({ action: 'set_dm_autopilot', enabled: false, reviewer: 'Felipe' }, deps);
      expect(off.body).toMatchObject({ ok: true, dm_autopilot: { enabled: false }, returned: ['R12'], notified: true });
      expect(avisos(deps)).toEqual([expect.objectContaining({ event: 'dm_aprovada', dm_text: 'Texto do Victor', hub_liga_regra: false, approved_by: 'Victor' })]);
      await call({ action: 'set_dm_autopilot', enabled: true, reviewer: 'Felipe' }, deps);
      expect(b.releaseApprovals).toHaveBeenCalledTimes(1);
      expect((await call({ action: 'set_dm_autopilot', enabled: 'sim', reviewer: 'Felipe' }, deps)).status).toBe(400);
      expect((await call({ action: 'set_dm_autopilot', enabled: true, reviewer: 'Felipe' }, comGaio())).status).toBe(501);
    });

    it('get: diz se a regra está com o hub e se falta ligar', async () => {
      const dm = async (b: any) => ((await call({ action: 'get', id: ID }, comPiloto(b))).body.item as any).dm_hub;
      expect(await dm(piloto({ getApproval: vi.fn(async () => aprovada()) }))).toBe('pendente');
      expect(await dm(piloto({ getApproval: vi.fn(async () => aprovada({ rule_stage: 'post' })) }))).toBe('ligada');
      expect(await dm(piloto({ getApproval: vi.fn(async () => aprovada({ revoked_at: 'x' })) }))).toBeNull();
      expect(await dm(piloto({ getApproval: vi.fn(async () => aprovada()) }, false))).toBeNull();
    });
  });
});

describe('andamento, linha do tempo e novidades', () => {
  const progress = (over: Partial<ProgressRow> = {}): ProgressRow => ({
    item_id: ID, version: 2, bot: 'Reels Editor', status: 'em_producao', message: null, created_at: '2026-12-02T12:00:00Z', ...over,
  });

  it('currentProgress: só a versão atual e depois da última decisão dela', () => {
    const reviews = [{ version: 2, created_at: '2026-12-02T13:00:00Z' }];
    expect(currentProgress({ version: 2 }, [progress()], reviews)).toBeNull();
    expect(currentProgress({ version: 2 }, [progress({ version: 1, created_at: '2026-12-03T00:00:00Z' })], [])).toBeNull();
    const rows = [
      progress({ status: 'recebido', created_at: '2026-12-02T14:00:00Z' }),
      progress({ status: 'bloqueado', message: 'Falta o vídeo bruto', created_at: '2026-12-02T15:00:00Z' }),
    ];
    expect(currentProgress({ version: 2 }, rows, reviews)).toEqual({
      status: 'bloqueado', message: 'Falta o vídeo bruto', bot: 'Reels Editor', version: 2, created_at: '2026-12-02T15:00:00Z',
    });
  });

  it('timelineOf: entregas, decisões e andamento em ordem; agendado e publicado no fim', () => {
    const item = row({
      status: 'Published', version: 2, created_at: '2026-12-01T10:00:00Z', scheduled_at: '2026-12-10T15:00:00Z',
      published_url: 'https://instagram.com/p/x', status_changed_at: '2026-12-10T15:01:00Z',
    });
    const versions = [{ version: 1, snapshot: {}, created_by: 'Reels Editor', created_at: '2026-12-01T16:00:00Z' }];
    const reviews = [
      { id: 'r2', version: 2, decision: 'approve', comment: null, reviewer: 'Victor', created_at: '2026-12-01T17:00:00Z' },
      { id: 'r1', version: 1, decision: 'adjust', comment: 'Corta o início', reviewer: 'Victor', created_at: '2026-12-01T11:00:00Z' },
    ];
    const prog = [
      progress({ version: 1, status: 'recebido', created_at: '2026-12-01T11:30:00Z' }),
      progress({ version: 1, status: 'em_producao', message: 'cortando', created_at: '2026-12-01T12:00:00Z' }),
    ];
    const timeline = timelineOf(item, versions, reviews, prog);
    expect(timeline.map((e) => [e.kind, e.version, e.decision ?? e.status ?? null])).toEqual([
      ['entregue', 1, null],
      ['decisao', 1, 'adjust'],
      ['andamento', 1, 'recebido'],
      ['andamento', 1, 'em_producao'],
      ['entregue', 2, null],
      ['decisao', 2, 'approve'],
      ['agendado', 2, null],
      ['publicado', 2, null],
    ]);
    expect(timeline[1]).toMatchObject({ by: 'Victor', text: 'Corta o início' });
    expect(timeline[2]).toMatchObject({ by: 'Reels Editor', at: '2026-12-01T11:30:00Z' });
    expect(timeline.at(-2)).toMatchObject({ at: null, scheduled_at: '2026-12-10T15:00:00Z' });
    expect(timeline.at(-1)).toMatchObject({ at: '2026-12-10T15:01:00Z', url: 'https://instagram.com/p/x' });
  });

  it('get devolve timeline e o andamento atual; list põe o andamento no cartão', async () => {
    const blocked = progress({ status: 'bloqueado', message: 'Falta o vídeo bruto' });
    const deps = fakeDeps({
      getItem: vi.fn(async () => row({ parent_id: null })),
      listItems: vi.fn(async () => [row()]),
      reviewItemIds: vi.fn(async () => [{ item_id: ID, version: 1, created_at: '2026-12-01T00:00:00Z' }]),
      getProgress: vi.fn(async () => [blocked]),
    });
    const got = (await call({ action: 'get', id: ID }, deps)).body as any;
    expect(deps.getProgress).toHaveBeenCalledWith([ID]);
    expect(got.item.progress).toMatchObject({ status: 'bloqueado', message: 'Falta o vídeo bruto' });
    expect(got.timeline.at(-1)).toMatchObject({ kind: 'andamento', status: 'bloqueado' });
    const listed = (await call({ action: 'list' }, deps)).body as any;
    expect(listed.items[0].progress).toMatchObject({ status: 'bloqueado', bot: 'Reels Editor' });
  });

  it('list: o cartão diz se a versão atual voltou de um ajuste ou reprovação na anterior, até alguém decidir sobre ela', async () => {
    const r = (version: number, decision: string, created_at: string, reviewer = 'Victor') => ({ item_id: ID, version, decision, reviewer, created_at });
    const returned = async (version: number, reviews: ReturnType<typeof r>[]) => {
      const deps = fakeDeps({ listItems: vi.fn(async () => [row({ version })]), reviewItemIds: vi.fn(async () => reviews) });
      return ((await call({ action: 'list' }, deps)).body as any).items[0].returned;
    };
    expect(await returned(2, [r(1, 'adjust', '2026-12-01T12:00:00Z')]))
      .toEqual({ from_version: 1, decision: 'adjust', reviewer: 'Victor', at: '2026-12-01T12:00:00Z' });
    // Vale a última decisão da versão anterior.
    expect(await returned(3, [r(1, 'adjust', '2026-12-01T12:00:00Z'), r(2, 'reject', '2026-12-02T10:00:00Z', 'Felipe')]))
      .toMatchObject({ from_version: 2, decision: 'reject', reviewer: 'Felipe' });
    expect(await returned(2, [r(1, 'adjust', '2026-12-01T12:00:00Z'), r(1, 'approve', '2026-12-01T13:00:00Z')])).toBeNull();
    // Alguém já decidiu sobre a versão atual: deixa de ser novidade.
    expect(await returned(2, [r(1, 'adjust', '2026-12-01T12:00:00Z'), r(2, 'approve', '2026-12-02T12:00:00Z')])).toBeNull();
    expect(await returned(1, [])).toBeNull();
  });

  it('list: o que o bot refez depois do ajuste sai de Aguardando Victor e vai para a aba Ajuste feito, com a contagem', async () => {
    const A = 'aaaaaaaa-0000-4000-8000-00000000000a';
    const B = 'bbbbbbbb-0000-4000-8000-00000000000b';
    const post = (id: string, version: number) => row({ id, version, content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', platform: 'LinkedIn', parent_id: null, code: id === A ? 'T01' : 'T02' });
    const items = [post(A, 2), post(B, 1)];
    const reviews = [{ item_id: A, version: 1, decision: 'adjust', reviewer: 'Victor', created_at: '2026-12-10T16:36:00Z' }];
    const deps = fakeDeps({
      listItems: vi.fn(async () => items),
      facetRows: vi.fn(async () => items.map(({ id, status, content_kind, origin_bot, platform, parent_id, version }) => ({ id, status, content_kind, origin_bot, platform, parent_id, version }))),
      reviewItemIds: vi.fn(async (ids: string[]) => reviews.filter((r) => ids.includes(r.item_id))),
    });
    const queue = (await call({ action: 'list', status: 'Aguardando Victor', content_kind: 'post_linkedin' }, deps)).body as any;
    expect(queue.items.map((i: any) => i.code)).toEqual(['T02']);
    expect(queue.facets.counts['Aguardando Victor']).toBe(1);
    expect(queue.facets.returned).toBe(1);
    const back = (await call({ action: 'list', queue: 'ajuste_feito', content_kind: 'post_linkedin' }, deps)).body as any;
    expect(back.items.map((i: any) => i.code)).toEqual(['T01']);
    expect(back.items[0].returned).toMatchObject({ decision: 'adjust', from_version: 1 });
    // Todos: os dois.
    const all = (await call({ action: 'list', content_kind: 'post_linkedin' }, deps)).body as any;
    expect(all.items).toHaveLength(2);
  });

  it('news: valida since e devolve as novidades', async () => {
    const news = [{ item_id: ID, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03', kind: 'nova_versao' as const, version: 2, at: '2026-12-02T10:00:00Z', detail: null }];
    const deps = fakeDeps({ news: vi.fn(async () => news) });
    const res = await call({ action: 'news', since: '2026-12-01T00:00:00-03:00' }, deps);
    expect(deps.news).toHaveBeenCalledWith('2026-12-01T03:00:00.000Z', 50);
    expect(res).toEqual({ status: 200, body: { ok: true, items: news, limit: 50 } });
    rejects({ action: 'news' }, /since deve ser uma data ISO/);
    rejects({ action: 'news', since: 'ontem' }, /since deve ser uma data ISO/);
    rejects({ action: 'news', since: '2026-12-01', extra: 1 }, /Campo não aceito/);
  });
});

// ─── gravação do Victor: o vídeo sobe pelo hub e vai para o Reels Editor ────

describe('gravação do Victor: o vídeo sobe no hub e acorda o Reels Editor', () => {
  const ROTEIRO = PARENT;
  const VIDEO = `recordings/${ROTEIRO}/8c1f3e2a-5b4d-4c6e-9f70-1a2b3c4d5e6f.mp4`;
  const KEY_EDITOR = 'whsec_c2VncmVkby1kby1yZWVscy1lZGl0b3I=';
  const URL_EDITOR = 'https://bots.example/rotinas/reels-editor';
  const roteiro = (over: Partial<ItemRow> = {}) =>
    row({ id: ROTEIRO, code: 'R12', content_kind: 'roteiro', origin_bot: 'Showrunner', parent_id: null, status: 'Aprovado', version: 1, title: 'R12 - Bastidor', ...over });
  const comRoteiro = (over: Partial<RoomDeps> = {}) =>
    fakeDeps({ getItem: vi.fn(async () => roteiro()), webhooks: { 'Reels Editor': { url: URL_EDITOR, secret: KEY_EDITOR } }, ...over });
  const subir = (deps: RoomDeps, over: Record<string, unknown> = {}) =>
    call({ action: 'recording_upload', item_id: ROTEIRO, mime: 'video/mp4', size: 30 * 1024 * 1024, reviewer: 'Victor', ...over }, deps);
  const enviar = (deps: RoomDeps, over: Record<string, unknown> = {}) =>
    call({ action: 'request_recording', item_id: ROTEIRO, recording_path: VIDEO, comment: ' Corta o começo ', reviewer: 'Victor', ...over }, deps);

  it('o pedido é de Reels editado, feito pelo Reels Editor; o limite é o do bucket (50 MB)', () => {
    expect(RECORDING_KIND).toBe('reels_editado');
    expect(RECORDING_BOT).toBe('Reels Editor');
    expect(MAX_UPLOAD_BYTES).toBe(50 * 1024 * 1024);
  });

  describe('recording_upload: link para o navegador subir o vídeo direto no Storage', () => {
    it('valida o roteiro, o tipo do vídeo, o tamanho e quem pede', async () => {
      rejects({ action: 'recording_upload', item_id: 'x', mime: 'video/mp4', size: 10, reviewer: 'Victor' }, /item_id deve ser um uuid/);
      rejects({ action: 'recording_upload', item_id: ROTEIRO, mime: 'video/webm', size: 10, reviewer: 'Victor' }, /MP4 ou MOV/);
      rejects({ action: 'recording_upload', item_id: ROTEIRO, mime: 'video/mp4', size: 0, reviewer: 'Victor' }, /size/);
      rejects({ action: 'recording_upload', item_id: ROTEIRO, mime: 'video/mp4', size: 1.5, reviewer: 'Victor' }, /size/);
      rejects({ action: 'recording_upload', item_id: ROTEIRO, mime: 'video/mp4', size: 10, reviewer: 'Victor', file_name: 'a.mp4' }, /Campo não aceito em recording_upload: file_name/);
      expect(parseRoomRequest({ action: 'recording_upload', item_id: ROTEIRO.toUpperCase(), mime: 'video/quicktime', size: MAX_UPLOAD_BYTES, reviewer: 'Felipe' }))
        .toEqual({ action: 'recording_upload', item_id: ROTEIRO, mime: 'video/quicktime', size: MAX_UPLOAD_BYTES, reviewer: 'Felipe' });
      for (const reviewer of ['Ana', undefined]) {
        const deps = comRoteiro();
        expect((await subir(deps, { reviewer })).status).toBe(403);
        expect(deps.createSignedUploadUrl).not.toHaveBeenCalled();
      }
    });

    it('vídeo acima de 50 MB: 413 com o que fazer, sem criar link', async () => {
      const deps = comRoteiro();
      const res = await subir(deps, { size: MAX_UPLOAD_BYTES + 1 });
      expect(res.status).toBe(413);
      expect(res.body).toMatchObject({ ok: false, code: 'too_large' });
      expect(res.body.error).toMatch(/50 MB/);
      expect(res.body.error).toMatch(/1080p/);
      expect(deps.createSignedUploadUrl).not.toHaveBeenCalled();
    });

    it('roteiro com code: devolve um path novo dentro de recordings/<roteiro>/ e o link de PUT', async () => {
      const deps = comRoteiro();
      const res = await subir(deps);
      expect(res.status).toBe(200);
      const body = res.body as any;
      expect(body.path).toMatch(new RegExp(`^recordings/${ROTEIRO}/[0-9a-f-]{36}\\.mp4$`));
      expect(deps.createSignedUploadUrl).toHaveBeenCalledWith(body.path);
      expect(body).toEqual({
        ok: true, path: body.path, upload_url: `https://upload/${body.path}?token=t`, token: 't',
        method: 'PUT', headers: { 'content-type': 'video/mp4' }, expires_in: UPLOAD_URL_TTL_SECONDS, max_bytes: MAX_UPLOAD_BYTES,
      });
      const mov = (await subir(comRoteiro(), { mime: 'video/quicktime' })).body as any;
      expect(mov.path).toMatch(/\.mov$/);
      expect(mov.headers).toEqual({ 'content-type': 'video/quicktime' });
      expect((await subir(comRoteiro())).body.path).not.toBe(body.path);
    });

    it('só roteiro de bot com code: não existe 404, sem code ou outro tipo 400, sem link', async () => {
      const casos: Array<[ItemRow | null, number]> = [
        [null, 404],
        [roteiro({ origin_bot: null }), 404],
        [roteiro({ code: null }), 400],
        [roteiro({ content_kind: 'reels_editado' }), 400],
      ];
      for (const [item, status] of casos) {
        const deps = comRoteiro({ getItem: vi.fn(async () => item) });
        expect((await subir(deps)).status).toBe(status);
        expect(deps.createSignedUploadUrl).not.toHaveBeenCalled();
      }
    });
  });

  describe('request_recording: depois do upload, vira pedido e acorda o Reels Editor', () => {
    it('valida o path: tem que ser um vídeo de recordings/ deste roteiro', () => {
      const bad = /recording_path deve ser o path devolvido por recording_upload/;
      for (const recording_path of [
        `recordings/${CHILD}/8c1f3e2a-5b4d-4c6e-9f70-1a2b3c4d5e6f.mp4`,
        `recordings/${ROTEIRO}/../x.mp4`,
        `items/${ROTEIRO}/v1/8c1f3e2a-5b4d-4c6e-9f70-1a2b3c4d5e6f.mp4`,
        `recordings/${ROTEIRO}/8c1f3e2a-5b4d-4c6e-9f70-1a2b3c4d5e6f.webm`,
        '',
        undefined,
      ]) {
        rejects({ action: 'request_recording', item_id: ROTEIRO, recording_path, reviewer: 'Victor' }, bad);
      }
      expect(parseRoomRequest({ action: 'request_recording', item_id: ROTEIRO, recording_path: VIDEO.replace('.mp4', '.mov'), reviewer: 'Felipe', comment: '  ' }))
        .toEqual({ action: 'request_recording', item_id: ROTEIRO, recording_path: VIDEO.replace('.mp4', '.mov'), comment: null, reviewer: 'Felipe' });
    });

    it('vídeo que não chegou no Storage: 404 e não grava o pedido', async () => {
      const deps = comRoteiro({ statObject: vi.fn(async () => null) });
      const res = await enviar(deps);
      expect(res).toMatchObject({ status: 404, body: { ok: false, code: 'missing_upload' } });
      expect(deps.statObject).toHaveBeenCalledWith(VIDEO);
      expect(deps.requestRecording).not.toHaveBeenCalled();
    });

    it('pedido novo: grava com o vídeo, avisa o Reels Editor assinado e responde 201', async () => {
      const deps = comRoteiro();
      const res = await enviar(deps);
      expect(deps.requestRecording).toHaveBeenCalledWith({ item_id: ROTEIRO, recording_path: VIDEO, comment: 'Corta o começo', reviewer: 'Victor' });
      expect(res).toEqual({
        status: 201,
        body: { ok: true, created: true, notified: true, request: {
          id: 'req-9', target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: 'Corta o começo', requested_by: 'Victor',
          created_at: '2026-12-07T10:00:00Z', recording_path: VIDEO,
        } },
      });
      const [url, init] = (deps.postWebhook as any).mock.calls[0];
      expect(url).toBe(URL_EDITOR);
      const esperado = await signWebhook(init.body, KEY_EDITOR, Number(init.headers['webhook-timestamp']) * 1000, init.headers['webhook-id']);
      expect(init.headers['webhook-signature']).toBe(esperado['webhook-signature']);
      expect(JSON.parse(init.body)).toEqual({
        type: 'pedido_do_roteiro', timestamp: expect.any(String), event: 'pedido_do_roteiro', request_id: 'req-9', code: 'R12',
        target_kind: 'reels_editado', title: 'R12 - Bastidor', comment: 'Corta o começo', requested_by: 'Victor',
      });
      expect(JSON.stringify(res)).not.toContain(KEY_EDITOR);
    });

    it('mandar de novo devolve o pedido que já existe (200) e não avisa de novo', async () => {
      const deps = comRoteiro({ requestRecording: vi.fn(async (input) => ({
        id: 'req-9', source_item_id: input.item_id, target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: null,
        requested_by: 'Victor', created_at: '2026-12-07T10:00:00Z', recording_path: VIDEO, created: false,
      })) });
      const res = await enviar(deps, { reviewer: 'Felipe' });
      expect(res).toMatchObject({ status: 200, body: { ok: true, created: false, notified: false, request: { recording_path: VIDEO } } });
      expect(deps.postWebhook).not.toHaveBeenCalled();
    });

    it('erros do banco viram 400/404/403; sem rotina o pedido continua gravado (notified false)', async () => {
      const withError = (code: string) => comRoteiro({ requestRecording: vi.fn(async () => { throw { code, message: `erro ${code}` }; }) });
      expect((await enviar(withError('22023'))).status).toBe(400);
      expect((await enviar(withError('P0002'))).status).toBe(404);
      expect((await enviar(withError('42501'))).status).toBe(403);
      expect(await enviar(withError('XX000'))).toEqual({ status: 500, body: { ok: false, error: 'Erro interno ao gravar o pedido' } });
      const semRotina = comRoteiro({ webhooks: {} });
      expect(await enviar(semRotina)).toMatchObject({ status: 201, body: { created: true, notified: false } });
    });
  });

  describe('request_recording_link: vídeo acima de 50 MB vai por link do Drive', () => {
    const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view';
    const comLink = (over: Partial<RoomDeps> = {}) => comRoteiro({
      requestRecordingLink: vi.fn(async (input) => ({
        id: 'req-9', source_item_id: input.item_id, target_kind: 'reels_editado', target_bot: 'Reels Editor',
        comment: input.comment, requested_by: input.reviewer, created_at: '2026-12-08T10:00:00Z',
        recording_path: null, recording_url: input.recording_url, created: true,
      })),
      ...over,
    });
    const enviarLink = (deps: RoomDeps, over: Record<string, unknown> = {}) =>
      call({ action: 'request_recording_link', item_id: ROTEIRO, recording_url: DRIVE, comment: ' Corta o começo ', reviewer: 'Victor', ...over }, deps);

    it('aceita os jeitos de compartilhar um arquivo do Drive e guarda o link padrão', () => {
      for (const recording_url of [
        DRIVE,
        'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view?usp=sharing',
        ' https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr ',
        'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr',
        'https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOpQr&export=download',
      ]) {
        expect(parseRoomRequest({ action: 'request_recording_link', item_id: ROTEIRO, recording_url, reviewer: 'Victor' }))
          .toEqual({ action: 'request_recording_link', item_id: ROTEIRO, recording_url: DRIVE, comment: null, reviewer: 'Victor' });
      }
    });

    it('recusa o que não é arquivo do Drive, com o que fazer', () => {
      const bad = /link de um arquivo do Google Drive/;
      for (const recording_url of [
        'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr',
        'https://www.youtube.com/watch?v=abc',
        'http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view',
        'https://drive.google.com.evil.com/file/d/1AbCdEfGhIjKlMnOpQr/view',
        '',
        undefined,
      ]) {
        rejects({ action: 'request_recording_link', item_id: ROTEIRO, recording_url, reviewer: 'Victor' }, bad);
      }
      rejects({ action: 'request_recording_link', item_id: ROTEIRO, recording_url: DRIVE, reviewer: 'Ana' }, /reviewer/);
    });

    it('pedido novo: grava com o link sem olhar o Storage, avisa o Reels Editor e responde 201', async () => {
      const deps = comLink();
      const res = await enviarLink(deps);
      expect(deps.statObject).not.toHaveBeenCalled();
      expect(deps.requestRecordingLink).toHaveBeenCalledWith({ item_id: ROTEIRO, recording_url: DRIVE, comment: 'Corta o começo', reviewer: 'Victor' });
      expect(res).toEqual({
        status: 201,
        body: { ok: true, created: true, notified: true, request: {
          id: 'req-9', target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: 'Corta o começo', requested_by: 'Victor',
          created_at: '2026-12-08T10:00:00Z', recording_url: DRIVE,
        } },
      });
      expect((deps.postWebhook as any).mock.calls[0][0]).toBe(URL_EDITOR);
    });

    it('erros do banco viram 400/404/403', async () => {
      const withError = (code: string) => comLink({ requestRecordingLink: vi.fn(async () => { throw { code, message: `erro ${code}` }; }) });
      expect((await enviarLink(withError('22023'))).status).toBe(400);
      expect((await enviarLink(withError('P0002'))).status).toBe(404);
      expect((await enviarLink(withError('42501'))).status).toBe(403);
    });

    it('get do roteiro: a linha do Reels editado traz o link do Drive, sem assinar nada', async () => {
      const deps = comRoteiro({
        getRequests: vi.fn(async () => [{
          id: 'req-9', source_item_id: ROTEIRO, target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: null,
          requested_by: 'Victor', created_at: '2026-12-08T10:00:00Z', recording_path: null, recording_url: DRIVE,
        }]),
      });
      const body = (await call({ action: 'get', id: ROTEIRO }, deps)).body as any;
      expect(deps.signUrls).not.toHaveBeenCalled();
      expect(body.derivatives[2]).toEqual({
        target_kind: 'reels_editado', target_bot: 'Reels Editor',
        request: expect.objectContaining({ id: 'req-9', recording_url: DRIVE }),
        delivered: null,
        recording: { url: DRIVE, drive: true },
      });
    });
  });

  it('get do roteiro: a linha do Reels editado traz o vídeo enviado com link assinado', async () => {
    const deps = comRoteiro({
      getRequests: vi.fn(async () => [{
        id: 'req-9', source_item_id: ROTEIRO, target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: null,
        requested_by: 'Victor', created_at: '2026-12-07T10:00:00Z', recording_path: VIDEO,
      }]),
    });
    const body = (await call({ action: 'get', id: ROTEIRO }, deps)).body as any;
    expect(deps.signUrls).toHaveBeenCalledWith([VIDEO], expect.any(Number));
    expect(body.derivatives[2]).toEqual({
      target_kind: 'reels_editado', target_bot: 'Reels Editor',
      request: expect.objectContaining({ id: 'req-9', recording_path: VIDEO }),
      delivered: null,
      recording: { path: VIDEO, url: `https://signed/${VIDEO}` },
    });
  });

  it('notify_request de um pedido de gravação avisa o Reels Editor de novo', async () => {
    const deps = comRoteiro({
      getRequest: vi.fn(async () => ({
        id: 'req-9', source_item_id: ROTEIRO, target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: null,
        requested_by: 'Victor', created_at: '2026-12-07T10:00:00Z', recording_path: VIDEO,
      })),
    });
    const res = await call({ action: 'notify_request', request_id: 'c2b7e7a4-1f0e-4c3a-9d2b-5e6f7a8b9c0d', reviewer: 'Victor' }, deps);
    expect(res).toEqual({ status: 200, body: { ok: true, notified: true } });
    expect((deps.postWebhook as any).mock.calls[0][0]).toBe(URL_EDITOR);
  });
});

describe('botWebhooksFromEnv: uma rotina por segredo (BOT_WEBHOOKS e BOT_WEBHOOKS_*)', () => {
  const A = { url: 'https://bots.example/a', secret: 'segredo-a-0001' };
  const B = { url: 'https://bots.example/b', secret: 'segredo-b-0002' };
  const C = { url: 'https://bots.example/c', secret: 'segredo-c-0003' };

  it('junta o BOT_WEBHOOKS com cada BOT_WEBHOOKS_<bot>; outras variáveis ficam de fora', () => {
    const warn = vi.fn();
    expect(botWebhooksFromEnv({
      BOT_WEBHOOKS: JSON.stringify({ 'Carrossel Twitter': A }),
      BOT_WEBHOOKS_REELS_EDITOR: JSON.stringify({ 'Reels Editor': B }),
      BOT_WEBHOOKSX: JSON.stringify({ Outro: C }),
      OTHER: JSON.stringify({ Outro: C }),
    }, warn)).toEqual({ 'Carrossel Twitter': A, 'Reels Editor': B });
    expect(warn).not.toHaveBeenCalled();
  });

  it('o segredo de um bot só vale para ele: o BOT_WEBHOOKS_* ganha do BOT_WEBHOOKS no mesmo bot', () => {
    expect(botWebhooksFromEnv({
      BOT_WEBHOOKS_REELS_EDITOR: JSON.stringify({ 'Reels Editor': B }),
      BOT_WEBHOOKS: JSON.stringify({ 'Reels Editor': A, Showrunner: C }),
    }, vi.fn())).toEqual({ 'Reels Editor': B, Showrunner: C });
  });

  it('um segredo quebrado não derruba os outros; o log diz qual variável e não mostra o valor', () => {
    const warn = vi.fn();
    expect(botWebhooksFromEnv({ BOT_WEBHOOKS: JSON.stringify({ Showrunner: C }), BOT_WEBHOOKS_REELS_EDITOR: '{"Reels Editor": ' + B.secret }, warn))
      .toEqual({ Showrunner: C });
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/BOT_WEBHOOKS_REELS_EDITOR/);
    expect(String(warn.mock.calls[0][0])).not.toContain(B.secret);
  });
});

describe('criador de referência no cartão e no detalhe', () => {
  const NICK = { handle: 'nick_saraev', nome: 'Nick Saraev', foto_url: 'https://cdn/nick.jpg' };
  const insp = (creator?: string) => [{ url: 'https://www.instagram.com/reel/Dgnj4B8SVER/', platform: 'Instagram', posted_at: '2026-11-30', views: 663000, ...(creator ? { creator } : {}) }];
  const roteiro = row({ id: PARENT, content_kind: 'roteiro', origin_bot: 'Showrunner', parent_id: null, inspiration: insp('@Nick_Saraev') });
  const semCriador = row({ id: CHILD, code: 'R05', content_kind: 'roteiro', origin_bot: 'Showrunner', parent_id: null, inspiration: insp() });
  const reels = row({ inspiration: [] });
  const creators = vi.fn(async (handles: string[]) => [NICK].filter((c) => handles.includes(c.handle)));
  const deps = () => fakeDeps({
    listItems: vi.fn(async () => [roteiro, semCriador]),
    getItem: vi.fn(async (id: string) => [roteiro, semCriador, reels].find((r) => r.id === id) ?? null),
    creatorsByHandle: creators,
  });

  it('list: o roteiro leva nome e foto do criador; sem @ na inspiração, criador null', async () => {
    const res = await call({ action: 'list' }, deps());
    const items = res.body.items as any[];
    expect(items.find((i) => i.id === PARENT).creator).toEqual(NICK);
    expect(items.find((i) => i.id === CHILD).creator).toBeNull();
    expect(creators).toHaveBeenLastCalledWith(['nick_saraev']);
  });

  it('get: cada inspiração traz o criador, e o Reels herda o criador do roteiro', async () => {
    const r = (await call({ action: 'get', id: PARENT }, deps())).body.item as any;
    expect(r.creator).toEqual(NICK);
    expect(r.inspiration[0]).toMatchObject({ creator: 'nick_saraev', creator_nome: 'Nick Saraev', creator_foto: 'https://cdn/nick.jpg' });
    expect(((await call({ action: 'get', id: ID }, deps())).body.item as any).creator).toEqual(NICK);
  });

  it('criador que não está na lista de referências aparece só pelo @', async () => {
    const d = fakeDeps({ listItems: vi.fn(async () => [row({ id: PARENT, content_kind: 'roteiro', parent_id: null, inspiration: insp('outro.perfil') })]), creatorsByHandle: creators });
    expect(((await call({ action: 'list' }, d)).body.items as any[])[0].creator).toEqual({ handle: 'outro.perfil', nome: null, foto_url: null });
  });
});

describe('post transacional do LinkedIn', () => {
  const LI = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
  const post = (over: Partial<ItemRow> = {}) => row({
    id: LI, code: 'T01', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'As 10 ferramentas da Playbook',
    platform: 'LinkedIn', parent_id: null, version: 1, ...over,
  });
  const facet = (r: ItemRow) => ({ id: r.id, status: r.status, content_kind: r.content_kind, origin_bot: r.origin_bot, platform: r.platform, parent_id: r.parent_id, version: r.version });
  const reels = row({ content_kind: 'carrossel', parent_id: null });
  const HOOKS = {
    'Post LinkedIn': { url: 'https://bots.example/rotinas/post-linkedin', secret: 'whsec_' + btoa('segredo-do-post-linkedin-05') },
    Showrunner: { url: 'https://bots.example/rotinas/showrunner', secret: 'whsec_' + btoa('segredo-do-showrunner-0006') },
    'Social Media': { url: 'https://bots.example/rotinas/social', secret: 'whsec_' + btoa('segredo-do-social-media-07') },
  };
  const urls = (deps: RoomDeps) => (deps.postWebhook as any).mock.calls.map(([url]: [string]) => url);

  it('a Revisão dos bots não mostra nem conta o post do LinkedIn', async () => {
    const deps = fakeDeps({ listItems: vi.fn(async () => [reels, post()]), facetRows: vi.fn(async () => [facet(reels), facet(post())]) });
    const res = await call({ action: 'list', status: 'Aguardando Victor' }, deps);
    expect((res.body.items as any[]).map((i) => i.code)).toEqual(['R03']);
    expect((res.body.facets as any).counts).toEqual({ 'Aguardando Victor': 1 });
    expect((res.body.facets as any).content_kinds).toEqual(['carrossel']);
  });

  it('a página Transacional mostra e conta só o post do LinkedIn', async () => {
    const aprovado = post({ id: CHILD, code: 'T02', status: 'Aprovado' });
    const deps = fakeDeps({
      listItems: vi.fn(async () => [post(), aprovado]),
      facetRows: vi.fn(async () => [facet(reels), facet(post()), facet(aprovado)]),
    });
    const res = await call({ action: 'list', content_kind: 'post_linkedin' }, deps);
    expect(deps.listItems).toHaveBeenCalledWith(expect.objectContaining({ content_kind: 'post_linkedin' }), LIST_LIMIT);
    expect((res.body.items as any[]).map((i) => i.code)).toEqual(['T01', 'T02']);
    expect((res.body.facets as any).counts).toEqual({ 'Aguardando Victor': 1, Aprovado: 1 });
    expect((res.body.facets as any).total).toBe(2);
  });

  describe('fundo de funil: página própria, separada do Transacional', () => {
    const fundo = (over: Partial<ItemRow> = {}) => post({ id: CHILD, code: 'F01', content_kind: 'post_linkedin_fundo', origin_bot: 'LinkedIn Fundo de Funil', title: 'Seu time perde 2 horas no CRM', ...over });

    it('cada página vê só o seu tipo; a Revisão dos bots não vê nenhum dos dois', async () => {
      const deps = () => fakeDeps({
        listItems: vi.fn(async () => [reels, post(), fundo()]),
        facetRows: vi.fn(async () => [facet(reels), facet(post()), facet(fundo())]),
      });
      const codes = async (body: Record<string, unknown>) => {
        const res = await call({ action: 'list', ...body }, deps());
        return { codes: (res.body.items as any[]).map((i) => i.code), total: (res.body.facets as any).total };
      };
      expect(await codes({ content_kind: 'post_linkedin_fundo' })).toEqual({ codes: ['F01'], total: 1 });
      expect(await codes({ content_kind: 'post_linkedin' })).toEqual({ codes: ['T01'], total: 1 });
      expect(await codes({})).toEqual({ codes: ['R03'], total: 1 });
    });

    it('pedir ajuste acorda só o bot de fundo de funil', async () => {
      const hooks = { ...HOOKS, 'LinkedIn Fundo de Funil': { url: 'https://bots.example/rotinas/fundo', secret: 'whsec_' + btoa('segredo-do-fundo-de-funil-08') } };
      const deps = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => fundo({ status: 'Ajustar' })) });
      const res = await call({ action: 'review', id: CHILD, version: 1, decision: 'adjust', reviewer: 'Victor', comment: 'Troca a chamada para a reunião' }, deps);
      expect(res.status).toBe(200);
      expect(urls(deps)).toEqual(['https://bots.example/rotinas/fundo']);
      expect(res.body.notified).toEqual({ 'LinkedIn Fundo de Funil': true });
    });
  });

  describe('Segundo Cérebro: página própria pelo bot dono, com os três formatos e a etapa do funil', () => {
    const SC = 'Segundo Cérebro';
    const ids = ['a1b2c3d4-0000-4000-8000-000000000001', 'a1b2c3d4-0000-4000-8000-000000000002', 'a1b2c3d4-0000-4000-8000-000000000003', 'a1b2c3d4-0000-4000-8000-000000000004'];
    const linkedin = row({ id: ids[0], code: 'SC01', content_kind: 'post_linkedin', origin_bot: SC, platform: 'LinkedIn', parent_id: null, funnel_stage: 'topo' });
    const carrossel = row({ id: ids[1], code: 'SC02', content_kind: 'carrossel', origin_bot: SC, parent_id: null, funnel_stage: 'meio' });
    const roteiro = row({ id: ids[2], code: 'SC03', content_kind: 'roteiro', origin_bot: SC, parent_id: null, funnel_stage: 'fundo' });
    const gravar = row({ id: ids[3], code: 'SC04', content_kind: 'roteiro', origin_bot: SC, parent_id: null, status: 'Aprovado', funnel_stage: 'fundo' });
    const sfacet = (r: ItemRow) => ({ ...facet(r), funnel_stage: r.funnel_stage ?? null });
    const all = [reels, post(), linkedin, carrossel, roteiro, gravar];
    const deps = () => fakeDeps({ listItems: vi.fn(async () => all), facetRows: vi.fn(async () => all.map(sfacet)) });
    const list = async (body: Record<string, unknown>) => {
      const res = await call({ action: 'list', ...body }, deps());
      return { codes: (res.body.items as any[]).map((i) => i.code), total: (res.body.facets as any).total };
    };

    it('a página do bot vê os três formatos dele, até o post do LinkedIn; o Transacional e a Revisão dos bots não veem nenhum', async () => {
      expect(await list({ origin_bot: SC })).toEqual({ codes: ['SC01', 'SC02', 'SC03'], total: 3 });
      expect(await list({ content_kind: 'post_linkedin' })).toEqual({ codes: ['T01'], total: 1 });
      expect((await list({})).codes).not.toContain('SC02');
    });

    it('roteiro aprovado sai da página e entra na Gravação, como os outros roteiros', async () => {
      expect((await list({ queue: 'gravacao' })).codes).toEqual(['SC04']);
      const aprovados = fakeDeps({ listItems: vi.fn(async () => [gravar]), facetRows: vi.fn(async () => all.map(sfacet)) });
      const res = await call({ action: 'list', origin_bot: SC, status: 'Aprovado' }, aprovados);
      expect(res.body.items).toEqual([]);
    });

    it('filtra pela etapa do funil, e o cartão leva a etapa', async () => {
      expect(await list({ origin_bot: SC, funnel_stage: 'meio' })).toEqual({ codes: ['SC02'], total: 1 });
      const res = await call({ action: 'list', origin_bot: SC }, deps());
      expect((res.body.items as any[]).map((i) => i.funnel_stage)).toEqual(['topo', 'meio', 'fundo']);
    });

    it('etapa fora de topo, meio e fundo é recusada', () => {
      rejects({ action: 'list', funnel_stage: 'lateral' }, /funnel_stage/);
    });

    it('decidir um carrossel acorda o próprio bot (não o Showrunner); aprovado o Victor agenda pelo hub, sem o Social Media', async () => {
      const hooks = { ...HOOKS, [SC]: { url: 'https://bots.example/rotinas/segundo-cerebro', secret: 'whsec_' + btoa('segredo-do-segundo-cerebro-1') } };
      const ajuste = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => ({ ...carrossel, status: 'Ajustar' })) });
      const res = await call({ action: 'review', id: carrossel.id, version: 2, decision: 'adjust', reviewer: 'Victor', comment: 'Gancho mais direto' }, ajuste);
      expect(res.body.notified).toEqual({ [SC]: true });
      const ok = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => ({ ...carrossel, status: 'Aprovado' })) });
      const aprovado = await call({ action: 'review', id: carrossel.id, version: 2, decision: 'approve', reviewer: 'Victor' }, ok);
      expect(aprovado.body.notified).toEqual({ [SC]: true });
    });

    it('o post do LinkedIn dele segue a regra do LinkedIn: a decisão acorda só o bot', async () => {
      const hooks = { ...HOOKS, [SC]: { url: 'https://bots.example/rotinas/segundo-cerebro', secret: 'whsec_' + btoa('segredo-do-segundo-cerebro-1') } };
      const d = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => ({ ...linkedin, status: 'Aprovado' })) });
      const res = await call({ action: 'review', id: linkedin.id, version: 2, decision: 'approve', reviewer: 'Victor' }, d);
      expect(res.body.notified).toEqual({ [SC]: true });
      expect(urls(d)).toEqual(['https://bots.example/rotinas/segundo-cerebro']);
    });
  });

  describe('PlaybookLab: Reels Diagrama e Carrossel Noticia numa página própria, pelo bot', () => {
    const RD = 'Reels Diagrama';
    const CN = 'Carrossel Noticia';
    const diagrama = row({ id: 'b1b2c3d4-0000-4000-8000-000000000001', code: 'RD-2026-12-22', content_kind: 'reels_editado', origin_bot: RD, parent_id: null });
    const noticia = row({ id: 'b1b2c3d4-0000-4000-8000-000000000002', code: 'CN-2026-12-22', content_kind: 'carrossel', origin_bot: CN, parent_id: null });
    const aprovado = row({ id: 'b1b2c3d4-0000-4000-8000-000000000003', code: 'RD-2026-12-21', content_kind: 'reels_editado', origin_bot: RD, parent_id: null, status: 'Aprovado' });
    const all = [reels, post(), diagrama, noticia, aprovado];
    const deps = () => fakeDeps({ listItems: vi.fn(async () => all), facetRows: vi.fn(async () => all.map(facet)) });
    const list = async (body: Record<string, unknown>) => {
      const res = await call({ action: 'list', ...body }, deps());
      return { codes: (res.body.items as any[]).map((i) => i.code), total: (res.body.facets as any).total };
    };

    it('a página PlaybookLab vê só os dois bots e pede ao banco só eles; a Revisão dos bots não vê nenhum', async () => {
      expect((await list({ page: 'playbooklab' })).codes).toEqual(['RD-2026-12-22', 'CN-2026-12-22', 'RD-2026-12-21']);
      const d = deps();
      await call({ action: 'list', page: 'playbooklab' }, d);
      expect((d.listItems as any).mock.calls[0][0]).toMatchObject({ origin_bots: [RD, CN] });
      const revisao = (await list({})).codes;
      expect(revisao).not.toContain('RD-2026-12-22');
      expect(revisao).not.toContain('CN-2026-12-22');
    });

    it('Reels aprovado não entra na fila de Material nem da Edição', async () => {
      expect((await list({ queue: 'material' })).codes).not.toContain('RD-2026-12-21');
      expect((await list({ queue: 'edicao' })).codes).not.toContain('RD-2026-12-22');
    });

    it('página desconhecida é recusada', () => {
      rejects({ action: 'list', page: 'qualquer' }, /page/);
    });

    it('a decisão acorda só o bot dono: nem Showrunner, nem Instagram Magnet, nem Social Media', async () => {
      const hooks = {
        ...HOOKS,
        [RD]: { url: 'https://bots.example/rotinas/reels-diagrama', secret: 'whsec_' + btoa('segredo-do-reels-diagrama-1') },
        [CN]: { url: 'https://bots.example/rotinas/carrossel-noticia', secret: 'whsec_' + btoa('segredo-do-carrossel-noticia') },
      };
      for (const [item, bot, url] of [[diagrama, RD, 'https://bots.example/rotinas/reels-diagrama'], [noticia, CN, 'https://bots.example/rotinas/carrossel-noticia']] as const) {
        const d = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => ({ ...item, status: 'Aprovado' })) });
        const res = await call({ action: 'review', id: item.id, version: 1, decision: 'approve', reviewer: 'Victor' }, d);
        expect(res.status).toBe(200);
        expect(res.body.notified).toEqual({ [bot]: true });
        expect(urls(d)).toEqual([url]);
      }
    });
  });

  describe('cheat sheet: página própria, fora da Revisão dos bots', () => {
    const cheat = (over: Partial<ItemRow> = {}) => post({ id: CHILD, code: 'CS01', content_kind: 'cheat_sheet', origin_bot: 'Cheat Sheet', title: 'One-on-one com o time de vendas', ...over });

    it('a página Cheat sheet vê só o cheat sheet; Transacional e Revisão dos bots não veem', async () => {
      const deps = () => fakeDeps({
        listItems: vi.fn(async () => [reels, post(), cheat()]),
        facetRows: vi.fn(async () => [facet(reels), facet(post()), facet(cheat())]),
      });
      const codes = async (body: Record<string, unknown>) => {
        const res = await call({ action: 'list', ...body }, deps());
        return { codes: (res.body.items as any[]).map((i) => i.code), total: (res.body.facets as any).total };
      };
      expect(await codes({ content_kind: 'cheat_sheet' })).toEqual({ codes: ['CS01'], total: 1 });
      expect(await codes({ content_kind: 'post_linkedin' })).toEqual({ codes: ['T01'], total: 1 });
      expect(await codes({})).toEqual({ codes: ['R03'], total: 1 });
    });

    it('a decisão acorda só o bot dono, nem o Showrunner nem o Social Media', async () => {
      const hooks = { ...HOOKS, 'Cheat Sheet': { url: 'https://bots.example/rotinas/cheat', secret: 'whsec_' + btoa('segredo-do-cheat-sheet-0001') } };
      for (const [decision, status] of [['approve', 'Aprovado'], ['reject', 'Reprovado']] as const) {
        const deps = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => cheat({ status })) });
        const res = await call({ action: 'review', id: CHILD, version: 1, decision, reviewer: 'Victor', comment: decision === 'reject' ? 'Muito genérico' : null }, deps);
        expect(res.status).toBe(200);
        expect(urls(deps)).toEqual(['https://bots.example/rotinas/cheat']);
        expect(res.body.notified).toEqual({ 'Cheat Sheet': true });
        const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
        expect(body).toMatchObject({ event: 'decisao_do_victor', code: 'CS01', content_kind: 'cheat_sheet', decision });
      }
    });
  });

  describe('capas do YouTube: página própria, a decisão vai só para o bot YouTube', () => {
    const capa = (over: Partial<ItemRow> = {}) => post({ id: CHILD, code: 'NI-0A1B2C3D', content_kind: 'capa_youtube', origin_bot: 'YouTube', platform: 'YouTube', title: 'Claude Cowork para vendas', ...over });

    it('a página YouTube vê só as capas; Transacional e Revisão dos bots não veem', async () => {
      const deps = () => fakeDeps({
        listItems: vi.fn(async () => [reels, post(), capa()]),
        facetRows: vi.fn(async () => [facet(reels), facet(post()), facet(capa())]),
      });
      const codes = async (body: Record<string, unknown>) => {
        const res = await call({ action: 'list', ...body }, deps());
        return { codes: (res.body.items as any[]).map((i) => i.code), total: (res.body.facets as any).total };
      };
      expect(await codes({ content_kind: 'capa_youtube' })).toEqual({ codes: ['NI-0A1B2C3D'], total: 1 });
      expect(await codes({ content_kind: 'post_linkedin' })).toEqual({ codes: ['T01'], total: 1 });
      expect(await codes({})).toEqual({ codes: ['R03'], total: 1 });
    });

    it('aprovar acorda só o YouTube, com a capa escolhida', async () => {
      const hooks = { ...HOOKS, YouTube: { url: 'https://bots.example/rotinas/youtube', secret: 'whsec_' + btoa('segredo-do-bot-youtube-0001') } };
      const deps = fakeDeps({ webhooks: hooks, reviewItem: vi.fn(async () => capa({ status: 'Aprovado', cover_path: 'items/x/v1/capa-3.jpg' })) });
      const res = await call({ action: 'review', id: CHILD, version: 1, decision: 'approve', reviewer: 'Victor', comment: 'Capa 3 com o título 3' }, deps);
      expect(res.status).toBe(200);
      expect(urls(deps)).toEqual(['https://bots.example/rotinas/youtube']);
      expect(res.body.notified).toEqual({ YouTube: true });
      const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
      expect(body).toMatchObject({ event: 'decisao_do_victor', code: 'NI-0A1B2C3D', content_kind: 'capa_youtube', decision: 'approve', comment: 'Capa 3 com o título 3' });
    });
  });

  it('Repositórios da Semana tem página própria: a Revisão dos bots não vê nem conta o vídeo dele', async () => {
    const rs = row({ id: CHILD, code: 'RS-2026-12-09', content_kind: 'video_longo', origin_bot: 'Repositórios da Semana', platform: 'YouTube', parent_id: null, title: 'Repositórios da Semana #02' });
    const deps = () => fakeDeps({
      listItems: vi.fn(async () => [reels, rs]),
      facetRows: vi.fn(async () => [facet(reels), facet(rs)]),
    });
    const list = async (body: Record<string, unknown>) => {
      const res = await call({ action: 'list', ...body }, deps());
      const facets = res.body.facets as any;
      return { codes: (res.body.items as any[]).map((i) => i.code), total: facets.total, bots: facets.origin_bots };
    };
    expect(await list({ origin_bot: 'Repositórios da Semana' })).toEqual({ codes: ['RS-2026-12-09'], total: 1, bots: ['Repositórios da Semana'] });
    expect(await list({})).toEqual({ codes: ['R03'], total: 1, bots: [reels.origin_bot] });
  });

  it('pedir ajuste acorda o bot dono do post, não o Showrunner', async () => {
    const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => post({ status: 'Ajustar' })) });
    const res = await call({ action: 'review', id: LI, version: 1, decision: 'adjust', comment: 'Gancho mais curto', reviewer: 'Victor' }, deps);
    expect(res.body.notified).toEqual({ 'Post LinkedIn': true });
    expect(urls(deps)).toEqual([HOOKS['Post LinkedIn'].url]);
    const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
    expect(body).toMatchObject({ event: 'decisao_do_victor', code: 'T01', content_kind: 'post_linkedin', decision: 'adjust', comment: 'Gancho mais curto' });
  });

  it('o aviso leva o estilo escolhido: o path e o número da opção', async () => {
    const styles = [3, 1, 2].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/t/v1/estilo${n}.png`, order: n }));
    const saved = post({ status: 'Ajustar', attachments: styles as any, cover_path: 'items/t/v1/estilo2.png' });
    const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => saved) });
    await call({ action: 'review', id: LI, version: 1, decision: 'adjust', comment: 'GIF nesse estilo', reviewer: 'Victor', cover_path: 'items/t/v1/estilo2.png' }, deps);
    const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
    expect(body).toMatchObject({ cover_path: 'items/t/v1/estilo2.png', style_option: 2 });
  });

  it('sem estilo escolhido o aviso diz null', async () => {
    const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => post({ status: 'Ajustar' })) });
    await call({ action: 'review', id: LI, version: 1, decision: 'adjust', comment: 'x', reviewer: 'Victor' }, deps);
    const body = JSON.parse((deps.postWebhook as any).mock.calls[0][1].body);
    expect(body).toMatchObject({ cover_path: null, style_option: null });
  });

  it('aprovar não acorda o Social Media (ele agenda o Instagram): só avisa o bot dono', async () => {
    const deps = fakeDeps({ webhooks: HOOKS, reviewItem: vi.fn(async () => post({ status: 'Aprovado' })) });
    const res = await call({ action: 'review', id: LI, version: 1, decision: 'approve', comment: null, reviewer: 'Victor' }, deps);
    expect(res.body.notified).toEqual({ 'Post LinkedIn': true });
    expect(urls(deps)).toEqual([HOOKS['Post LinkedIn'].url]);
  });
});

describe('optionsAfterEdit: a copy que ficou no post vira a opção 1', () => {
  it('escolheu a opção 3: ela sobe', () => {
    expect(optionsAfterEdit(['A', 'B', 'C'], 'A', 'C')).toEqual(['C', 'A', 'B']);
  });
  it('editou a opção que estava no post: o texto novo entra no lugar dela, em primeiro', () => {
    expect(optionsAfterEdit(['A', 'B', 'C'], 'B', 'B editada')).toEqual(['B editada', 'A', 'C']);
  });
  it('editou um texto que não era opção: entra em primeiro, até 5', () => {
    expect(optionsAfterEdit(['A', 'B', 'C', 'D', 'E'], 'X', 'Y')).toEqual(['Y', 'A', 'B', 'C', 'D']);
  });
  it('sem opções ou já em primeiro: nada muda', () => {
    expect(optionsAfterEdit([], 'A', 'B')).toBeNull();
    expect(optionsAfterEdit(null, 'A', 'B')).toBeNull();
    expect(optionsAfterEdit(['A', 'B'], 'A', 'A')).toBeNull();
  });
});
