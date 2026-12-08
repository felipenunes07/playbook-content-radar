import { describe, expect, it, vi } from 'vitest';
import { bdPostToPublic, enrichedIdea, type EnrichDeps, type EnrichIdea, handleEnrich, postKey } from './ideaEnrich.ts';

const URL_KELLER = 'https://www.linkedin.com/posts/nicolas-keller-856b35180_i-turned-b2b-marketing-into-9-claude-skills-share-7534330360654995456-lOR3';
const THUMB = 'https://x.supabase.co/storage/v1/object/public/content-production/ideas/130f.jpg';
const TEXT = 'I turned B2B marketing into 9 Claude skills, from the first campaign brief to the budget call.\n\nCreate: brief, offer, ad...';

const idea = (over: Partial<EnrichIdea> = {}): EnrichIdea => ({
  id: 'i1', linkedin_url: URL_KELLER, full_text: null, media: [], image_url: THUMB, author_avatar: null, ...over,
});

describe('bdPostToPublic: registro de post da Bright Data vira o que a ideia usa', () => {
  it('texto inteiro, imagem do post e foto do autor', () => {
    expect(bdPostToPublic({
      url: URL_KELLER, post_text: ` ${TEXT} `, images: ['https://media.licdn.com/dms/image/feedshare-full.jpg', 'https://media.licdn.com/dms/image/2.jpg'],
      author_profile_pic: 'https://media.licdn.com/dms/image/profile.jpg',
    })).toEqual({
      text: TEXT, imageUrl: 'https://media.licdn.com/dms/image/feedshare-full.jpg', authorAvatar: 'https://media.licdn.com/dms/image/profile.jpg',
      media: [
        { type: 'image', url: 'https://media.licdn.com/dms/image/feedshare-full.jpg', order: 0 },
        { type: 'image', url: 'https://media.licdn.com/dms/image/2.jpg', order: 1 },
      ],
    });
  });

  it('vídeo vira capa do vídeo; documento (carrossel) marca documento', () => {
    expect(bdPostToPublic({ post_text: 'x', videos: ['https://v/1.mp4'], video_thumbnail: 'https://media.licdn.com/thumb.jpg' }))
      .toEqual({ text: 'x', videoCover: 'https://media.licdn.com/thumb.jpg', media: [{ type: 'video', url: 'https://v/1.mp4', order: 0 }] });
    expect(bdPostToPublic({ post_text: 'x', document_cover_image: 'https://media.licdn.com/doc.jpg' }))
      .toEqual({ text: 'x', imageUrl: 'https://media.licdn.com/doc.jpg', isDocument: true, media: [] });
  });

  it('imagem como objeto e repost com o texto do original', () => {
    expect(bdPostToPublic({ post_text: '', repost: { repost_text: 'texto do original' }, images: [{ url: 'https://media.licdn.com/a.jpg' }] }))
      .toEqual({ text: 'texto do original', imageUrl: 'https://media.licdn.com/a.jpg', media: [{ type: 'image', url: 'https://media.licdn.com/a.jpg', order: 0 }] });
  });

  it('registro de erro ou vazio: null', () => {
    expect(bdPostToPublic({ error: 'dead_page', url: URL_KELLER })).toBeNull();
    expect(bdPostToPublic({})).toBeNull();
  });
});

describe('enrichedIdea: o que muda na ideia', () => {
  const found = { text: TEXT, imageUrl: 'https://media.licdn.com/full.jpg', authorAvatar: 'https://media.licdn.com/p.jpg', media: [{ type: 'image' as const, url: 'https://media.licdn.com/full.jpg', order: 0 }] };
  it('sem texto inteiro, com miniatura do bot e sem mídias: troca tudo', () => {
    expect(enrichedIdea(idea(), found)).toEqual({ full_text: TEXT, media: found.media, image_url: 'https://media.licdn.com/full.jpg', author_avatar: 'https://media.licdn.com/p.jpg' });
  });
  it('o que o bot já mandou inteiro fica: texto maior, mídias, capa que não é miniatura e foto', () => {
    const kept = idea({ full_text: `${TEXT} e mais`, media: [{ type: 'gif', url: 'https://x/a.mp4', order: 0 }], image_url: 'https://media.licdn.com/escolhida.jpg', author_avatar: 'https://a/p.jpg' });
    expect(enrichedIdea(kept, found)).toEqual({});
  });
});

describe('postKey: casa a ideia com o registro pelo id do post', () => {
  it('slug /posts/, feed/update com activity ou share e input.url dão a mesma chave', () => {
    expect(postKey(URL_KELLER)).toBe('7534330360654995456');
    expect(postKey('https://www.linkedin.com/feed/update/urn:li:activity:7534330360654995456/')).toBe('7534330360654995456');
    expect(postKey('https://www.linkedin.com/feed/update/urn:li:share:7534330360654995456')).toBe('7534330360654995456');
    expect(postKey('https://example.com/x')).toBeNull();
  });
});

function fakeDeps(over: Partial<EnrichDeps> = {}) {
  const saved: unknown[] = [];
  const deps: EnrichDeps = {
    cronKey: 'k',
    candidates: vi.fn(async () => [idea()]),
    scrape: vi.fn(async () => [{ input: { url: URL_KELLER }, url: URL_KELLER, post_text: TEXT, images: ['https://media.licdn.com/full.jpg'], author_profile_pic: 'https://media.licdn.com/p.jpg' }]),
    save: vi.fn(async (row) => { saved.push(row); }),
    ...over,
  };
  return { deps, saved };
}

describe('handleEnrich', () => {
  it('sem a chave do cron: 403 e não busca nada', async () => {
    const { deps } = fakeDeps();
    expect((await handleEnrich('errada', {}, deps)).status).toBe(403);
    expect(deps.candidates).not.toHaveBeenCalled();
  });

  it('busca o lote, troca resumo e miniatura pelo post inteiro e grava como conferido', async () => {
    const { deps, saved } = fakeDeps();
    const res = await handleEnrich('k', { limit: 5 }, deps);
    expect(deps.candidates).toHaveBeenCalledWith(5);
    expect(deps.scrape).toHaveBeenCalledWith([URL_KELLER]);
    expect(saved).toEqual([{ id: 'i1', found: true, changes: {
      full_text: TEXT, media: [{ type: 'image', url: 'https://media.licdn.com/full.jpg', order: 0 }],
      image_url: 'https://media.licdn.com/full.jpg', author_avatar: 'https://media.licdn.com/p.jpg',
    } }]);
    expect(res).toEqual({ status: 200, body: { ok: true, dry_run: false, checked: 1, updated: 1, missing: 0 } });
  });

  it('post que a Bright Data não achou: grava a tentativa sem mexer no conteúdo', async () => {
    const { deps, saved } = fakeDeps({ scrape: vi.fn(async () => [{ input: { url: URL_KELLER }, error: 'Page not found' }]) });
    const res = await handleEnrich('k', {}, deps);
    expect(saved).toEqual([{ id: 'i1', found: false }]);
    expect(res.body).toMatchObject({ checked: 1, updated: 0, missing: 1 });
  });

  it('dry_run: devolve o que mudaria e não grava', async () => {
    const { deps, saved } = fakeDeps();
    const res = await handleEnrich('k', { dry_run: true }, deps);
    expect(saved).toEqual([]);
    expect(res.body).toMatchObject({ ok: true, dry_run: true, checked: 1, updated: 1 });
    expect((res.body as any).preview[0]).toMatchObject({ id: 'i1', text_chars: TEXT.length, media: 1, image_url: 'https://media.licdn.com/full.jpg' });
  });

  it('probe_urls: devolve o que a Bright Data respondeu, cortado, sem ler a fila nem gravar', async () => {
    const { deps, saved } = fakeDeps({ scrape: vi.fn(async () => [{ url: URL_KELLER, error: 'x'.repeat(900), images: ['a'] }]) });
    const res = await handleEnrich('k', { probe_urls: [URL_KELLER] }, deps);
    expect(deps.candidates).not.toHaveBeenCalled();
    expect(deps.scrape).toHaveBeenCalledWith([URL_KELLER]);
    expect(saved).toEqual([]);
    expect((res.body as any).rows[0]).toEqual({ url: URL_KELLER, error: 'x'.repeat(300), images: ['a'] });
  });

  it('sem candidatas: não chama a Bright Data', async () => {
    const { deps } = fakeDeps({ candidates: vi.fn(async () => []) });
    await handleEnrich('k', {}, deps);
    expect(deps.scrape).not.toHaveBeenCalled();
  });
});
