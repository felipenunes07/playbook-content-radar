import { describe, expect, it } from 'vitest';
import { type IdeaDeps, ideaUploadPath, IdeaError, MAX_IDEA_IMAGE_BYTES, parseIdeaRequest } from './ideaInbox.ts';
import { handleInbox, type InboxDeps, parseBotKeys } from './productionInbox.ts';

const KEY = 'garimpo-linkedin-chave-teste-01';
const KEYS = parseBotKeys(JSON.stringify({ [KEY]: 'Garimpo LinkedIn' }));
const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const POST = 'https://www.linkedin.com/posts/fulano_tema-activity-7499999999999999999-AbCd';

function fakeDeps(opts: { objects?: Record<string, { size: number; mime: string | null }>; dbError?: { code: string; message: string } } = {}) {
  const calls: Array<{ bot: string; idea: Record<string, unknown> }> = [];
  const ideas: IdeaDeps = {
    upsertIdea: async (bot, idea) => {
      calls.push({ bot, idea });
      if (opts.dbError) throw opts.dbError;
      return { id: 'idea-1', result: calls.length === 1 ? 'created' : 'updated', filled: [] };
    },
    createIdeaUploadUrl: async (path) => ({ signedUrl: `https://x.supabase.co/storage/v1/object/upload/sign/content-production/${path}?token=t`, token: 't' }),
    statIdeaImage: async (path) => opts.objects?.[path] ?? null,
    ideaImageUrl: (path) => `https://x.supabase.co/storage/v1/object/public/content-production/${path}`,
    uuid: () => UUID,
  };
  const deps = { keys: KEYS, ideas } as unknown as InboxDeps;
  const call = (body: unknown, key = KEY) => handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, deps);
  return { call, calls };
}

describe('upsert_idea', () => {
  it('cria a ideia com o bot da chave, contagens e link da imagem', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({
      action: 'upsert_idea',
      idea: { linkedin_url: POST, title: '  Post bom ', summary: 'resumo', likes: 120, comments: 8, reposts: 3, initial_priority: 'Alta', image_url: 'https://media.licdn.com/a.png' },
    });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, idea: { id: 'idea-1', result: 'created' } });
    expect(calls[0]).toEqual({
      bot: 'Garimpo LinkedIn',
      idea: { linkedin_url: POST, title: 'Post bom', summary: 'resumo', likes: 120, comments: 8, reposts: 3, initial_priority: 'Alta', image_url: 'https://media.licdn.com/a.png' },
    });
  });

  it('chamada repetida devolve updated (200)', async () => {
    const { call } = fakeDeps();
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A' } });
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', likes: 200 } });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ idea: { result: 'updated' } });
  });

  it('image_path vira o link público, se o arquivo já foi enviado', async () => {
    const path = `ideas/${UUID}.png`;
    const { call, calls } = fakeDeps({ objects: { [path]: { size: 1000, mime: 'image/png' } } });
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', image_path: path } });
    expect(res.status).toBe(201);
    expect(calls[0].idea.image_url).toBe(`https://x.supabase.co/storage/v1/object/public/content-production/${path}`);
    expect(calls[0].idea).not.toHaveProperty('image_path');
  });

  it('image_path sem upload: 404 e nada gravado', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', image_path: `ideas/${UUID}.png` } });
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it.each([
    [{ title: 'A' }, /linkedin_url é obrigatório/],
    [{ linkedin_url: POST }, /title é obrigatório/],
    [{ linkedin_url: 'https://exemplo.com/post', title: 'A' }, /linkedin.com/],
    [{ linkedin_url: 'http://www.linkedin.com/posts/x', title: 'A' }, /https:\/\//],
    [{ linkedin_url: POST, title: 'A', likes: -1 }, /likes deve ser/],
    [{ linkedin_url: POST, title: 'A', likes: 1.5 }, /likes deve ser/],
    [{ linkedin_url: POST, title: 'A', initial_priority: 'urgente' }, /initial_priority/],
    [{ linkedin_url: POST, title: 'A', image_url: 'https://a/b.png', image_path: `ideas/${UUID}.png` }, /não os dois/],
    [{ linkedin_url: POST, title: 'A', image_path: 'items/outro/v1/x.png' }, /image_path inválido/],
  ])('recusa %j', async (idea, message) => {
    const { call, calls } = fakeDeps();
    const res = await call({ action: 'upsert_idea', idea });
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toMatch(message);
    expect(calls).toHaveLength(0);
  });

  it('erro de validação do banco vira 400; outro erro vira 500 sem detalhe', async () => {
    let res = await fakeDeps({ dbError: { code: '22023', message: 'title é obrigatório' } }).call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A' } });
    expect(res).toEqual({ status: 400, body: { ok: false, error: 'title é obrigatório' } });
    res = await fakeDeps({ dbError: { code: 'XX000', message: 'segredo interno' } }).call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A' } });
    expect(res).toEqual({ status: 500, body: { ok: false, error: 'Erro interno ao gravar a ideia' } });
  });

  it('sem chave válida: 401', async () => {
    const res = await fakeDeps().call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A' } }, 'chave-errada-com-mais-de-24-car');
    expect(res.status).toBe(401);
  });
});

describe('request_idea_upload', () => {
  it('devolve path em ideas/ e link de upload', async () => {
    const res = await fakeDeps().call({ action: 'request_idea_upload', file_name: 'print.png', mime: 'image/png', size: 2000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, path: `ideas/${UUID}.png`, method: 'PUT', headers: { 'content-type': 'image/png' } });
  });

  it('recusa vídeo, extensão errada e arquivo grande', () => {
    expect(() => parseIdeaRequest({ action: 'request_idea_upload', file_name: 'a.mp4', mime: 'video/mp4', size: 10 })).toThrow(/mime não aceito/);
    expect(() => parseIdeaRequest({ action: 'request_idea_upload', file_name: 'a.png', mime: 'image/jpeg', size: 10 })).toThrow(IdeaError);
    expect(() => parseIdeaRequest({ action: 'request_idea_upload', file_name: 'a.png', mime: 'image/png', size: MAX_IDEA_IMAGE_BYTES + 1 })).toThrow(/25 MB/);
  });

  it('path tem a extensão do tipo', () => {
    expect(ideaUploadPath(UUID, 'image/jpeg')).toBe(`ideas/${UUID}.jpg`);
  });
});

it('ação desconhecida lista as ações de ideia', async () => {
  const res = await fakeDeps().call({ action: 'nada' });
  expect(res.status).toBe(400);
  expect(String(res.body.error)).toMatch(/upsert_idea, request_idea_upload/);
});
