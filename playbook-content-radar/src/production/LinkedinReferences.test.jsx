/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import LinkedinReferences from './LinkedinReferences.jsx';

afterEach(cleanup);

const ROWS = [
  { id: '1', url: 'https://www.linkedin.com/in/zane-czepek/', tipo: 'perfil', nome: 'Zane Czepek', observacao: 'Listas de ferramentas', ativo: true, adicionado_por: 'Felipe', created_at: '2026-12-09T10:00:00Z' },
  { id: '2', url: 'https://www.linkedin.com/posts/fulano_stack-activity-1-x', tipo: 'post', nome: null, observacao: null, ativo: false, adicionado_por: 'Victor', created_at: '2026-12-08T10:00:00Z' },
];

const fakeApi = (over = {}) => ({
  list: vi.fn(async () => ROWS),
  add: vi.fn(async (input) => ({ id: '3', url: 'https://www.linkedin.com/in/novo/', tipo: 'perfil', nome: input.nome || null, observacao: input.observacao || null, ativo: true, adicionado_por: input.adicionadoPor, created_at: '2026-12-10T10:00:00Z' })),
  update: vi.fn(async (id, patch) => ({ ...ROWS.find((r) => r.id === id), ...patch })),
  ...over,
});

describe('LinkedinReferences', () => {
  it('lista as referências com o que olhar, quem salvou e o estado', async () => {
    render(<LinkedinReferences api={fakeApi()} currentUser="Felipe" />);
    const zane = (await screen.findByText('Zane Czepek')).closest('li');
    expect(within(zane).getByRole('link', { name: /in\/zane-czepek/ })).toHaveAttribute('href', 'https://www.linkedin.com/in/zane-czepek/');
    expect(within(zane).getByText('Listas de ferramentas')).toBeInTheDocument();
    expect(within(zane).getByText(/Felipe/)).toBeInTheDocument();
    const post = screen.getByText('post de fulano').closest('li');
    expect(within(post).getByText('pausada')).toBeInTheDocument();
    expect(screen.getByText(/1 ativa/)).toBeInTheDocument();
  });

  it('salva um link novo com o nome, o que olhar e quem salvou, e limpa o formulário', async () => {
    const api = fakeApi();
    render(<LinkedinReferences api={api} currentUser="Felipe" />);
    await screen.findByText('Zane Czepek');
    fireEvent.change(screen.getByLabelText('Link do LinkedIn'), { target: { value: 'linkedin.com/in/novo' } });
    fireEvent.change(screen.getByLabelText('Nome (opcional)'), { target: { value: 'Novo' } });
    fireEvent.change(screen.getByLabelText('O que o bot deve olhar (opcional)'), { target: { value: 'Ganchos' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar referência' }));
    await waitFor(() => expect(api.add).toHaveBeenCalledWith({ link: 'linkedin.com/in/novo', nome: 'Novo', observacao: 'Ganchos', adicionadoPor: 'Felipe' }));
    expect(await screen.findByText('Novo')).toBeInTheDocument();
    expect(screen.getByLabelText('Link do LinkedIn')).toHaveValue('');
  });

  it('erro ao salvar aparece e mantém o que foi digitado', async () => {
    const api = fakeApi({ add: vi.fn(async () => { throw new Error('Esse link já está salvo.'); }) });
    render(<LinkedinReferences api={api} currentUser="Victor" />);
    await screen.findByText('Zane Czepek');
    fireEvent.change(screen.getByLabelText('Link do LinkedIn'), { target: { value: 'linkedin.com/in/zane-czepek' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar referência' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Esse link já está salvo.');
    expect(screen.getByLabelText('Link do LinkedIn')).toHaveValue('linkedin.com/in/zane-czepek');
  });

  it('mostra a foto de quem já tem; sem foto, as iniciais; foto quebrada volta para as iniciais', async () => {
    const rows = [{ ...ROWS[0], foto_url: 'https://storage/linkedin/in-zane-czepek.jpg' }, { ...ROWS[1] }, { id: '9', url: 'https://www.linkedin.com/in/alex-vacca/', tipo: 'perfil', nome: 'Alex Vacca', observacao: null, ativo: true, adicionado_por: 'Felipe', created_at: '2026-12-07T10:00:00Z', foto_url: null }];
    render(<LinkedinReferences api={fakeApi({ list: vi.fn(async () => rows) })} currentUser="Felipe" />);
    const photo = await screen.findByRole('img', { name: 'Foto de Zane Czepek' });
    expect(photo).toHaveAttribute('src', 'https://storage/linkedin/in-zane-czepek.jpg');
    expect(screen.getByText('AV')).toBeInTheDocument();
    fireEvent.error(photo);
    expect(screen.queryByRole('img', { name: 'Foto de Zane Czepek' })).not.toBeInTheDocument();
    expect(screen.getByText('ZC')).toBeInTheDocument();
  });

  it('ao abrir pede as fotos que faltam e recarrega a lista quando alguma chegou', async () => {
    const withPhoto = [{ ...ROWS[0], foto_url: 'https://storage/linkedin/in-zane-czepek.jpg' }, ROWS[1]];
    const list = vi.fn().mockResolvedValueOnce(ROWS).mockResolvedValueOnce(withPhoto);
    const refreshPhotos = vi.fn(async () => ({ saved: 1 }));
    render(<LinkedinReferences api={fakeApi({ list, refreshPhotos })} currentUser="Felipe" />);
    expect(await screen.findByRole('img', { name: 'Foto de Zane Czepek' })).toBeInTheDocument();
    expect(refreshPhotos).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
  });

  it('pausar e ativar gravam na hora', async () => {
    const api = fakeApi();
    render(<LinkedinReferences api={api} currentUser="Felipe" />);
    const zane = (await screen.findByText('Zane Czepek')).closest('li');
    fireEvent.click(within(zane).getByRole('button', { name: 'Pausar Zane Czepek' }));
    await waitFor(() => expect(api.update).toHaveBeenCalledWith('1', { ativo: false }));
    expect(await within(zane).findByText('pausada')).toBeInTheDocument();
  });
});
