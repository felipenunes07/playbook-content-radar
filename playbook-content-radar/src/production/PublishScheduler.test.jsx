/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import PublishScheduler, { instagramBlock, publishableKind } from './PublishScheduler.jsx';

const png = { kind: 'image', mime: 'image/png', path: 'items/t9/v1/final.png', provider: 'storage', order: 0 };
const post = { id: 'i1', code: 'T09', content_kind: 'post_linkedin', status: 'Aprovado', attachments: [png] };
const agendado = { id: 'p1', network: 'linkedin', status: 'agendado', scheduled_for: '2030-01-10T12:30:00Z', post_url: null, error: null };

function fakeApi(rows = []) {
  return {
    listPublications: vi.fn(async () => rows),
    schedulePublication: vi.fn(async () => ({ results: [{ network: 'linkedin', ok: true }], partial: false })),
    cancelPublication: vi.fn(async () => ({})),
    publishNow: vi.fn(async () => ({ results: [{ network: 'linkedin', ok: true, publication: { status: 'publicado' } }] })),
  };
}

afterEach(cleanup);

describe('Agendar publicação', () => {
  it('só os tipos que o hub agenda', () => {
    expect(publishableKind('post_linkedin')).toBe(true);
    expect(publishableKind('carrossel')).toBe(true);
    expect(publishableKind('reels_editado')).toBe(false);
    expect(publishableKind('roteiro')).toBe(false);
  });

  it('escolhe a rede, o dia e a hora e agenda no Zernio', async () => {
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<PublishScheduler item={post} api={api} currentUser="Victor" onChanged={onChanged} />);
    await waitFor(() => expect(api.listPublications).toHaveBeenCalledWith('i1'));
    expect(screen.getByRole('checkbox', { name: 'LinkedIn' })).toBeChecked();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Instagram' }));
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2030-01-10' } });
    fireEvent.change(screen.getByLabelText('Hora'), { target: { value: '09:30' } });
    fireEvent.click(screen.getByRole('button', { name: /Agendar/ }));
    await waitFor(() => expect(api.schedulePublication).toHaveBeenCalledWith({
      itemId: 'i1', networks: ['linkedin', 'instagram'], date: '2030-01-10', time: '09:30', reviewer: 'Victor',
    }));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it('fundo de funil também agenda', () => {
    expect(publishableKind('post_linkedin_fundo')).toBe(true);
  });

  it('nos dois, muda a copy só do Instagram e manda só a que mudou', async () => {
    const api = fakeApi();
    render(<PublishScheduler item={{ ...post, caption: 'Copy do post' }} api={api} currentUser="Victor" onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Instagram' }));
    fireEvent.click(screen.getByRole('button', { name: /Mudar a copy/ }));
    expect(screen.getByLabelText('Copy no LinkedIn')).toHaveValue('Copy do post');
    fireEvent.change(screen.getByLabelText('Copy no Instagram'), { target: { value: 'Copy do post\n\nLink na bio' } });
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2030-01-10' } });
    fireEvent.click(screen.getByRole('button', { name: /^Agendar/ }));
    await waitFor(() => expect(api.schedulePublication).toHaveBeenCalledWith({
      itemId: 'i1', networks: ['linkedin', 'instagram'], date: '2030-01-10', time: '11:00', reviewer: 'Victor',
      captions: { instagram: 'Copy do post\n\nLink na bio' },
    }));
  });

  it('copy acima do limite da rede trava o agendar e diz quanto passou', async () => {
    render(<PublishScheduler item={{ ...post, caption: 'Copy do post' }} api={fakeApi()} currentUser="Victor" onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Instagram' }));
    fireEvent.click(screen.getByRole('button', { name: /Mudar a copy/ }));
    fireEvent.change(screen.getByLabelText('Copy no Instagram'), { target: { value: 'x'.repeat(2201) } });
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2030-01-10' } });
    expect(screen.getByText('2201 / 2200')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Agendar/ })).toBeDisabled();
  });

  it('a copy própria aparece na linha do agendado', async () => {
    render(<PublishScheduler item={{ ...post, status: 'Agendado' }} api={fakeApi([{ ...agendado, network: 'instagram', caption: 'Copy só do Instagram' }])} currentUser="Victor" onChanged={() => {}} />);
    expect(await screen.findByText(/Copy só do Instagram/)).toBeInTheDocument();
  });

  it('sem rede ou sem dia, o botão fica travado', async () => {
    render(<PublishScheduler item={post} api={fakeApi()} currentUser="Victor" onChanged={() => {}} />);
    const agendar = await screen.findByRole('button', { name: /Agendar/ });
    expect(agendar).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2030-01-10' } });
    expect(agendar).toBeEnabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'LinkedIn' }));
    expect(agendar).toBeDisabled();
  });

  it('mostra o que já está agendado, tira a rede do formulário e cancela com confirmação', async () => {
    const api = fakeApi([agendado]);
    render(<PublishScheduler item={{ ...post, status: 'Agendado' }} api={api} currentUser="Victor" onChanged={() => {}} />);
    expect(await screen.findByText(/10\/01\/2030 às 09:30/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'LinkedIn' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Cancelar' }));
    fireEvent.click(screen.getByRole('button', { name: /Sim, cancelar/ }));
    await waitFor(() => expect(api.cancelPublication).toHaveBeenCalledWith({ id: 'p1', reviewer: 'Victor' }));
  });

  it('uma rede saiu e a outra não: diz qual e por quê', async () => {
    const api = fakeApi();
    api.schedulePublication = vi.fn(async () => ({ partial: true, results: [{ network: 'linkedin', ok: true }, { network: 'instagram', ok: false, error: 'O Instagram não aceita GIF' }] }));
    render(<PublishScheduler item={post} api={api} currentUser="Victor" onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Instagram' }));
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2030-01-10' } });
    fireEvent.click(screen.getByRole('button', { name: /Agendar/ }));
    expect(await screen.findByText(/Instagram: O Instagram não aceita GIF/)).toBeInTheDocument();
  });

  it('Agendado pelo Social Media (sem linha do hub): avisa e não oferece agendar', async () => {
    render(<PublishScheduler item={{ ...post, content_kind: 'carrossel', status: 'Agendado' }} api={fakeApi([])} currentUser="Victor" onChanged={() => {}} />);
    expect(await screen.findByText(/agendado pelo Social Media/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agendar/ })).not.toBeInTheDocument();
  });

  it('post em GIF ou só texto: o Instagram fica travado com o motivo', async () => {
    const gif = { ...png, mime: 'image/gif', path: 'items/t9/v5/final.gif' };
    render(<PublishScheduler item={{ ...post, attachments: [gif] }} api={fakeApi()} currentUser="Victor" onChanged={() => {}} />);
    expect(await screen.findByRole('checkbox', { name: 'Instagram' })).toBeDisabled();
    expect(screen.getByText(/O Instagram não aceita GIF: este vai só para o LinkedIn/)).toBeInTheDocument();
    expect(instagramBlock({ ...post, attachments: [] })).toMatch(/só texto/);
    expect(instagramBlock(post)).toBeNull();
  });

  it('Publicar agora pede confirmação e manda já, sem dia nem hora', async () => {
    const api = fakeApi();
    const onChanged = vi.fn();
    render(<PublishScheduler item={post} api={api} currentUser="Victor" onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: /Publicar agora/ }));
    expect(api.publishNow).not.toHaveBeenCalled();
    expect(screen.getByText(/Sai agora no LinkedIn/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Sim, publicar/ }));
    await waitFor(() => expect(api.publishNow).toHaveBeenCalledWith({ itemId: 'i1', networks: ['linkedin'], reviewer: 'Victor' }));
    expect(await screen.findByText(/Publicado no LinkedIn/)).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalled();
  });

  it('Publicar agora que o Zernio ainda está mandando: avisa que confere em seguida', async () => {
    const api = { ...fakeApi(), publishNow: vi.fn(async () => ({ results: [{ network: 'linkedin', ok: true, publication: { status: 'agendado' } }] })) };
    render(<PublishScheduler item={post} api={api} currentUser="Victor" onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /Publicar agora/ }));
    fireEvent.click(screen.getByRole('button', { name: /Sim, publicar/ }));
    expect(await screen.findByText(/O Zernio está publicando/)).toBeInTheDocument();
  });

  it('quem não revisa só vê', async () => {
    render(<PublishScheduler item={post} api={fakeApi([agendado])} currentUser="Junior" onChanged={() => {}} />);
    expect(await screen.findByText(/10\/01\/2030 às 09:30/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Agendar/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancelar' })).not.toBeInTheDocument();
  });
});
