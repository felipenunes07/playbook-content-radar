import { describe, expect, it } from 'vitest';
import { applyPublicPost, type IdeaDeps, ideaUploadPath, IdeaError, MAX_IDEA_IMAGE_BYTES, parseIdeaRequest, parsePublicPost } from './ideaInbox.ts';
import { handleInbox, type InboxDeps, parseBotKeys } from './productionInbox.ts';

const KEY = 'garimpo-linkedin-chave-teste-01';
const KEYS = parseBotKeys(JSON.stringify({ [KEY]: 'Garimpo LinkedIn' }));
const UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';
const POST = 'https://www.linkedin.com/posts/fulano_tema-activity-7499999999999999999-AbCd';

type PublicPost = { authorAvatar?: string; imageUrl?: string; videoCover?: string; isDocument?: boolean; text?: string } | null;
function fakeDeps(opts: { objects?: Record<string, { size: number; mime: string | null }>; dbError?: { code: string; message: string }; publicPost?: PublicPost | Error } = {}) {
  const lookups: string[] = [];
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
    ...(opts.publicPost === undefined ? {} : {
      lookupPublicPost: async (url: string) => {
        lookups.push(url);
        if (opts.publicPost instanceof Error) throw opts.publicPost;
        return opts.publicPost as PublicPost;
      },
    }),
  };
  const deps = { keys: KEYS, ideas } as unknown as InboxDeps;
  const call = (body: unknown, key = KEY) => handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, deps);
  return { call, calls, lookups };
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

  it('recusa tipo desconhecido, extensão errada e arquivo grande', () => {
    expect(() => parseIdeaRequest({ action: 'request_idea_upload', file_name: 'a.mov', mime: 'video/quicktime', size: 10 })).toThrow(/mime não aceito/);
    expect(() => parseIdeaRequest({ action: 'request_idea_upload', file_name: 'a.png', mime: 'image/jpeg', size: 10 })).toThrow(IdeaError);
    expect(() => parseIdeaRequest({ action: 'request_idea_upload', file_name: 'a.png', mime: 'image/png', size: MAX_IDEA_IMAGE_BYTES + 1 })).toThrow(/25 MB/);
  });

  it('path tem a extensão do tipo', () => {
    expect(ideaUploadPath(UUID, 'image/jpeg')).toBe(`ideas/${UUID}.jpg`);
  });

  it('aceita GIF, para o post animado não virar foto parada', async () => {
    const res = await fakeDeps().call({ action: 'request_idea_upload', file_name: 'post.gif', mime: 'image/gif', size: 2000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, path: `ideas/${UUID}.gif`, headers: { 'content-type': 'image/gif' } });
  });

  it('aceita image_path .gif no upsert_idea', async () => {
    const path = `ideas/${UUID}.gif`;
    const { call } = fakeDeps({ objects: { [path]: { size: 1000, mime: 'image/gif' } } });
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', image_path: path } });
    expect(res.body.ok).toBe(true);
  });
});

it('ação desconhecida lista as ações de ideia', async () => {
  const res = await fakeDeps().call({ action: 'nada' });
  expect(res.status).toBe(400);
  expect(String(res.body.error)).toMatch(/upsert_idea, request_idea_upload/);
});

const AVATAR = 'https://media.licdn.com/dms/image/v2/C4D03AQ/profile-displayphoto-shrink_200_200/0/1?e=2147483647';
const GIF = 'https://media.licdn.com/dms/image/v2/D4D22AQ/feedshare-shrink_800/0/1?e=2147483647';

describe('upsert_idea completa foto e GIF pela página pública do post', () => {
  it('sem author_avatar: grava a foto do autor que está no post', async () => {
    const { call, calls, lookups } = fakeDeps({ publicPost: { authorAvatar: AVATAR } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A' } });
    expect(lookups).toEqual([POST]);
    expect(calls[0].idea.author_avatar).toBe(AVATAR);
  });

  it.each([
    ['GIF', GIF],
    ['foto', 'https://media.licdn.com/dms/image/v2/D4D22AQ/feedshare-shrink_1280/0/2?e=2147483647'],
  ])('post com %s: troca a miniatura do bot pela imagem do post em tamanho cheio', async (_kind, full) => {
    const path = `ideas/${UUID}.jpg`;
    const { call, calls } = fakeDeps({ objects: { [path]: { size: 1000, mime: 'image/jpeg' } }, publicPost: { imageUrl: full } });
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', image_path: path } });
    expect(calls[0].idea.image_url).toBe(full);
    expect(res.body).toMatchObject({ idea: { image_url: full } });
  });

  it('post de vídeo: guarda a capa marcada com #video', async () => {
    const cover = 'https://media.licdn.com/dms/image/v2/X/videocover-high/0/1?e=2147483647';
    const { call, calls } = fakeDeps({ publicPost: { videoCover: cover } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', image_url: 'https://media.licdn.com/print.jpg' } });
    expect(calls[0].idea.image_url).toBe(`${cover}#video`);
  });

  it('carrossel: marca a imagem do bot com #documento', async () => {
    const { call, calls } = fakeDeps({ publicPost: { isDocument: true } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', image_url: 'https://media.licdn.com/print.jpg' } });
    expect(calls[0].idea.image_url).toBe('https://media.licdn.com/print.jpg#documento');
  });

  it('guarda o texto inteiro do post no lugar do resumo curto do bot', async () => {
    const full = 'Pare de pedir 15 minutos.\n\nNinguém tem 15 minutos sobrando.';
    const { call, calls } = fakeDeps({ publicPost: { text: full } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', summary: 'Resumo do bot' } });
    expect(calls[0].idea.summary).toBe(full);
  });

  it('mantém o texto do bot quando ele já é maior que o da página', async () => {
    const mine = 'Texto inteiro que o bot já mandou, mais longo que o trecho da página.';
    const { call, calls } = fakeDeps({ publicPost: { text: 'Trecho' } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', summary: mine } });
    expect(calls[0].idea.summary).toBe(mine);
  });

  it('não troca a foto que o bot mandou', async () => {
    const mine = 'https://media.licdn.com/minha.jpg';
    const { call, calls } = fakeDeps({ publicPost: { authorAvatar: AVATAR } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', author_avatar: mine } });
    expect(calls[0].idea.author_avatar).toBe(mine);
  });

  it('página fora do ar não impede gravar a ideia', async () => {
    const { call, calls } = fakeDeps({ publicPost: new Error('timeout') });
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A' } });
    expect(res.status).toBe(201);
    expect(calls[0].idea).not.toHaveProperty('author_avatar');
  });
});

describe('parsePublicPost', () => {
  const page = (post: unknown) => `<html><script type="application/ld+json">${JSON.stringify({ '@type': 'WebPage' })}</script>`
    + `<script type="application/ld+json">${JSON.stringify(post)}</script></html>`;

  it('lê a foto do autor e a imagem do post', () => {
    expect(parsePublicPost(page({ '@type': 'SocialMediaPosting', author: { image: { url: AVATAR } }, image: { url: GIF } })))
      .toEqual({ authorAvatar: AVATAR, imageUrl: GIF });
  });

  it('acha a capa do vídeo e o carrossel', () => {
    const base = page({ '@type': 'SocialMediaPosting' });
    expect(parsePublicPost(base + '<video class="share-native-video__node" data-poster-url="https://media.licdn.com/c.jpg?e=1&amp;t=2">'))
      .toEqual({ videoCover: 'https://media.licdn.com/c.jpg?e=1&t=2' });
    expect(parsePublicPost(base + '<div class="feedshare-document-carousel">')).toEqual({ isDocument: true });
  });

  it('lê o texto do post', () => {
    expect(parsePublicPost(page({ '@type': 'SocialMediaPosting', articleBody: '  Linha 1\n\nLinha 2  ' })))
      .toEqual({ text: 'Linha 1\n\nLinha 2' });
  });

  it('ignora a foto genérica do LinkedIn e página sem post', () => {
    expect(parsePublicPost(page({ '@type': 'SocialMediaPosting', author: { image: 'https://static.licdn.com/ghost.png' } }))).toEqual({});
    expect(parsePublicPost('<html>authwall</html>')).toBeNull();
  });
});

describe('parsePublicPost: repost (página sem JSON-LD)', () => {
  const IMG = 'https://media.licdn.com/dms/image/v2/D4E22AQ/feedshare-image-high-res/B4E/0/1?e=2147483647&amp;v=beta&amp;t=k';
  const text = (body: string) => `<div class="attributed-text-segment-list__container relative mt-1 mb-1.5"><p class="attributed-text-segment-list__content text-color-text" dir="ltr">${body}</p></div>`;
  const repost = `<html><head><title>Ver atividades de Thomas Read</title></head><body>
    <article>${text('Most LinkedIn outreach is one list &amp; one template.<br><br>So I built a Claude system.')}
    <img class="w-full" data-delayed-url="${IMG}" alt=""></article>
    <section class="comment flex grow-1">${text('Outreach system')}
    <div role="img" data-delayed-url="https://media.licdn.com/dms/image/v2/C/feedshare-shrink_160/0/2?e=1"></div></section></body></html>`;

  it('lê o texto e a imagem do post original, não dos comentários', () => {
    expect(parsePublicPost(repost)).toEqual({
      text: 'Most LinkedIn outreach is one list & one template.\n\nSo I built a Claude system.',
      imageUrl: 'https://media.licdn.com/dms/image/v2/D4E22AQ/feedshare-image-high-res/B4E/0/1?e=2147483647&v=beta&t=k',
    });
  });

  it('repost de vídeo: guarda a capa do vídeo, não a imagem', () => {
    const cover = 'https://media.licdn.com/dms/image/v2/V/videocover-high/0/1?e=2147483647&amp;t=v';
    const video = repost.replace('<img class="w-full"', `<video data-poster-url="${cover}"></video><img class="w-full"`);
    expect(parsePublicPost(video)).toMatchObject({ videoCover: cover.replace(/&amp;/g, '&') });
    expect(parsePublicPost(video)).not.toHaveProperty('imageUrl');
  });

  it('página de login, sem post: null', () => {
    expect(parsePublicPost('<html><title>Entrar</title><form></form></html>')).toBeNull();
  });
});

describe('applyPublicPost (reprocessar ideia antiga)', () => {
  const thumb = 'https://x.supabase.co/storage/v1/object/public/content-production/ideas/a.jpg';
  const full = 'https://media.licdn.com/dms/image/v2/X/feedshare-shrink_1280/0/1?e=2147483647';

  it('rodar de novo sobre o resultado não muda nada', () => {
    const cases = [
      { imageUrl: full, text: 'Post inteiro, bem mais longo que o resumo do bot.' },
      { videoCover: full },
      { isDocument: true },
    ];
    for (const found of cases) {
      const once = applyPublicPost({ summary: 'Resumo', image_url: thumb }, found);
      expect(applyPublicPost(once, found)).toEqual(once);
    }
  });

  it('sem página: devolve a ideia como estava', () => {
    expect(applyPublicPost({ summary: 'Resumo', image_url: thumb }, null)).toEqual({ summary: 'Resumo', image_url: thumb, author_avatar: undefined });
  });
});

describe('post inteiro: full_text e media', () => {
  const MP4 = `ideas/${UUID}.mp4`;
  const PNG = 'ideas/1f8fad5b-d9cb-469f-a165-70867728950e.png';
  const TEXTO = ['linha 1', '', 'linha 2'].join('\n');

  it('aceita upload de mp4 (o GIF do LinkedIn vem assim)', async () => {
    const res = await fakeDeps().call({ action: 'request_idea_upload', file_name: 'gif.mp4', mime: 'video/mp4', size: 5_000_000 });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ path: MP4, headers: { 'content-type': 'video/mp4' } });
  });

  it('grava texto completo e mídias em ordem; path vira link público; capa é a primeira imagem', async () => {
    const { call, calls } = fakeDeps({ objects: { [MP4]: { size: 1000, mime: 'video/mp4' }, [PNG]: { size: 1000, mime: 'image/png' } } });
    const res = await call({
      action: 'upsert_idea',
      idea: {
        linkedin_url: POST, title: 'A', full_text: TEXTO,
        media: [{ type: 'image', path: PNG, order: 1 }, { type: 'gif', path: MP4, order: 0 }, { type: 'image', url: 'https://media.licdn.com/c.png', order: 2 }],
      },
    });
    expect(res.status).toBe(201);
    const pub = (p: string) => `https://x.supabase.co/storage/v1/object/public/content-production/${p}`;
    expect(calls[0].idea.full_text).toBe(TEXTO);
    expect(calls[0].idea.media).toEqual([
      { type: 'gif', url: pub(MP4), order: 0 },
      { type: 'image', url: pub(PNG), order: 1 },
      { type: 'image', url: 'https://media.licdn.com/c.png', order: 2 },
    ]);
    expect(calls[0].idea.image_url).toBe(pub(PNG));
    expect(res.body).toMatchObject({ idea: { full_text_chars: 16 } });
  });

  it('mídia enviada sem PUT: 404 e nada gravado', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', media: [{ type: 'gif', path: MP4 }] } });
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('recusa mídia inválida', () => {
    const bad = (media: unknown) => () => parseIdeaRequest({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', media } });
    expect(bad({ type: 'image' })).toThrow(/lista/);
    expect(bad([{ type: 'audio', url: 'https://x.co/a' }])).toThrow(/type/);
    expect(bad([{ type: 'image' }])).toThrow(/url ou path/);
    expect(bad([{ type: 'image', url: 'http://x.co/a.png' }])).toThrow(/https/);
    expect(bad([{ type: 'video', path: `ideas/${UUID}.png` }])).toThrow(/não serve para video/);
    expect(bad(Array.from({ length: 21 }, () => ({ type: 'image', url: 'https://x.co/a.png' })))).toThrow(/até 20/);
  });

  it('com mídias, a imagem da página pública não troca a capa; o texto da página vira full_text', async () => {
    const { call, calls } = fakeDeps({ publicPost: { imageUrl: GIF, text: 'texto da página' } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', media: [{ type: 'image', url: 'https://x.co/1.png' }] } });
    expect(calls[0].idea.image_url).toBe('https://x.co/1.png');
    expect(calls[0].idea.full_text).toBe('texto da página');
  });

  it('full_text do bot vale mais que o texto da página', async () => {
    const { call, calls } = fakeDeps({ publicPost: { text: 'outro' } });
    await call({ action: 'upsert_idea', idea: { linkedin_url: POST, title: 'A', full_text: 'do bot' } });
    expect(calls[0].idea.full_text).toBe('do bot');
  });
});
