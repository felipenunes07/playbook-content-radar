import { describe, expect, it } from 'vitest';
import { handleInbox, type InboxDeps, parseBotKeys } from './productionInbox.ts';
import { type LifestyleDeps, type LifestyleVoteRow, lifestylePostKey } from './lifestyleInbox.ts';

const KEY = 'radar-lifestyle-chave-teste-0001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY]: 'Radar Lifestyle' }));
const REEL = 'https://www.instagram.com/reel/DgfuRVgAbt-/?igsh=abc';

function fakeDeps(opts: { votes?: LifestyleVoteRow[]; dbError?: { code: string; message: string }; storeThumb?: LifestyleDeps['storeThumb'] } = {}) {
  const calls: Array<{ bot: string; idea: Record<string, unknown> }> = [];
  const voteQueries: Array<{ since: string; limit: number }> = [];
  const lifestyle: LifestyleDeps = {
    upsert: async (bot, idea) => {
      calls.push({ bot, idea });
      if (opts.dbError) throw opts.dbError;
      return { id: 'ls-1', result: calls.length === 1 ? 'created' : 'updated', filled: [] };
    },
    votes: async (since, limit) => {
      voteQueries.push({ since, limit });
      return opts.votes ?? [];
    },
    storeThumb: opts.storeThumb,
  };
  const deps = { keys: KEYS, lifestyle } as unknown as InboxDeps;
  const call = (body: unknown, key = KEY) => handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, deps);
  return { call, calls, voteQueries };
}

describe('lifestylePostKey', () => {
  it.each([
    ['https://www.instagram.com/p/DgfuRVgAbt-/', { platform: 'instagram', key: 'instagram:DgfuRVgAbt-' }],
    ['https://www.instagram.com/brochbuilds/reel/DgfuRVgAbt-/', { platform: 'instagram', key: 'instagram:DgfuRVgAbt-' }],
    [REEL, { platform: 'instagram', key: 'instagram:DgfuRVgAbt-' }],
    ['https://pt.linkedin.com/posts/victorzbaggio_larga-o-emprego-activity-7529630771221864450-RrG5', { platform: 'linkedin', key: 'linkedin:7529630771221864450' }],
    ['https://www.linkedin.com/feed/update/urn:li:activity:7529630771221864450/', { platform: 'linkedin', key: 'linkedin:7529630771221864450' }],
    ['https://www.tiktok.com/@alguem/video/7301234567890123456?lang=pt', { platform: 'tiktok', key: 'tiktok:7301234567890123456' }],
    ['https://youtube.com/shorts/dQw4w9WgXcQ', { platform: 'youtube', key: 'youtube:dQw4w9WgXcQ' }],
    ['https://x.com/alguem/status/1234567890123456789', { platform: 'x', key: 'x:1234567890123456789' }],
  ])('%s', (url, expected) => {
    expect(lifestylePostKey(url)).toMatchObject(expected);
  });

  it.each([
    'https://lnkd.in/p/dWG-tCfY',
    'https://www.instagram.com/brochbuilds/',
    'https://exemplo.com/post/1',
    'ftp://www.instagram.com/p/DgfuRVgAbt-/',
    'nada',
  ])('recusa %s', (url) => {
    expect(lifestylePostKey(url)).toBeNull();
  });
});

describe('upsert_lifestyle_idea', () => {
  it('cria a ideia com a rede e a chave tiradas do link, e o bot tirado da chave', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({
      action: 'upsert_lifestyle_idea',
      idea: {
        post_url: REEL,
        title: 'Lista de skills com isca de comentário',
        author_name: 'Ben Broch',
        format: 'reel',
        likes: 1100,
        comments: 301,
        proposed_angle: 'Victor grava a mesa dele com as 5 skills que usa',
        origin_bot: 'outro nome',
      },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, idea: { id: 'ls-1', result: 'created', platform: 'instagram', post_key: 'instagram:DgfuRVgAbt-' } });
    expect(calls[0].bot).toBe('Radar Lifestyle');
    expect(calls[0].idea).toMatchObject({
      platform: 'instagram',
      post_key: 'instagram:DgfuRVgAbt-',
      post_url: 'https://www.instagram.com/p/DgfuRVgAbt-/',
      format: 'reel',
      likes: 1100,
    });
    expect(calls[0].idea).not.toHaveProperty('origin_bot');
  });

  it('o mesmo post de novo responde 200 (atualizou)', async () => {
    const { call } = fakeDeps();
    await call({ action: 'upsert_lifestyle_idea', idea: { post_url: REEL, title: 'A' } });
    const res = await call({ action: 'upsert_lifestyle_idea', idea: { post_url: REEL, title: 'A' } });
    expect(res.status).toBe(200);
  });

  it.each([
    [{ title: 'sem link' }, 'post_url é obrigatório'],
    [{ post_url: 'https://lnkd.in/p/dWG-tCfY', title: 'x' }, 'post_url não é um link de post'],
    [{ post_url: REEL }, 'title é obrigatório'],
    [{ post_url: REEL, title: 'x', format: 'podcast' }, 'format deve ser'],
    [{ post_url: REEL, title: 'x', likes: -1 }, 'likes deve ser um inteiro ≥ 0'],
    [{ post_url: REEL, title: 'x', thumbnail_url: 'http://a.com/x.jpg' }, 'thumbnail_url deve ser um link https'],
    [{ post_url: REEL, title: 'x', published_at: 'ontem' }, 'published_at deve ser uma data ISO'],
  ])('recusa %j', async (idea, message) => {
    const { call, calls } = fakeDeps();
    const res = await call({ action: 'upsert_lifestyle_idea', idea });
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toContain(message);
    expect(calls).toHaveLength(0);
  });

  it('erro de validação do banco vira 400', async () => {
    const { call } = fakeDeps({ dbError: { code: '23514', message: 'check violado' } });
    const res = await call({ action: 'upsert_lifestyle_idea', idea: { post_url: REEL, title: 'x' } });
    expect(res.status).toBe(400);
  });
});

describe('lifestyle_votes', () => {
  const vote = (over: Partial<LifestyleVoteRow>): LifestyleVoteRow => ({
    id: 'a', platform: 'instagram', post_url: REEL, title: 'T', author_name: null, format: 'reel', proposed_angle: null,
    vote: 'gostei', vote_comment: null, voted_by: 'Victor', voted_at: '2026-12-20T10:00:00.000Z', ...over,
  });

  it('devolve os votos depois de since, com resumo e o próximo since', async () => {
    const { call, voteQueries } = fakeDeps({ votes: [vote({}), vote({ id: 'b', vote: 'nao_gostei', voted_at: '2026-12-21T09:00:00.000Z' }), vote({ id: 'c', vote: null, vote_comment: 'só isso' })] });
    const res = await call({ action: 'lifestyle_votes', since: '2026-12-19T00:00:00Z', limit: 3 });
    expect(res.status).toBe(200);
    expect(voteQueries[0]).toEqual({ since: '2026-12-19T00:00:00.000Z', limit: 3 });
    expect(res.body).toMatchObject({ ok: true, summary: { gostei: 1, nao_gostei: 1, so_comentario: 1 }, has_more: true });
  });

  it('recusa since inválido', async () => {
    const { call } = fakeDeps();
    const res = await call({ action: 'lifestyle_votes', since: 'semana passada' });
    expect(res.status).toBe(400);
  });
});

describe('miniatura do post', () => {
  const idea = { post_url: REEL, title: 'Lista de skills', thumbnail_url: 'https://cdn.instagram.com/x.jpg?oe=expira' };

  it('guarda uma cópia da miniatura e grava o link da cópia (o do CDN expira)', async () => {
    const stored: Array<[string, string]> = [];
    const { call, calls } = fakeDeps({ storeThumb: async (key, url) => { stored.push([key, url]); return 'https://hub/storage/lifestyle/instagram_DgfuRVgAbt-.jpg'; } });
    const res = await call({ action: 'upsert_lifestyle_idea', idea });
    expect(res.status).toBe(201);
    expect(stored).toEqual([['instagram:DgfuRVgAbt-', 'https://cdn.instagram.com/x.jpg?oe=expira']]);
    expect(calls[0].idea.thumbnail_url).toBe('https://hub/storage/lifestyle/instagram_DgfuRVgAbt-.jpg');
  });

  it('se a cópia falhar, a ideia entra com o link original', async () => {
    const { call, calls } = fakeDeps({ storeThumb: async () => { throw new Error('403'); } });
    const res = await call({ action: 'upsert_lifestyle_idea', idea });
    expect(res.status).toBe(201);
    expect(calls[0].idea.thumbnail_url).toBe('https://cdn.instagram.com/x.jpg?oe=expira');
  });
});
