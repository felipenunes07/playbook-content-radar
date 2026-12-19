/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import DownloadButton from './DownloadButton.jsx';
import { Carousel, CoverPicker } from './BotReviewQueue.jsx';
import { downloadHref } from './botReview.js';

afterEach(cleanup);
const SIGNED = (name) => `https://x.supabase.co/storage/v1/object/sign/bot-deliveries/items/t01/v1/${name}?token=abc`;

describe('baixar qualquer mídia (Felipe, 19/12)', () => {
  it('downloadHref também baixa arquivo que vem só com url assinada (página Mídia)', () => {
    expect(downloadHref({ kind: 'image', url: SIGNED('x.png'), path: 'items/t01/v1/x.png' }, 'SC07')).toBe(`${SIGNED('x.png')}&download=SC07-x.png`);
  });

  it('o botão baixa o arquivo original com o nome do post', () => {
    render(<DownloadButton file={{ kind: 'image', signed_url: SIGNED('post.gif'), path: 'items/t01/v1/post.gif' }} code="T01" />);
    const link = screen.getByRole('link', { name: 'Baixar o GIF' });
    expect(link).toHaveAttribute('href', `${SIGNED('post.gif')}&download=T01-post.gif`);
    expect(link).toHaveAttribute('download');
  });

  it('sem arquivo, não mostra nada', () => {
    const { container } = render(<DownloadButton file={{ kind: 'image' }} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('carrossel: cada imagem tem Baixar, e a tela cheia também', () => {
    const images = [1, 2].map((n) => ({ kind: 'image', signed_url: SIGNED(`slide${n}.png`), path: `items/t01/v1/slide${n}.png` }));
    render(<Carousel images={images} />);
    expect(screen.getByRole('link', { name: 'Baixar a imagem 2' })).toHaveAttribute('href', `${SIGNED('slide2.png')}&download=slide2.png`);
    fireEvent.click(screen.getByRole('button', { name: 'Ver imagem 1 em tela cheia' }));
    const zoom = screen.getByRole('dialog', { name: 'Imagem 1 de 2' });
    expect(within(zoom).getByRole('link', { name: 'Baixar a imagem' })).toHaveAttribute('href', `${SIGNED('slide1.png')}&download=slide1.png`);
  });

  it('opções de imagem: cada opção tem Baixar', () => {
    const options = [1, 2].map((n) => ({ kind: 'image', role: 'cover_option', signed_url: SIGNED(`op${n}.png`), path: `items/t01/v1/op${n}.png` }));
    render(<CoverPicker options={options} selected={null} onSelect={() => {}} what="imagem" />);
    expect(screen.getByRole('link', { name: 'Baixar a opção 1' })).toHaveAttribute('href', `${SIGNED('op1.png')}&download=op1.png`);
  });
});
