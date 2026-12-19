import { describe, expect, it, vi } from 'vitest';
import { handleRoom, type RoomDeps } from './productionRoom.ts';
import { brasiliaIso, inBrasilia, type VideoDeps } from './videoSchedule.ts';

const ID = '3ea01014-39a4-4def-997f-77b76b069fcd';
const BOT = 'Repositórios da Semana';
const CRON = 'chave-do-cron-de-teste-000000001';
const NOTICE = { item_id: ID, code: 'RS-2030-01-10', scheduled_at: '2030-01-10T14:00:00Z', delivery_id: 'msg_fixo' };
const hook = { url: 'https://bot.test/hook', secret: `whsec_${btoa('segredo-de-teste-0123456789')}` };
const item = (over = {}) => ({
  id: ID, code: NOTICE.code, content_kind: 'video_longo', origin_bot: BOT, title: 'Episódio', status: 'Aprovado',
  version: 1, attachments: [], parent_id: null, created_at: '2029-12-01T00:00:00Z', updated_at: '2029-12-01T00:00:00Z', ...over,
});

function setup(status = 200, over: Partial<RoomDeps> = {}) {
  const videos = {
    get: vi.fn(async () => null),
    schedule: vi.fn(async (_id: string, _by: string, when: string) => ({ status: 'Agendado', scheduled_at: when })),
    cancel: vi.fn(async () => ({ status: 'Aprovado', scheduled_at: null })),
    claimDue: vi.fn(async () => [NOTICE]),
    retry: vi.fn(async () => NOTICE),
    saveNotice: vi.fn(async () => {}),
  } satisfies VideoDeps;
  const posts: { url: string; body: Record<string, unknown>; headers: string }[] = [];
  const empty = vi.fn(async () => []);
  const deps = {
    videos, cronKey: CRON, webhooks: { [BOT]: hook, Showrunner: { ...hook, url: 'https://show.test/hook' } },
    postWebhook: vi.fn(async (url: string, init: { body: string; headers: unknown }) => {
      posts.push({ url, body: JSON.parse(init.body), headers: JSON.stringify(init.headers) });
      return { status };
    }),
    sleep: vi.fn(async () => {}), warn: vi.fn(),
    getItem: vi.fn(async () => item()), getChildren: empty, getVersions: empty, getReviews: empty,
    getProgress: empty, getRequests: empty, signUrls: vi.fn(async () => ({})),
    reviewItem: vi.fn(async () => item()),
    ...over,
  } as unknown as RoomDeps;
  const call = (body: unknown) => handleRoom({ method: 'POST', body: JSON.stringify(body) }, deps);
  return { videos, posts, call };
}

const agendar = { action: 'schedule_video', id: ID, reviewer: 'Felipe', date: '2030-01-10', time: '11:00' };

describe('horário de Brasília', () => {
  it('vira ISO com fuso e recusa data que não existe', () => {
    expect(brasiliaIso('2030-01-10', '11:00')).toBe('2030-01-10T11:00:00-03:00');
    expect(inBrasilia('2030-01-10T01:00:00Z')).toBe('2030-01-09T22:00:00-03:00');
    for (const [d, t] of [['2030-02-30', '11:00'], ['2030-01-10', '24:00'], ['', '11:00'], ['2030-01-10', null]]) expect(brasiliaIso(d, t)).toBeNull();
  });
});

describe('agendar, mudar e cancelar', () => {
  it('agenda no horário escolhido sem avisar o bot antes da hora', async () => {
    const { videos, posts, call } = setup();
    expect(await call(agendar)).toEqual({ status: 200, body: { ok: true, status: 'Agendado', scheduled_at: '2030-01-10T11:00:00-03:00' } });
    expect(videos.schedule).toHaveBeenCalledWith(ID, 'Felipe', '2030-01-10T11:00:00-03:00');
    expect(posts).toEqual([]);
  });

  it('recusa horário passado, pessoa de fora, id ruim e campo extra', async () => {
    const { videos, call } = setup();
    for (const over of [{ date: '2020-01-10' }, { reviewer: 'Outro' }, { id: 'x' }, { scheduled_at: 'x' }, { time: '' }]) {
      expect((await call({ ...agendar, ...over })).status).toBe(400);
    }
    expect(videos.schedule).not.toHaveBeenCalled();
  });

  it('cancela, e responde 501 quando a função ainda não tem o banco novo', async () => {
    const { videos, call } = setup();
    expect((await call({ action: 'cancel_video_schedule', id: ID, reviewer: 'Victor' })).body).toMatchObject({ ok: true, status: 'Aprovado' });
    expect(videos.cancel).toHaveBeenCalledWith(ID, 'Victor');
    expect((await setup(200, { videos: undefined }).call(agendar)).status).toBe(501);
  });
});

describe('aviso na hora marcada', () => {
  it('só com a chave do cron', async () => {
    const { videos, call } = setup();
    for (const cron_key of [undefined, 'errada']) expect((await call({ action: 'fire_video_schedules', cron_key })).status).toBe(401);
    expect(videos.claimDue).not.toHaveBeenCalled();
  });

  it('manda publicar_agora só para o bot, com o horário de Brasília e o número do agendamento', async () => {
    const { videos, posts, call } = setup();
    expect((await call({ action: 'fire_video_schedules', cron_key: CRON })).body).toEqual({ ok: true, fired: [{ code: NOTICE.code, ok: true }] });
    expect(posts).toHaveLength(1);
    expect(posts[0].url).toBe(hook.url);
    expect(posts[0].headers).toContain('msg_fixo');
    expect(posts[0].body).toEqual({
      type: 'publicar_agora', event: 'publicar_agora', timestamp: expect.any(String), code: NOTICE.code,
      content_kind: 'video_longo', scheduled_at: '2030-01-10T11:00:00-03:00', comment: null,
    });
    expect(videos.saveNotice).toHaveBeenCalledWith('msg_fixo', true, null, expect.any(Boolean));
  });

  it.each([503, 504])('%i: repete com o mesmo número e deixa para a próxima rodada', async (status) => {
    const { videos, posts, call } = setup(status);
    await call({ action: 'fire_video_schedules', cron_key: CRON });
    await call({ action: 'fire_video_schedules', cron_key: CRON });
    expect(posts.length).toBeGreaterThan(1);
    expect(posts.every((p) => p.headers.includes('msg_fixo'))).toBe(true);
    expect(videos.saveNotice).toHaveBeenLastCalledWith('msg_fixo', false, expect.any(String), false);
  });

  it('erro que não passa sozinho (401) ou bot sem segredo desiste já', async () => {
    for (const s of [setup(401), setup(200, { webhooks: {} })]) {
      await s.call({ action: 'fire_video_schedules', cron_key: CRON });
      expect(s.videos.saveNotice).toHaveBeenCalledWith('msg_fixo', false, expect.any(String), true);
    }
  });

  it('avisar de novo diz se o bot respondeu', async () => {
    const again = { action: 'retry_video_notice', id: ID, reviewer: 'Felipe' };
    expect((await setup().call(again)).body).toEqual({ ok: true, notified: true });
    expect((await setup(401).call(again)).body).toMatchObject({ ok: true, notified: false, notify_error: expect.any(String) });
  });
});

describe('decisão e tela', () => {
  const review = (decision: string, comment?: string) => ({ action: 'review', id: ID, version: 1, decision, reviewer: 'Felipe', ...(comment ? { comment } : {}) });

  it.each([['adjust', 'ajuste_pedido'], ['reject', 'reprovado']])('%s avisa o bot na hora, sem tirar o aviso do Showrunner', async (decision, event) => {
    const { posts, call } = setup();
    expect((await call(review(decision, 'Trocar a abertura'))).status).toBe(200);
    const mine = posts.filter((p) => p.url === hook.url);
    expect(mine).toHaveLength(1);
    expect(mine[0].body).toMatchObject({ event, code: NOTICE.code, content_kind: 'video_longo', comment: 'Trocar a abertura' });
    expect(mine[0].body).not.toHaveProperty('scheduled_at');
    expect(posts.some((p) => p.url === 'https://show.test/hook')).toBe(true);
  });

  it('aprovar não avisa o bot, e outro vídeo longo segue como era', async () => {
    const a = setup();
    await a.call(review('approve'));
    expect(a.posts.some((p) => p.url === hook.url)).toBe(false);
    const b = setup(200, { reviewItem: vi.fn(async () => item({ origin_bot: 'Reels Editor' })) } as unknown as Partial<RoomDeps>);
    await b.call(review('adjust', 'x'));
    expect(b.posts.some((p) => p.url === hook.url)).toBe(false);
  });

  it('get traz o agendamento só neste tipo', async () => {
    const get = { action: 'get', id: ID };
    expect((await setup().call(get)).body.item).toHaveProperty('video_schedule', null);
    const outro = setup(200, { getItem: vi.fn(async () => item({ origin_bot: 'Showrunner' })) } as unknown as Partial<RoomDeps>);
    expect((await outro.call(get)).body.item).not.toHaveProperty('video_schedule');
  });
});
