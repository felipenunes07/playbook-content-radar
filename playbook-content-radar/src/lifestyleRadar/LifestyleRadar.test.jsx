/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LifestyleRadar from './LifestyleRadar.jsx';

afterEach(cleanup);

const idea = (over = {}) => ({
  id: 'a',
  platform: 'instagram',
  post_url: 'https://www.instagram.com/p/DgfuRVgAbt-/',
  title: 'Lista de skills com isca de comentário',
  author_name: 'Ben Broch',
  format: 'reel',
  likes: 1100,
  comments: 301,
  proposed_angle: 'Victor mostra a mesa com as 5 skills',
  hook: 'Comenta SKILLS',
  status: 'ativa',
  vote: null,
  vote_comment: null,
  created_at: '2026-12-21T12:00:00Z',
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

describe('Radar Lifestyle', () => {
  it('mostra o post com rede, formato, engajamento somado e como o Victor grava', async () => {
    render(<LifestyleRadar api={fakeApi([idea({ published_at: '2026-12-03T12:00:00Z' })])} currentUser="Victor" />);
    const link = await screen.findByRole('link', { name: 'Lista de skills com isca de comentário' });
    expect(link).toHaveAttribute('href', 'https://www.instagram.com/p/DgfuRVgAbt-/');
    const row = link.closest('tr');
    expect(row).toHaveTextContent('Instagram');
    expect(row).toHaveTextContent('Reel');
    expect(row).toHaveTextContent('1,4 mil');
    expect(row).toHaveTextContent('1,1 mil curtidas · 301 coment.');
    expect(row).toHaveTextContent('03/12/2026');
    expect(row).toHaveTextContent('Victor mostra a mesa com as 5 skills');
  });

  it('Gostei grava o voto com o nome de quem votou e tira da fila Para votar', async () => {
    const api = fakeApi([idea()]);
    render(<LifestyleRadar api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Gostei' }));
    await waitFor(() => expect(api.vote).toHaveBeenCalledWith('a', 'gostei', 'Victor'));
    expect(await screen.findByText('Nada para votar agora.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /^Gostei/ }));
    expect(screen.getByRole('button', { name: 'Gostei' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('detalhes mostram gancho e salvam o comentário ao sair do campo', async () => {
    const api = fakeApi([idea()]);
    render(<LifestyleRadar api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: /Detalhes de/ }));
    expect(screen.getByText('Comenta SKILLS')).toBeInTheDocument();
    expect(screen.getByTitle('Post no Instagram')).toHaveAttribute('src', 'https://www.instagram.com/p/DgfuRVgAbt-/embed/');
    const box = screen.getByRole('textbox', { name: /Comentário sobre/ });
    fireEvent.change(box, { target: { value: 'Gravar no carro' } });
    fireEvent.blur(box);
    await waitFor(() => expect(api.comment).toHaveBeenCalledWith('a', 'Gravar no carro', 'Victor'));
  });

  it('com mais de uma rede, o filtro Rede mostra só a escolhida', async () => {
    render(<LifestyleRadar api={fakeApi([idea(), idea({ id: 'b', platform: 'linkedin', title: 'Larguei o emprego', format: 'texto' })])} currentUser="Victor" />);
    const table = await screen.findByRole('table', { name: 'Ideias de lifestyle' });
    expect(within(table).getAllByRole('link', { name: /skills|emprego/ }).filter((a) => a.dataset.title)).toHaveLength(2);
    fireEvent.change(screen.getByRole('combobox', { name: 'Rede' }), { target: { value: 'linkedin' } });
    const titles = within(table).getAllByRole('link', { name: /skills|emprego/ }).filter((a) => a.dataset.title).map((a) => a.textContent);
    expect(titles).toEqual(['Larguei o emprego']);
  });

  it('sem ideias, diz que o bot manda as próximas', async () => {
    render(<LifestyleRadar api={fakeApi([])} currentUser="Victor" />);
    expect(await screen.findByText(/O Radar Lifestyle manda as próximas/)).toBeInTheDocument();
  });
});
