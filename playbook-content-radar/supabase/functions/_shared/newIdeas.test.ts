import { describe, expect, it, vi } from 'vitest';
import {
  handleNewIdea, isNewIdeaAction, NEW_IDEA_BOTS, newIdeaForBot,
  type NewIdeaFeedRow, type NewIdeaDeps, type SavedNewIdea,
} from './newIdeas.ts';

const REVIEWERS = ['Victor', 'Felipe'] as const;
const R1 = '6f1c2b3a-0000-4000-8000-000000000001';
const IDEA = 'Post sobre como a gente trocou 3 ferramentas de CRM por um agente só. Mostrar o antes e o depois.';

it('reconhece só as ações da nova ideia', () => {
  expect(isNewIdeaAction('send_new_idea')).toBe(true);
  expect(isNewIdeaAction('new_ideas')).toBe(true);
  expect(isNewIdeaAction('send_reference')).toBe(false);
});

it('cada página manda para o bot dela', () => {
  expect(NEW_IDEA_BOTS).toEqual({
    post_linkedin: 'Post LinkedIn', post_linkedin_fundo: 'LinkedIn Fundo de Funil', roteiro: 'Showrunner', lead_magnet: 'Lead Magnet', capa_youtube: 'YouTube',
  });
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
    saveDraft: vi.fn(async () => saved({ id: 'r1', code: 'NI-00000001' })),
    sendDraft: vi.fn(async () => saved({ id: 'r1', code: 'NI-00000001' })),
    deleteDraft: vi.fn(async () => true),
    archive: vi.fn(async () => true),
    listDrafts: vi.fn(async () => [saved({ id: 'r1', code: 'NI-00000001', idea: 'rascunho' })]),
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

describe('rascunho (Victor, 14/12: anotar a ideia e trabalhar nela depois)', () => {
  it('reconhece as ações do rascunho', () => {
    for (const a of ['save_idea_draft', 'send_idea_draft', 'delete_idea_draft']) expect(isNewIdeaAction(a)).toBe(true);
  });

  it('salvar rascunho grava sem acordar o bot', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'save_idea_draft', target_kind: 'post_linkedin_fundo', idea: '  ideia crua  ', reviewer: 'Victor' }, deps, ctx);
    expect(res.status).toBe(201);
    expect(deps.saveDraft).toHaveBeenCalledWith({ id: null, target_kind: 'post_linkedin_fundo', idea: 'ideia crua', reviewer: 'Victor' });
    expect(ctx.notify).not.toHaveBeenCalled();
    expect(res.body).toMatchObject({ ok: true, draft: { id: 'r1' } });
  });

  it('salvar de novo o mesmo rascunho atualiza pelo id', async () => {
    const { deps, ctx } = setup();
    await handleNewIdea({ action: 'save_idea_draft', id: R1, target_kind: 'post_linkedin', idea: 'versão 2', reviewer: 'Felipe' }, deps, ctx);
    expect(deps.saveDraft).toHaveBeenCalledWith({ id: R1, target_kind: 'post_linkedin', idea: 'versão 2', reviewer: 'Felipe' });
  });

  it('mandar o rascunho grava o texto final e acorda o bot', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'send_idea_draft', id: R1, idea: 'texto final', reviewer: 'Victor' }, deps, ctx);
    expect(deps.sendDraft).toHaveBeenCalledWith({ id: R1, idea: 'texto final', reviewer: 'Victor' });
    expect(ctx.notify).toHaveBeenCalledWith('Post LinkedIn', expect.objectContaining({ request_id: 'r1', code: 'NI-00000001' }));
    expect(res.body).toMatchObject({ ok: true, notified: true, request: { id: 'r1' } });
  });

  it('rascunho já mandado ou que não existe dá 409', async () => {
    const { deps, ctx } = setup({ sendDraft: vi.fn(async () => null) });
    const res = await handleNewIdea({ action: 'send_idea_draft', id: R1, idea: 'x', reviewer: 'Victor' }, deps, ctx);
    expect(res.status).toBe(409);
    expect(ctx.notify).not.toHaveBeenCalled();
  });

  it('id que não é uuid é recusado', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'delete_idea_draft', id: 'r1', reviewer: 'Victor' }, deps, ctx);
    expect(res.status).toBe(400);
    expect(deps.deleteDraft).not.toHaveBeenCalled();
  });

  it('apagar rascunho', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'delete_idea_draft', id: R1, reviewer: 'Victor' }, deps, ctx);
    expect(deps.deleteDraft).toHaveBeenCalledWith(R1);
    expect(res.body).toMatchObject({ ok: true });
  });

  it('a lista traz os rascunhos à parte', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'new_ideas', target_kind: 'post_linkedin' }, deps, ctx);
    expect(deps.listDrafts).toHaveBeenCalledWith('post_linkedin', expect.any(Number));
    expect(res.body).toMatchObject({ drafts: [{ id: 'r1', idea: 'rascunho' }] });
  });

  it('quem não revisa não salva nem manda rascunho', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'save_idea_draft', target_kind: 'post_linkedin', idea: 'x', reviewer: 'Gaio' }, deps, ctx);
    expect(res.status).toBe(403);
  });
});

describe('arquivar (Felipe, 18/12: fica salva até o Victor arquivar)', () => {
  it('reconhece a ação', () => {
    expect(isNewIdeaAction('archive_idea')).toBe(true);
  });

  it('arquiva rascunho ou ideia mandada pelo id, sem acordar bot', async () => {
    const { deps, ctx } = setup();
    const res = await handleNewIdea({ action: 'archive_idea', id: R1, reviewer: 'Victor' }, deps, ctx);
    expect(deps.archive).toHaveBeenCalledWith(R1);
    expect(res).toMatchObject({ status: 200, body: { ok: true } });
    expect(ctx.notify).not.toHaveBeenCalled();
  });

  it('ideia que não existe ou já arquivada dá 409', async () => {
    const { deps, ctx } = setup({ archive: vi.fn(async () => false) });
    const res = await handleNewIdea({ action: 'archive_idea', id: R1, reviewer: 'Victor' }, deps, ctx);
    expect(res.status).toBe(409);
  });

  it('só o Victor e o Felipe arquivam, e o id tem de ser uuid', async () => {
    const { deps, ctx } = setup();
    expect((await handleNewIdea({ action: 'archive_idea', id: R1, reviewer: 'Gaio' }, deps, ctx)).status).toBe(403);
    expect((await handleNewIdea({ action: 'archive_idea', id: 'p1', reviewer: 'Victor' }, deps, ctx)).status).toBe(400);
    expect(deps.archive).not.toHaveBeenCalled();
  });
});

describe('Lead Magnet', () => {
  it('a ideia vai ao bot Lead Magnet, que entrega um roteiro', async () => {
    const { deps, ctx } = setup({ create: vi.fn(async () => saved({ target_kind: 'lead_magnet', target_bot: 'Lead Magnet' })) });
    await handleNewIdea({ action: 'send_new_idea', target_kind: 'lead_magnet', idea: IDEA, reviewer: 'Victor' }, deps, ctx);
    expect(ctx.notify).toHaveBeenCalledWith('Lead Magnet', expect.objectContaining({
      target_kind: 'lead_magnet', deliver_as: { code: 'NI-0A1B2C3D', content_kind: 'roteiro' },
    }));
  });

  it('o bot vê o roteiro como o tipo de entrega', () => {
    const row = newIdeaForBot(feedRow({ target_kind: 'lead_magnet', target_bot: 'Lead Magnet' }));
    expect(row.deliver_as).toEqual({ code: 'NI-0A1B2C3D', content_kind: 'roteiro' });
  });
});
