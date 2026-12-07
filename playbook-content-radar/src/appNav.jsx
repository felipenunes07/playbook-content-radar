import React from 'react';
import {
  BarChart3, Bot, Calendar, Download, FileText, KanbanSquare, ListTodo, Plus,
  RotateCcw, Sparkles, Target, ThumbsUp, TrendingUp, Users, Zap,
} from 'lucide-react';
import LinkedinIcon from './LinkedinIcon.jsx';

// O menu do app, em blocos: o Content Studio (o caminho do conteúdo, da ideia ao
// post publicado) separado do Comercial e do Time (decisão do Felipe, 06/12/2026).
// O menu lateral e a barra de baixo do celular saem desta mesma lista.
//
// Para tirar uma tela do menu sem apagar o código dela: hidden: true no item.
// who: 'curator' ou 'admin' limita o item a esse perfil; sem who, todos veem.
// short é o rótulo da barra do celular. ideasFilter diz com que filtro a tela de
// ideias abre ('own-votes' = os votos de quem está logado, 'all' = tudo).
export const NAV_SECTIONS = [
  {
    id: 'studio',
    title: 'Content Studio',
    items: [
      { view: 'vote', label: 'Votar ideias', short: 'Votar', icon: LinkedinIcon, iconSize: 14, mobileIcon: ThumbsUp, who: 'curator' },
      { view: 'ideas', label: 'Minhas Curadorias', short: 'Curadorias', icon: FileText, who: 'curator', ideasFilter: 'own-votes' },
      { view: 'dashboard', label: 'Dashboard', short: 'Dashboard', icon: BarChart3, who: 'admin' },
      { view: 'new', label: 'Nova ideia', short: 'Nova', icon: Plus, who: 'admin' },
      { view: 'ideas', label: 'Listagem de Ideias', short: 'Acervo', icon: FileText, who: 'admin', ideasFilter: 'all' },
      { view: 'development', label: 'Desenvolvimento', short: 'Dev', icon: FileText },
      { view: 'production', label: 'Produção', short: 'Produção', icon: Sparkles },
      { view: 'bot-review', label: 'Revisão dos bots', short: 'Revisão bots', icon: Bot },
      { view: 'calendar', label: 'Calendário Editorial', short: 'Agenda', icon: Calendar },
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

export function SidebarNav({ sections, view, onNavigate }) {
  return (
    <nav className="nav-group" aria-label="Menu">
      {sections.map((section) => (
        <div key={section.id} className="nav-section" role="group" aria-labelledby={`nav-section-${section.id}`}>
          <p className="nav-section-title" id={`nav-section-${section.id}`}>{section.title}</p>
          {section.items.map((item) => {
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
      ))}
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
