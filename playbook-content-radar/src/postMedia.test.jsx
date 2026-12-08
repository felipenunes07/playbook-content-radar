/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PostMediaGallery, PostText, normalizeMedia, playsAsVideo, previewText } from './postMedia.jsx';

afterEach(cleanup);

const BASE = 'https://x.supabase.co/storage/v1/object/public/content-production/ideias/garimpo';
const MEDIA = [
  { type: 'image', url: `${BASE}/b.jpg`, order: 2 },
  { type: 'gif', url: `${BASE}/a.mp4`, order: 0 },
  { type: 'image', url: `${BASE}/c.png`, order: 1 },
];

describe('normalizeMedia', () => {
  it('põe na ordem do post e descarta item inválido', () => {
    const out = normalizeMedia([...MEDIA, { type: 'pdf', url: `${BASE}/x.pdf` }, { type: 'image', url: 'http://inseguro/x.jpg' }, null]);
    expect(out.map(m => m.url.split('/').pop())).toEqual(['a.mp4', 'c.png', 'b.jpg']);
  });

  it('aceita nada/objeto sem quebrar', () => {
    expect(normalizeMedia(null)).toEqual([]);
    expect(normalizeMedia({ type: 'image' })).toEqual([]);
  });
});

describe('playsAsVideo', () => {
  it('GIF em mp4 e vídeo tocam como vídeo; .gif e imagem não', () => {
    expect(playsAsVideo({ type: 'gif', url: `${BASE}/a.mp4` })).toBe(true);
    expect(playsAsVideo({ type: 'video', url: `${BASE}/v` })).toBe(true);
    expect(playsAsVideo({ type: 'gif', url: `${BASE}/a.gif` })).toBe(false);
    expect(playsAsVideo({ type: 'image', url: `${BASE}/a.jpg` })).toBe(false);
  });
});

describe('PostText', () => {
  const LONGO = Array.from({ length: 20 }, (_, i) => `linha ${i + 1}`).join('\n');

  it('texto curto aparece inteiro, sem botão', () => {
    render(<PostText text={'oi\n\ntudo bem'} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(previewText('oi').truncated).toBe(false);
  });

  it('texto longo abre com "ver mais" e mostra tudo ao clicar', () => {
    const { container } = render(<PostText text={LONGO} />);
    expect(container.textContent).not.toContain('linha 20');
    fireEvent.click(screen.getByRole('button', { name: 'ver mais' }));
    expect(container.textContent).toContain('linha 20');
    expect(screen.getByRole('button', { name: /ver menos/ })).toBeInTheDocument();
  });

  it('startOpen mostra tudo (prévia do Estúdio)', () => {
    const { container } = render(<PostText text={LONGO} startOpen />);
    expect(container.textContent).toContain('linha 20');
  });
});

describe('PostMediaGallery', () => {
  it('começa no GIF (ordem 0) em loop sem som e navega pelas imagens', () => {
    const onOpen = vi.fn();
    const { container } = render(<PostMediaGallery media={MEDIA} onOpen={onOpen} />);
    const video = container.querySelector('video');
    expect(video).toHaveAttribute('src', `${BASE}/a.mp4`);
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    expect(video.autoplay).toBe(true);
    expect(screen.getByText('1/3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Próxima mídia' }));
    expect(container.querySelector('img')).toHaveAttribute('src', `${BASE}/c.png`);
    expect(screen.getByText('2/3')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Mídia anterior' }));
    fireEvent.click(screen.getByRole('button', { name: 'Mídia anterior' }));
    expect(container.querySelector('img')).toHaveAttribute('src', `${BASE}/b.jpg`);

    fireEvent.click(container.querySelector('img'));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ url: `${BASE}/b.jpg` }));
  });

  it('uma mídia só: sem setas nem contador; nenhuma: não desenha nada', () => {
    const { container, rerender } = render(<PostMediaGallery media={[MEDIA[2]]} />);
    expect(screen.queryByRole('button')).toBeNull();
    expect(container.querySelector('img')).toBeInTheDocument();
    rerender(<PostMediaGallery media={[]} />);
    expect(container.querySelector('[data-testid="post-gallery"]')).toBeNull();
  });
});
