/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileNav, NAV_SECTIONS, SidebarNav, navSectionsFor, useCollapsedSections } from './appNav.jsx';

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const VICTOR = { admin: false, curator: true };
const FELIPE = { admin: true, curator: false };
const JUNIOR = { admin: false, curator: false };

// O menu lateral como o App monta: o estado de blocos recolhidos vem do hook.
function Sidebar({ view = 'vote', onNavigate = () => {} }) {
  const { collapsed, toggle } = useCollapsedSections();
  return <SidebarNav sections={navSectionsFor(VICTOR)} view={view} onNavigate={onNavigate} collapsed={collapsed} onToggleSection={toggle} />;
}

const outline = (sections) => sections.map((section) => [section.title, section.items.map((item) => item.label)]);

describe('menu em blocos', () => {
  // Pelo caminho do trabalho (Felipe, 14/12/2026): de onde vem a ideia, o que o
  // Victor aprova dos bots, o que está em produção e o resultado.
  it('curador vê o caminho do conteúdo (Ideias, Aprovar, Produção, Resultado) e depois Comercial e Time', () => {
    expect(outline(navSectionsFor(VICTOR))).toEqual([
      ['Ideias', ['Votar ideias', 'Minhas Curadorias', 'Radar Conteúdo YouTube', 'Radar Lifestyle']],
      ['Aprovar', ['Instagram', 'Transacional', 'Fundo de funil', 'Cheat sheet', 'Repositórios da Semana', 'Segundo Cérebro', 'PlaybookLab', 'YouTube']],
      ['Produção', ['Lead Magnet', 'Mídia', 'Desenvolvimento', 'Calendário Editorial']],
      ['Resultado', ['Métricas', 'Metas']],
      ['Comercial', ['Prospecção', 'Leads ICP', 'Kanban']],
      ['Time', ['Tarefas & Notas']],
    ]);
  });

  it('admin vê as telas dele no bloco Ideias e não vê a votação', () => {
    expect(outline(navSectionsFor(FELIPE))).toEqual([
      ['Ideias', ['Dashboard', 'Nova ideia', 'Listagem de Ideias', 'Radar Conteúdo YouTube', 'Radar Lifestyle']],
      ['Aprovar', ['Instagram', 'Transacional', 'Fundo de funil', 'Cheat sheet', 'Repositórios da Semana', 'Segundo Cérebro', 'PlaybookLab', 'YouTube']],
      ['Produção', ['Lead Magnet', 'Mídia', 'Desenvolvimento', 'Calendário Editorial']],
      ['Resultado', ['Métricas', 'Metas']],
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
    expect(labels[0]).toBe('Radar Conteúdo YouTube');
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
    render(<Sidebar view="production" onNavigate={onNavigate} />);

    const studio = screen.getByRole('group', { name: 'Aprovar' });
    const commercial = screen.getByRole('group', { name: 'Comercial' });
    expect(within(studio).getByRole('button', { name: 'Instagram' })).toBeInTheDocument();
    expect(within(commercial).getByRole('button', { name: 'Kanban' })).toBeInTheDocument();
    expect(within(studio).queryByRole('button', { name: 'Kanban' })).not.toBeInTheDocument();

    expect(screen.getByRole('button', { name: 'Lead Magnet' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Métricas' })).not.toHaveAttribute('aria-current');

    fireEvent.click(screen.getByRole('button', { name: 'Leads ICP' }));
    expect(onNavigate).toHaveBeenCalledWith(expect.objectContaining({ view: 'leads' }));
  });
});

describe('blocos recolhíveis', () => {
  it('clicar no título recolhe só os itens daquele bloco, e clicar de novo mostra', () => {
    render(<Sidebar />);
    const commercial = screen.getByRole('button', { name: 'Comercial' });
    expect(commercial).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(commercial);
    expect(commercial).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Leads ICP' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Votar ideias' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Tarefas & Notas' })).toBeInTheDocument();

    fireEvent.click(commercial);
    expect(screen.getByRole('button', { name: 'Leads ICP' })).toBeInTheDocument();
  });

  it('lembra o que ficou recolhido depois de recarregar a página', () => {
    const { unmount } = render(<Sidebar />);
    fireEvent.click(screen.getByRole('button', { name: 'Produção' }));
    unmount();

    render(<Sidebar />);
    expect(screen.getByRole('button', { name: 'Produção' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: 'Lead Magnet' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Kanban' })).toBeInTheDocument();
  });
});

describe('barra de baixo do celular', () => {
  it('segue a ordem do menu lateral, separa os blocos e termina em Trocar', () => {
    const onSwitchProfile = vi.fn();
    render(<MobileNav sections={navSectionsFor(VICTOR)} view="vote" onNavigate={() => {}} onSwitchProfile={onSwitchProfile} />);

    const buttons = screen.getAllByRole('button');
    expect(buttons.map((button) => button.textContent)).toEqual([
      'Votar', 'Curadorias', 'YouTube', 'Lifestyle',
      'Instagram', 'Transacional', 'Fundo funil', 'Cheat sheet', 'Repositórios', '2º Cérebro', 'PlaybookLab', 'YouTube',
      'Lead Magnet', 'Mídia', 'Dev', 'Agenda',
      'Métricas', 'Metas',
      'Prospecção', 'Leads', 'Kanban',
      'Tarefas',
      'Trocar',
    ]);
    const groupStarts = buttons.filter((button) => button.classList.contains('starts-group')).map((button) => button.textContent);
    expect(groupStarts).toEqual(['Instagram', 'Lead Magnet', 'Métricas', 'Prospecção', 'Tarefas', 'Trocar']);
    expect(screen.getByRole('button', { name: 'Votar' })).toHaveAttribute('aria-current', 'page');

    fireEvent.click(screen.getByRole('button', { name: 'Trocar' }));
    expect(onSwitchProfile).toHaveBeenCalled();
  });
});
