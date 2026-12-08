/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
  const table = () => screen.getByRole('table', { name: 'Ideias de vídeo' });
  const rowOf = (title) => within(table()).getByRole('link', { name: title }).closest('tr');
  const titles = () => within(table()).getAllByRole('link', { name: /IA|Cold|SDR/ }).filter((a) => a.dataset.title).map((a) => a.textContent);

  it('mostra a ideia numa linha da tabela: vídeo, canal, views, quanto passou da média, data e ângulo', async () => {
    render(<YouTubeRadar api={fakeApi([idea({ published_at: '2026-12-01T12:00:00Z' })])} currentUser="Victor" />);
    const link = await screen.findByRole('link', { name: 'Como vender com IA' });
    expect(link).toHaveAttribute('href', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    const row = link.closest('tr');
    expect(within(row).getByRole('link', { name: 'Canal X' })).toBeInTheDocument();
    expect(row).toHaveTextContent('250 mil');
    expect(row).toHaveTextContent('4,2x');
    expect(row).toHaveTextContent('01/12/2026');
    expect(row).toHaveTextContent('IA no SDR B2B');
  });

  it('Gostei grava o voto com o nome de quem votou e tira da fila Para votar', async () => {
    const api = fakeApi([idea()]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    fireEvent.click(within(rowOf('Como vender com IA')).getByRole('button', { name: 'Gostei' }));
    await waitFor(() => expect(api.vote).toHaveBeenCalledWith('a', 'gostei', 'Victor'));
    await waitFor(() => expect(screen.queryByRole('link', { name: 'Como vender com IA' })).not.toBeInTheDocument());
    fireEvent.click(screen.getByRole('tab', { name: /^Gostei/ }));
    expect(within(rowOf('Como vender com IA')).getByRole('button', { name: 'Gostei' })).toHaveAttribute('aria-pressed', 'true');
    expect(rowOf('Como vender com IA')).toHaveTextContent('Victor');
  });

  it('clicar de novo no voto marcado desfaz o voto', async () => {
    const api = fakeApi([idea({ vote: 'nao_gostei', voted_by: 'Felipe' })]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    await screen.findByText('Nada para votar agora.');
    fireEvent.click(screen.getByRole('tab', { name: /^Não gostei/ }));
    fireEvent.click(within(rowOf('Como vender com IA')).getByRole('button', { name: 'Não gostei' }));
    await waitFor(() => expect(api.vote).toHaveBeenCalledWith('a', null, 'Victor'));
  });

  it('Todas mostra tudo que não foi arquivado, votado ou não', async () => {
    render(<YouTubeRadar api={fakeApi([idea(), idea({ id: 'b', title: 'Cold call com IA', vote: 'gostei' }), idea({ id: 'c', title: 'SDR morto', status: 'arquivada' })])} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    fireEvent.click(screen.getByRole('tab', { name: /^Todas/ }));
    expect(screen.getByRole('link', { name: 'Cold call com IA' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'SDR morto' })).not.toBeInTheDocument();
  });

  it('ordena por quanto passou da média (padrão), por views ou pelas mais novas', async () => {
    render(<YouTubeRadar api={fakeApi([
      idea({ id: 'a', title: 'Como vender com IA', outlier_factor: 2, views: 900000, created_at: '2026-12-01T12:00:00Z' }),
      idea({ id: 'b', title: 'Cold call com IA', outlier_factor: 9, views: 10000, created_at: '2026-12-03T12:00:00Z' }),
      idea({ id: 'c', title: 'SDR com IA', outlier_factor: 5, views: 50000, created_at: '2026-12-08T12:00:00Z' }),
    ])} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    expect(titles()).toEqual(['Cold call com IA', 'SDR com IA', 'Como vender com IA']);
    fireEvent.change(screen.getByLabelText('Ordenar'), { target: { value: 'views' } });
    expect(titles()).toEqual(['Como vender com IA', 'SDR com IA', 'Cold call com IA']);
    fireEvent.change(screen.getByLabelText('Ordenar'), { target: { value: 'recentes' } });
    expect(titles()).toEqual(['SDR com IA', 'Cold call com IA', 'Como vender com IA']);
  });

  it('busca por título, canal ou ângulo', async () => {
    render(<YouTubeRadar api={fakeApi([idea(), idea({ id: 'b', title: 'Cold call com IA', channel_name: 'Outro', proposed_angle: 'ligação fria' })])} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Buscar' }), { target: { value: 'ligação' } });
    expect(screen.queryByRole('link', { name: 'Como vender com IA' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Cold call com IA' })).toBeInTheDocument();
  });

  it('detalhes: abre por que funcionou, o comentário (salva ao sair, só se mudou) e arquivar', async () => {
    const api = fakeApi([idea({ why_it_worked: 'Título com número e promessa clara' })]);
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    const toggle = within(rowOf('Como vender com IA')).getByRole('button', { name: 'Detalhes de Como vender com IA' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByText('Título com número e promessa clara')).toBeInTheDocument();

    const box = screen.getByRole('textbox', { name: /Comentário/ });
    fireEvent.blur(box);
    expect(api.comment).not.toHaveBeenCalled();
    fireEvent.change(box, { target: { value: '  tema bom, título fraco ' } });
    fireEvent.blur(box);
    await waitFor(() => expect(api.comment).toHaveBeenCalledWith('a', 'tema bom, título fraco', 'Victor'));

    fireEvent.click(screen.getByRole('button', { name: /Arquivar/ }));
    await waitFor(() => expect(api.setStatus).toHaveBeenCalledWith('a', 'arquivada'));
    fireEvent.click(screen.getByRole('tab', { name: /^Arquivadas/ }));
    fireEvent.click(within(rowOf('Como vender com IA')).getByRole('button', { name: 'Detalhes de Como vender com IA' }));
    expect(screen.getByRole('button', { name: /Desarquivar/ })).toBeInTheDocument();
  });

  it('linha com comentário mostra o sinal de comentário', async () => {
    render(<YouTubeRadar api={fakeApi([idea({ vote_comment: 'gostei do gancho' })])} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    expect(within(rowOf('Como vender com IA')).getByLabelText('Tem comentário')).toBeInTheDocument();
  });

  it('erro ao carregar ou ao salvar aparece na tela', async () => {
    const api = fakeApi([idea()]);
    api.vote.mockRejectedValueOnce(new Error('x'));
    render(<YouTubeRadar api={api} currentUser="Victor" />);
    await screen.findByRole('link', { name: 'Como vender com IA' });
    fireEvent.click(within(rowOf('Como vender com IA')).getByRole('button', { name: 'Gostei' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui salvar');
    cleanup();
    const broken = fakeApi([]);
    broken.list.mockRejectedValueOnce(new Error('x'));
    render(<YouTubeRadar api={broken} currentUser="Victor" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui carregar');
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
