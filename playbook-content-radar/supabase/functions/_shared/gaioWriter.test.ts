import { describe, expect, it, vi } from 'vitest';
import { buildRule, gaioCall, gaioText, linkOpens, PROTECTED_WORKFLOWS, ruleDefinition, type RuleToBuild } from './gaioWriter.ts';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const H = 3600_000;
const CAPTION = 'Testei o Cursor novo por uma semana inteira e conto o que mudou.';
const rule = (over: Partial<RuleToBuild> = {}): RuleToBuild => ({
  item_id: 'item-1', code: 'R12', title: 'R12', scheduled_at: new Date(NOW + 5 * H).toISOString(), published_url: null, caption: CAPTION,
  workflow_id: null, keyword: 'CURSOR', material_keyword: 'CURSOR', dm_text: 'Oi, {{first_name}}! Tá aqui.', button_label: 'Abrir material',
  button_url: 'https://playbook.notion.site/x', comment_reply: 'Te mandei no Direct!', approved_at: '2026-12-20T11:00:00Z', rule_stage: null, problem: null, alerted_at: null, ...over,
});

/** Gaio de mentira com as regras do de verdade: salvar cria rascunho, If-Match obrigatório, lista com nome único. */
function fakeGaio(seed: any[] = [], opts: { posts?: any[]; collisions?: string[]; fail?: (m: string, p: string) => number | null } = {}) {
  const flows = new Map<string, any>(seed.map((w) => [w.id, { revision: 1, channel: { type: 'instagram', connection_id: '70eb8997-f02f-429c-b4e7-2d6a49f76549' }, ...w }]));
  const lists = new Map<string, string>();
  const keys = new Map<string, string>();
  const log: string[] = [];
  const reply = (w: any, status = 200) => ({ status, body: structuredClone(w), etag: `"${w.revision}"` });
  const call = vi.fn(async (method: string, path: string, body?: any, headers: Record<string, string> = {}) => {
    log.push(`${method} ${path.split('?')[0]}`);
    const failed = opts.fail?.(method, path);
    if (failed) return { status: failed, body: { message: 'erro de teste' }, etag: null };
    if (path.startsWith('/instagram/posts/lookup')) return opts.posts?.[0] ? { status: 200, body: opts.posts[0], etag: null } : { status: 404, body: {}, etag: null };
    if (path.startsWith('/instagram/posts')) return { status: 200, body: { data: opts.posts ?? [] }, etag: null };
    if (path === '/workflows/triggers/collisions') return { status: 200, body: { workflows: opts.collisions ?? [] }, etag: null };
    if (path === '/replies-lists') {
      const known = lists.get(body.name);
      if (known) return { status: 409, body: { type: 'replies_list_already_exists', context: { replies_list_id: known } }, etag: null };
      lists.set(body.name, `lista-${lists.size + 1}`);
      return { status: 201, body: { id: lists.get(body.name) }, etag: null };
    }
    if (method === 'GET' && path.startsWith('/workflows?')) return { status: 200, body: { data: [...flows.values()], next_cursor: null }, etag: null };
    if (method === 'POST' && path === '/workflows') {
      const key = headers['Idempotency-Key'];
      if (!keys.has(key)) {
        const id = `novo-${flows.size + 1}`;
        keys.set(key, id);
        flows.set(id, { id, revision: 1, status: 'draft', has_unpublished_changes: false, ...structuredClone(body) });
      }
      return reply(flows.get(keys.get(key)!), 201);
    }
    const [, , id, action] = path.split('/');
    const w = flows.get(id);
    if (!w) return { status: 404, body: {}, etag: null };
    if (method === 'GET') return reply(w);
    if (headers['If-Match'] !== `"${w.revision}"`) return { status: 412, body: {}, etag: null };
    if (action === 'publish') Object.assign(w, { status: 'published', has_unpublished_changes: false });
    else Object.assign(w, structuredClone(body), { has_unpublished_changes: w.status === 'published' });
    w.revision += 1;
    return reply(w);
  });
  return { call: call as any, flows, lists, log };
}
const run = async (r: RuleToBuild, g: ReturnType<typeof fakeGaio>, opens: boolean | null = true, now = NOW) => {
  const saveWorkflowId = vi.fn(async () => {});
  return { result: await buildRule(r, { call: g.call, linkOpens: async () => opens, saveWorkflowId }, now), saveWorkflowId };
};
const writes = (g: ReturnType<typeof fakeGaio>) => g.log.filter((l) => !l.startsWith('GET') && !l.endsWith('/collisions'));
const REEL = { id: 'post-9', is_reel: true, is_ad: false, published_at: new Date(NOW + 5 * H).toISOString(), caption: `${CAPTION} #cursor` };

describe('buildRule: da DM aprovada à regra publicada', () => {
  it('cria com a palavra exata em qualquer post, publica e confere', async () => {
    const g = fakeGaio();
    const { result, saveWorkflowId } = await run(rule(), g);
    expect(result).toEqual({ kind: 'ready', workflow_id: 'novo-1', stage: 'qualquer_post' });
    expect(saveWorkflowId).toHaveBeenCalledWith('item-1', 'novo-1');
    const w = g.flows.get('novo-1');
    expect(w).toMatchObject({ title: 'comenta CURSOR (R12)', status: 'published', trigger: { events: ['comment'], match: 'equals', keywords: ['CURSOR'], posts: null, replies_list_id: 'lista-1' } });
    expect(w.graph.nodes.entrega.data).toMatchObject({ subtitle: 'Oi, {contact.first_name}! Tá aqui.', buttons: [{ title: 'Abrir material', url: 'https://playbook.notion.site/x' }] });
  });

  it('corrige a regra que já existe com o código, sem criar outra', async () => {
    const g = fakeGaio([{ id: 'velha', title: 'comenta CURSOR (R12)', status: 'draft', has_unpublished_changes: false, trigger: {}, graph: { nodes: {} } }]);
    const { result } = await run(rule(), g);
    expect(result).toMatchObject({ kind: 'ready', workflow_id: 'velha' });
    expect(writes(g)).toEqual(['POST /replies-lists', 'PATCH /workflows/velha', 'POST /workflows/velha/publish']);
    expect(g.flows.size).toBe(1);
  });

  it('rodar de novo não escreve na regra nem duplica a lista de respostas', async () => {
    const g = fakeGaio();
    await run(rule(), g);
    g.log.length = 0;
    expect((await run(rule({ workflow_id: 'novo-1' }), g)).result.kind).toBe('ready');
    expect(writes(g)).toEqual(['POST /replies-lists']);
    expect(g.lists.size).toBe(1);
  });

  it('queda entre criar e publicar: a próxima rodada aproveita a mesma regra', async () => {
    let caiu = true;
    const g = fakeGaio([], { fail: (_m, p) => (caiu && p.endsWith('/publish') ? 503 : null) });
    expect((await run(rule(), g)).result.kind).toBe('retry');
    caiu = false;
    expect((await run(rule(), g)).result).toMatchObject({ kind: 'ready', workflow_id: 'novo-1' });
    expect(g.flows.size).toBe(1);
  });

  it('Reels no ar: limita ao post certo e troca para contains', async () => {
    const g = fakeGaio([], { posts: [{ ...REEL, id: 'outro', caption: 'Outro vídeo' }, REEL] });
    await run(rule(), g);
    const { result } = await run(rule({ workflow_id: 'novo-1', rule_stage: 'qualquer_post' }), g, true, NOW + 5 * H + 60_000);
    expect(result).toEqual({ kind: 'ready', workflow_id: 'novo-1', stage: 'post' });
    expect(g.flows.get('novo-1')).toMatchObject({ status: 'published', has_unpublished_changes: false, trigger: { match: 'contains', posts: [{ type: 'feed', id: 'post-9' }] } });
  });

  it('Reels não achado, ou dois iguais: espera 1 h e só então avisa, sem mexer na regra', async () => {
    for (const posts of [[], [REEL, { ...REEL, id: 'post-10' }]]) {
      const g = fakeGaio([], { posts });
      const r = rule({ workflow_id: 'novo-1', rule_stage: 'qualquer_post' });
      expect((await run(r, g, true, NOW + 5 * H + 60_000)).result).toEqual({ kind: 'waiting' });
      expect((await run(r, g, true, NOW + 6 * H + 60_000)).result).toMatchObject({ kind: 'problem', problem: expect.stringMatching(/não achou o Reels/) });
      expect(writes(g)).toEqual([]);
    }
  });
});

describe('buildRule: travas', () => {
  const semEscrita = async (r: RuleToBuild, g: ReturnType<typeof fakeGaio>, texto: RegExp, opens: boolean | null = true) => {
    expect((await run(r, g, opens)).result).toMatchObject({ kind: 'problem', problem: expect.stringMatching(texto) });
    expect(writes(g)).toEqual([]);
  };

  it('R10 e R19: nem lê', async () => {
    for (const id of PROTECTED_WORKFLOWS) {
      const g = fakeGaio();
      expect((await run(rule({ workflow_id: id }), g)).result).toEqual({ kind: 'waiting' });
      expect(g.call).not.toHaveBeenCalled();
    }
  });
  it('R10 achada só pelo título também não é tocada', async () => {
    const g = fakeGaio([{ id: [...PROTECTED_WORKFLOWS][0], title: 'comenta REPOS (R10)', status: 'published' }]);
    expect((await run(rule({ code: 'R10' }), g)).result).toEqual({ kind: 'waiting' });
    expect(writes(g)).toEqual([]);
  });
  it('link fechado não liga; link sem resposta tenta depois', async () => {
    await semEscrita(rule(), fakeGaio(), /link do botão não abre/, false);
    const g = fakeGaio();
    expect((await run(rule(), g, null)).result).toEqual({ kind: 'retry' });
    expect(writes(g)).toEqual([]);
  });
  it('regra sem o código do vídeo, de outra conta ou apagada', async () => {
    const w = { id: 'w', title: 'PROPOSTA', status: 'published' };
    await semEscrita(rule({ workflow_id: 'w' }), fakeGaio([w]), /não mexe nela/);
    await semEscrita(rule({ workflow_id: 'w' }), fakeGaio([{ ...w, title: 'x (R12)', channel: { type: 'instagram', connection_id: 'outra' } }]), /outra conta/);
    await semEscrita(rule({ workflow_id: 'sumiu' }), fakeGaio(), /não existe mais/);
  });
  it('duas regras do mesmo vídeo, ou palavra usada por outra regra', async () => {
    await semEscrita(rule(), fakeGaio([{ id: 'a', title: 'a (R12)' }, { id: 'b', title: 'b (R12)' }]), /Há 2 regras do R12/);
    await semEscrita(rule(), fakeGaio([], { collisions: ['comenta CURSOR (R02)'] }), /já é usada por outra regra/);
  });
  it('palavra do material mudou, ou variável que o Gaio não conhece', async () => {
    await semEscrita(rule({ material_keyword: 'OUTRA' }), fakeGaio(), /mudou depois da aprovação/);
    await semEscrita(rule({ dm_text: 'Oi {{nome}}' }), fakeGaio(), /campo \{\{/);
  });
  it('chave recusada vira problema; Gaio fora do ar ou edição ao mesmo tempo tenta depois', async () => {
    await semEscrita(rule(), fakeGaio([], { fail: () => 401 }), /recusou a chave/);
    expect((await run(rule(), fakeGaio([], { fail: () => 503 }))).result).toEqual({ kind: 'retry' });
    const editada = fakeGaio([{ id: 'w', title: 'x (R12)', status: 'draft', trigger: {}, graph: {} }], { fail: (m) => (m === 'PATCH' ? 412 : null) });
    expect((await run(rule(), editada)).result).toEqual({ kind: 'retry' });
  });
  it('publicou e o Gaio mostra pendência: problema com o id da regra', async () => {
    const g = fakeGaio();
    const real = g.call.getMockImplementation();
    g.call.mockImplementation(async (m: string, p: string, ...rest: any[]) => {
      const res = await real(m, p, ...rest);
      return m === 'GET' && p === '/workflows/novo-1' ? { ...res, body: { ...res.body, has_unpublished_changes: true } } : res;
    });
    expect((await run(rule(), g)).result).toMatchObject({ kind: 'problem', workflow_id: 'novo-1', problem: expect.stringMatching(/mudança pendente/) });
  });
  it('nunca apaga nem despublica', async () => {
    const g = fakeGaio([{ id: 'velha', title: 'x (R12)', status: 'published', has_unpublished_changes: true, trigger: {}, graph: {} }], { posts: [REEL] });
    await run(rule(), g);
    await run(rule({ workflow_id: 'velha', rule_stage: 'qualquer_post' }), g, true, NOW + 6 * H);
    expect(g.log.some((l) => l.startsWith('DELETE') || l.includes('unpublish'))).toBe(false);
  });
});

describe('peças', () => {
  it('sem resposta pública: sem lista e sem nó de comentário', () => {
    const d = ruleDefinition(rule({ comment_reply: null }), null, null);
    expect(d.trigger.replies_list_id).toBeNull();
    expect(Object.keys(d.graph.nodes)).toEqual(['root', 'entrega']);
  });
  it('gaioText troca o nome', () => expect(gaioText('Oi {{ first_name }}')).toBe('Oi {contact.first_name}'));
  it('gaioCall: a chave vai só no cabeçalho', async () => {
    const fetcher = vi.fn(async () => new Response('{"id":"1"}', { status: 200, headers: { etag: '"7"' } }));
    expect(await gaioCall('segredo', fetcher as any)('GET', '/workflows/1')).toEqual({ status: 200, body: { id: '1' }, etag: '"7"' });
    const [url, init] = fetcher.mock.calls[0] as any;
    expect(url).toBe('https://api.gaio.social/v1/workflows/1');
    expect(init.headers.Authorization).toBe('Bearer segredo');
  });
  it('linkOpens: Notion pergunta se a página é pública', async () => {
    const url = 'https://playbook.notion.site/Guia-0123456789abcdef0123456789abcdef';
    const notion = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status })) as any;
    expect(await linkOpens(url, notion({ publicAccessRole: 'reader' }))).toBe(true);
    expect(await linkOpens(url, notion({ publicAccessRole: 'none' }))).toBe(false);
    expect(await linkOpens(url, notion({ publicAccessRole: 'reader', requireLogin: true }))).toBe(false);
    expect(await linkOpens(url, notion({}, 503))).toBeNull();
    expect(await linkOpens('http://x.com', notion({}))).toBe(false);
    expect(await linkOpens('https://x.com/a', vi.fn(async () => new Response('', { status: 404 })) as any)).toBe(false);
  });
});
