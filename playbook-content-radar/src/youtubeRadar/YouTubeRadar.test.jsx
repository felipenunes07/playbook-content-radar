/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import YouTubeRadar from './YouTubeRadar.jsx';
import { createYoutubeRadarApi } from './youtubeRadar.js';

afterEach(cleanup);

const idea = (over = {}) => ({
  id: 'a',
  video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  title: 'Como vender com IA',
  channel_name: 'Canal X',
  channel_url: 'https://www.youtube.com/@canalx',
  views: 250000,
  outlier_factor: 4.2,
  proposed_angle: 'IA no SDR B2B',
  thumbnail_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
  status: 'ativa',
  vote: null,
  vote_comment: null,
  created_at: '2026-12-08T12:00:00Z',
  ...over,
});

function fakeApi(rows) {
  const data = rows.map((r) => ({ ...r }));
  const patch = (id, p) => {
    const row = data.find((r) => r.id === id);
    Object.assign(row, p);
    return Promise.resolve({ ...row });
  };
  return {
    list: vi.fn(() => Promise.resolve(data.map((r) => ({ ...r })))),
    vote: vi.fn((id, vote, by) => patch(id, { vote, voted_by: by })),
    comment: vi.fn((id, vote_comment, by) => patch(id, { vote_comment, voted_by: by })),
    setStatus: vi.fn((id, status) => patch(id, { status })),
  };
}

describe('Radar Conteúdo YouTube', () => {
  it('mostra o card com título, canal, views, fator, ângulo e data', async () => {
    render(<YouTubeRadar api={fakeApi([idea()])} currentUser="Victor" />);
    expect(await screen.findByRole('link', { name: 'Como vender com IA' })).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(screen.getByRole('link', { name: 'Canal X' })).toBeInTheDocument();
    expect(screen.getByText(/250 mil views/)).toBeInTheDocument();
    expect(screen.getByText('4,2x a média do canal')).toBeInTheDocument();
    expect(screen.getByText(/IA no SDR B2B/)).toBeInTheDocument();
    expect(screen.getByText('Entrou em 08/12/2026')).toBeInTheDocument();
  });

  it('Gostei grava o voto com o nome de quem votou e tira da fila', async () => {
    const api = fakeApi([idea()]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Gostei$/ }));
    await waitFor(() => expect(api.vote).toHaveBeenCalledWith('a', 'gostei', 'Victor'));
    await waitFor(() => expect(screen.queryByTestId('yt-card')).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('tab', { name: /Gostei/ }));
    expect(screen.getByRole('button', { name: /^Gostei$/ })).toHaveAttribute('aria-pressed', 'true');
  });

  it('clicar de novo no voto marcado desfaz o voto', async () => {
    const api = fakeApi([idea({ vote: 'nao_gostei' })]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    await screen.findByText('Nada aqui.');
    fireEvent.click(screen.getByRole('tab', { name: /Não gostei/ }));
    fireEvent.click(screen.getByRole('button', { name: /^Não gostei$/ }));
    await waitFor(() => expect(api.vote).toHaveBeenCalledWith('a', null, 'Victor'));
  });

  it('o comentário salva ao sair do campo, e só se mudou', async () => {
    const api = fakeApi([idea()]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    const box = await screen.findByRole('textbox', { name: /Comentário/ });
    fireEvent.blur(box);
    expect(api.comment).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '  tema bom, título fraco ' } });
    fireEvent.blur(box);
    await waitFor(() => expect(api.comment).toHaveBeenCalledWith('a', 'tema bom, título fraco', 'Victor'));
  });

  it('arquivar move para Arquivadas, sem apagar', async () => {
    const api = fakeApi([idea()]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: /Arquivar/ }));
    await waitFor(() => expect(api.setStatus).toHaveBeenCalledWith('a', 'arquivada'));
    fireEvent.click(screen.getByRole('tab', { name: /Arquivadas/ }));
    expect(screen.getByRole('button', { name: /Desarquivar/ })).toBeInTheDocument();
  });

  it('erro ao salvar aparece na tela', async () => {
    const api = fakeApi([idea()]);
    api.vote.mockRejectedValueOnce(new Error('x'));
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: /^Gostei$/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui salvar');
  });
});

describe('createYoutubeRadarApi', () => {
  it('o voto só mexe nas colunas de voto', async () => {
    const calls = [];
    const chain = {
      update: (p) => { calls.push(['update', p]); return chain; },
      eq: (c, v) => { calls.push(['eq', c, v]); return chain; },
      select: () => chain,
      single: () => Promise.resolve({ data: { id: 'a' }, error: null }),
    };
    const api = createYoutubeRadarApi({ from: (t) => { calls.push(['from', t]); return chain; } });
    await api.vote('a', 'gostei', 'Victor');
    expect(calls).toEqual([['from', 'youtube_video_ideas'], ['update', { vote: 'gostei', voted_by: 'Victor' }], ['eq', 'id', 'a']]);
  });
});
