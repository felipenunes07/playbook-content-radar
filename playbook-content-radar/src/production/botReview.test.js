import { describe, expect, it } from 'vitest';
import {
  DERIVATIVE_KINDS, decisionBlock, derivativePayload, derivativeState, driveId, embedUrl, groupMedia, requestBlock, reviewPayload, safeHref,
  versionDiff, youtubeId,
} from './botReview.js';

describe('links e embeds', () => {
  it('safeHref só deixa http(s)', () => {
    expect(safeHref('https://cursor.com/x')).toBe('https://cursor.com/x');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,oi')).toBeNull();
    expect(safeHref('nada')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });

  it('YouTube: watch, youtu.be e shorts viram youtube-nocookie', () => {
    for (const url of ['https://www.youtube.com/watch?v=aqz-KE-bpKQ', 'https://youtu.be/aqz-KE-bpKQ', 'https://youtube.com/shorts/aqz-KE-bpKQ', 'https://m.youtube.com/watch?v=aqz-KE-bpKQ&t=3']) {
      expect(youtubeId(url)).toBe('aqz-KE-bpKQ');
      expect(embedUrl({ url })).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ');
    }
    expect(youtubeId('https://evil.com/watch?v=aqz-KE-bpKQ')).toBeNull();
  });

  it('Drive vira /preview; outro host não embute', () => {
    expect(driveId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing')).toBe('1AbCdEfGhIjKlMnOp');
    expect(embedUrl({ url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view' })).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview');
    expect(embedUrl({ url: 'https://vimeo.com/123' })).toBeNull();
  });

  it('groupMedia ordena por order', () => {
    const g = groupMedia([{ kind: 'image', order: 2, path: 'b' }, { kind: 'video', order: 0, path: 'v' }, { kind: 'image', order: 1, path: 'a' }]);
    expect(g.images.map((a) => a.path)).toEqual(['a', 'b']);
    expect(g.videos).toHaveLength(1);
  });
});

describe('decisão', () => {
  const item = { id: 'x', version: 3, status: 'Aguardando Victor' };
  it('ajuste e reprovação exigem comentário; aprovação não', () => {
    expect(decisionBlock(item, 'approve', '', 'Victor')).toBeNull();
    expect(decisionBlock(item, 'adjust', '  ', 'Victor')).toMatch(/comentário/);
    expect(decisionBlock(item, 'reject', 'não', 'Victor')).toBeNull();
  });
  it('só revisores, só status que aceitam decisão, sem aprovar de novo', () => {
    expect(decisionBlock(item, 'approve', '', 'Junior')).toMatch(/Só Victor ou Felipe/);
    expect(decisionBlock({ ...item, status: 'Agendado' }, 'reject', 'x', 'Victor')).toMatch(/não aceita/);
    expect(decisionBlock({ ...item, status: 'Aprovado' }, 'approve', '', 'Victor')).toMatch(/Já está aprovado/);
    expect(decisionBlock({ ...item, status: 'Aprovado' }, 'adjust', 'x', 'Felipe')).toBeNull();
  });
  it('payload leva a versão que está na tela e o comentário aparado', () => {
    expect(reviewPayload(item, 'adjust', ' oi ', 'Victor')).toEqual({ id: 'x', version: 3, decision: 'adjust', comment: 'oi', reviewer: 'Victor' });
    expect(reviewPayload(item, 'approve', '', 'Felipe')).toEqual({ id: 'x', version: 3, decision: 'approve', comment: null, reviewer: 'Felipe' });
  });
});

describe('versionDiff', () => {
  const item = { version: 2, title: 'T', script: 'novo', caption: 'igual', attachments: [{ path: 'v2.mp4' }], source_links: [] };
  const versions = [{ version: 1, snapshot: { title: 'T', script: 'velho', caption: 'igual', attachments: [{ path: 'v1.mp4' }], source_links: [] } }];
  const reviews = [
    { version: 1, decision: 'approve', created_at: '2026-12-01T09:00:00Z' },
    { version: 1, decision: 'adjust', comment: 'primeiro', created_at: '2026-12-01T10:00:00Z' },
    { version: 1, decision: 'adjust', comment: 'último', created_at: '2026-12-01T11:00:00Z' },
  ];
  it('mostra só o que mudou e o último pedido de ajuste da versão anterior', () => {
    const diff = versionDiff(item, versions, reviews);
    expect(diff.fields.map((f) => f.key)).toEqual(['script', 'attachments']);
    expect(diff.trigger.comment).toBe('último');
    expect(diff).toMatchObject({ previousVersion: 1, currentVersion: 2 });
  });
  it('versão 1 ou sem snapshot: nada a comparar', () => {
    expect(versionDiff({ ...item, version: 1 }, versions, reviews)).toBeNull();
    expect(versionDiff(item, [], reviews)).toBeNull();
  });
});

describe('pedidos a partir do roteiro', () => {
  it('estado de cada tipo: entregue vale mais que pedido; sem nada, livre', () => {
    expect(derivativeState({ request: { id: 'q' }, delivered: { id: 'x' } })).toBe('delivered');
    expect(derivativeState({ request: null, delivered: { id: 'x' } })).toBe('delivered');
    expect(derivativeState({ request: { id: 'q' }, delivered: null })).toBe('requested');
    expect(derivativeState({ request: null, delivered: null })).toBe('free');
    expect(derivativeState(undefined)).toBe('free');
  });

  it('só quem decide pode pedir', () => {
    expect(requestBlock('Victor')).toBeNull();
    expect(requestBlock('Felipe')).toBeNull();
    expect(requestBlock('Junior')).toBe('Só Victor ou Felipe pedem.');
    expect(requestBlock(undefined)).toMatch(/Só Victor ou Felipe/);
  });

  it('payload igual ao que a função espera; observação vazia vira null', () => {
    const item = { id: 'r', version: 3 };
    expect(derivativePayload(item, 'reels_avatar', '  foco no passo 2 ', 'Victor')).toEqual({ item_id: 'r', target_kind: 'reels_avatar', comment: 'foco no passo 2', reviewer: 'Victor' });
    expect(derivativePayload(item, 'post_tweet', '   ', 'Felipe')).toEqual({ item_id: 'r', target_kind: 'post_tweet', comment: null, reviewer: 'Felipe' });
  });

  it('os tipos da tela são os mesmos da Edge Function', async () => {
    const { DERIVATIVE_KINDS: room } = await import('../../supabase/functions/_shared/productionRoom.ts');
    expect(DERIVATIVE_KINDS).toEqual(room);
  });
});
