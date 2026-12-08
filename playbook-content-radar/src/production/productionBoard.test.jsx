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
function Board({ onOpenStudio = () => {}, onSchedule = () => {}, ideaApi, currentUser = 'Felipe' }) {
  const [state, setState] = useState({ ideas: IDEAS });
  const updateState = (updater) => setState((previous) => (typeof updater === 'function' ? updater(previous) : updater));
  const ideas = state.ideas.map((idea) => ({ ...idea, computedStatus: idea.manualStatus || 'aprovado' }));
  return (
    <IdeaProductionWorkspace
      ideas={ideas}
      currentUser={currentUser}
      updateState={updateState}
      onOpenStudio={onOpenStudio}
      onSchedule={onSchedule}
      ideaApi={ideaApi}
    />
  );
}

const pedido = (ideaId, extra = {}) => ({
  id: `req-${ideaId}`, idea_id: ideaId, target_kind: 'lead_magnet', target_bot: 'Lead Magnet', code: 'LM-0A1B2C3D',
  comment: null, requested_by: 'Victor', created_at: '2026-12-06T20:00:00Z', delivered: null, ...extra,
});
const entrega = (status) => ({ delivered: { id: 'item-1', status, title: 'A nossa versão' } });

// API falsa do bot: list devolve os pedidos que já existem; request grava um novo.
function fakeApi(existing = []) {
  return {
    list: vi.fn().mockResolvedValue({ ok: true, items: existing }),
    request: vi.fn(async ({ ideaId, comment }) => ({ ok: true, created: true, notified: true, request: pedido(ideaId, { comment }) })),
  };
}

const column = (name) => screen.getByRole('region', { name: new RegExp(`^${name}`) });
const card = (title) => screen.getByRole('article', { name: title });
const openPauta = (title) => {
  fireEvent.click(within(card(title)).getByRole('button', { name: new RegExp(title) }));
  return screen.getByRole('region', { name: title });
};

describe('Quadro Lead Magnet', () => {
  it('mostra cada ideia curtida na coluna da etapa dela, sem as do talvez nem as arquivadas', () => {
    render(<Board />);
    expect(within(column('Curtidas')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
    expect(within(column('Em produção')).getByRole('article', { name: 'Skill que espia o concorrente' })).toBeInTheDocument();
    expect(within(column('Para revisar')).getByRole('article', { name: 'Kit de outbound' })).toBeInTheDocument();
    expect(within(column('Aprovadas')).getByRole('article', { name: 'Post programado' })).toHaveTextContent('Programado · 20 de dezembro');
    expect(screen.queryByText('Ideia que ficou no talvez')).not.toBeInTheDocument();
    expect(screen.queryByText('Ideia já arquivada')).not.toBeInTheDocument();
  });

  it('o topo resume quantas pautas há em cada etapa', () => {
    render(<Board />);
    expect(screen.getByRole('heading', { level: 1, name: 'Lead Magnet' })).toBeInTheDocument();
    expect(screen.getByText('1 curtida · 1 em produção · 1 para revisar · 1 aprovada')).toBeInTheDocument();
  });

  it('descartar arquiva a pauta na hora, e desfazer traz de volta', () => {
    render(<Board />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Descartar' }));
    expect(screen.queryByRole('article', { name: 'BYE BYE SDR agencies' })).not.toBeInTheDocument();

    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent('Pauta arquivada');
    fireEvent.click(within(notice).getByRole('button', { name: 'Desfazer' }));
    expect(within(column('Curtidas')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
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

  it('capa que não carrega some do card, sem deixar imagem quebrada', () => {
    const { container } = render(
      <IdeaProductionWorkspace
        ideas={[{ ...IDEAS[0], imageUrl: 'https://media.licdn.com/expirada.jpg' }]}
        currentUser="Felipe"
        updateState={() => {}}
        onOpenStudio={() => {}}
        onSchedule={() => {}}
      />,
    );
    const cover = container.querySelector('.pqb-cover img');
    expect(cover).toHaveAttribute('src', 'https://media.licdn.com/expirada.jpg');
    fireEvent.error(cover);
    expect(container.querySelector('.pqb-cover img')).not.toBeInTheDocument();
  });
});

describe('Tela da pauta', () => {
  it('clicar no card abre a pauta com a referência; Voltar ou Esc devolvem o quadro', () => {
    render(<Board />);
    const pauta = openPauta('BYE BYE SDR agencies');
    expect(within(pauta).getByText('Texto do post original')).toBeInTheDocument();
    expect(within(pauta).getByRole('link', { name: /Ver original/ })).toHaveAttribute('href', 'https://www.linkedin.com/posts/a');
    expect(screen.queryByRole('region', { name: /^Curtidas/ })).not.toBeInTheDocument();

    fireEvent.click(within(pauta).getByRole('button', { name: 'Voltar ao quadro' }));
    expect(column('Curtidas')).toBeInTheDocument();

    openPauta('BYE BYE SDR agencies');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(column('Curtidas')).toBeInTheDocument();
  });

  it('dá para descartar pela pauta também', () => {
    render(<Board />);
    const pauta = openPauta('Kit de outbound');
    fireEvent.click(within(pauta).getByRole('button', { name: 'Descartar' }));
    expect(column('Curtidas')).toBeInTheDocument();
    expect(screen.queryByRole('article', { name: 'Kit de outbound' })).not.toBeInTheDocument();
  });

  it('pauta feita à mão mostra o material e leva ao estúdio', () => {
    const onOpenStudio = vi.fn();
    render(<Board onOpenStudio={onOpenStudio} />);
    const pauta = openPauta('Kit de outbound');
    expect(within(pauta).getByText('Copy pronta')).toBeInTheDocument();
    fireEvent.click(within(pauta).getByRole('button', { name: 'Revisar no estúdio' }));
    expect(onOpenStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'c' }));
  });
});

describe('Pedir ao bot Lead Magnet', () => {
  it('em Curtidas, "Pedir ao bot" manda o pedido e leva a pauta para Em produção, com o bot fazendo', async () => {
    const api = fakeApi();
    render(<Board ideaApi={api} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Pedir ao bot' }));

    expect(api.request).toHaveBeenCalledWith({ ideaId: 'a', comment: null, reviewer: 'Felipe' });
    const moved = await within(column('Em produção')).findByRole('article', { name: 'BYE BYE SDR agencies' });
    expect(moved).toHaveTextContent('Bot produzindo');
    expect(within(moved).queryByRole('button', { name: 'Pedir ao bot' })).not.toBeInTheDocument();
  });

  it('em Curtidas o card oferece os dois caminhos: Pedir ao bot e Produzir eu mesmo', () => {
    const onOpenStudio = vi.fn();
    render(<Board ideaApi={fakeApi()} onOpenStudio={onOpenStudio} />);
    const curtida = card('BYE BYE SDR agencies');
    expect(within(curtida).getByRole('button', { name: 'Pedir ao bot' })).toBeInTheDocument();
    fireEvent.click(within(curtida).getByRole('button', { name: 'Produzir eu mesmo' }));
    expect(onOpenStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', manualStatus: 'em_producao' }));
  });

  it('pela pauta dá para mandar uma observação junto', async () => {
    const api = fakeApi();
    render(<Board ideaApi={api} />);
    const pauta = openPauta('BYE BYE SDR agencies');
    fireEvent.change(within(pauta).getByRole('textbox', { name: 'Observação para o bot' }), { target: { value: 'Foco em SDR B2B' } });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Pedir ao bot Lead Magnet' }));

    expect(api.request).toHaveBeenCalledWith({ ideaId: 'a', comment: 'Foco em SDR B2B', reviewer: 'Felipe' });
    expect(await within(pauta).findByText(/O bot ainda não entregou/)).toBeInTheDocument();
    expect(within(pauta).getByText(/Foco em SDR B2B/)).toBeInTheDocument();
    expect(within(pauta).queryByRole('button', { name: 'Pedir ao bot Lead Magnet' })).not.toBeInTheDocument();
  });

  it('os pedidos que já existem põem a pauta na coluna certa', async () => {
    const api = fakeApi([
      pedido('a'),
      pedido('b', entrega('Aguardando Victor')),
      pedido('c', entrega('Aprovado')),
    ]);
    render(<Board ideaApi={api} />);

    expect(await within(column('Em produção')).findByRole('article', { name: 'BYE BYE SDR agencies' })).toHaveTextContent('Bot produzindo');
    const entregue = within(column('Para revisar')).getByRole('article', { name: 'Skill que espia o concorrente' });
    expect(entregue).toHaveTextContent('Bot entregou');
    expect(within(entregue).getByRole('button', { name: 'Ver entrega' })).toBeInTheDocument();
    expect(within(column('Aprovadas')).getByRole('article', { name: 'Kit de outbound' })).toHaveTextContent('Entrega aprovada');
  });

  it('entrega em ajuste volta para Em produção; reprovada volta para Curtidas', async () => {
    const api = fakeApi([pedido('a', entrega('Ajustar')), pedido('b', entrega('Reprovado'))]);
    render(<Board ideaApi={api} />);

    expect(await within(column('Em produção')).findByRole('article', { name: 'BYE BYE SDR agencies' })).toHaveTextContent('Bot ajustando');
    expect(within(column('Curtidas')).getByRole('article', { name: 'Skill que espia o concorrente' })).toHaveTextContent('Entrega reprovada');
  });

  it('entrega aprovada pode ser programada pelo card', async () => {
    const onSchedule = vi.fn();
    render(<Board ideaApi={fakeApi([pedido('a', entrega('Aprovado'))])} onSchedule={onSchedule} />);
    const aprovada = await within(column('Aprovadas')).findByRole('article', { name: 'BYE BYE SDR agencies' });
    fireEvent.click(within(aprovada).getByRole('button', { name: 'Programar' }));
    expect(onSchedule).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });

  it('se o pedido falhar, avisa e a pauta continua em Curtidas', async () => {
    const api = fakeApi();
    api.request.mockRejectedValueOnce(new Error('Não consegui falar com a Sala de Produção.'));
    render(<Board ideaApi={api} />);
    fireEvent.click(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Pedir ao bot' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui falar com a Sala de Produção.');
    expect(within(column('Curtidas')).getByRole('article', { name: 'BYE BYE SDR agencies' })).toBeInTheDocument();
  });

  it('quem não revisa os bots não vê o pedido ao bot; Produzir continua', () => {
    render(<Board ideaApi={fakeApi()} currentUser="Junior" />);
    expect(within(card('BYE BYE SDR agencies')).queryByRole('button', { name: 'Pedir ao bot' })).not.toBeInTheDocument();
    expect(within(card('BYE BYE SDR agencies')).getByRole('button', { name: 'Produzir' })).toBeInTheDocument();
  });

  it('com o bot disponível, produzir à mão fica na pauta', () => {
    const onOpenStudio = vi.fn();
    render(<Board ideaApi={fakeApi()} onOpenStudio={onOpenStudio} />);
    const pauta = openPauta('BYE BYE SDR agencies');
    fireEvent.click(within(pauta).getByRole('button', { name: 'Produzir eu mesmo' }));
    expect(onOpenStudio).toHaveBeenCalledWith(expect.objectContaining({ id: 'a', manualStatus: 'em_producao' }));
  });
});
