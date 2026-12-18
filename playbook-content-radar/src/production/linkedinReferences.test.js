import { describe, expect, it, vi } from 'vitest';
import { createLinkedinReferencesApi, parseLinkedinLink, sortReferences, referenceInitials } from './linkedinReferences.js';

describe('parseLinkedinLink', () => {
  it('perfil de pessoa: tira query, www e barra extra', () => {
    expect(parseLinkedinLink('https://www.linkedin.com/in/victorzbaggio/?originalSubdomain=br'))
      .toEqual({ url: 'https://www.linkedin.com/in/victorzbaggio/', tipo: 'perfil' });
    expect(parseLinkedinLink('linkedin.com/in/Zane-Czepek')).toEqual({ url: 'https://www.linkedin.com/in/zane-czepek/', tipo: 'perfil' });
    expect(parseLinkedinLink('https://br.linkedin.com/in/fulano/recent-activity/all/')).toEqual({ url: 'https://www.linkedin.com/in/fulano/', tipo: 'perfil' });
  });

  it('página de empresa conta como perfil', () => {
    expect(parseLinkedinLink('https://www.linkedin.com/company/tracionei/posts/?feedView=all'))
      .toEqual({ url: 'https://www.linkedin.com/company/tracionei/', tipo: 'perfil' });
  });

  it('post: link de /posts/ e de /feed/update/, sem a parte de rastreio', () => {
    expect(parseLinkedinLink('https://www.linkedin.com/posts/victorzbaggio_criei-um-segundo-activity-7506352466679156736-eTTz?utm_source=share'))
      .toEqual({ url: 'https://www.linkedin.com/posts/victorzbaggio_criei-um-segundo-activity-7506352466679156736-eTTz', tipo: 'post' });
    expect(parseLinkedinLink('https://www.linkedin.com/feed/update/urn:li:activity:7506352466679156736/'))
      .toEqual({ url: 'https://www.linkedin.com/feed/update/urn:li:activity:7506352466679156736/', tipo: 'post' });
  });

  it('o que não é perfil nem post do LinkedIn devolve null', () => {
    for (const bad of ['', '   ', '@fulano', 'https://www.instagram.com/fulano/', 'https://www.linkedin.com/feed/', 'https://www.linkedin.com/jobs/view/1', 'https://evil.com/linkedin.com/in/x']) {
      expect(parseLinkedinLink(bad)).toBeNull();
    }
  });
});

describe('sortReferences', () => {
  it('ativas primeiro; dentro de cada grupo, as mais novas em cima', () => {
    const rows = [
      { id: 'a', ativo: false, created_at: '2026-12-09T10:00:00Z' },
      { id: 'b', ativo: true, created_at: '2026-12-01T10:00:00Z' },
      { id: 'c', ativo: true, created_at: '2026-12-08T10:00:00Z' },
    ];
    expect(sortReferences(rows).map((r) => r.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('createLinkedinReferencesApi', () => {
  const client = (result) => {
    const query = {
      select: vi.fn(() => query), insert: vi.fn(() => query), update: vi.fn(() => query), eq: vi.fn(() => query),
      single: vi.fn(async () => result), then: (resolve) => resolve(result),
    };
    return { from: vi.fn(() => query), query };
  };

  it('add grava url e tipo normalizados, com o nome e quem adicionou', async () => {
    const c = client({ data: { id: '1' }, error: null });
    await createLinkedinReferencesApi(c).add({ link: 'linkedin.com/in/Fulano?x=1', nome: ' Fulano ', observacao: '', adicionadoPor: 'Felipe' });
    expect(c.from).toHaveBeenCalledWith('linkedin_references');
    expect(c.query.insert).toHaveBeenCalledWith({
      url: 'https://www.linkedin.com/in/fulano/', tipo: 'perfil', nome: 'Fulano', observacao: null, adicionado_por: 'Felipe', pagina: 'transacional',
    });
  });

  it('cada página tem as suas: o Fundo de funil lista e grava só as dele', async () => {
    const c = client({ data: [], error: null });
    const api = createLinkedinReferencesApi(c, 'fundo');
    await api.list();
    expect(c.query.eq).toHaveBeenCalledWith('pagina', 'fundo');
    await api.add({ link: 'linkedin.com/in/fulano' });
    expect(c.query.insert).toHaveBeenCalledWith(expect.objectContaining({ pagina: 'fundo' }));
  });

  it('link que não é do LinkedIn não chega ao banco', async () => {
    const c = client({ data: null, error: null });
    await expect(createLinkedinReferencesApi(c).add({ link: 'instagram.com/x' })).rejects.toThrow(/link do LinkedIn/);
    expect(c.from).not.toHaveBeenCalled();
  });

  it('link repetido vira mensagem clara', async () => {
    const c = client({ data: null, error: { code: '23505', message: 'duplicate key' } });
    await expect(createLinkedinReferencesApi(c).add({ link: 'linkedin.com/in/fulano' })).rejects.toThrow('Esse link já está salvo.');
  });
});

describe('referenceInitials', () => {
  it('usa o nome; sem nome, o endereço do perfil ou o autor do post', () => {
    expect(referenceInitials({ nome: 'Victor Baggio', tipo: 'perfil', url: 'https://www.linkedin.com/in/victorzbaggio/' })).toBe('VB');
    expect(referenceInitials({ nome: 'Ana Maria da Silva', tipo: 'perfil', url: '' })).toBe('AS');
    expect(referenceInitials({ nome: null, tipo: 'perfil', url: 'https://www.linkedin.com/in/charlie-hills/' })).toBe('CH');
    expect(referenceInitials({ nome: null, tipo: 'perfil', url: 'https://www.linkedin.com/company/playbooklab/' })).toBe('PL');
    expect(referenceInitials({ nome: null, tipo: 'post', url: 'https://www.linkedin.com/posts/fulano_stack-activity-1-x' })).toBe('FU');
  });
});
