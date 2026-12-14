/* @vitest-environment jsdom */
// Nova ideia dentro do Lead Magnet (Victor, 14/12/2026: "se é um lead magnet, criar lá dentro").
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import IdeaProductionWorkspace from './IdeaProductionWorkspace.jsx';

afterEach(cleanup);

const roomApi = () => ({ listNewIdeasAndDrafts: vi.fn(async () => ({ items: [], drafts: [] })) });

it('o Victor abre a Nova ideia no Lead Magnet e ela vai para o bot Lead Magnet', async () => {
  const api = roomApi();
  render(<IdeaProductionWorkspace ideas={[]} currentUser="Victor" updateState={vi.fn()} onSchedule={vi.fn()} roomApi={api} />);
  fireEvent.click(screen.getByRole('button', { name: /Nova ideia/ }));
  expect(screen.getByRole('button', { name: /Mandar para o Lead Magnet/ })).toBeInTheDocument();
  await waitFor(() => expect(api.listNewIdeasAndDrafts).toHaveBeenCalledWith('lead_magnet'));
  fireEvent.click(screen.getByRole('button', { name: /Voltar ao quadro/ }));
  expect(screen.getByRole('heading', { name: 'Lead Magnet' })).toBeInTheDocument();
});

it('quem não revisa não vê a Nova ideia', () => {
  render(<IdeaProductionWorkspace ideas={[]} currentUser="Gaio" updateState={vi.fn()} onSchedule={vi.fn()} roomApi={roomApi()} />);
  expect(screen.queryByRole('button', { name: /Nova ideia/ })).not.toBeInTheDocument();
});
