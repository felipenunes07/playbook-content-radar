// Fase 4: ações de saída da production-inbox (feed, list_approved,
// mark_scheduled, mark_published). O ciclo completo contra um Postgres de
// verdade está em supabase/tests/salaProducaoFase4.ciclo.test.ts.
import { describe, expect, it } from 'vitest';
import {
  type ApprovedItem,
  type FeedRow,
  handleInbox,
  InboxError,
  type InboxDeps,
  isoDateTime,
  type MarkedItem,
  parseBotKeys,
  parseInboxRequest,
  SIGNED_URL_TTL_SECONDS,
} from './productionInbox.ts';

const KEY_SOCIAL = 'social-media-chave-de-teste-0001';
const KEY_REELS = 'reels-editor-chave-de-teste-0001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_SOCIAL]: 'Social Media', [KEY_REELS]: 'Reels Editor' }));
const ITEM_ID = '3ea01014-39a4-4def-997f-77b76b069fcd';

const row = (n: number, over: Partial<FeedRow> = {}): FeedRow => ({
  review_id: `r${n}`, created_at: `2026-12-0${n}T10:00:00.123456+00:00`, decision: 'adjust', comment: 'Gancho mais curto',
  reviewer: 'Victor', version: 1, item_id: ITEM_ID, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor',
  title: 'R03', status: 'Ajustar', ...over,
});

function fakeDeps(opts: {
  feed?: FeedRow[];
  approved?: ApprovedItem[];
  markError?: { code: string; message: string };
} = {}) {
  const feedCalls: Array<{ since: string; originBot: string | null; limit: number }> = [];
  const markCalls: Array<{ bot: string; action: string; code: string; value: string }> = [];
  const signCalls: Array<{ paths: string[]; ttl: number }> = [];
  const marked = (over: Partial<MarkedItem>): MarkedItem => ({
    id: ITEM_ID, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', version: 2,
    status: 'Agendado', scheduled_at: null, published_url: null, ...over,
  });
  const deps: InboxDeps = {
    keys: KEYS,
    findItem: async () => null,
    upsertItem: async () => { throw new Error('não usado'); },
    createSignedUploadUrl: async () => { throw new Error('não usado'); },
    statObject: async () => null,
    uuid: () => 'x',
    feed: async (since, originBot, limit) => {
      feedCalls.push({ since, originBot, limit });
      return (opts.feed ?? []).filter((r) => originBot === null || r.origin_bot === originBot).slice(0, limit);
    },
    requests: async () => [],
    listApproved: async (limit) => (opts.approved ?? []).slice(0, limit),
    createSignedUrls: async (paths, ttl) => {
      signCalls.push({ paths, ttl });
      return Object.fromEntries(paths.map((p) => [p, `https://exemplo.supabase.co/storage/v1/object/sign/bot-deliveries/${p}?token=t`]));
    },
    markScheduled: async (bot, key, at) => {
      markCalls.push({ bot, action: 'scheduled', code: key.code, value: at });
      if (opts.markError) throw opts.markError;
      return marked({ status: 'Agendado', scheduled_at: '2026-12-10T15:00:00+00:00' });
    },
    markPublished: async (bot, key, url) => {
      markCalls.push({ bot, action: 'published', code: key.code, value: url });
      if (opts.markError) throw opts.markError;
      return marked({ status: 'Published', published_url: url });
    },
  };
  return { deps, feedCalls, markCalls, signCalls };
}

const call = (deps: InboxDeps, body: unknown, botKey: string | null = KEY_SOCIAL) =>
  handleInbox({ method: 'POST', botKey, body: JSON.stringify(body) }, deps);

const rejects = (payload: unknown, message: RegExp) => {
  expect(() => parseInboxRequest(payload)).toThrow(InboxError);
  expect(() => parseInboxRequest(payload)).toThrow(message);
};

describe('productionInbox: feed', () => {
  const feed = [row(1), row(2, { origin_bot: 'Showrunner', code: 'R04' }), row(3, { decision: 'approve', comment: null, status: 'Aprovado' })];

  it('ajuste de edição traz cada ajuste com o minuto e o link do print', async () => {
    const { deps } = fakeDeps({ feed });
    deps.editNotes = async (reviewIds) => (reviewIds.includes('r1')
      ? [{ review_id: 'r1', at_seconds: 4, comment: 'Corta o respiro', author: 'Victor', image_path: `edit-notes/${ITEM_ID}/a.png` },
        { review_id: 'r1', at_seconds: null, comment: 'Música alta', author: 'Felipe', image_path: null }]
      : []);
    const res = await call(deps, { action: 'feed', since: '2026-12-01T00:00:00Z' }, KEY_REELS);
    const [r1, r3] = res.body.items as Array<FeedRow & { notes?: unknown[] }>;
    expect(r1.notes).toEqual([
      { at_seconds: 4, at: '0:04', comment: 'Corta o respiro', author: 'Victor', image_url: `https://exemplo.supabase.co/storage/v1/object/sign/bot-deliveries/edit-notes/${ITEM_ID}/a.png?token=t` },
      { at_seconds: null, at: null, comment: 'Música alta', author: 'Felipe', image_url: null },
    ]);
    expect(r3).not.toHaveProperty('notes');
  });

  it('sem chave → 401', async () => {
    const { deps, feedCalls } = fakeDeps({ feed });
    expect((await call(deps, { action: 'feed', since: '2026-12-01' }, null)).status).toBe(401);
    expect(feedCalls).toHaveLength(0);
  });

  it('padrão: só os itens do próprio bot, limite 50, next_since = created_at do último', async () => {
    const { deps, feedCalls } = fakeDeps({ feed });
    const res = await call(deps, { action: 'feed', since: '2026-12-01T00:00:00Z' }, KEY_REELS);
    expect(res.status).toBe(200);
    expect(feedCalls[0]).toEqual({ since: '2026-12-01T00:00:00Z', originBot: 'Reels Editor', limit: 50 });
    expect((res.body.items as FeedRow[]).map((r) => r.review_id)).toEqual(['r1', 'r3']);
    expect(res.body.next_since).toBe('2026-12-03T10:00:00.123456+00:00');
    expect(res.body.has_more).toBe(false);
  });

  it('all:true devolve todos; bot filtra por outro bot', async () => {
    const all = fakeDeps({ feed });
    const res = await call(all.deps, { action: 'feed', since: '2026-12-01', all: true });
    expect(all.feedCalls[0].originBot).toBeNull();
    expect(res.body.items).toHaveLength(3);
    const um = fakeDeps({ feed });
    await call(um.deps, { action: 'feed', since: '2026-12-01', bot: 'Showrunner' });
    expect(um.feedCalls[0].originBot).toBe('Showrunner');
  });

  it('sem novidade: next_since repete o since (sem perder microssegundos)', async () => {
    const { deps } = fakeDeps();
    const since = '2026-12-03T10:00:00.123456+00:00';
    const res = await call(deps, { action: 'feed', since });
    expect(res.body).toEqual({ ok: true, items: [], next_since: since, has_more: false });
  });

  it('página cheia → has_more', async () => {
    const { deps } = fakeDeps({ feed });
    const res = await call(deps, { action: 'feed', since: '2026-12-01', all: true, limit: 2 });
    expect(res.body.has_more).toBe(true);
    expect(res.body.next_since).toBe(feed[1].created_at);
  });

  it('valida since, limit, all e bot', () => {
    rejects({ action: 'feed' }, /since deve ser uma data ISO/);
    rejects({ action: 'feed', since: 'ontem' }, /since/);
    rejects({ action: 'feed', since: '2026-13-45' }, /since/);
    rejects({ action: 'feed', since: '2026-12-01', limit: 0 }, /limit deve ser/);
    rejects({ action: 'feed', since: '2026-12-01', limit: 201 }, /limit deve ser/);
    rejects({ action: 'feed', since: '2026-12-01', all: 'sim' }, /all deve ser/);
    rejects({ action: 'feed', since: '2026-12-01', all: true, bot: 'X' }, /bot ou all/);
    expect(parseInboxRequest({ action: 'feed', since: '2026-12-01', limit: 200 })).toMatchObject({ limit: 200 });
  });
});

describe('productionInbox: list_approved', () => {
  const mp4 = `items/${ITEM_ID}/v2/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4`;
  const capa = `items/${ITEM_ID}/v2/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.jpg`;
  const approved: ApprovedItem[] = [{
    id: ITEM_ID, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03 Reel',
    platform: 'Instagram', caption: 'Legenda', publish_date: '2026-12-10', publish_time: '11:00', version: 2,
    attachments: [
      { kind: 'image', provider: 'storage', path: capa, mime: 'image/jpeg', order: 1 },
      { kind: 'video', provider: 'storage', path: mp4, mime: 'video/mp4', order: 0, width: 1080, height: 1920, duration_s: 44.8 },
    ],
  }, {
    id: 'v01', code: 'V01', content_kind: 'video_longo', origin_bot: 'Showrunner', title: 'V01', platform: 'YouTube',
    caption: null, publish_date: null, version: 1,
    attachments: [{ kind: 'link', provider: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ', cover_url: 'https://i.ytimg.com/x.jpg', order: 0 }],
  }];

  it('devolve os aprovados com legenda, data sugerida e mídias na ordem com link assinado de 1 h', async () => {
    const { deps, signCalls } = fakeDeps({ approved });
    const res = await call(deps, { action: 'list_approved' });
    expect(res.status).toBe(200);
    expect(res.body.expires_in).toBe(3600);
    expect(signCalls).toEqual([{ paths: [mp4, capa], ttl: SIGNED_URL_TTL_SECONDS }]);
    const [reel, longo] = res.body.items as Array<Record<string, any>>;
    expect(reel).toMatchObject({ code: 'R03', content_kind: 'reels_editado', title: 'R03 Reel', caption: 'Legenda', publish_date: '2026-12-10', publish_time: '11:00', version: 2 });
    expect(longo.publish_time).toBeNull();
    expect(reel.media.map((m: any) => m.path)).toEqual([mp4, capa]);
    expect(reel.media[0]).toMatchObject({ kind: 'video', mime: 'video/mp4', width: 1080, duration_s: 44.8 });
    expect(reel.media[0].url).toMatch(/^https:\/\/.*\/object\/sign\/bot-deliveries\/items\//);
    expect(longo.media).toEqual([{ kind: 'link', provider: 'youtube', order: 0, mime: null, width: null, height: null, url: 'https://youtu.be/dQw4w9WgXcQ', cover_url: 'https://i.ytimg.com/x.jpg' }]);
  });

  it('capa escolhida vem primeiro (role cover); opções não escolhidas ficam de fora', async () => {
    const card = (n: number) => `items/${ITEM_ID}/v1/0000000${n}-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`;
    const opt = (n: number) => `items/${ITEM_ID}/v1/1111111${n}-aaaa-4aaa-8aaa-aaaaaaaaaaaa.png`;
    const carrossel: ApprovedItem = {
      id: ITEM_ID, code: 'C12', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', title: 'C12',
      platform: 'Instagram', caption: null, publish_date: null, publish_mode: 'agora', version: 1, cover_path: opt(2),
      attachments: [
        { kind: 'image', provider: 'storage', path: card(2), order: 2 },
        { kind: 'image', provider: 'storage', path: opt(1), order: 1, role: 'cover_option' },
        { kind: 'image', provider: 'storage', path: card(1), order: 1 },
        { kind: 'image', provider: 'storage', path: opt(2), order: 2, role: 'cover_option' },
      ],
    };
    const { deps, signCalls } = fakeDeps({ approved: [carrossel] });
    const res = await call(deps, { action: 'list_approved' });
    const [item] = res.body.items as Array<Record<string, any>>;
    expect(item.cover_path).toBe(opt(2));
    expect(item.media.map((m: any) => [m.path, m.role ?? null])).toEqual([[opt(2), 'cover'], [card(1), null], [card(2), null]]);
    expect(signCalls[0].paths).not.toContain(opt(1));
  });

  it('sem capa escolhida: só os cards, e cover_path null', async () => {
    const { deps } = fakeDeps({ approved: [{ ...approved[0], cover_path: 'items/x/v1/nao-e-opcao.png' }] });
    const res = await call(deps, { action: 'list_approved' });
    const [item] = res.body.items as Array<Record<string, any>>;
    expect(item.cover_path).toBeNull();
    expect(item.media.map((m: any) => m.path)).toEqual([mp4, capa]);
  });

  it('Repositórios da Semana aprovado não entra: quem posta na comunidade é o bot dele', async () => {
    const rs: ApprovedItem = { ...approved[1], id: 'rs', code: 'RS-2026-12-09', origin_bot: 'Repositórios da Semana', publish_date: '2026-12-11' };
    const { deps } = fakeDeps({ approved: [rs, approved[0]] });
    const res = await call(deps, { action: 'list_approved' });
    expect((res.body.items as Array<{ code: string }>).map((i) => i.code)).toEqual(['R03']);
  });

  it('roteiro aprovado não entra: é só texto, não vai para o Instagram', async () => {
    const roteiro: ApprovedItem = { ...approved[1], id: 'r10', code: 'R10', content_kind: 'roteiro', attachments: [] };
    const { deps } = fakeDeps({ approved: [roteiro, approved[0]] });
    const res = await call(deps, { action: 'list_approved' });
    expect((res.body.items as Array<{ code: string }>).map((i) => i.code)).toEqual(['R03']);
  });

  it('Reels sem dia escolhido no hub não entra: o Social Media só agenda o que tem dia', async () => {
    const semDia: ApprovedItem = { ...approved[0], id: 'r19', code: 'R19', publish_date: null, publish_time: null };
    const { deps } = fakeDeps({ approved: [semDia, approved[0], approved[1]] });
    const res = await call(deps, { action: 'list_approved' });
    expect((res.body.items as Array<{ code: string }>).map((i) => i.code)).toEqual(['R03', 'V01']);
  });

  it.each(['post_tweet', 'carrossel', 'reels_avatar'])('%s: só entra com a escolha do time, e publish_mode diz se é agora ou no dia', async (kind) => {
    const post = (code: string, over: Partial<ApprovedItem> = {}): ApprovedItem => ({ ...approved[1], id: code, code, content_kind: kind, publish_date: null, ...over });
    const { deps } = fakeDeps({ approved: [
      post('SEM', { publish_date: '2026-12-11' }), // dia sugerido pelo bot não é escolha do time
      post('JA', { publish_mode: 'agora' }),
      post('DIA', { publish_mode: 'agendar', publish_date: '2026-12-20', publish_time: '09:30' }),
    ] });
    const res = await call(deps, { action: 'list_approved' });
    expect((res.body.items as any[]).map((i) => [i.code, i.publish_mode, i.publish_date, i.publish_time])).toEqual([
      ['JA', 'agora', null, null], ['DIA', 'agendar', '2026-12-20', '09:30'],
    ]);
  });

  it('LinkedIn aprovado não entra; Reels com dia sai como agendar e vídeo longo fica sem modo', async () => {
    const linkedin = ['post_linkedin', 'post_linkedin_fundo'].map((kind): ApprovedItem => ({ ...approved[1], id: kind, code: kind, content_kind: kind, publish_mode: 'agora' }));
    const { deps } = fakeDeps({ approved: [...linkedin, approved[0], approved[1]] });
    const res = await call(deps, { action: 'list_approved' });
    expect((res.body.items as any[]).map((i) => [i.code, i.publish_mode])).toEqual([['R03', 'agendar'], ['V01', null]]);
  });

  it('sem mídia do bucket não pede link assinado; qualquer bot pode listar', async () => {
    const { deps, signCalls } = fakeDeps({ approved: [approved[1]] });
    const res = await call(deps, { action: 'list_approved' }, KEY_REELS);
    expect(res.status).toBe(200);
    expect(signCalls).toHaveLength(0);
  });

  it('limit entre 1 e 100', () => {
    rejects({ action: 'list_approved', limit: 101 }, /limit deve ser/);
    expect(parseInboxRequest({ action: 'list_approved' })).toEqual({ action: 'list_approved', limit: 50 });
  });
});

describe('productionInbox: mark_scheduled e mark_published', () => {
  const key = { code: 'R03', content_kind: 'reels_editado' };

  it('qualquer bot com chave marca; o bot vem da chave', async () => {
    const { deps, markCalls } = fakeDeps();
    const res = await call(deps, { action: 'mark_scheduled', ...key, scheduled_at: '2026-12-10T12:00:00-03:00', bot: 'Outro' });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ status: 'Agendado', scheduled_at: '2026-12-10T15:00:00+00:00' });
    expect(markCalls).toEqual([{ bot: 'Social Media', action: 'scheduled', code: 'R03', value: '2026-12-10T12:00:00-03:00' }]);
    const pub = await call(deps, { action: 'mark_published', ...key, published_url: 'https://www.instagram.com/reel/ABC/' });
    expect(pub.body.item).toMatchObject({ status: 'Published', published_url: 'https://www.instagram.com/reel/ABC/' });
  });

  it('status errado no banco (55000) → 409 com a mensagem; item inexistente → 404', async () => {
    const msg = 'item R03 (reels_editado) está Aguardando Victor; só Aprovado ou Agendado pode ser agendado';
    const res = await call(fakeDeps({ markError: { code: '55000', message: msg } }).deps,
      { action: 'mark_scheduled', ...key, scheduled_at: '2026-12-10T12:00:00Z' });
    expect(res).toEqual({ status: 409, body: { ok: false, error: msg } });
    const nf = await call(fakeDeps({ markError: { code: 'P0002', message: 'não existe' } }).deps,
      { action: 'mark_published', ...key, published_url: 'https://instagram.com/p/x' });
    expect(nf.status).toBe(404);
  });

  it('scheduled_at precisa de hora e fuso', () => {
    for (const bad of [undefined, '2026-12-10', '2026-12-10T12:00', '2026-12-10T12:00:00', 'amanhã', '2026-12-10T12:00:00-03']) {
      rejects({ action: 'mark_scheduled', ...key, scheduled_at: bad }, /scheduled_at deve ser data e hora ISO com fuso/);
    }
    for (const ok of ['2026-12-10T12:00:00Z', '2026-12-10T12:00-03:00', '2026-12-10T12:00:00.5+0000', '2026-12-10 12:00:00-0300']) {
      expect(isoDateTime(ok, 'x', true)).toBe(ok);
    }
  });

  it('published_url precisa ser https', () => {
    rejects({ action: 'mark_published', ...key }, /published_url é obrigatório/);
    rejects({ action: 'mark_published', ...key, published_url: 'http://instagram.com/p/x' }, /https:\/\//);
    rejects({ action: 'mark_published', ...key, published_url: 'javascript:alert(1)' }, /published_url/);
    rejects({ action: 'mark_published', ...key, published_url: 'https://user:senha@instagram.com/p/x' }, /usuário e senha/);
  });

  it('code e content_kind obrigatórios', () => {
    rejects({ action: 'mark_published', content_kind: 'reels_editado', published_url: 'https://x.com' }, /code é obrigatório/);
    rejects({ action: 'mark_scheduled', code: 'R03', content_kind: 'story', scheduled_at: '2026-12-10T12:00:00Z' }, /content_kind/);
  });
});

describe('productionInbox: material do Reels (Instagram Magnet)', () => {
  const KEY_MAG = 'instagram-magnet-chave-de-teste-01';
  const keys = parseBotKeys(JSON.stringify({ [KEY_SOCIAL]: 'Social Media', [KEY_REELS]: 'Reels Editor', [KEY_MAG]: 'Instagram Magnet' }));
  const entregue = {
    item_id: ITEM_ID, code: 'R03', title: 'R03 Reel', version: 2, status: 'Aprovado', publish_date: '2026-12-10', cover_path: null,
    notion_url: 'https://playbook.notion.site/r03', keyword: 'CURSOR', delivered_at: '2026-12-09T15:00:00Z',
  };
  const setup = (over: Partial<InboxDeps> = {}) => {
    const { deps } = fakeDeps();
    const calls: unknown[] = [];
    const avisos: unknown[] = [];
    Object.assign(deps, {
      keys,
      deliverMaterial: async (...args: unknown[]) => { calls.push(args); return entregue; },
      notifyScheduler: async (payload: unknown) => { avisos.push(payload); return true; },
      ...over,
    });
    return { deps, calls, avisos };
  };

  it('deliver_material: grava o link e acorda o Social Media com tudo para agendar', async () => {
    const { deps, calls, avisos } = setup();
    const res = await call(deps, { action: 'deliver_material', code: 'R03', notion_url: 'https://playbook.notion.site/r03', keyword: 'cursor' }, KEY_MAG);
    expect(res.status).toBe(200);
    expect(calls).toEqual([['Instagram Magnet', 'R03', 'https://playbook.notion.site/r03', 'cursor']]);
    expect(res.body).toMatchObject({ ok: true, notified: true, material: { code: 'R03', notion_url: 'https://playbook.notion.site/r03', keyword: 'CURSOR' } });
    expect(avisos).toEqual([{
      type: 'aprovado_para_agendar', event: 'aprovado_para_agendar', timestamp: expect.any(String), item_id: ITEM_ID, code: 'R03',
      content_kind: 'reels_editado', title: 'R03 Reel', version: 2, publish_date: '2026-12-10', cover_path: null,
      notion_url: 'https://playbook.notion.site/r03', keyword: 'CURSOR',
    }]);
  });

  it('deliver_material sem dia escolhido: grava o link e não acorda o Social Media', async () => {
    const { deps, avisos } = setup({ deliverMaterial: async () => ({ ...entregue, publish_date: null }) });
    const res = await call(deps, { action: 'deliver_material', code: 'R03', notion_url: 'https://playbook.notion.site/r03', keyword: 'cursor' }, KEY_MAG);
    expect(res.body).toMatchObject({ ok: true, notified: false });
    expect(avisos).toEqual([]);
  });

  it('deliver_material: só o Instagram Magnet entrega; link https; erros do banco', async () => {
    const { deps } = setup();
    expect((await call(deps, { action: 'deliver_material', code: 'R03', notion_url: 'https://n.so/x' }, KEY_REELS)).status).toBe(403);
    expect((await call(deps, { action: 'deliver_material', code: 'R03', notion_url: 'http://n.so/x' }, KEY_MAG)).status).toBe(400);
    const travado = setup({ deliverMaterial: async () => { throw { code: '55000', message: 'o vídeo R03 está Aguardando Victor' }; } });
    const r = await call(travado.deps, { action: 'deliver_material', code: 'R03', notion_url: 'https://n.so/x' }, KEY_MAG);
    expect(r.status).toBe(409);
    expect(travado.avisos).toEqual([]);
    const sumido = setup({ deliverMaterial: async () => { throw { code: 'P0002', message: 'não há vídeo editado com o code R99' }; } });
    expect((await call(sumido.deps, { action: 'deliver_material', code: 'R99', notion_url: 'https://n.so/x' }, KEY_MAG)).status).toBe(404);
  });

  it('set_automation: o Social Media conta ao hub como montou a regra do Gaio', async () => {
    const gravados: unknown[] = [];
    const { deps } = setup({ setAutomation: async (...args: unknown[]) => { gravados.push(args); return { status: 'rascunho' } as never; } });
    const dm = {
      action: 'set_automation', code: 'R03', workflow_id: 'wf-1', keyword: 'cursor', dm_text: 'Oi, {{first_name}}! Aqui está.',
      button_label: 'Abrir material', button_url: 'https://playbook.notion.site/r03', scope: 'qualquer_post', status: 'rascunho',
    };
    const res = await call(deps, dm, KEY_SOCIAL);
    expect(res.status).toBe(200);
    expect(gravados).toEqual([['Social Media', 'R03', {
      tool: 'Gaio', workflow_id: 'wf-1', keyword: 'cursor', dm_text: 'Oi, {{first_name}}! Aqui está.', button_label: 'Abrir material',
      button_url: 'https://playbook.notion.site/r03', comment_reply: null, scope: 'qualquer_post', status: 'rascunho',
    }]]);
    expect((await call(deps, dm, KEY_MAG)).status).toBe(403);
    expect((await call(deps, { ...dm, dm_text: '' }, KEY_SOCIAL)).status).toBe(400);
    expect((await call(deps, { ...dm, button_url: 'http://x.com' }, KEY_SOCIAL)).status).toBe(400);
    expect((await call(deps, { ...dm, scope: 'tudo' }, KEY_SOCIAL)).status).toBe(400);
    expect((await call(deps, { ...dm, status: 'talvez' }, KEY_SOCIAL)).status).toBe(400);
  });

  it('list_approved: vídeo editado só entra com material, e leva o link e a palavra-chave', async () => {
    const { deps } = fakeDeps({ approved: [
      { id: ITEM_ID, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03', platform: 'Instagram', caption: 'L', publish_date: '2026-12-12', version: 2, attachments: [] },
      { id: 'sem', code: 'R04', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R04', platform: 'Instagram', caption: 'L', publish_date: '2026-12-12', version: 1, attachments: [] },
      { id: 'car', code: 'C01', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', title: 'C01', platform: 'Instagram', caption: 'L', publish_date: null, publish_mode: 'agora', version: 1, attachments: [] },
    ] });
    deps.materials = async () => [{ item_id: ITEM_ID, notion_url: 'https://playbook.notion.site/r03', keyword: 'CURSOR' }];
    const res = await call(deps, { action: 'list_approved' });
    const items = res.body.items as Array<Record<string, any>>;
    expect(items.map((i) => i.code)).toEqual(['R03', 'C01']);
    expect(items[0].material).toEqual({ notion_url: 'https://playbook.notion.site/r03', keyword: 'CURSOR' });
    expect(items[1].material).toBeNull();
  });
});
