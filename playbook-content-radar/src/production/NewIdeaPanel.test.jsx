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

const rascunho = { id: 'd1', code: 'NI-0000000D', target_kind: 'post_linkedin', idea: 'Fundo de funil: o custo de não ter CRM', requested_by: 'Victor', created_at: '2026-12-14T19:05:00Z', delivered: null };

function fakeApi(items = [waiting, delivered], drafts = []) {
  let current = { items, drafts };
  return {
    listNewIdeasAndDrafts: vi.fn(async () => current),
    sendNewIdea: vi.fn(async ({ idea }) => ({ notified: true, request: { ...waiting, id: 'n3', idea } })),
    saveIdeaDraft: vi.fn(async ({ id, idea }) => {
      const draft = { ...rascunho, id: id || 'd9', idea };
      current = { ...current, drafts: [draft, ...current.drafts.filter((d) => d.id !== draft.id)] };
      return { draft };
    }),
    sendIdeaDraft: vi.fn(async ({ id, idea }) => {
      current = { items: [{ ...waiting, id, idea }, ...current.items], drafts: current.drafts.filter((d) => d.id !== id) };
      return { notified: true, request: { ...waiting, id, idea } };
    }),
    deleteIdeaDraft: vi.fn(async ({ id }) => {
      current = { ...current, drafts: current.drafts.filter((d) => d.id !== id) };
      return { ok: true };
    }),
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

  it('na vista Salvas mostra só os rascunhos, conta quantos são e avisa quando não tem nenhum', async () => {
    const onDraftsCount = vi.fn();
    const api = fakeApi([waiting], [rascunho]);
    render(<NewIdeaPanel api={api} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} view="drafts" onDraftsCount={onDraftsCount} />);
    expect(await screen.findByText(rascunho.idea)).toBeInTheDocument();
    expect(screen.queryByText(waiting.idea)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Qual é a ideia?')).not.toBeInTheDocument();
    expect(onDraftsCount).toHaveBeenLastCalledWith(1);
    fireEvent.click(screen.getByRole('button', { name: 'Apagar' }));
    expect(await screen.findByText(/Nada salvo ainda/)).toBeInTheDocument();
    expect(onDraftsCount).toHaveBeenLastCalledWith(0);
  });

  it('na Revisão dos bots a ideia vai para o Showrunner virar roteiro', async () => {
    const api = fakeApi([]);
    render(<NewIdeaPanel api={api} currentUser="Felipe" target={NEW_IDEA_TARGETS.revisao} />);
    expect(screen.getByRole('button', { name: /Mandar para o Showrunner/ })).toBeInTheDocument();
    await waitFor(() => expect(api.listNewIdeasAndDrafts).toHaveBeenCalledWith('roteiro'));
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

describe('Rascunho (Victor: anotar agora e trabalhar no post depois)', () => {
  const box = () => screen.getByLabelText('Qual é a ideia?');

  it('salva sem mandar ao bot e o rascunho fica na página', async () => {
    const api = fakeApi([]);
    render(<NewIdeaPanel api={api} currentUser="Victor" target={NEW_IDEA_TARGETS['linkedin-fundo']} />);
    fireEvent.change(box(), { target: { value: 'O custo de não ter CRM' } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar rascunho/ }));
    await waitFor(() => expect(api.saveIdeaDraft).toHaveBeenCalledWith({ id: null, targetKind: 'post_linkedin_fundo', idea: 'O custo de não ter CRM', reviewer: 'Victor' }));
    expect(api.sendNewIdea).not.toHaveBeenCalled();
    const drafts = await screen.findByRole('region', { name: 'Rascunhos' });
    expect(within(drafts).getByText('O custo de não ter CRM')).toBeInTheDocument();
    expect(box()).toHaveValue('');
  });

  it('continua um rascunho, muda o texto e manda: vai o texto novo, pelo id do rascunho', async () => {
    const api = fakeApi([], [rascunho]);
    render(<NewIdeaPanel api={api} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} />);
    const drafts = await screen.findByRole('region', { name: 'Rascunhos' });
    fireEvent.click(within(drafts).getByRole('button', { name: 'Continuar' }));
    expect(box()).toHaveValue(rascunho.idea);
    fireEvent.change(box(), { target: { value: 'Versão final da ideia' } });
    fireEvent.click(screen.getByRole('button', { name: /Mandar para o Post LinkedIn/ }));
    await waitFor(() => expect(api.sendIdeaDraft).toHaveBeenCalledWith({ id: 'd1', idea: 'Versão final da ideia', reviewer: 'Victor' }));
    expect(api.sendNewIdea).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Rascunhos' })).not.toBeInTheDocument());
  });

  it('salvar de novo um rascunho aberto atualiza o mesmo', async () => {
    const api = fakeApi([], [rascunho]);
    render(<NewIdeaPanel api={api} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} />);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Rascunhos' })).getByRole('button', { name: 'Continuar' }));
    fireEvent.change(box(), { target: { value: 'mais um pedaço' } });
    fireEvent.click(screen.getByRole('button', { name: /Salvar rascunho/ }));
    await waitFor(() => expect(api.saveIdeaDraft).toHaveBeenCalledWith({ id: 'd1', targetKind: 'post_linkedin', idea: 'mais um pedaço', reviewer: 'Victor' }));
  });

  it('apaga rascunho', async () => {
    const api = fakeApi([], [rascunho]);
    render(<NewIdeaPanel api={api} currentUser="Victor" target={NEW_IDEA_TARGETS.linkedin} />);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Rascunhos' })).getByRole('button', { name: 'Apagar' }));
    await waitFor(() => expect(api.deleteIdeaDraft).toHaveBeenCalledWith({ id: 'd1', reviewer: 'Victor' }));
  });

  it('o Lead Magnet tem a Nova ideia dele, que vira roteiro', () => {
    expect(NEW_IDEA_TARGETS['lead-magnet']).toEqual({ kind: 'lead_magnet', bot: 'Lead Magnet', what: 'o roteiro' });
  });
});
