import { describe, expect, it } from 'vitest';
import { buildScoreContext, scoreIdea } from './ideaScore.js';

const post = (hook, engagement) => ({ hook, content: hook, engagement_total: engagement });

const playbookPosts = [
  post('Prospecção no LinkedIn com IA: o roteiro que uso com SDRs', 900),
  post('Como montar um agente de vendas com Claude', 700),
  post('Pré-vendas: aprendizados de 7 anos com SDR', 400),
  post('Minha rotina de academia e corrida', 20),
  post('Feliz natal a todos', 15),
];

const idea = (over = {}) => ({
  id: 'x', title: 'Post', summary: '', playbookAngle: '', category: '', mockLikes: 0, mockCommentsCount: 0, ...over,
});

describe('scoreIdea', () => {
  const ctx = buildScoreContext({ playbookPosts, ideas: [], votes: [] });

  it('ideia do tema que performa na Playbook ganha nota maior que tema fora', () => {
    const sales = scoreIdea(idea({ title: 'Prospecting on LinkedIn with AI agents for SDRs', playbookAngle: 'Prospecção no LinkedIn com IA para SDR' }), ctx);
    const offTopic = scoreIdea(idea({ title: 'My favourite pasta recipe', playbookAngle: 'Receita de macarrão' }), ctx);
    expect(sales.score).toBeGreaterThan(offTopic.score);
    expect(sales.score).toBeGreaterThanOrEqual(0);
    expect(sales.score).toBeLessThanOrEqual(100);
  });

  it('mostra o post da Playbook mais parecido como prova', () => {
    const r = scoreIdea(idea({ title: 'Claude sales agent', playbookAngle: 'Agente de vendas com Claude' }), ctx);
    expect(r.closest?.hook).toBe('Como montar um agente de vendas com Claude');
  });

  it('o gosto do time pesa: tema que o time aprova sobe', () => {
    const ideas = [
      { id: 'a', category: 'Vendas' }, { id: 'b', category: 'Vendas' }, { id: 'c', category: 'Lifestyle' }, { id: 'd', category: 'Lifestyle' },
    ];
    const votes = [
      { ideaId: 'a', vote: 'like' }, { ideaId: 'b', vote: 'like' },
      { ideaId: 'c', vote: 'dislike' }, { ideaId: 'd', vote: 'dislike' },
    ];
    const withTaste = buildScoreContext({ playbookPosts, ideas, votes });
    const liked = scoreIdea(idea({ title: 'Neutral', category: 'Vendas' }), withTaste);
    const disliked = scoreIdea(idea({ title: 'Neutral', category: 'Lifestyle' }), withTaste);
    expect(liked.parts.team).toBeGreaterThan(disliked.parts.team);
    expect(liked.score).toBeGreaterThan(disliked.score);
  });

  it('sem base nenhuma devolve nota neutra, não quebra', () => {
    const empty = buildScoreContext({ playbookPosts: [], ideas: [], votes: [] });
    const r = scoreIdea(idea({ title: 'Qualquer coisa' }), empty);
    expect(Number.isFinite(r.score)).toBe(true);
    expect(r.closest).toBeNull();
  });
});
