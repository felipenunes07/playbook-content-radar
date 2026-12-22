import React, { useCallback, useState } from 'react';
import {
  BarChart3, Calendar, Camera, ChevronDown, CirclePlay, ClipboardList, Download, FileText, FlaskConical, FolderGit2, KanbanSquare, ListTodo,
  Brain, Handshake, Images, Magnet, Megaphone, Plus, RotateCcw, Sparkles, Target, ThumbsUp, TrendingUp, Users, MonitorPlay, Zap,
} from 'lucide-react';
import LinkedinIcon from './LinkedinIcon.jsx';

// O menu do app, em blocos. O conteúdo vai pelo caminho do trabalho (Felipe,
// 14/12/2026): Ideias (de onde vem), Aprovar (o que os bots entregaram e o
// Victor decide), Produção e Resultado. Depois o Comercial e o Time.
// O menu lateral e a barra de baixo do celular saem desta mesma lista.
//
// Para tirar uma tela do menu sem apagar o código dela: hidden: true no item.
// who: 'curator' ou 'admin' limita o item a esse perfil; sem who, todos veem.
// short é o rótulo da barra do celular. ideasFilter diz com que filtro a tela de
// ideias abre ('own-votes' = os votos de quem está logado, 'all' = tudo).
export const NAV_SECTIONS = [
  {
    id: 'ideias',
    title: 'Ideias',
    items: [
      { view: 'vote', label: 'Votar ideias', short: 'Votar', icon: LinkedinIcon, iconSize: 14, mobileIcon: ThumbsUp, who: 'curator' },
      { view: 'ideas', label: 'Minhas Curadorias', short: 'Curadorias', icon: FileText, who: 'curator', ideasFilter: 'own-votes' },
      { view: 'dashboard', label: 'Dashboard', short: 'Dashboard', icon: BarChart3, who: 'admin' },
      { view: 'new', label: 'Nova ideia', short: 'Nova', icon: Plus, who: 'admin' },
      { view: 'ideas', label: 'Listagem de Ideias', short: 'Acervo', icon: FileText, who: 'admin', ideasFilter: 'all' },
      { view: 'youtube-radar', label: 'Radar Conteúdo YouTube', short: 'YouTube', icon: CirclePlay },
      { view: 'lifestyle-radar', label: 'Radar Lifestyle', short: 'Lifestyle', icon: Sparkles },
    ],
  },
  {
    id: 'aprovar',
    title: 'Aprovar',
    items: [
      { view: 'bot-review', label: 'Instagram', short: 'Instagram', icon: Camera },
      { view: 'transacional', label: 'Transacional', short: 'Transacional', icon: Megaphone },
      { view: 'fundo-funil', label: 'Fundo de funil', short: 'Fundo funil', icon: Handshake },
      { view: 'cheat-sheet', label: 'Cheat sheet', short: 'Cheat sheet', icon: ClipboardList },
      { view: 'repositorios', label: 'Repositórios da Semana', short: 'Repositórios', icon: FolderGit2 },
      { view: 'segundo-cerebro', label: 'Segundo Cérebro', short: '2º Cérebro', icon: Brain },
      { view: 'playbooklab', label: 'PlaybookLab', short: 'PlaybookLab', icon: FlaskConical },
      { view: 'youtube', label: 'YouTube', short: 'YouTube', icon: MonitorPlay },
    ],
  },
  {
    id: 'producao',
    title: 'Produção',
    items: [
      { view: 'production', label: 'Lead Magnet', short: 'Lead Magnet', icon: Magnet },
      { view: 'midia', label: 'Mídia', short: 'Mídia', icon: Images },
      { view: 'development', label: 'Desenvolvimento', short: 'Dev', icon: FileText },
      { view: 'calendar', label: 'Calendário Editorial', short: 'Agenda', icon: Calendar },
    ],
  },
  {
    id: 'resultado',
    title: 'Resultado',
    items: [
      { view: 'metrics', label: 'Métricas', short: 'Métricas', icon: TrendingUp },
      { view: 'goals', label: 'Metas', short: 'Metas', icon: Target },
    ],
  },
  {
    id: 'commercial',
    title: 'Comercial',
    items: [
      { view: 'prospecting', label: 'Prospecção', short: 'Prospecção', icon: Zap },
      { view: 'leads', label: 'Leads ICP', short: 'Leads', icon: Users },
      { view: 'pipeline', label: 'Kanban', short: 'Kanban', icon: KanbanSquare },
    ],
  },
  {
    id: 'team',
    title: 'Time',
    items: [
      { view: 'team-workspace', label: 'Tarefas & Notas', short: 'Tarefas', icon: ListTodo },
      { view: 'data', label: 'Dados / Exportar', short: 'Dados', icon: Download, who: 'admin' },
    ],
  },
];

/** Os blocos que um perfil vê ({ admin, curator }), sem itens escondidos nem blocos vazios. */
export function navSectionsFor(roles, sections = NAV_SECTIONS) {
  return sections
    .map((section) => ({
      ...section,
      items: section.items.filter((item) => !item.hidden && (!item.who || roles[item.who])),
    }))
    .filter((section) => section.items.length > 0);
}

// Clicar no título de um bloco recolhe os itens dele (pedido do Felipe, 06/12/2026).
// O que ficou recolhido vale entre visitas, neste navegador.
const COLLAPSED_KEY = 'pb_nav_collapsed';

function readCollapsed() {
  try {
    const stored = JSON.parse(localStorage.getItem(COLLAPSED_KEY));
    return new Set(Array.isArray(stored) ? stored : []);
  } catch {
    return new Set();
  }
}

/** Blocos recolhidos ({ collapsed: Set de ids, toggle(id) }), lembrados no localStorage. */
export function useCollapsedSections() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const toggle = useCallback((id) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next])); } catch { /* sem localStorage: só não lembra */ }
      return next;
    });
  }, []);
  return { collapsed, toggle };
}

/** Título de bloco da sidebar: clicar recolhe ou mostra o que está embaixo. */
export function NavSectionHeader({ id, title, collapsed, onToggle }) {
  return (
    <button
      type="button"
      className="nav-section-title"
      id={`nav-section-${id}`}
      aria-expanded={!collapsed}
      onClick={() => onToggle(id)}
    >
      {title}
      <ChevronDown size={13} className="nav-section-chevron" />
    </button>
  );
}

export function SidebarNav({ sections, view, onNavigate, collapsed, onToggleSection }) {
  return (
    <nav className="nav-group" aria-label="Menu">
      {sections.map((section) => {
        const isCollapsed = collapsed.has(section.id);
        return (
          <div key={section.id} className="nav-section" role="group" aria-labelledby={`nav-section-${section.id}`}>
            <NavSectionHeader id={section.id} title={section.title} collapsed={isCollapsed} onToggle={onToggleSection} />
            {!isCollapsed && section.items.map((item) => {
              const Icon = item.icon;
              const active = view === item.view;
              return (
                <button
                  key={item.label}
                  type="button"
                  className={active ? 'nav-link active' : 'nav-link'}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onNavigate(item)}
                >
                  <Icon size={item.iconSize ?? 16} /> {item.label}
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}

// No celular não cabe título de bloco: um traço fino marca onde cada bloco começa.
export function MobileNav({ sections, view, onNavigate, onSwitchProfile }) {
  return (
    <nav className="mobile-bottom-nav" aria-label="Menu">
      {sections.flatMap((section, sectionIndex) => section.items.map((item, itemIndex) => {
        const Icon = item.mobileIcon ?? item.icon;
        const active = view === item.view;
        const startsGroup = sectionIndex > 0 && itemIndex === 0;
        return (
          <button
            key={item.label}
            type="button"
            className={`mobile-nav-item${active ? ' active' : ''}${startsGroup ? ' starts-group' : ''}`}
            aria-current={active ? 'page' : undefined}
            onClick={() => onNavigate(item)}
          >
            <Icon size={18} />
            <span>{item.short}</span>
          </button>
        );
      }))}
      <button type="button" className="mobile-nav-item starts-group" onClick={onSwitchProfile}>
        <RotateCcw size={18} />
        <span>Trocar</span>
      </button>
    </nav>
  );
}
