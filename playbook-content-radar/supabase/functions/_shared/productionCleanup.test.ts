import { describe, expect, it } from 'vitest';
import {
  type CleanupCandidate, type CleanupDeps, handleCleanup, liveMp4Paths, type RecordingOwner, type StoredFile,
} from './productionCleanup.ts';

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
  owners?: RecordingOwner[];
  listError?: (prefix: string) => string | null;
} = {}) {
  const bucket = new Map((opts.files ?? []).map((f) => [f.path, f]));
  const removed: string[][] = [];
  const marks: Array<{ itemId: string; paths: string[]; status: string; at: string }> = [];
  const cutoffs: string[] = [];
  const asked: string[][] = [];
  const deps: CleanupDeps = {
    cronKey: opts.cronKey === undefined ? CRON_KEY : opts.cronKey,
    now: () => NOW,
    candidates: async (cutoff) => {
      cutoffs.push(cutoff);
      return opts.candidates ?? [];
    },
    listFolder: async (prefix) => {
      const problem = opts.listError?.(prefix);
      if (problem) throw new Error(problem);
      return [...bucket.values()]
      .filter((f) => f.path.startsWith(`${prefix}/`) && !f.path.slice(prefix.length + 1).includes('/'))
      .map((f): StoredFile => ({ name: f.path.slice(prefix.length + 1), mime: f.mime, size: f.size, created_at: f.created_at }));
    },
    listSubfolders: async (prefix) => [...new Set([...bucket.keys()]
      .filter((p) => p.startsWith(`${prefix}/`) && p.slice(prefix.length + 1).includes('/'))
      .map((p) => p.slice(prefix.length + 1).split('/')[0]))].sort(),
    recordingOwners: async (ids) => {
      asked.push(ids);
      return (opts.owners ?? []).filter((o) => ids.includes(o.roteiro_id));
    },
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
  return { deps, bucket, removed, marks, cutoffs, asked };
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

describe('productionCleanup: vídeo gravado pelo Victor (recordings/)', () => {
  // Roteiros com vídeo enviado. NOW = 2027-02-01T12:00Z; corte dos 30 dias = 2027-01-02T12:00Z.
  const R_PUBLICADO = '11111111-1111-4111-8111-111111111111';
  const R_REPROVADO = '22222222-2222-4222-8222-222222222222';
  const R_RECENTE = '33333333-3333-4333-8333-333333333333';
  const R_EM_REVISAO = '44444444-4444-4444-8444-444444444444';
  const R_SEM_ENTREGA = '55555555-5555-4555-8555-555555555555';
  const R_APAGADO = '66666666-6666-4666-8666-666666666666';
  const gravado = (roteiro: string, nome: string, ext = 'mp4') => `recordings/${roteiro}/${nome}.${ext}`;
  const GRAVADO_EM = '2026-12-01T10:00:00Z';
  const owner = (roteiro: string, code: string, edits: RecordingOwner['edits'], recording_path: string | null = gravado(roteiro, 'video')): RecordingOwner =>
    ({ roteiro_id: roteiro, code, recording_path, edits });
  const owners = [
    owner(R_PUBLICADO, 'R01', [{ status: 'Published', status_changed_at: '2026-12-20T12:00:00Z' }]),
    owner(R_REPROVADO, 'R02', [{ status: 'Reprovado', status_changed_at: '2026-12-10T12:00:00Z' }], gravado(R_REPROVADO, 'video', 'mov')),
    owner(R_RECENTE, 'R03', [{ status: 'Published', status_changed_at: '2027-01-20T12:00:00Z' }]), // 12 dias
    owner(R_EM_REVISAO, 'R04', [{ status: 'Aguardando Victor', status_changed_at: '2026-12-05T12:00:00Z' }]),
    owner(R_SEM_ENTREGA, 'R05', []),
  ];
  const files = [
    file(gravado(R_PUBLICADO, 'video'), 'video/mp4', 40_000_000, GRAVADO_EM),
    file(gravado(R_REPROVADO, 'video', 'mov'), 'video/quicktime', 30_000_000, GRAVADO_EM),
    file(gravado(R_RECENTE, 'video'), 'video/mp4', 1, GRAVADO_EM),
    file(gravado(R_EM_REVISAO, 'video'), 'video/mp4', 1, GRAVADO_EM),
    file(gravado(R_SEM_ENTREGA, 'video'), 'video/mp4', 1, GRAVADO_EM),
  ];
  const paths = (removed: string[][]) => removed.flat().sort();

  it('apaga o vídeo 30 dias depois de o Reels editado do roteiro ficar Published ou Reprovado (mp4 e mov)', async () => {
    const { deps, removed, bucket } = fakeDeps({ owners, files });
    const res = await call(deps, { dry_run: false });
    expect(res.status).toBe(200);
    expect(paths(removed)).toEqual([gravado(R_PUBLICADO, 'video'), gravado(R_REPROVADO, 'video', 'mov')]);
    expect([...bucket.keys()].sort()).toEqual([gravado(R_RECENTE, 'video'), gravado(R_EM_REVISAO, 'video'), gravado(R_SEM_ENTREGA, 'video')].sort());
    expect(res.body).toMatchObject({ files_count: 2, bytes: 70_000_000 });
    expect(res.body.recordings).toEqual([
      { roteiro_id: R_PUBLICADO, code: 'R01', files: [{ path: gravado(R_PUBLICADO, 'video'), size: 40_000_000, reason: 'entregue' }] },
      { roteiro_id: R_REPROVADO, code: 'R02', files: [{ path: gravado(R_REPROVADO, 'video', 'mov'), size: 30_000_000, reason: 'entregue' }] },
    ]);
  });

  it('padrão dry_run: lista o que sairia e não apaga nada', async () => {
    const { deps, removed, bucket } = fakeDeps({ owners, files });
    const res = await call(deps);
    expect(removed).toEqual([]);
    expect(bucket.size).toBe(files.length);
    expect((res.body.recordings as any[]).map((r) => r.roteiro_id)).toEqual([R_PUBLICADO, R_REPROVADO]);
    expect(res.body).toMatchObject({ dry_run: true, files_count: 2, bytes: 70_000_000 });
  });

  it('com dois Reels editado no mesmo code, o vídeo só sai quando os dois passaram dos 30 dias', async () => {
    const { deps, removed } = fakeDeps({
      owners: [owner(R_PUBLICADO, 'R01', [
        { status: 'Published', status_changed_at: '2026-12-20T12:00:00Z' },
        { status: 'Aguardando Victor', status_changed_at: '2026-12-20T12:00:00Z' },
      ])],
      files: [files[0]],
    });
    await call(deps, { dry_run: false });
    expect(removed).toEqual([]);
  });

  it('sobra de envio (arquivo que não é o vídeo do pedido) sai depois de 24 horas; a recente e a sem data ficam', async () => {
    const sobraVelha = gravado(R_EM_REVISAO, 'sobra-velha');
    const sobraNova = gravado(R_EM_REVISAO, 'sobra-nova');
    const semData = gravado(R_EM_REVISAO, 'sem-data');
    const { deps, removed, bucket } = fakeDeps({
      owners,
      files: [
        files[3],
        file(sobraVelha, 'video/mp4', 9, '2027-01-31T11:59:00Z'), // 24h01 antes de NOW
        file(sobraNova, 'video/mp4', 9, '2027-01-31T12:01:00Z'), // 23h59 antes de NOW
        file(semData, 'video/mp4', 9, null as never),
      ],
    });
    const res = await call(deps, { dry_run: false });
    expect(removed).toEqual([[sobraVelha]]);
    expect(bucket.has(gravado(R_EM_REVISAO, 'video'))).toBe(true);
    expect(res.body.recordings).toEqual([{ roteiro_id: R_EM_REVISAO, code: 'R04', files: [{ path: sobraVelha, size: 9, reason: 'sobra' }] }]);
  });

  it('pasta de roteiro que não existe mais (ou sem pedido): tudo é sobra, sai depois de 24 horas', async () => {
    const { deps, removed } = fakeDeps({
      owners: [owner(R_SEM_ENTREGA, 'R05', [], null)],
      files: [file(gravado(R_APAGADO, 'x'), 'video/mp4', 1), file(gravado(R_SEM_ENTREGA, 'y'), 'video/mp4', 1)],
    });
    const res = await call(deps, { dry_run: false });
    expect(paths(removed)).toEqual([gravado(R_APAGADO, 'x'), gravado(R_SEM_ENTREGA, 'y')].sort());
    expect((res.body.recordings as any[]).find((r) => r.roteiro_id === R_APAGADO)).toMatchObject({ code: null });
  });

  it('pasta com nome que não é id de roteiro e arquivo solto em recordings/ não são tocados nem consultados', async () => {
    const { deps, removed, asked } = fakeDeps({
      owners,
      files: [file('recordings/nao-e-uuid/a.mp4', 'video/mp4', 1), file('recordings/solto.mp4', 'video/mp4', 1), files[0]],
    });
    await call(deps, { dry_run: false });
    expect(asked).toEqual([[R_PUBLICADO]]);
    expect(removed).toEqual([[gravado(R_PUBLICADO, 'video')]]);
  });

  it('sem pasta recordings/ não consulta o banco', async () => {
    const { deps, asked } = fakeDeps({ owners });
    const res = await call(deps, { dry_run: false });
    expect(asked).toEqual([]);
    expect(res.body.recordings).toEqual([]);
  });

  it('erro do storage numa pasta → 500 com o erro dela; as outras pastas seguem', async () => {
    const { deps, removed } = fakeDeps({
      owners,
      files,
      listError: (prefix) => (prefix === `recordings/${R_PUBLICADO}` ? 'storage fora' : null),
    });
    const res = await call(deps, { dry_run: false });
    expect(res.status).toBe(500);
    expect(res.body.errors).toBe(1);
    expect((res.body.recordings as any[])[0]).toMatchObject({ roteiro_id: R_PUBLICADO, error: 'storage fora' });
    expect(removed).toEqual([[gravado(R_REPROVADO, 'video', 'mov')]]);
  });
});
