/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import IdeaProductionWorkspace from './IdeaProductionWorkspace.jsx';

afterEach(cleanup);

const IDEAS = [
  { id: 'a', title: 'BYE BYE SDR agencies', victorVote: 'like', category: 'Vendas', sourceAuthor: 'Zane Czepek', linkedinUrl: 'https://www.linkedin.com/posts/a', summary: 'Texto do post original' },
  { id: 'b', title: 'Skill que espia o concorrente', victorVote: 'like', manualStatus: 'em_producao' },
  { id: 'c', title: 'Kit de outbound', victorVote: 'like', finalPostText: 'Copy pronta' },
  { id: 'd', title: 'Post programado', victorVote: 'like', scheduledAt: '2026-12-20' },
  { id: 'e', title: 'Ideia que ficou no talvez', victorVote: 'maybe' },
  { id: 'f', title: 'Ideia já arquivada', victorVote: 'like', manualStatus: 'arquivada' },
];

// O App guarda as ideias no estado e recalcula o status; aqui é o mesmo, em miniatura.
function Board({ onOpenStudio = () => {}, ideaApi, currentUser = 'Felipe', onOpenBotReview = () => {} }) {
  const [state, setState] = useState({ ideas: IDEAS });
  const updateState = (updater) => setState((previous) => (typeof updater === 'function' ? updater(previous) : updater));
  const ideas = state.ideas.map((idea) => ({ ...idea, computedStatus: idea.manualStatus || 'aprovado' }));
  return (
    <IdeaProductionWorkspace
      ideas={ideas}
      currentUser={currentUser}
      updateState={updateState}
      onOpenStudio={onOpenStudio}
      onSchedule={() => {}}
      ideaApi={ideaApi}
      onOpenBotReview={onOpenBotReview}
    />
  );
}

const pedido = (ideaId, extra = {}) => ({
  id: `req-${ideaId}`, idea_id: ideaId, target_kind: 'lead_magnet', target_bot: 'Lead Magnet', code: 'LM-0A1B2C3D',
  comment: null, requested_by: 'Victor', created_at: '2026-12-06T20:00:00Z', delivered: null, ...extra,
});

// API falsa do bot: list devolve os pedidos que já existem; request grava um novo.
function fakeApi(existing = []) {
  return {
    list: vi.fn().mockResolvedValue({ ok: true, items: existing }),
    request: vi.fn(async ({ ideaId, comment }) => ({ ok: true, created: true, notified: true, request: pedido(ideaId, { comment }) })),
  };
}

const column = (name) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
const card = (title) => screen.getByRole('article', { name: title });

describe('Produção em colunas', () => {
  it('mostra cada ideia curtida na coluna da etapa dela, sem as do talvez nem as arquivadas', () => {
    render(<Board />);
    expect(within(column('Fila')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
    expect(within(column('Em produção')).getByRole('article', { name: 'Skill que espia o concorrente' })).toBeInTheDocument();
    expect(within(column('Revisão')).getByRole('article', { name: 'Kit de outbound' })).toBeInTheDocument();
    expect(within(column('Programado')).getByRole('article', { name: 'Post programado' })).toBeInTheDocument();
    expect(screen.queryByText('Ideia que ficou no talvez')).not.toBeInTheDocument();
    expect(screen.queryByText('Ideia já arquivada')).not.toBeInTheDocument();
  });

  it('descartar arquiva a pauta na hora, e desfazer traz de volta', () => {
    render(<Board />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Descartar' }));
    expect(screen.queryByRole('article', { name: 'BYE BYE SDR agencies' })).not.toBeInTheDocument();

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Pauta arquivada');
    fireEvent.click(within(notice).getByRole('button', { name: 'Desfazer' }));
    expect(within(column('Fila')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
  });

  it('desfazer devolve a pauta para a etapa em que estava', () => {
    render(<Board />);
    fireEvent.click(within(card('Skill que espia o concorrente')).getByRole('button', { name: 'Descartar' }));
    fireEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Desfazer' }));
    expect(within(column('Em produção')).getByRole('article', { name: 'Skill que espia o concorrente' })).toBeInTheDocument();
  });

  it('pauta já programada não tem descartar (sairia do quadro e ficaria no calendário)', () => {
    render(<Board />);
    expect(within(card('Post programado')).queryByRole('button', { name: 'Descartar' })).not.toBeInTheDocument();
  });

  it('produzir leva a pauta para Em produção e abre o estúdio', () => {
    const onOpenStudio = vi.fn();
    render(<Board onOpenStudio={onOpenStudio} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Produzir' }));
    expect(within(column('Em produção')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
    expect(onOpenStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', manualStatus: 'em_producao' }));
  });

  it('clicar no card abre o detalhe com a referência, e Fechar ou Esc fecham', () => {
    render(<Board />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: /BYE BYE SDR agencies/ }));

    const detail = screen.getByRole('dialog', { name: 'BYE BYE SDR agencies' });
    expect(within(detail).getByText('Texto do post original')).toBeInTheDocument();
    expect(within(detail).getByRole('link', { name: /Ver original/ })).toHaveAttribute('href', 'https://www.linkedin.com/posts/a');

    fireEvent.click(within(detail).getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: /BYE BYE SDR agencies/ }));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('dá para descartar pelo detalhe também', () => {
    render(<Board />);
    fireEvent.click(within(card('Kit de outbound')).getByRole('button', { name: /Kit de outbound/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Descartar' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Kit de outbound' })).not.toBeInTheDocument();
  });
});

describe('Pedir ao bot Lead Magnet', () => {
  it('na Fila, "Pedir ao bot" manda o pedido e leva a pauta para Em produção, com o bot fazendo', async () => {
    const api = fakeApi();
    render(<Board ideaApi={api} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Pedir ao bot' }));

    expect(api.request).toHaveBeenCalledWith({ ideaId: 'a', comment: null, reviewer: 'Felipe' });
    const moved = await within(column('Em produção')).findByRole('article', { name: 'BYE BYE SDR agencies' });
    expect(moved).toHaveTextContent('Com o bot Lead Magnet');
  });

  it('pelo detalhe dá para mandar uma observação junto', async () => {
    const api = fakeApi();
    render(<Board ideaApi={api} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: /BYE BYE SDR agencies/ }));
    const detail = screen.getByRole('dialog');
    fireEvent.change(within(detail).getByRole('textbox', { name: 'Observação para o bot' }), { target: { value: 'Foco em SDR B2B' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Pedir ao bot Lead Magnet' }));

    expect(api.request).toHaveBeenCalledWith({ ideaId: 'a', comment: 'Foco em SDR B2B', reviewer: 'Felipe' });
    expect(await within(detail).findByText(/Pedido ao bot Lead Magnet/)).toBeInTheDocument();
    expect(within(detail).queryByRole('button', { name: 'Pedir ao bot Lead Magnet' })).not.toBeInTheDocument();
  });

  it('mostra os pedidos que já existem: o bot fazendo, ou a entrega esperando revisão', async () => {
    const onOpenBotReview = vi.fn();
    const api = fakeApi([
      pedido('b'),
      pedido('c', { delivered: { id: 'item-1', status: 'Aguardando Victor', title: 'Kit de outbound (bot)' } }),
    ]);
    render(<Board ideaApi={api} onOpenBotReview={onOpenBotReview} />);

    expect(await within(card('Skill que espia o concorrente')).findByText('Com o bot Lead Magnet')).toBeInTheDocument();
    const entregue = card('Kit de outbound');
    expect(entregue).toHaveTextContent('Bot entregou');
    fireEvent.click(within(entregue).getByRole('button', { name: 'Revisar entrega' }));
    expect(onOpenBotReview).toHaveBeenCalled();
  });

  it('se o pedido falhar, avisa e a pauta continua na Fila', async () => {
    const api = fakeApi();
    api.request.mockRejectedValueOnce(new Error('Não consegui falar com a Sala de Produção.'));
    render(<Board ideaApi={api} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Pedir ao bot' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui falar com a Sala de Produção.');
    expect(within(column('Fila')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
  });

  it('quem não revisa os bots não vê o pedido ao bot; Produzir continua', () => {
    render(<Board ideaApi={fakeApi()} currentUser="Junior" />);
    expect(within(card('BYE BYE SDR agencies')).queryByRole('button', { name: 'Pedir ao bot' })).not.toBeInTheDocument();
    expect(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Produzir' })).toBeInTheDocument();
  });

  it('com o bot disponível, produzir à mão fica no detalhe', () => {
    const onOpenStudio = vi.fn();
    render(<Board ideaApi={fakeApi()} onOpenStudio={onOpenStudio} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: /BYE BYE SDR agencies/ }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Produzir eu mesmo' }));
    expect(onOpenStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', manualStatus: 'em_producao' }));
  });
});
