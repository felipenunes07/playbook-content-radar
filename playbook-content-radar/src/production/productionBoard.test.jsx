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
function Board({ onOpenStudio = () => {} }) {
  const [state, setState] = useState({ ideas: IDEAS });
  const updateState = (updater) => setState((previous) => (typeof updater === 'function' ? updater(previous) : updater));
  const ideas = state.ideas.map((idea) => ({ ...idea, computedStatus: idea.manualStatus || 'aprovado' }));
  return <IdeaProductionWorkspace ideas={ideas} currentUser="Felipe" updateState={updateState} onOpenStudio={onOpenStudio} onSchedule={() => {}} />;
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
