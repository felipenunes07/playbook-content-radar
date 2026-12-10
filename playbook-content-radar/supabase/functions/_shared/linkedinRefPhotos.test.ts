import { describe, expect, it, vi } from 'vitest';
import { type RefPhotoDeps, type RefRow, needsPhoto, photoOf, profileKey, refreshRefPhotos } from './linkedinRefPhotos.ts';

const NOW = new Date('2026-12-10T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const hoursAgo = (h: number) => new Date(NOW.getTime() - h * 3_600_000).toISOString();

const ref = (over: Partial<RefRow> = {}): RefRow => ({
  id: 'r1', url: 'https://www.linkedin.com/in/charlie-hills/', tipo: 'perfil', ativo: true, foto_url: null, foto_atualizada_em: null, ...over,
});

describe('profileKey', () => {
  it('separa pessoa de empresa e põe em minúsculas', () => {
    expect(profileKey('https://www.linkedin.com/in/Charlie-Hills/')).toEqual({ kind: 'in', slug: 'charlie-hills' });
    expect(profileKey('https://www.linkedin.com/company/playbooklab/')).toEqual({ kind: 'company', slug: 'playbooklab' });
    expect(profileKey('https://www.linkedin.com/posts/fulano_x-activity-1')).toBeNull();
    expect(profileKey(null)).toBeNull();
  });
});

describe('needsPhoto: qual referência precisa de foto agora', () => {
  it('perfil ativo sem foto e nunca tentado: sim', () => expect(needsPhoto(ref(), NOW)).toBe(true));
  it('post, pausada ou link que não é perfil: não', () => {
    expect(needsPhoto(ref({ tipo: 'post', url: 'https://www.linkedin.com/posts/fulano_x-activity-1' }), NOW)).toBe(false);
    expect(needsPhoto(ref({ ativo: false }), NOW)).toBe(false);
  });
  it('tentou e falhou: espera 24 h', () => {
    expect(needsPhoto(ref({ foto_atualizada_em: hoursAgo(5) }), NOW)).toBe(false);
    expect(needsPhoto(ref({ foto_atualizada_em: hoursAgo(25) }), NOW)).toBe(true);
  });
  it('com foto: renova depois de 30 dias', () => {
    expect(needsPhoto(ref({ foto_url: 'x', foto_atualizada_em: daysAgo(10) }), NOW)).toBe(false);
    expect(needsPhoto(ref({ foto_url: 'x', foto_atualizada_em: daysAgo(31) }), NOW)).toBe(true);
  });
});

describe('photoOf: acha a foto no registro da Bright Data', () => {
  it('perfil de pessoa: avatar, pelo link pedido', () => {
    expect(photoOf({ input_url: 'https://www.linkedin.com/in/Charlie-Hills/', avatar: 'https://cdn/c.jpg' })).toEqual({ slug: 'charlie-hills', photo: 'https://cdn/c.jpg' });
    expect(photoOf({ input: { url: 'https://www.linkedin.com/in/alex-vacca' }, avatar: 'https://cdn/a.jpg' })).toEqual({ slug: 'alex-vacca', photo: 'https://cdn/a.jpg' });
    expect(photoOf({ linkedin_id: 'victorzbaggio', avatar: 'https://cdn/v.jpg' })).toEqual({ slug: 'victorzbaggio', photo: 'https://cdn/v.jpg' });
  });
  it('empresa: logo', () => {
    expect(photoOf({ url: 'https://www.linkedin.com/company/playbooklab', logo: 'https://cdn/l.png' })).toEqual({ slug: 'playbooklab', photo: 'https://cdn/l.png' });
  });
  it('erro, foto padrão ou sem foto: nada', () => {
    expect(photoOf({ error: 'dead_page', input_url: 'https://www.linkedin.com/in/x' })).toBeNull();
    expect(photoOf({ input_url: 'https://www.linkedin.com/in/x', avatar: 'https://cdn/ghost.png', default_avatar: true })).toBeNull();
    expect(photoOf({ input_url: 'https://www.linkedin.com/in/x' })).toBeNull();
  });
});

describe('refreshRefPhotos', () => {
  const fakeDeps = (rows: RefRow[], scraped: Record<string, Record<string, unknown>[]>, over: Partial<RefPhotoDeps> = {}): RefPhotoDeps => ({
    candidates: vi.fn(async () => rows),
    scrape: vi.fn(async (kind) => scraped[kind] ?? []),
    download: vi.fn(async () => ({ bytes: new Uint8Array([1]), type: 'image/jpeg' })),
    upload: vi.fn(async (key) => `https://storage/creator-photos/linkedin/${key}.jpg`),
    save: vi.fn(async () => {}),
    ...over,
  });

  it('sem ninguém pendente não chama a Bright Data', async () => {
    const deps = fakeDeps([ref({ foto_url: 'x', foto_atualizada_em: daysAgo(1) })], {});
    expect(await refreshRefPhotos(deps, NOW)).toEqual({ checked: 0, saved: 0, failed: 0 });
    expect(deps.scrape).not.toHaveBeenCalled();
  });

  it('pessoa e empresa vão cada uma ao seu dataset; a foto é copiada e o link do Storage é gravado', async () => {
    const company = ref({ id: 'r2', url: 'https://www.linkedin.com/company/playbooklab/' });
    const deps = fakeDeps([ref(), company], {
      in: [{ input_url: 'https://www.linkedin.com/in/charlie-hills/', avatar: 'https://cdn/c.jpg' }],
      company: [{ url: 'https://www.linkedin.com/company/playbooklab', logo: 'https://cdn/l.png' }],
    });
    expect(await refreshRefPhotos(deps, NOW)).toEqual({ checked: 2, saved: 2, failed: 0 });
    expect(deps.scrape).toHaveBeenCalledWith('in', ['https://www.linkedin.com/in/charlie-hills/']);
    expect(deps.scrape).toHaveBeenCalledWith('company', ['https://www.linkedin.com/company/playbooklab/']);
    expect(deps.upload).toHaveBeenCalledWith('in-charlie-hills', expect.any(Uint8Array), 'image/jpeg');
    expect(deps.save).toHaveBeenCalledWith('r1', {
      foto_url: `https://storage/creator-photos/linkedin/in-charlie-hills.jpg?v=${NOW.getTime()}`, foto_atualizada_em: NOW.toISOString(),
    });
  });

  it('sem foto ou com a busca caindo: marca a tentativa, sem foto, e segue', async () => {
    const deps = fakeDeps([ref()], {}, { scrape: vi.fn(async () => { throw new Error('bright data fora'); }) });
    expect(await refreshRefPhotos(deps, NOW)).toEqual({ checked: 1, saved: 0, failed: 1 });
    expect(deps.save).toHaveBeenCalledWith('r1', { foto_atualizada_em: NOW.toISOString() });
  });
});
