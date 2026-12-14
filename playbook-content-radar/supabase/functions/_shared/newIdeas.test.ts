import { describe, expect, it, vi } from 'vitest';
import {
  handleNewIdea, isNewIdeaAction, NEW_IDEA_BOTS, newIdeaForBot,
  type NewIdeaFeedRow, type NewIdeaDeps, type SavedNewIdea,
} from './newIdeas.ts';

const REVIEWERS = ['Victor', 'Felipe'] as const;
const IDEA = 'Post sobre como a gente trocou 3 ferramentas de CRM por um agente só. Mostrar o antes e o depois.';

it('reconhece só as ações da nova ideia', () => {
  expect(isNewIdeaAction('send_new_idea')).toBe(true);
  expect(isNewIdeaAction('new_ideas')).toBe(true);
  expect(isNewIdeaAction('send_reference')).toBe(false);
});

it('cada página manda para o bot dela', () => {
  expect(NEW_IDEA_BOTS).toEqual({ post_linkedin: 'Post LinkedIn', post_linkedin_fundo: 'LinkedIn Fundo de Funil', roteiro: 'Showrunner' });
});

const saved = (over: Partial<SavedNewIdea> = {}): SavedNewIdea => ({
  id: 'p1', code: 'NI-0A1B2C3D', target_kind: 'post_linkedin', target_bot: 'Post LinkedIn', idea: IDEA,
  requested_by: 'Victor', created_at: '2026-12-14T13:00:00Z', ...over,
});

const feedRow = (over: Partial<NewIdeaFeedRow> = {}): NewIdeaFeedRow => ({
  ...saved(), request_id: 'p1', delivered: false, delivered_item_id: null, delivered_status: null, delivered_title: null, ...over,
} as NewIdeaFeedRow);

function setup(over: Partial<NewIdeaDeps> = {}) {
  const deps: NewIdeaDeps = {
    create: vi.fn(async () => saved()),
    list: vi.fn(async () => [feedRow()]),
    ...over,
  };
  const ctx = { reviewers: REVIEWERS, notify: vi.fn(async () => true), warn: vi.fn() };
  return { deps, ctx };
}

describe('send_new_idea', () => {
  it('grava a ideia do Victor e acorda o bot com a ideia inteira e o code de entrega', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({
      action: 'send_new_idea', target_kind: 'post_linkedin', idea: `  ${IDEA}  `, reviewer: 'Victor',
    }, deps, ctx);
    expect(res.status).toBe(201);
    expect(deps.create).toHaveBeenCalledWith({ target_kind: 'post_linkedin', idea: IDEA, reviewer: 'Victor' });
    expect(ctx.notify).toHaveBeenCalledWith('Post LinkedIn', expect.objectContaining({
      type: 'nova_ideia', event: 'nova_ideia', request_id: 'p1', code: 'NI-0A1B2C3D',
      target_kind: 'post_linkedin', idea: IDEA, requested_by: 'Victor',
      deliver_as: { code: 'NI-0A1B2C3D', content_kind: 'post_linkedin' },
    }));
    expect(res.body).toMatchObject({ ok: true, notified: true, request: { id: 'p1', code: 'NI-0A1B2C3D', idea: IDEA, delivered: null } });
  });

  it('no Fundo de funil o pedido vai para o bot de fundo de funil', async () => {
    const { deps, ctx } = setup({ create: vi.fn(async () => saved({ target_kind: 'post_linkedin_fundo', target_bot: 'LinkedIn Fundo de Funil' })) });
    await handleNewIdea({ action: 'send_new_idea', target_kind: 'post_linkedin_fundo', idea: IDEA, reviewer: 'Felipe' }, deps, ctx);
    expect(ctx.notify).toHaveBeenCalledWith('LinkedIn Fundo de Funil', expect.anything());
  });

  it('na Revisão dos bots a ideia vira roteiro do Showrunner', async () => {
    const { deps, ctx } = setup({ create: vi.fn(async () => saved({ target_kind: 'roteiro', target_bot: 'Showrunner' })) });
    await handleNewIdea({ action: 'send_new_idea', target_kind: 'roteiro', idea: IDEA, reviewer: 'Victor' }, deps, ctx);
    expect(ctx.notify).toHaveBeenCalledWith('Showrunner', expect.objectContaining({ deliver_as: { code: 'NI-0A1B2C3D', content_kind: 'roteiro' } }));
  });

  it.each([
    [{ target_kind: 'post_linkedin', idea: '   ' }, 'ideia'],
    [{ target_kind: 'post_linkedin' }, 'ideia'],
    [{ target_kind: 'post_linkedin', idea: 'x'.repeat(10_001) }, 'idea'],
    [{ target_kind: 'carrossel', idea: IDEA }, 'target_kind'],
    [{ target_kind: 'post_linkedin', idea: IDEA, extra: 1 }, 'Campo não aceito'],
  ])('recusa %j', async (body, message) => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'send_new_idea', reviewer: 'Victor', ...body }, deps, ctx);
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toContain(message);
    expect(deps.create).not.toHaveBeenCalled();
  });

  it('só o Victor e o Felipe pedem', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'send_new_idea', target_kind: 'post_linkedin', idea: IDEA, reviewer: 'Zé' }, deps, ctx);
    expect(res.status).toBe(403);
  });

  it('se o webhook falhar o pedido fica gravado e o bot vê na próxima consulta', async () => {
    const { deps, ctx } = setup();
    ctx.notify.mockResolvedValueOnce(false);
    const res = await handleNewIdea({ action: 'send_new_idea', target_kind: 'post_linkedin', idea: IDEA, reviewer: 'Victor' }, deps, ctx);
    expect(res.status).toBe(201);
    expect(res.body.notified).toBe(false);
  });
});

describe('new_ideas', () => {
  it('lista os pedidos da página, com o post quando o bot entregou', async () => {
    const list = vi.fn(async () => [feedRow({ delivered: true, delivered_item_id: 'it9', delivered_status: 'Aguardando Victor', delivered_title: 'Troquei 3 CRMs' })]);
    const { deps, ctx } = setup({ list });
    const res = await handleNewIdea({ action: 'new_ideas', target_kind: 'post_linkedin' }, deps, ctx);
    expect(res.status).toBe(200);
    expect(list).toHaveBeenCalledWith('post_linkedin', expect.any(Number));
    expect((res.body.items as any[])[0]).toMatchObject({
      id: 'p1', code: 'NI-0A1B2C3D', idea: IDEA,
      delivered: { id: 'it9', status: 'Aguardando Victor', title: 'Troquei 3 CRMs' },
    });
  });
});

it('o bot lê o pedido com a ideia e sabe com que code entregar', () => {
  expect(newIdeaForBot(feedRow())).toEqual({
    request_id: 'p1', created_at: '2026-12-14T13:00:00Z', target_kind: 'post_linkedin', requested_by: 'Victor',
    comment: IDEA, delivered: false,
    deliver_as: { code: 'NI-0A1B2C3D', content_kind: 'post_linkedin' },
    nova_ideia: { idea: IDEA },
  });
});
