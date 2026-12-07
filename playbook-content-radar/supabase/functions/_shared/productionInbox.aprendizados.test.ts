// Ação lessons da production-inbox: o que o Victor gostou e não gostou, para
// o bot acertar de primeira na próxima. A view do texto reescrito tem prova
// própria em supabase/tests/aprendizadosDosBots.migration.test.js.
import { describe, expect, it } from 'vitest';
import { type IdeaVoteRow, type LessonDecisionRow, type LessonDeps, type RewriteRow } from './botLessons.ts';
import { handleInbox, type InboxDeps, parseBotKeys } from './productionInbox.ts';

const KEY_REELS = 'reels-editor-chave-de-teste-0001';
const KEY_SHOW = 'showrunner-chave-de-teste-00001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_REELS]: 'Reels Editor', [KEY_SHOW]: 'Showrunner' }));
const NOW = new Date('2026-12-07T12:00:00Z');

const decisao = (n: number, over: Partial<LessonDecisionRow> = {}): LessonDecisionRow => ({
  created_at: `2026-12-0${n}T10:00:00+00:00`, decision: 'approve', comment: null, reviewer: 'Victor', version: 1,
  item_id: `item-${n}`, code: `R0${n}`, content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: `R0${n} - título`, ...over,
});

function fake(opts: { decisions?: LessonDecisionRow[]; rewrites?: RewriteRow[]; votes?: IdeaVoteRow[] } = {}) {
  const calls: Record<string, unknown[]> = { decisions: [], rewrites: [], votes: [], texts: [] };
  const lessons: LessonDeps = {
    decisions: async (since, originBot, limit) => {
      calls.decisions.push({ since, originBot, limit });
      return (opts.decisions ?? []).filter((d) => originBot === null || d.origin_bot === originBot);
    },
    itemTexts: async (ids) => {
      calls.texts.push(ids);
      return ids.map((id) => ({ id, script: `GANCHO (0-3s): "Gancho de ${id}"\n\nCorpo do ${id}`, caption: `Legenda de ${id}` }));
    },
    rewrites: async (since, originBot, limit) => {
      calls.rewrites.push({ since, originBot, limit });
      return (opts.rewrites ?? []).filter((r) => originBot === null || r.origin_bot === originBot);
    },
    ideaVotes: async (voter, since, limit) => {
      calls.votes.push({ voter, since, limit });
      return opts.votes ?? [];
    },
  };
  const deps = { keys: KEYS, lessons, now: () => NOW } as unknown as InboxDeps;
  return { deps, calls };
}

const pedir = (deps: InboxDeps, body: Record<string, unknown> = {}, key = KEY_REELS) =>
  handleInbox({ method: 'POST', botKey: key, body: JSON.stringify({ action: 'lessons', ...body }) }, deps);

describe('lessons: o que o Victor gostou e não gostou', () => {
  it('separa aprovados, ajustes e reprovados do próprio bot, com o gancho do que foi aprovado', async () => {
    const { deps, calls } = fake({
      decisions: [
        decisao(6, { item_id: 'a', code: 'R06', version: 1 }),
        decisao(5, { decision: 'adjust', comment: 'Corta a tela preta do começo', item_id: 'b', code: 'R05', version: 1 }),
        decisao(4, { item_id: 'b', code: 'R05', title: 'R05 - título', version: 2 }),
        decisao(3, { decision: 'reject', comment: 'Assunto batido', item_id: 'c', code: 'R03' }),
        decisao(2, { origin_bot: 'Carrossel Twitter', content_kind: 'carrossel', item_id: 'z', code: 'C02' }),
      ],
    });
    const res = await pedir(deps);
    expect(res.status).toBe(200);
    expect(calls.decisions).toEqual([{ since: '2026-09-08T12:00:00.000Z', originBot: 'Reels Editor', limit: 300 }]);
    expect(res.body).toMatchObject({
      ok: true, scope: 'Reels Editor', since: '2026-09-08T12:00:00.000Z',
      summary: { decisions: 4, approved: 2, approved_first_try: 1, adjusted: 1, rejected: 1, rewrites: 0, ideas_liked: 0, ideas_disliked: 0 },
    });
    // Aprovados: o mais novo primeiro, gancho sem o rótulo do roteiro, e em que versão passou.
    expect(res.body.liked).toEqual([
      { code: 'R06', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R06 - título', hook: 'Gancho de a', approved_version: 1, reviewer: 'Victor', at: '2026-12-06T10:00:00+00:00' },
      { code: 'R05', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R05 - título', hook: 'Gancho de b', approved_version: 2, reviewer: 'Victor', at: '2026-12-04T10:00:00+00:00' },
    ]);
    expect(res.body.adjust_comments).toEqual([
      { code: 'R05', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R05 - título', version: 1, comment: 'Corta a tela preta do começo', reviewer: 'Victor', at: '2026-12-05T10:00:00+00:00' },
    ]);
    expect(res.body.rejected).toEqual([
      { code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03 - título', comment: 'Assunto batido', reviewer: 'Victor', at: '2026-12-03T10:00:00+00:00' },
    ]);
  });

  it('o que o time reescreveu vem com antes e depois, só do campo que mudou', async () => {
    const { deps } = fake({
      rewrites: [{
        item_id: 'a', version: 1, editor: 'Victor', created_at: '2026-12-06T09:00:00+00:00', code: 'R06', content_kind: 'roteiro',
        origin_bot: 'Reels Editor', title: 'R06', before_script: 'Gancho longo demais que ninguém lê', after_script: 'Gancho curto',
        before_caption: 'Legenda', after_caption: 'Legenda',
      }],
    });
    const res = await pedir(deps);
    expect(res.body.rewrites).toEqual([{
      code: 'R06', content_kind: 'roteiro', origin_bot: 'Reels Editor', title: 'R06', editor: 'Victor', at: '2026-12-06T09:00:00+00:00',
      script: { before: 'Gancho longo demais que ninguém lê', after: 'Gancho curto' }, caption: null,
    }]);
    expect(res.body.summary).toMatchObject({ rewrites: 1 });
  });

  it('ideias que o Victor votou: Gostei e Não gostei, com o comentário; Talvez fica de fora', async () => {
    const { deps, calls } = fake({
      votes: [
        { vote: 'like', comment: 'Tema bom', created_at: '2026-12-05T10:00:00Z', title: 'Claude Code no time', summary: 'resumo', playbook_angle: 'ângulo', category: 'IA' },
        { vote: 'dislike', comment: 'Muito técnico', created_at: '2026-12-04T10:00:00Z', title: 'Kubernetes', summary: null, playbook_angle: null, category: null },
        { vote: 'maybe', comment: null, created_at: '2026-12-03T10:00:00Z', title: 'Talvez', summary: null, playbook_angle: null, category: null },
      ],
    });
    const res = await pedir(deps);
    expect(calls.votes).toEqual([{ voter: 'Victor', since: '2026-09-08T12:00:00.000Z', limit: 300 }]);
    expect(res.body.ideas).toEqual({
      liked: [{ title: 'Claude Code no time', summary: 'resumo', angle: 'ângulo', category: 'IA', comment: 'Tema bom', at: '2026-12-05T10:00:00Z' }],
      disliked: [{ title: 'Kubernetes', summary: null, angle: null, category: null, comment: 'Muito técnico', at: '2026-12-04T10:00:00Z' }],
    });
    expect(res.body.summary).toMatchObject({ ideas_liked: 1, ideas_disliked: 1 });
  });

  it('all: true lê todos os bots (o Showrunner); bot lê um bot; days e limit mudam a janela e o tamanho', async () => {
    const decisions = [1, 2, 3].map((n) => decisao(n, { item_id: `i${n}`, origin_bot: n === 3 ? 'Carrossel Twitter' : 'Reels Editor' }));
    const todos = fake({ decisions });
    const res = await pedir(todos.deps, { all: true, days: 7, limit: 2 }, KEY_SHOW);
    expect(todos.calls.decisions).toEqual([{ since: '2026-11-30T12:00:00.000Z', originBot: null, limit: 300 }]);
    expect(res.body).toMatchObject({ scope: 'todos', summary: { approved: 3 } });
    expect((res.body.liked as unknown[]).length).toBe(2);

    const um = fake({ decisions });
    const res2 = await pedir(um.deps, { bot: 'Carrossel Twitter' }, KEY_SHOW);
    expect(um.calls.decisions[0]).toMatchObject({ originBot: 'Carrossel Twitter' });
    expect(res2.body).toMatchObject({ scope: 'Carrossel Twitter', summary: { approved: 1 } });
  });

  it('textos longos são cortados para caber no contexto do bot', async () => {
    const { deps } = fake({ decisions: [decisao(5, { decision: 'adjust', comment: 'x'.repeat(900) })] });
    const res = await pedir(deps);
    const comment = (res.body.adjust_comments as Array<{ comment: string }>)[0].comment;
    expect(comment.length).toBe(500);
    expect(comment.endsWith('…')).toBe(true);
  });

  it('valida os campos e exige a chave', async () => {
    const { deps } = fake();
    expect((await pedir(deps, { days: 0 })).status).toBe(400);
    expect((await pedir(deps, { days: 366 })).status).toBe(400);
    expect((await pedir(deps, { limit: 51 })).status).toBe(400);
    expect((await pedir(deps, { all: 'sim' })).status).toBe(400);
    expect((await pedir(deps, { all: true, bot: 'Showrunner' })).body).toMatchObject({ ok: false, error: 'Use bot ou all, não os dois' });
    expect((await pedir(deps, {}, 'chave-errada')).status).toBe(401);
  });
});
