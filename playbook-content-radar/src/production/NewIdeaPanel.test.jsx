/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import NewIdeaPanel, { joinSpoken, NEW_IDEA_TARGETS } from './NewIdeaPanel.jsx';

const delivered = {
  id: 'n2', code: 'NI-00000002', target_kind: 'post_linkedin', idea: 'Troquei 3 CRMs por um agente', requested_by: 'Victor',
  created_at: '2026-12-14T12:00:00Z', delivered: { id: 'item-9', status: 'Aguardando Victor', title: 'Troquei 3 CRMs' },
};
const waiting = { ...delivered, id: 'n1', code: 'NI-00000001', idea: 'Como a gente usa o Claude no comercial', delivered: null };

function fakeApi(items = [waiting, delivered]) {
  return {
    listNewIdeas: vi.fn(async () => items),
    sendNewIdea: vi.fn(async ({ idea }) => ({ notified: true, request: { ...waiting, id: 'n3', idea } })),
  };
}

afterEach(() => {
  cleanup();
  delete window.SpeechRecognition;
  delete window.webkitSpeechRecognition;
});

describe('Nova ideia', () => {
  it('escreve a ideia e manda para o bot da página', async () => {
    const api = fakeApi();
    const onSent = vi.fn();
    render(<NewIdeaPanel api={api} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} onSent={onSent} />);
    const send = screen.getByRole('button', { name: /Mandar para o Post LinkedIn/ });
    expect(send).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Qual é a ideia?'), { target: { value: 'Post sobre o nosso Second Brain' } });
    fireEvent.click(send);
    await waitFor(() => expect(api.sendNewIdea).toHaveBeenCalledWith({ targetKind: 'post_linkedin', idea: 'Post sobre o nosso Second Brain', reviewer: 'Victor' }));
    await waitFor(() => expect(onSent).toHaveBeenCalled());
    expect(screen.getByLabelText('Qual é a ideia?')).toHaveValue('');
  });

  it('na Revisão dos bots a ideia vai para o Showrunner virar roteiro', async () => {
    const api = fakeApi([]);
    render(<NewIdeaPanel api={api} currentUser="Felipe" target={NEW_IDEA_TARGETS.revisao} />);
    expect(screen.getByRole('button', { name: /Mandar para o Showrunner/ })).toBeInTheDocument();
    await waitFor(() => expect(api.listNewIdeas).toHaveBeenCalledWith('roteiro'));
  });

  it('mostra cada ideia mandada: com o bot fazendo, ou pronta para abrir', async () => {
    const onOpenItem = vi.fn();
    render(<NewIdeaPanel api={fakeApi()} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} onOpenItem={onOpenItem} />);
    const list = await screen.findByRole('region', { name: 'Ideias mandadas' });
    const [first, second] = within(list).getAllByRole('listitem');
    expect(within(first).getByText('Post LinkedIn fazendo o post')).toBeInTheDocument();
    fireEvent.click(within(second).getByRole('button', { name: /Pronto · abrir/ }));
    expect(onOpenItem).toHaveBeenCalledWith('item-9');
  });

  it('Falar dita em português e junta com o que já estava escrito', async () => {
    let rec;
    window.SpeechRecognition = vi.fn(function Recognition() {
      rec = this;
      this.start = vi.fn();
      this.stop = vi.fn(() => this.onend?.());
      this.abort = vi.fn();
    });
    render(<NewIdeaPanel api={fakeApi([])} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} />);
    const box = screen.getByLabelText('Qual é a ideia?');
    fireEvent.change(box, { target: { value: 'Post curto.' } });
    fireEvent.click(screen.getByRole('button', { name: /Falar/ }));
    expect(rec.lang).toBe('pt-BR');
    expect(rec.start).toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Ouvindo');
    act(() => rec.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: 'sobre agentes no CRM' }], { isFinal: true })] }));
    expect(box).toHaveValue('Post curto. sobre agentes no CRM');
    fireEvent.click(screen.getByRole('button', { name: /Parar/ }));
    expect(rec.stop).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /Falar/ })).toBeInTheDocument();
  });

  it('sem ditado no navegador, o botão Falar não aparece', () => {
    render(<NewIdeaPanel api={fakeApi([])} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} />);
    expect(screen.queryByRole('button', { name: /Falar/ })).toBeNull();
  });

  it('quem não revisa não manda ideia', () => {
    render(<NewIdeaPanel api={fakeApi([])} currentUser="Junior" target={NEW_IDEA_TARGETS.linkedin} />);
    expect(screen.queryByLabelText('Qual é a ideia?')).toBeNull();
  });
});

it('joinSpoken junta com um espaço só', () => {
  expect(joinSpoken('', ' oi ')).toBe('oi');
  expect(joinSpoken('Post. ', 'agentes')).toBe('Post. agentes');
  expect(joinSpoken('Post', '')).toBe('Post');
});
