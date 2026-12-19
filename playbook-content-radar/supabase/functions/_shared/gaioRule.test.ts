import { describe, expect, it, vi } from 'vitest';
import { type GaioRead, type GaioWorkflow, readGaioWorkflow, ruleProblem, type RuleToCheck, shouldAlert } from './gaioRule.ts';

const WF = '33333333-3333-4333-8333-333333333333';
const NOW = Date.parse('2026-12-17T13:00:00Z');
const H = 3600_000;
const rule = (over: Partial<RuleToCheck> = {}): RuleToCheck => ({
  item_id: 'i', code: 'R10', title: 'R10', scheduled_at: '2026-12-18T13:00:00Z', keyword: 'REPOS', workflow_id: WF, problem: null, alerted_at: null, ...over,
});
const flow = (over: Partial<GaioWorkflow> = {}, trigger: Partial<GaioWorkflow['trigger']> = {}): GaioRead => ({ ok: true, workflow: {
  status: 'published', has_unpublished_changes: false, ...over, trigger: { events: ['comment'], match: 'equals', keywords: ['repos'], posts: null, ...trigger },
} });

describe('ruleProblem', () => {
  it('regra publicada com a palavra certa não tem problema', () => {
    expect(ruleProblem(rule(), flow(), NOW)).toBeNull();
    expect(ruleProblem(rule(), flow({}, { match: 'any', keywords: [] }), NOW)).toBeNull();
  });
  it.each<[string, GaioRead | null, RegExp]>([
    ['sem regra', null, /não tem regra/],
    ['apagada', { ok: false, reason: 'not_found' }, /não existe mais/],
    ['chave recusada', { ok: false, reason: 'denied' }, /recusou a chave/],
    ['rascunho (o caso do R10)', flow({ status: 'draft' }), /desligada/],
    ['sem comentário', flow({}, { events: ['message'] }), /comentário/],
    ['outra palavra', flow({}, { keywords: ['RETRO'] }), /palavra REPOS/],
    ['limitada a outro post', flow({}, { posts: [{ type: 'feed', id: '1' }] }), /outro post/],
    ['mudança não publicada', flow({ has_unpublished_changes: true }), /não foi publicada/],
  ])('%s', (_nome, read, esperado) => {
    expect(ruleProblem(rule(), read, NOW)).toMatch(esperado);
  });
  it('depois de ir ao ar, limitar ao post é o certo', () => {
    expect(ruleProblem(rule(), flow({}, { posts: [{ type: 'feed', id: '1' }] }), NOW + 25 * H)).toBeNull();
  });
});

describe('shouldAlert', () => {
  const avisado = (at: number) => rule({ problem: 'x', alerted_at: new Date(at).toISOString() });
  it('problema novo ou diferente avisa na hora; o mesmo espera 6 h', () => {
    expect(shouldAlert(rule(), 'x', NOW)).toBe(true);
    expect(shouldAlert(avisado(NOW - H), 'y', NOW)).toBe(true);
    expect(shouldAlert(avisado(NOW - H), 'x', NOW)).toBe(false);
    expect(shouldAlert(avisado(NOW - 6 * H), 'x', NOW)).toBe(true);
  });
  it('perto da hora insiste a cada rodada; 3 dias depois para', () => {
    const air = NOW + 24 * H;
    expect(shouldAlert(avisado(air - H), 'x', air - H / 2)).toBe(true);
    expect(shouldAlert(rule(), 'x', air + 73 * H)).toBe(false);
  });
});

describe('readGaioWorkflow', () => {
  const ler = (status: number, body: unknown = {}) => {
    const f = vi.fn(async () => new Response(JSON.stringify(body), { status }));
    return { f, res: readGaioWorkflow(WF, 'chave-teste', f as unknown as typeof fetch) };
  };
  it('lê a regra com a chave só no cabeçalho', async () => {
    const wf = (flow() as { workflow: GaioWorkflow }).workflow;
    const { f, res } = ler(200, wf);
    expect(await res).toEqual({ ok: true, workflow: wf });
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.gaio.social/v1/workflows/${WF}`);
    expect(init.headers).toEqual({ Authorization: 'Bearer chave-teste' });
  });
  it.each([[404, 'not_found'], [401, 'denied'], [403, 'denied'], [429, 'unavailable'], [500, 'unavailable'], [200, 'unavailable']])('HTTP %i sem regra válida: %s', async (status, reason) => {
    expect(await ler(status).res).toEqual({ ok: false, reason });
  });
  it('rede caiu: unavailable; id que não é do Gaio nem sai do servidor', async () => {
    const f = vi.fn(async () => { throw new Error('rede'); });
    expect(await readGaioWorkflow(WF, 'k', f as unknown as typeof fetch)).toEqual({ ok: false, reason: 'unavailable' });
    f.mockClear();
    expect(await readGaioWorkflow('../me', 'k', f as unknown as typeof fetch)).toEqual({ ok: false, reason: 'not_found' });
    expect(f).not.toHaveBeenCalled();
  });
});
