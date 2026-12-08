import { describe, expect, it, vi } from 'vitest';
import { type CreatorRow, type PhotoDeps, needsPhoto, photoOf, refreshPhotos } from './creatorPhotos.ts';

const NOW = new Date('2026-12-08T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const creator = (over: Partial<CreatorRow> = {}): CreatorRow => ({
  id: 'c1', handle: 'nick_saraev', ativo: true, foto_url: null, foto_atualizada_em: null, ...over,
});

describe('needsPhoto: quem precisa de foto agora', () => {
  it('ativo sem foto e nunca tentado: sim', () => expect(needsPhoto(creator(), NOW)).toBe(true));
  it('sem handle ou pausado: não', () => {
    expect(needsPhoto(creator({ handle: null }), NOW)).toBe(false);
    expect(needsPhoto(creator({ ativo: false }), NOW)).toBe(false);
  });
  it('tentou e falhou: espera 24 h antes de tentar de novo', () => {
    expect(needsPhoto(creator({ foto_atualizada_em: hoursAgo(5) }), NOW)).toBe(false);
    expect(needsPhoto(creator({ foto_atualizada_em: hoursAgo(25) }), NOW)).toBe(true);
  });
  it('com foto: renova depois de 30 dias', () => {
    expect(needsPhoto(creator({ foto_url: 'x', foto_atualizada_em: daysAgo(10) }), NOW)).toBe(false);
    expect(needsPhoto(creator({ foto_url: 'x', foto_atualizada_em: daysAgo(31) }), NOW)).toBe(true);
  });
});

describe('photoOf: acha a foto e o @ no registro da Bright Data', () => {
  it('lê os nomes de campo do dataset de perfis do Instagram', () => {
    expect(photoOf({ account: 'Nick_Saraev', profile_image_link: 'https://cdn/ig.jpg' })).toEqual({ handle: 'nick_saraev', photo: 'https://cdn/ig.jpg' });
    expect(photoOf({ url: 'https://www.instagram.com/nateherkai/', profile_pic_url_hd: 'https://cdn/hd.jpg' })).toEqual({ handle: 'nateherkai', photo: 'https://cdn/hd.jpg' });
  });
  it('erro ou registro sem foto: null', () => {
    expect(photoOf({ account: 'x', error: 'not found' })).toBeNull();
    expect(photoOf({ account: 'x' })).toBeNull();
  });
});

function fakeDeps(rows: CreatorRow[], scraped: Record<string, unknown>[]): PhotoDeps & { saved: unknown[] } {
  const saved: unknown[] = [];
  return {
    saved,
    candidates: vi.fn(async () => rows),
    scrape: vi.fn(async () => scraped),
    download: vi.fn(async (url: string) => ({ bytes: new Uint8Array([1, 2, 3]), type: url.endsWith('.png') ? 'image/png' : 'image/jpeg' })),
    upload: vi.fn(async (handle: string) => `https://x.supabase.co/storage/v1/object/public/creator-photos/${handle}.jpg`),
    save: vi.fn(async (id: string, patch: unknown) => { saved.push([id, patch]); }),
  };
}

describe('refreshPhotos', () => {
  it('busca só quem precisa, guarda a cópia no Storage e grava o link com versão', async () => {
    const deps = fakeDeps(
      [creator(), creator({ id: 'c2', handle: 'robonuggets', foto_url: 'velha', foto_atualizada_em: daysAgo(2) })],
      [{ account: 'nick_saraev', profile_image_link: 'https://cdn/nick.jpg' }],
    );
    const res = await refreshPhotos(deps, NOW);
    expect(deps.scrape).toHaveBeenCalledWith(['https://www.instagram.com/nick_saraev/']);
    expect(deps.download).toHaveBeenCalledWith('https://cdn/nick.jpg');
    expect(deps.saved).toEqual([['c1', {
      foto_url: `https://x.supabase.co/storage/v1/object/public/creator-photos/nick_saraev.jpg?v=${NOW.getTime()}`,
      foto_atualizada_em: NOW.toISOString(),
    }]]);
    expect(res).toEqual({ checked: 1, saved: 1, failed: 0 });
  });

  it('sem ninguém para buscar não chama a Bright Data', async () => {
    const deps = fakeDeps([creator({ foto_url: 'x', foto_atualizada_em: daysAgo(1) })], []);
    expect(await refreshPhotos(deps, NOW)).toEqual({ checked: 0, saved: 0, failed: 0 });
    expect(deps.scrape).not.toHaveBeenCalled();
  });

  it('perfil que não voltou: marca a tentativa e mantém a foto antiga', async () => {
    const deps = fakeDeps([creator({ foto_url: 'antiga', foto_atualizada_em: daysAgo(40) })], []);
    expect(await refreshPhotos(deps, NOW)).toEqual({ checked: 1, saved: 0, failed: 1 });
    expect(deps.saved).toEqual([['c1', { foto_atualizada_em: NOW.toISOString() }]]);
  });

  it('busca no máximo 10 por vez', async () => {
    const rows = Array.from({ length: 14 }, (_, i) => creator({ id: `c${i}`, handle: `perfil${i}` }));
    const deps = fakeDeps(rows, []);
    await refreshPhotos(deps, NOW);
    expect((deps.scrape as any).mock.calls[0][0]).toHaveLength(10);
  });
});
