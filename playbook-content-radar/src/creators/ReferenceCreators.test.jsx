/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import ReferenceCreators from './ReferenceCreators.jsx';
import { parseCreatorHandle, sortCreators } from './referenceCreators.js';

describe('parseCreatorHandle', () => {
  it.each([
    ['https://www.instagram.com/nick_saraev/', 'nick_saraev'],
    ['https://instagram.com/NateHerkAI?igsh=abc123', 'nateherkai'],
    ['instagram.com/robonuggets/reels/', 'robonuggets'],
    ['@FabianoCarvalhoJr', 'fabianocarvalhojr'],
    ['  ben.ai  ', 'ben.ai'],
  ])('%s → %s', (input, handle) => expect(parseCreatorHandle(input)).toBe(handle));

  it.each([
    '', 'https://www.instagram.com/p/C1abc/', 'https://www.instagram.com/reel/xyz/',
    'https://youtube.com/@nick', 'dois nomes', '@com-hifen',
  ])('recusa %j', (input) => expect(parseCreatorHandle(input)).toBeNull());
});

it('ordena ativos primeiro e por nome', () => {
  const rows = [{ nome: 'Zé', ativo: true }, { nome: 'Ana', ativo: false }, { handle: 'bia', ativo: true }];
  expect(sortCreators(rows).map((r) => r.nome || r.handle)).toEqual(['bia', 'Zé', 'Ana']);
});

const ROWS = [
  { id: '1', handle: 'nick_saraev', url: 'https://www.instagram.com/nick_saraev/', nome: 'Nick Saraev', idioma: 'en', ativo: true, observacao: null, adicionado_por: 'Showrunner', created_at: '2026-12-05T12:00:00Z' },
  { id: '2', handle: null, url: null, nome: 'Ben AI', idioma: 'en', ativo: false, observacao: 'a confirmar' },
];

function fakeApi(rows = ROWS) {
  let data = rows.map((r) => ({ ...r }));
  return {
    list: vi.fn(async () => sortCreators(data)),
    add: vi.fn(async ({ handle, nome, idioma, adicionadoPor }) => {
      const row = { id: 'novo', handle, url: `https://www.instagram.com/${handle}/`, nome: nome || null, idioma, ativo: true, observacao: null, adicionado_por: adicionadoPor };
      data.push(row);
      return row;
    }),
    refreshPhotos: vi.fn(async () => ({ saved: 0 })),
    update: vi.fn(async (id, patch) => {
      data = data.map((r) => (r.id === id ? { ...r, ...patch } : r));
      return data.find((r) => r.id === id);
    }),
  };
}

afterEach(cleanup);

const rowOf = (text) => screen.getByText(text).closest('[data-testid="creator-row"]');

describe('tela de criadores de referência', () => {
  it('adiciona pelo link colado, com o handle extraído e quem adicionou', async () => {
    const api = fakeApi();
    render(<ReferenceCreators api={api} currentUser="Victor" />);
    await screen.findByText('Nick Saraev');
    fireEvent.change(screen.getByLabelText('Link do Instagram'), { target: { value: 'https://www.instagram.com/Fulano.Silva/?igsh=x' } });
    fireEvent.change(screen.getByLabelText('Nome'), { target: { value: 'Fulano' } });
    fireEvent.click(screen.getByRole('button', { name: /Adicionar/ }));
    await screen.findByText('Fulano');
    expect(api.add).toHaveBeenCalledWith({ handle: 'fulano.silva', nome: 'Fulano', idioma: 'en', adicionadoPor: 'Victor' });
    expect(screen.getByText('2 ativos · 1 pausado')).toBeInTheDocument();
  });

  it('avisa quando o link não é de perfil e não salva', async () => {
    const api = fakeApi();
    render(<ReferenceCreators api={api} currentUser="Felipe" />);
    await screen.findByText('Nick Saraev');
    fireEvent.change(screen.getByLabelText('Link do Instagram'), { target: { value: 'https://www.instagram.com/p/abc/' } });
    fireEvent.click(screen.getByRole('button', { name: /Adicionar/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não reconheci esse perfil');
    expect(api.add).not.toHaveBeenCalled();
  });

  it('não duplica quem já está na lista', async () => {
    const api = fakeApi();
    render(<ReferenceCreators api={api} currentUser="Felipe" />);
    await screen.findByText('Nick Saraev');
    fireEvent.change(screen.getByLabelText('Link do Instagram'), { target: { value: '@nick_saraev' } });
    fireEvent.click(screen.getByRole('button', { name: /Adicionar/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('@nick_saraev já está na lista.');
    expect(api.add).not.toHaveBeenCalled();
  });

  it('pausar muda só o ativo, e a observação salva ao sair do campo', async () => {
    const api = fakeApi();
    render(<ReferenceCreators api={api} currentUser="Felipe" />);
    await screen.findByText('Nick Saraev');
    fireEvent.click(within(rowOf('Nick Saraev')).getByRole('button', { name: /Pausar/ }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('1', { ativo: false }));
    const note = screen.getByLabelText('Por que acompanhar Nick Saraev');
    fireEvent.change(note, { target: { value: 'Automação com IA, formato curto' } });
    fireEvent.blur(note);
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('1', { observacao: 'Automação com IA, formato curto' }));
  });

  it('criador sem perfil não ativa até colar o link, e o link ativa', async () => {
    const api = fakeApi();
    render(<ReferenceCreators api={api} currentUser="Felipe" />);
    await screen.findByText('Ben AI');
    const ben = rowOf('Ben AI');
    expect(within(ben).getByRole('button', { name: /Ativar/ })).toBeDisabled();
    fireEvent.change(within(ben).getByLabelText('Link do Instagram de Ben AI'), { target: { value: 'instagram.com/ben.ai' } });
    fireEvent.click(within(ben).getByRole('button', { name: 'Confirmar' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('2', { handle: 'ben.ai', url: 'https://www.instagram.com/ben.ai/', ativo: true }));
    expect(await screen.findByText('2 ativos')).toBeInTheDocument();
  });

  it('mostra os criadores numa tabela: nome, @ com link, idioma, o que olhar e quem adicionou', async () => {
    render(<ReferenceCreators api={fakeApi()} currentUser="Felipe" />);
    await screen.findByText('Nick Saraev');
    const table = screen.getByRole('table', { name: 'Criadores acompanhados' });
    const nick = within(table).getByText('Nick Saraev').closest('tr');
    expect(within(nick).getByRole('link', { name: /@nick_saraev/ })).toHaveAttribute('href', 'https://www.instagram.com/nick_saraev/');
    expect(nick).toHaveTextContent('Inglês');
    expect(nick).toHaveTextContent('Showrunner');
    expect(nick).toHaveTextContent('05/12/2026');
    expect(within(nick).getByLabelText('Por que acompanhar Nick Saraev')).toBeInTheDocument();
    expect(within(table).getByText('Ben AI').closest('tr')).toHaveClass('is-paused');
  });

  it('mostra a foto do Instagram e cai nas iniciais se a foto não abrir', async () => {
    render(<ReferenceCreators api={fakeApi([{ ...ROWS[0], foto_url: 'https://x/storage/nick_saraev.jpg?v=1' }])} currentUser="Felipe" />);
    const foto = await screen.findByRole('img', { name: 'Foto de Nick Saraev' });
    expect(foto).toHaveAttribute('src', 'https://x/storage/nick_saraev.jpg?v=1');
    fireEvent.error(foto);
    expect(screen.queryByRole('img', { name: 'Foto de Nick Saraev' })).not.toBeInTheDocument();
    expect(screen.getByText('NS')).toBeInTheDocument();
  });

  it('ao abrir pede as fotos que faltam e recarrega a lista quando chega foto nova', async () => {
    const api = fakeApi();
    api.refreshPhotos.mockResolvedValueOnce({ saved: 1 });
    render(<ReferenceCreators api={api} currentUser="Felipe" />);
    await screen.findByText('Nick Saraev');
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(2));
    expect(api.refreshPhotos).toHaveBeenCalledTimes(1);
  });

  it('se a busca de fotos falhar, a tela segue sem erro', async () => {
    const api = fakeApi();
    api.refreshPhotos.mockRejectedValueOnce(new Error('x'));
    render(<ReferenceCreators api={api} currentUser="Felipe" />);
    await screen.findByText('Nick Saraev');
    await waitFor(() => expect(api.refreshPhotos).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
