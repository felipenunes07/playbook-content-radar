import { describe, expect, it } from 'vitest';
import { handleInbox, type InboxDeps, parseBotKeys } from './productionInbox.ts';
import { type YoutubeDeps, type YoutubeVoteRow, youtubeVideoKey } from './youtubeInbox.ts';

const KEY = 'radar-de-conteudo-chave-teste-01';
const KEYS = parseBotKeys(JSON.stringify({ [KEY]: 'Radar de Conteúdo' }));
const VIDEO = 'https://youtu.be/dQw4w9WgXcQ?si=abc';

function fakeDeps(opts: { votes?: YoutubeVoteRow[]; dbError?: { code: string; message: string } } = {}) {
  const calls: Array<{ bot: string; idea: Record<string, unknown> }> = [];
  const voteQueries: Array<{ since: string; limit: number }> = [];
  const youtube: YoutubeDeps = {
    upsert: async (bot, idea) => {
      calls.push({ bot, idea });
      if (opts.dbError) throw opts.dbError;
      return { id: 'yt-1', result: calls.length === 1 ? 'created' : 'updated', filled: [] };
    },
    votes: async (since, limit) => {
      voteQueries.push({ since, limit });
      return opts.votes ?? [];
    },
  };
  const deps = { keys: KEYS, youtube } as unknown as InboxDeps;
  const call = (body: unknown, key = KEY) => handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, deps);
  return { call, calls, voteQueries };
}

describe('youtubeVideoKey', () => {
  it.each([
    ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'dQw4w9WgXcQ'],
    ['https://youtu.be/dQw4w9WgXcQ?si=x', 'dQw4w9WgXcQ'],
    ['https://youtube.com/shorts/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://m.youtube.com/watch?v=dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
    ['https://www.youtube.com/live/dQw4w9WgXcQ', 'dQw4w9WgXcQ'],
  ])('%s → %s', (url, key) => expect(youtubeVideoKey(url)).toBe(key));

  it.each([
    'https://www.youtube.com/@canal',
    'https://www.youtube.com/watch?v=curto',
    'https://vimeo.com/123',
    'https://notyoutube.com/watch?v=dQw4w9WgXcQ',
    'dQw4w9WgXcQ',
  ])('recusa %s', (url) => expect(youtubeVideoKey(url)).toBeNull());
});

describe('upsert_youtube_idea', () => {
  it('grava com o bot da chave, link limpo, capa padrão e fator calculado', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({
      action: 'upsert_youtube_idea',
      idea: { video_url: VIDEO, title: ' Agente que fecha vendas ', channel_name: 'Canal X', views: 90000, channel_avg_views: 20000, proposed_angle: 'Ângulo B2B' },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, idea: { id: 'yt-1', result: 'created', video_key: 'dQw4w9WgXcQ', outlier_factor: 4.5 } });
    expect(calls[0]).toEqual({
      bot: 'Radar de Conteúdo',
      idea: {
        video_key: 'dQw4w9WgXcQ',
        video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        title: 'Agente que fecha vendas',
        thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
        channel_name: 'Canal X',
        views: 90000,
        channel_avg_views: 20000,
        outlier_factor: 4.5,
        proposed_angle: 'Ângulo B2B',
      },
    });
  });

  it('o fator enviado pelo bot vale mais que o calculado', async () => {
    const { call, calls } = fakeDeps();
    await call({ action: 'upsert_youtube_idea', idea: { video_url: VIDEO, title: 't', views: 100, channel_avg_views: 10, outlier_factor: 3.256 } });
    expect(calls[0].idea.outlier_factor).toBe(3.26);
  });

  it('mesmo vídeo de novo responde 200 updated', async () => {
    const { call } = fakeDeps();
    await call({ action: 'upsert_youtube_idea', idea: { video_url: VIDEO, title: 't' } });
    const res = await call({ action: 'upsert_youtube_idea', idea: { video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', title: 't' } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ idea: { result: 'updated' } });
  });

  it.each([
    [{ title: 't' }, /video_url/],
    [{ video_url: 'https://www.youtube.com/@canal', title: 't' }, /link de vídeo/],
    [{ video_url: VIDEO }, /title/],
    [{ video_url: VIDEO, title: 't', views: -1 }, /views/],
    [{ video_url: VIDEO, title: 't', outlier_factor: 'alto' }, /outlier_factor/],
    [{ video_url: VIDEO, title: 't', thumbnail_url: 'http://x.com/a.jpg' }, /thumbnail_url/],
    [{ video_url: VIDEO, title: 't', published_at: 'ontem' }, /published_at/],
  ])('recusa %j', async (idea, msg) => {
    const { call, calls } = fakeDeps();
    const res = await call({ action: 'upsert_youtube_idea', idea });
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toMatch(msg);
    expect(calls).toHaveLength(0);
  });

  it('chave errada: 401 e nada gravado', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({ action: 'upsert_youtube_idea', idea: { video_url: VIDEO, title: 't' } }, 'outra-chave-qualquer-0000000');
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('erro de validação do banco vira 400', async () => {
    const { call } = fakeDeps({ dbError: { code: '22023', message: 'video_key inválido' } });
    const res = await call({ action: 'upsert_youtube_idea', idea: { video_url: VIDEO, title: 't' } });
    expect(res).toEqual({ status: 400, body: { ok: false, error: 'video_key inválido' } });
  });
});

describe('youtube_votes', () => {
  const row = (over: Partial<YoutubeVoteRow>): YoutubeVoteRow => ({
    id: 'a', video_url: 'u', title: 't', channel_name: null, views: null, outlier_factor: null, proposed_angle: null,
    vote: 'gostei', vote_comment: null, voted_by: 'Victor', voted_at: '2026-12-08T10:00:00.000Z', ...over,
  });

  it('devolve os votos, o resumo e de onde continuar', async () => {
    const votes = [row({ id: 'a' }), row({ id: 'b', vote: 'nao_gostei', vote_comment: 'muito técnico', voted_at: '2026-12-08T11:00:00.000Z' })];
    const { call, voteQueries } = fakeDeps({ votes });
    const res = await call({ action: 'youtube_votes', since: '2026-12-01T00:00:00Z', limit: 2 });
    expect(voteQueries).toEqual([{ since: '2026-12-01T00:00:00.000Z', limit: 2 }]);
    expect(res).toEqual({
      status: 200,
      body: { ok: true, summary: { gostei: 1, nao_gostei: 1, so_comentario: 0 }, votes, next_since: '2026-12-08T11:00:00.000Z', has_more: true },
    });
  });

  it('sem since lê tudo; limite padrão 100', async () => {
    const { call, voteQueries } = fakeDeps();
    const res = await call({ action: 'youtube_votes' });
    expect(voteQueries).toEqual([{ since: '1970-01-01T00:00:00.000Z', limit: 100 }]);
    expect(res.body).toMatchObject({ votes: [], next_since: null, has_more: false });
  });

  it('recusa since e limit inválidos', async () => {
    const { call } = fakeDeps();
    expect((await call({ action: 'youtube_votes', since: 'semana passada' })).status).toBe(400);
    expect((await call({ action: 'youtube_votes', limit: 0 })).status).toBe(400);
  });
});
