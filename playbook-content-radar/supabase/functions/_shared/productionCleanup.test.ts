import { describe, expect, it } from 'vitest';
import { type CleanupCandidate, type CleanupDeps, handleCleanup, liveMp4Paths, type StoredFile } from './productionCleanup.ts';

const CRON_KEY = 'cron-key-de-teste-com-mais-de-24';
const ITEM = '3ea01014-39a4-4def-997f-77b76b069fcd';
const NOW = new Date('2027-02-01T12:00:00Z');
const PUBLICADO_EM = '2026-12-15T12:00:00Z'; // 48 dias antes de NOW

const v1mp4 = `items/${ITEM}/v1/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.mp4`;
const v2mp4 = `items/${ITEM}/v2/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.mp4`;
const v2capa = `items/${ITEM}/v2/cccccccc-cccc-4ccc-8ccc-cccccccccccc.jpg`;

const candidate = (over: Partial<CleanupCandidate> = {}): CleanupCandidate => ({
  id: ITEM, code: 'R03', content_kind: 'reels_editado', status: 'Published', version: 2, status_changed_at: PUBLICADO_EM,
  attachments: [
    { kind: 'video', provider: 'storage', path: v2mp4, mime: 'video/mp4', order: 0 },
    { kind: 'image', provider: 'storage', path: v2capa, mime: 'image/jpeg', order: 1 },
  ],
  ...over,
});

const file = (path: string, mime: string, size: number, created_at = '2026-12-01T10:00:00Z') => ({ path, mime, size, created_at });

function fakeDeps(opts: {
  candidates?: CleanupCandidate[];
  files?: Array<{ path: string; mime: string | null; size: number; created_at: string | null }>;
  cronKey?: string | null;
  removeError?: string;
} = {}) {
  const bucket = new Map((opts.files ?? []).map((f) => [f.path, f]));
  const removed: string[][] = [];
  const marks: Array<{ itemId: string; paths: string[]; status: string; at: string }> = [];
  const cutoffs: string[] = [];
  const deps: CleanupDeps = {
    cronKey: opts.cronKey === undefined ? CRON_KEY : opts.cronKey,
    now: () => NOW,
    candidates: async (cutoff) => {
      cutoffs.push(cutoff);
      return opts.candidates ?? [];
    },
    listFolder: async (prefix) => [...bucket.values()]
      .filter((f) => f.path.startsWith(`${prefix}/`) && !f.path.slice(prefix.length + 1).includes('/'))
      .map((f): StoredFile => ({ name: f.path.slice(prefix.length + 1), mime: f.mime, size: f.size, created_at: f.created_at })),
    removeObjects: async (paths) => {
      if (opts.removeError) throw new Error(opts.removeError);
      removed.push(paths);
      for (const p of paths) bucket.delete(p);
    },
    markDeleted: async (itemId, paths, status, at) => {
      marks.push({ itemId, paths, status, at });
      return paths.length;
    },
  };
  return { deps, bucket, removed, marks, cutoffs };
}

const call = (deps: CleanupDeps, body: unknown = '', cronKey: string | null = CRON_KEY, method = 'POST') =>
  handleCleanup({ method, cronKey, body: typeof body === 'string' ? body : JSON.stringify(body) }, deps);

describe('productionCleanup: autenticação', () => {
  it('sem chave, chave errada ou só o começo certo → 401, sem tocar no banco', async () => {
    for (const bad of [null, '', 'errada', CRON_KEY.slice(0, -1), `${CRON_KEY}x`]) {
      const { deps, cutoffs } = fakeDeps();
      const res = await call(deps, '', bad);
      expect(res.status).toBe(401);
      expect(cutoffs).toHaveLength(0);
    }
  });

  it('segredo ausente ou curto → 500 (nunca aceita chave vazia)', async () => {
    for (const cronKey of [null, '', 'curta']) {
      const { deps } = fakeDeps({ cronKey });
      expect((await call(deps, '', cronKey)).status).toBe(500);
    }
  });

  it('só POST; corpo inválido → 400', async () => {
    const { deps } = fakeDeps();
    expect((await call(deps, '', CRON_KEY, 'GET')).status).toBe(405);
    expect((await call(deps, '{lixo')).status).toBe(400);
    expect((await call(deps, { dry_run: 'nao' })).status).toBe(400);
    expect((await call(deps, { limit: 0 })).status).toBe(400);
  });
});

describe('productionCleanup: regra', () => {
  const files = [
    file(v1mp4, 'video/mp4', 20_000_000, '2026-11-20T10:00:00Z'), // versão antiga, fora da lista de anexos
    file(v2mp4, 'video/mp4', 25_000_000),
    file(v2capa, 'image/jpeg', 300_000),
  ];

  it('corte = agora − 30 dias', async () => {
    const { deps, cutoffs } = fakeDeps();
    const res = await call(deps);
    expect(cutoffs).toEqual(['2027-01-02T12:00:00.000Z']);
    expect(res.body.cutoff).toBe('2027-01-02T12:00:00.000Z');
  });

  it('padrão é dry_run: lista os mp4 (todas as versões) e não apaga nem marca', async () => {
    const { deps, removed, marks, bucket } = fakeDeps({ candidates: [candidate()], files });
    const res = await call(deps);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, dry_run: true, files_count: 2, bytes: 45_000_000 });
    const [item] = res.body.items as Array<Record<string, any>>;
    expect(item.files.map((f: any) => f.path)).toEqual([v1mp4, v2mp4]);
    expect(item.attachments_to_mark).toEqual([v2mp4]);
    expect(removed).toEqual([]);
    expect(marks).toEqual([]);
    expect(bucket.size).toBe(3);
  });

  it('dry_run:false apaga só os mp4 e marca deleted_at no anexo; imagem fica', async () => {
    const { deps, removed, marks, bucket } = fakeDeps({ candidates: [candidate()], files });
    const res = await call(deps, { dry_run: false });
    expect(res.status).toBe(200);
    expect(removed).toEqual([[v1mp4, v2mp4]]);
    expect([...bucket.keys()]).toEqual([v2capa]);
    expect(marks).toEqual([{ itemId: ITEM, paths: [v2mp4], status: 'Published', at: NOW.toISOString() }]);
    expect((res.body.items as any[])[0].attachments_marked).toBe(1);
  });

  it('mp4 enviado depois de o item entrar em Published/Reprovado fica (bot refazendo o item)', async () => {
    const novo = `items/${ITEM}/v2/dddddddd-dddd-4ddd-8ddd-dddddddddddd.mp4`;
    const { deps, removed } = fakeDeps({
      candidates: [candidate({ status: 'Reprovado' })],
      files: [...files, file(novo, 'video/mp4', 1, '2027-01-30T10:00:00Z'), file(`items/${ITEM}/v2/sem-data.mp4`, 'video/mp4', 1, null as never)],
    });
    await call(deps, { dry_run: false });
    expect(removed[0]).not.toContain(novo);
    expect(removed[0]).not.toContain(`items/${ITEM}/v2/sem-data.mp4`);
  });

  it('objeto com nome .mp4 mas mime de imagem não é apagado; mime vazio também não', async () => {
    const { deps, removed } = fakeDeps({
      candidates: [candidate({ attachments: [] })],
      files: [file(`items/${ITEM}/v1/x.mp4`, 'image/png', 1), file(`items/${ITEM}/v1/y.mp4`, null as never, 1)],
    });
    const res = await call(deps, { dry_run: false });
    expect(removed).toEqual([]);
    expect(res.body.files_count).toBe(0);
  });

  it('anexo mp4 cujo arquivo já sumiu do bucket é marcado (rodada anterior caiu antes de marcar)', async () => {
    const { deps, removed, marks } = fakeDeps({ candidates: [candidate()], files: [file(v2capa, 'image/jpeg', 1)] });
    await call(deps, { dry_run: false });
    expect(removed).toEqual([]);
    expect(marks[0].paths).toEqual([v2mp4]);
  });

  it('erro do storage num item → 500 com o erro, sem marcar', async () => {
    const { deps, marks } = fakeDeps({ candidates: [candidate()], files, removeError: 'storage fora' });
    const res = await call(deps, { dry_run: false });
    expect(res.status).toBe(500);
    expect(res.body.errors).toBe(1);
    expect((res.body.items as any[])[0].error).toMatch(/storage fora/);
    expect(marks).toEqual([]);
  });

  it('liveMp4Paths ignora imagem, link, outro provider e anexo já apagado', () => {
    expect(liveMp4Paths([
      { provider: 'storage', mime: 'video/mp4', path: 'a.mp4' },
      { provider: 'storage', mime: 'video/mp4', path: 'b.mp4', deleted_at: '2027-01-01' },
      { provider: 'storage', mime: 'image/jpeg', path: 'c.jpg' },
      { provider: 'youtube', mime: 'video/mp4', url: 'https://youtu.be/x' },
      null,
    ])).toEqual(['a.mp4']);
  });
});
