/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ReferenceForm from './ReferenceForm.jsx';
import ContentReferences from './ContentReferences.jsx';
import ReferencesPage from './ReferencesPage.jsx';
import { createReferencesApi, detectPlatform } from './referencesApi.js';

afterEach(cleanup);

const TEXTO = 'Meu bot dizia "tá pronto". Não estava. Até eu instalar um plugin chamado pstack.';

const ref = (over = {}) => ({
  id: 'r1', code: 'RF-0A1B2C3D', url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', pasted_text: TEXTO,
  note: 'Dá um bom roteiro de vídeo curto', target_format: 'reels', target_bot: 'Showrunner', requested_by: 'Victor',
  created_at: '2026-12-08T18:47:00Z', delivered: null, ...over,
});

function fakeApi(rows = [ref()]) {
  return {
    list: vi.fn(async () => rows),
    send: vi.fn(async (input) => ({ notified: true, reference: ref({ id: 'novo', code: 'RF-FFFFFFFF', url: input.url, platform: detectPlatform(input.url), pasted_text: input.pastedText, note: input.note, target_format: input.format, requested_by: input.reviewer }) })),
  };
}

it('detectPlatform reconhece as redes pelo link', () => {
  expect(detectPlatform('https://youtu.be/x')).toBe('youtube');
  expect(detectPlatform('https://lnkd.in/p/x')).toBe('linkedin');
  expect(detectPlatform('https://x.com/a/status/1')).toBe('x');
  expect(detectPlatform('https://instagram.com/reel/x')).toBe('instagram');
  expect(detectPlatform('https://blog.com/x')).toBe('outro');
  expect(detectPlatform('')).toBe('texto');
});

describe('formulário de referência', () => {
  it('manda link, texto, o que gostou e o formato em nome de quem está logado', async () => {
    const api = fakeApi();
    const onSent = vi.fn();
    render(<ReferenceForm api={api} currentUser="Victor" onSent={onSent} />);
    fireEvent.change(screen.getByLabelText('Link do conteúdo'), { target: { value: 'https://lnkd.in/p/de24Enz9' } });
    expect(screen.getByText('LinkedIn')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Texto do conteúdo/), { target: { value: TEXTO } });
    fireEvent.change(screen.getByLabelText(/O que você gostou/), { target: { value: 'Dá um bom roteiro de vídeo curto' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Carrossel' }));
    fireEvent.click(screen.getByRole('button', { name: /Mandar para o Showrunner/ }));
    await waitFor(() => expect(api.send).toHaveBeenCalledWith({
      url: 'https://lnkd.in/p/de24Enz9', pastedText: TEXTO, note: 'Dá um bom roteiro de vídeo curto', format: 'carrossel', reviewer: 'Victor',
    }));
    await waitFor(() => expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ code: 'RF-FFFFFFFF' }), true));
    expect(screen.getByLabelText('Link do conteúdo')).toHaveValue('');
  });

  it('sem link e sem texto o botão fica desligado; link sem https ganha o https', async () => {
    const api = fakeApi();
    render(<ReferenceForm api={api} currentUser="Felipe" />);
    expect(screen.getByRole('button', { name: /Mandar para o Showrunner/ })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Link do conteúdo'), { target: { value: 'youtube.com/watch?v=1' } });
    fireEvent.click(screen.getByRole('button', { name: /Mandar para o Showrunner/ }));
    await waitFor(() => expect(api.send).toHaveBeenCalledWith(expect.objectContaining({ url: 'https://youtube.com/watch?v=1' })));
  });

  it('erro ao mandar aparece e mantém o que foi escrito', async () => {
    const api = fakeApi();
    api.send.mockRejectedValueOnce(new Error('falhou'));
    render(<ReferenceForm api={api} currentUser="Victor" />);
    fireEvent.change(screen.getByLabelText(/Texto do conteúdo/), { target: { value: TEXTO } });
    fireEvent.click(screen.getByRole('button', { name: /Mandar para o Showrunner/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui mandar');
    expect(screen.getByLabelText(/Texto do conteúdo/)).toHaveValue(TEXTO);
  });

  it('quem não revisa só vê o aviso, sem formulário', () => {
    render(<ReferenceForm api={fakeApi()} currentUser="Junior" />);
    expect(screen.queryByLabelText('Link do conteúdo')).not.toBeInTheDocument();
    expect(screen.getByText(/Só o Victor e o Felipe/)).toBeInTheDocument();
  });
});

describe('lista de referências', () => {
  it('mostra o que foi mandado e, quando volta, o roteiro com atalho para a revisão', async () => {
    const onOpenReview = vi.fn();
    const api = fakeApi([
      ref({ id: 'r2', code: 'RF-22222222', url: 'https://youtu.be/abc', platform: 'youtube', pasted_text: null, note: null, target_format: 'video_longo', created_at: '2026-12-08T19:00:00Z' }),
      ref({ delivered: { id: 'it9', status: 'Aguardando Victor', title: 'R16 — pstack' } }),
    ]);
    render(<ContentReferences api={api} currentUser="Victor" onOpenReview={onOpenReview} />);
    const table = await screen.findByRole('table', { name: 'Referências mandadas' });
    const yt = within(table).getByRole('link', { name: /youtu\.be\/abc/ }).closest('tr');
    expect(yt).toHaveTextContent('YouTube');
    expect(yt).toHaveTextContent('Vídeo longo');
    expect(yt).toHaveTextContent('Com o Showrunner');
    const li = within(table).getByText(/Meu bot dizia/).closest('tr');
    expect(li).toHaveTextContent('Dá um bom roteiro de vídeo curto');
    fireEvent.click(within(li).getByRole('button', { name: /R16 — pstack/ }));
    expect(onOpenReview).toHaveBeenCalledWith('it9');
  });

  it('referência nova entra no topo da lista', async () => {
    const api = fakeApi([]);
    render(<ContentReferences api={api} currentUser="Victor" />);
    expect(await screen.findByText(/Nenhuma referência ainda/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Link do conteúdo'), { target: { value: 'https://x.com/a/status/1' } });
    fireEvent.click(screen.getByRole('button', { name: /Mandar para o Showrunner/ }));
    const table = await screen.findByRole('table', { name: 'Referências mandadas' });
    expect(within(table).getByText('X')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('RF-FFFFFFFF');
  });
});

describe('página Referências', () => {
  it('abre em Conteúdos e troca para Criadores', async () => {
    const creatorsApi = { list: vi.fn(async () => []), refreshPhotos: vi.fn(async () => ({ saved: 0 })), add: vi.fn(), update: vi.fn() };
    render(<ReferencesPage referencesApi={fakeApi()} creatorsApi={creatorsApi} currentUser="Victor" />);
    expect(screen.getByRole('heading', { name: 'Referências' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Conteúdos/ })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('table', { name: 'Referências mandadas' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Criadores/ }));
    expect(await screen.findByText(/Nenhum criador ainda/)).toBeInTheDocument();
  });
});

it('createReferencesApi chama a production-room com as ações certas', async () => {
  const invoke = vi.fn(async (_fn, { body }) => ({ data: body.action === 'references' ? { ok: true, items: [ref()] } : { ok: true, notified: true, reference: ref() }, error: null }));
  const api = createReferencesApi({ functions: { invoke } });
  expect(await api.list()).toEqual([ref()]);
  await api.send({ url: 'https://lnkd.in/p/x', pastedText: '', note: ' gostei ', format: 'reels', reviewer: 'Victor' });
  expect(invoke).toHaveBeenLastCalledWith('production-room', { body: {
    action: 'send_reference', url: 'https://lnkd.in/p/x', pasted_text: null, note: 'gostei', target_format: 'reels', reviewer: 'Victor',
  } });
});
