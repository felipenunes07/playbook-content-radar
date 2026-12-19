/* @vitest-environment jsdom */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

afterEach(cleanup);
import MediaStudio, { MediaRequests } from './MediaStudio.jsx';

const POST = { id: 'p1', code: 'T03', title: 'Agente de vendas', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', status: 'Aguardando Victor', caption: 'Texto do post', media_count: 0, thumb_url: null };
const ENTRY = (over = {}) => ({
  path: 'items/a/v1/x.png', kind: 'image', mime: 'image/png', url: 'https://signed/x.png', maker_bot: 'Carrossel Twitter', state: 'opcao', version: 1, request_id: null, at: 'x',
  item: { id: 'p2', code: 'C12', title: 'Carrossel', content_kind: 'carrossel', status: 'Aprovado' }, feedback: null, ...over,
});

function api(over = {}) {
  return {
    mediaLibrary: vi.fn(async () => ({ entries: [ENTRY(), ENTRY({ path: 'items/a/v1/y.png', state: 'no_post', maker_bot: 'Post LinkedIn' })] })),
    mediaPosts: vi.fn(async () => ({ bots: ['Post LinkedIn', 'Carrossel Twitter'], posts: [POST, { ...POST, id: 'p2', code: 'C12', title: 'Carrossel', media_count: 3 }] })),
    listMediaRequests: vi.fn(async () => []),
    requestMedia: vi.fn(async () => ({ notified: true })),
    mediaFeedback: vi.fn(async () => ({ ok: true })),
    useMedia: vi.fn(async () => ({ ok: true })),
    ...over,
  };
}

describe('página Mídia', () => {
  it('biblioteca filtra por estado e manda o feedback com o bot que fez', async () => {
    const a = api();
    render(<MediaStudio api={a} currentUser="Victor" />);
    expect(await screen.findAllByText('C12 · Carrossel')).toHaveLength(2);
    fireEvent.click(screen.getByRole('tab', { name: /Capas não escolhidas/ }));
    const cards = screen.getAllByText(/Não escolhida/);
    expect(cards).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /Não gostei/ }));
    await waitFor(() => expect(a.mediaFeedback).toHaveBeenCalledWith(expect.objectContaining({ path: 'items/a/v1/x.png', verdict: 'nao_gostei', bot: 'Carrossel Twitter', reviewer: 'Victor' })));
  });

  it('gerar mídia: escolhe um post só de texto, um bot e pede', async () => {
    const a = api();
    render(<MediaStudio api={a} currentUser="Victor" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Gerar mídia' }));
    await screen.findByRole('list', { name: 'Posts do hub' });
    fireEvent.click(screen.getByRole('checkbox', { name: /Só posts sem mídia/ }));
    const list = screen.getByRole('list', { name: 'Posts do hub' });
    expect(within(list).queryByText(/C12/)).toBeNull();
    fireEvent.click(within(list).getByRole('button', { name: /T03/ }));
    fireEvent.click(await screen.findByRole('radio', { name: /Carrossel Twitter/ }));
    fireEvent.change(screen.getByLabelText(/O que você quer/), { target: { value: 'imagem com print' } });
    fireEvent.click(screen.getByRole('button', { name: 'Pedir ao Carrossel Twitter' }));
    await waitFor(() => expect(a.requestMedia).toHaveBeenCalledWith({ itemId: 'p1', bot: 'Carrossel Twitter', note: 'imagem com print', reviewer: 'Victor' }));
    expect(await screen.findByText(/já foi avisado/)).toBeTruthy();
  });
});

describe('biblioteca: abrir a peça, comentar e mandar para edição', () => {
  const abrirPeca = async (a) => {
    render(<MediaStudio api={a} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('tab', { name: /Capas não escolhidas/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Abrir a peça C12 · Carrossel' }));
    return screen.getByRole('dialog', { name: 'C12 · Carrossel' });
  };

  it('abre a peça grande, com o comentário à vista, e salva o comentário com o voto', async () => {
    const a = api();
    const peca = await abrirPeca(a);
    expect(within(peca).getByRole('img', { name: 'C12 · Carrossel' }).getAttribute('src')).toBe('https://signed/x.png');
    expect(within(peca).getByRole('link', { name: 'Baixar a imagem' })).toBeTruthy();
    const box = within(peca).getByLabelText('O que mudar nesta peça?');
    fireEvent.change(box, { target: { value: 'Letra maior no título' } });
    fireEvent.click(within(peca).getByRole('button', { name: /Não gostei/ }));
    await waitFor(() => expect(a.mediaFeedback).toHaveBeenCalledWith(expect.objectContaining({ path: 'items/a/v1/x.png', verdict: 'nao_gostei', comment: 'Letra maior no título' })));
  });

  it('"Mandar para edição" pede ao bot que fez, dizendo qual peça e o que mudar', async () => {
    const a = api();
    const peca = await abrirPeca(a);
    const send = within(peca).getByRole('button', { name: /Mandar para edição/ });
    expect(send.disabled).toBe(true);
    fireEvent.change(within(peca).getByLabelText('O que mudar nesta peça?'), { target: { value: 'Trocar o fundo para verde' } });
    fireEvent.click(send);
    await waitFor(() => expect(a.requestMedia).toHaveBeenCalledWith({
      itemId: 'p2', bot: 'Carrossel Twitter', reviewer: 'Victor',
      note: 'Edição desta peça (items/a/v1/x.png): Trocar o fundo para verde',
    }));
    expect((await within(peca).findByRole('status')).textContent).toMatch(/Carrossel Twitter já foi avisado/);
  });
});

describe('gerar mídia: ver a mídia atual do post escolhido', () => {
  const COM_IMAGEM = { ...POST, id: 'p3', code: 'SC07', title: 'A sua IA é um funcionário novo', content_kind: 'carrossel', media_count: 6, thumb_url: 'https://signed/sc07.png' };
  const abrir = async (post) => {
    render(<MediaStudio api={api({ mediaPosts: vi.fn(async () => ({ bots: ['Post LinkedIn'], posts: [post] })) })} currentUser="Victor" />);
    fireEvent.click(screen.getByRole('tab', { name: 'Gerar mídia' }));
    fireEvent.click(within(await screen.findByRole('list', { name: 'Posts do hub' })).getByRole('button', { name: new RegExp(post.code) }));
    return screen.getByRole('region', { name: 'Post escolhido' });
  };

  it('mostra a imagem do post grande, quantos arquivos tem, e amplia no clique', async () => {
    const card = await abrir(COM_IMAGEM);
    expect(within(card).getByRole('img', { name: /Mídia atual de SC07/ }).getAttribute('src')).toBe('https://signed/sc07.png');
    expect(card.textContent).toContain('Mídia atual · 6 arquivos');
    fireEvent.click(within(card).getByRole('button', { name: 'Ver a imagem grande' }));
    const zoom = screen.getByRole('dialog', { name: 'Mídia atual do post' });
    expect(within(zoom).getByRole('img').getAttribute('src')).toBe('https://signed/sc07.png');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Mídia atual do post' })).toBeNull();
  });

  it('post só de texto diz que não tem mídia, sem imagem', async () => {
    const card = await abrir(POST);
    expect(within(card).queryByRole('img')).toBeNull();
    expect(card.textContent).toContain('Só texto, sem mídia ainda');
  });
});

describe('mídia pedida, no post', () => {
  const delivered = { id: 'r1', item_id: 'p1', target_bot: 'Carrossel Twitter', note: 'imagem', bot_note: null, delivered_at: 'x', used_path: null, files: [{ path: 'media/r1/f.png', kind: 'image', url: 'https://signed/f.png' }] };

  it('mostra a entrega e "Usar no post" põe a imagem como capa', async () => {
    const a = api({ listMediaRequests: vi.fn(async () => [delivered]) });
    const changed = vi.fn();
    render(<MediaRequests item={{ id: 'p1' }} api={a} currentUser="Victor" onChanged={changed} />);
    expect(await screen.findByText(/Entregue · 1 arquivo/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Usar no post' }));
    await waitFor(() => expect(a.useMedia).toHaveBeenCalledWith({ requestId: 'r1', path: 'media/r1/f.png', reviewer: 'Victor' }));
    await waitFor(() => expect(changed).toHaveBeenCalled());
  });

  it('quem não revisa não vê o bloco vazio nem o botão', async () => {
    const a = api();
    const { container } = render(<MediaRequests item={{ id: 'p1' }} api={a} currentUser="Fulano" />);
    await waitFor(() => expect(a.listMediaRequests).toHaveBeenCalled());
    expect(container.textContent).toBe('');
  });
});
