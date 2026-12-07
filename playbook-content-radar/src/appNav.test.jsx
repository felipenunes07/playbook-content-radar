/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileNav, NAV_SECTIONS, SidebarNav, navSectionsFor } from './appNav.jsx';

afterEach(cleanup);

const VICTOR = { admin: false, curator: true };
const FELIPE = { admin: true, curator: false };
const JUNIOR = { admin: false, curator: false };

const outline = (sections) => sections.map((section) => [section.title, section.items.map((item) => item.label)]);

describe('menu em blocos', () => {
  it('curador vê o Content Studio no topo, começando pela votação, e depois Comercial e Time', () => {
    expect(outline(navSectionsFor(VICTOR))).toEqual([
      ['Content Studio', ['Votar ideias', 'Minhas Curadorias', 'Desenvolvimento', 'Produção', 'Revisão dos bots', 'Calendário Editorial', 'Métricas', 'Metas']],
      ['Comercial', ['Prospecção', 'Leads ICP', 'Kanban']],
      ['Time', ['Tarefas & Notas']],
    ]);
  });

  it('admin vê as telas dele no mesmo bloco e não vê a votação', () => {
    expect(outline(navSectionsFor(FELIPE))).toEqual([
      ['Content Studio', ['Dashboard', 'Nova ideia', 'Listagem de Ideias', 'Desenvolvimento', 'Produção', 'Revisão dos bots', 'Calendário Editorial', 'Métricas', 'Metas']],
      ['Comercial', ['Prospecção', 'Leads ICP', 'Kanban']],
      ['Time', ['Tarefas & Notas', 'Dados / Exportar']],
    ]);
  });

  it('colaborador não vê telas de curador nem de admin', () => {
    const labels = navSectionsFor(JUNIOR).flatMap((section) => section.items.map((item) => item.label));
    expect(labels).not.toContain('Votar ideias');
    expect(labels).not.toContain('Minhas Curadorias');
    expect(labels).not.toContain('Dashboard');
    expect(labels).not.toContain('Dados / Exportar');
    expect(labels[0]).toBe('Desenvolvimento');
  });

  it('item marcado como escondido sai do menu, e bloco sem item some', () => {
    const sections = [
      { id: 'a', title: 'A', items: [{ view: 'x', label: 'X', short: 'X', icon: () => null }, { view: 'y', label: 'Y', short: 'Y', icon: () => null, hidden: true }] },
      { id: 'b', title: 'B', items: [{ view: 'z', label: 'Z', short: 'Z', icon: () => null, hidden: true }] },
    ];
    expect(outline(navSectionsFor(JUNIOR, sections))).toEqual([['A', ['X']]]);
  });

  it('as duas listas de ideias (curador e admin) abrem a mesma tela com filtros diferentes', () => {
    const ideas = NAV_SECTIONS.flatMap((section) => section.items).filter((item) => item.view === 'ideas');
    expect(ideas.map((item) => [item.label, item.ideasFilter])).toEqual([
      ['Minhas Curadorias', 'own-votes'],
      ['Listagem de Ideias', 'all'],
    ]);
  });
});

describe('menu lateral', () => {
  it('mostra o título de cada bloco com os itens dele, marca a tela aberta e navega no clique', () => {
    const onNavigate = vi.fn();
    render(<SidebarNav sections={navSectionsFor(VICTOR)} view="production" onNavigate={onNavigate} />);

    const studio = screen.getByRole('group', { name: 'Content Studio' });
    const commercial = screen.getByRole('group', { name: 'Comercial' });
    expect(within(studio).getByRole('button', { name: 'Revisão dos bots' })).toBeInTheDocument();
    expect(within(commercial).getByRole('button', { name: 'Kanban' })).toBeInTheDocument();
    expect(within(studio).queryByRole('button', { name: 'Kanban' })).not.toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Produção' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Métricas' })).not.toHaveAttribute('aria-current');

    fireEvent.click(screen.getByRole('button', { name: 'Leads ICP' }));
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ view: 'leads' }));
  });
});

describe('barra de baixo do celular', () => {
  it('segue a ordem do menu lateral, separa os blocos e termina em Trocar', () => {
    const onSwitchProfile = vi.fn();
    render(<MobileNav sections={navSectionsFor(VICTOR)} view="vote" onNavigate={() => {}} onSwitchProfile={onSwitchProfile} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Votar', 'Curadorias', 'Dev', 'Produção', 'Revisão bots', 'Agenda', 'Métricas', 'Metas',
      'Prospecção', 'Leads', 'Kanban',
      'Tarefas',
      'Trocar',
    ]);
    const groupStarts = buttons.filter((button) => button.classList.contains('starts-group')).map((button) => button.textContent);
    expect(groupStarts).toEqual(['Prospecção', 'Tarefas', 'Trocar']);
    expect(screen.getByRole('button', { name: 'Votar' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }));
    expect(onSwitchProfile).toHaveBeenCalled();
  });
});
