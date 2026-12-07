// Ciclo completo da Sala de Produção com os handlers de verdade
// (production-inbox e production-cleanup) contra um Postgres de verdade
// (PGlite) com as migrações das Fases 1, 2 e 4. Só o storage é falso (mapa em
// memória). A decisão do Victor (Fase 3, outra branch) é simulada como a tela
// vai gravar: uma linha em content_reviews + o status do item.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CleanupDeps, handleCleanup } from '../functions/_shared/productionCleanup.ts';
import { handleInbox, type InboxDeps, parseBotKeys } from '../functions/_shared/productionInbox.ts';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const KEY_REELS = 'reels-editor-chave-de-teste-0001';
const KEY_SOCIAL = 'social-media-chave-de-teste-0001';
const CRON_KEY = 'cron-key-de-teste-com-mais-de-24';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_REELS]: 'Reels Editor', [KEY_SOCIAL]: 'Social Media' }));
const DAY = 24 * 60 * 60 * 1000;

type Stored = { size: number; mime: string; created_at: string };

describe('ciclo completo: criado → ajustar → feed → nova versão → aprovado → agendado → publicado → limpeza', { timeout: 60_000 }, () => {
  let db: PGlite;
  const bucket = new Map<string, Stored>();
  let uuidN = 0;

  // Como o PostgREST: a função roda como service_role e o JSON sai do to_jsonb
  // (timestamps no formato ISO com microssegundos).
  async function asService<T>(sql: string, params: unknown[] = []): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.exec('set local role service_role');
      const { rows } = await tx.query<{ j: T }>(sql, params);
      return rows[0]?.j as T;
    });
  }
  const rpcRow = <T>(fn: string, args: string, params: unknown[]) =>
    asService<T>(`select to_jsonb(r) as j from public.${fn}(${args}) r`, params);

  const inboxDeps: InboxDeps = {
    keys: KEYS,
    findItem: (code, kind) => asService(
      `select to_jsonb(i) as j from public.content_production_items i where code = $1 and content_kind = $2`, [code, kind]),
    upsertItem: (bot, item) => rpcRow('inbox_upsert_item', '$1, $2::jsonb', [bot, JSON.stringify(item)]),
    createSignedUploadUrl: async (path) => ({ signedUrl: `https://local/upload/${path}`, token: 't' }),
    statObject: async (path) => bucket.get(path) ?? null,
    uuid: () => `00000000-0000-4000-8000-${String(++uuidN).padStart(12, '0')}`,
    feed: (since, originBot, limit) => asService(
      `select coalesce(jsonb_agg(to_jsonb(f) order by f.created_at, f.review_id), '[]') as j from (
         select * from public.v_content_review_feed
          where created_at > $1::timestamptz and ($2::text is null or origin_bot = $2)
          order by created_at, review_id limit $3) f`,
      [since, originBot, limit]),
    requests: async () => [],
    listApproved: (limit) => asService(
      `select coalesce(jsonb_agg(to_jsonb(i) order by i.publish_date nulls last, i.created_at), '[]') as j from (
         select id, code, content_kind, origin_bot, title, platform, caption, publish_date, version, attachments, created_at
           from public.content_production_items where status = 'Aprovado' and code is not null
          order by publish_date nulls last, created_at limit $1) i`,
      [limit]),
    createSignedUrls: async (paths) => Object.fromEntries(paths.filter((p) => bucket.has(p)).map((p) => [p, `https://local/sign/${p}`])),
    markScheduled: (bot, key, at) => rpcRow('inbox_mark_scheduled', '$1, $2, $3, $4::timestamptz', [bot, key.code, key.content_kind, at]),
    markPublished: (bot, key, url) => rpcRow('inbox_mark_published', '$1, $2, $3, $4', [bot, key.code, key.content_kind, url]),
  };

  const cleanupDeps: CleanupDeps = {
    cronKey: CRON_KEY,
    now: () => new Date(),
    candidates: (cutoff, limit) => asService(
      `select coalesce(jsonb_agg(to_jsonb(c)), '[]') as j from public.production_cleanup_candidates($1::timestamptz, $2) c`, [cutoff, limit]),
    listFolder: async (prefix) => [...bucket.entries()]
      .filter(([p]) => p.startsWith(`${prefix}/`) && !p.slice(prefix.length + 1).includes('/'))
      .map(([p, f]) => ({ name: p.slice(prefix.length + 1), mime: f.mime, size: f.size, created_at: f.created_at })),
    // Este ciclo não tem vídeo gravado pelo Victor (recordings/).
    listSubfolders: async () => [],
    recordingOwners: async () => [],
    removeObjects: async (paths) => { for (const p of paths) bucket.delete(p); },
    markDeleted: (itemId, paths, status, at) => asService(
      `select public.production_mark_media_deleted($1, $2::text[], $3, $4::timestamptz) as j`, [itemId, paths, status, at]),
  };

  const inbox = async (key: string, body: Record<string, unknown>) => {
    const res = await handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, inboxDeps);
    return res as { status: number; body: Record<string, any> };
  };
  const cleanup = async (body: Record<string, unknown> = {}) =>
    (await handleCleanup({ method: 'POST', cronKey: CRON_KEY, body: JSON.stringify(body) }, cleanupDeps)) as { status: number; body: Record<string, any> };

  // Sobe um arquivo como o bot faria (request_upload + PUT) e devolve o path.
  const upload = async (key: string, item: { code: string; content_kind: string }, mime: string, size: number) => {
    const ext = mime === 'video/mp4' ? 'mp4' : 'jpg';
    const res = await inbox(key, { action: 'request_upload', ...item, file_name: `f.${ext}`, mime, size });
    expect(res.status).toBe(200);
    bucket.set(res.body.path, { size, mime, created_at: new Date().toISOString() });
    return res.body.path as string;
  };

  // Victor decide (o que a tela da Fase 3 grava).
  const victor = async (code: string, kind: string, decision: 'approve' | 'adjust' | 'reject', comment: string | null) => {
    await db.query(
      `insert into public.content_reviews (item_id, version, decision, comment, reviewer)
       select id, version, $3, $4, 'Victor' from public.content_production_items where code = $1 and content_kind = $2`,
      [code, kind, decision, comment]);
    const status = { approve: 'Aprovado', adjust: 'Ajustar', reject: 'Reprovado' }[decision];
    await db.query(`update public.content_production_items set status = $3 where code = $1 and content_kind = $2`, [code, kind, status]);
  };

  const R03 = { code: 'R03', content_kind: 'reels_editado' };
  let since = '2026-01-01T00:00:00Z';

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      grant usage on schema public to anon, authenticated, service_role;
    `);
    for (const f of ['./sql/00_storage_stub.sql', './sql/00_schema_atual.sql',
      '../migrations/20261202120000_sala_producao_fase1.sql',
      '../migrations/20261202130000_sala_producao_fase2.sql',
      '../migrations/20261202150000_sala_producao_fase4.sql']) {
      await db.exec(read(f));
    }
  }, 60_000);

  afterAll(async () => {
    await db.close();
  });

  it('1) o Reels Editor cria o Reel e anexa o mp4 (versão 1)', async () => {
    const criado = await inbox(KEY_REELS, { action: 'upsert_item', item: { ...R03, title: 'R03 - Cursor 3', caption: 'Legenda v1', publish_date: '2026-12-10' } });
    expect(criado.status).toBe(201);
    const mp4 = await upload(KEY_REELS, R03, 'video/mp4', 20_000_000);
    const anexo = await inbox(KEY_REELS, { action: 'attach_file', ...R03, path: mp4, order: 0, kind: 'video' });
    expect(anexo.body.item).toMatchObject({ version: 1, status: 'Aguardando Victor', result: 'updated' });
  });

  it('2) o Victor pede ajuste e o feed do bot mostra a decisão com o comentário', async () => {
    await victor('R03', 'reels_editado', 'adjust', 'Gancho mais curto');
    const feed = await inbox(KEY_REELS, { action: 'feed', since });
    expect(feed.status).toBe(200);
    expect(feed.body.items).toHaveLength(1);
    expect(feed.body.items[0]).toMatchObject({ code: 'R03', decision: 'adjust', comment: 'Gancho mais curto', version: 1, status: 'Ajustar', origin_bot: 'Reels Editor' });
    expect(feed.body.next_since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+\+00:00$/);
    since = feed.body.next_since;
    // Repetir com o next_since não devolve a mesma decisão.
    expect((await inbox(KEY_REELS, { action: 'feed', since })).body.items).toEqual([]);
  });

  it('3) o bot manda a versão nova; agendar antes da aprovação é recusado (409)', async () => {
    const mp4 = await upload(KEY_REELS, R03, 'video/mp4', 22_000_000);
    const capa = await upload(KEY_REELS, R03, 'image/jpeg', 300_000);
    const nova = await inbox(KEY_REELS, {
      action: 'attach_file', ...R03, replace: true,
      files: [{ path: mp4, order: 0, kind: 'video' }, { path: capa, order: 1, kind: 'image' }],
    });
    expect(nova.body.item).toMatchObject({ version: 2, status: 'Aguardando Victor', result: 'new_version' });
    await inbox(KEY_REELS, { action: 'upsert_item', item: { ...R03, title: 'R03 - Cursor 3', caption: 'Legenda v2' } });
    const cedo = await inbox(KEY_SOCIAL, { action: 'mark_scheduled', ...R03, scheduled_at: '2026-12-10T12:00:00-03:00' });
    expect(cedo.status).toBe(409);
    expect(cedo.body.error).toMatch(/está Aguardando Victor/);
  });

  it('4) o Victor aprova; o feed do bot e o feed geral mostram', async () => {
    await victor('R03', 'reels_editado', 'approve', null);
    const dele = await inbox(KEY_REELS, { action: 'feed', since });
    expect(dele.body.items).toHaveLength(1);
    expect(dele.body.items[0]).toMatchObject({ decision: 'approve', version: 2, status: 'Aprovado' });
    // O Social Media não criou nada: o padrão dele é vazio; com all:true vê tudo.
    expect((await inbox(KEY_SOCIAL, { action: 'feed', since: '2026-01-01T00:00:00Z' })).body.items).toEqual([]);
    const tudo = await inbox(KEY_SOCIAL, { action: 'feed', since: '2026-01-01T00:00:00Z', all: true });
    expect(tudo.body.items.map((r: any) => r.decision)).toEqual(['adjust', 'approve']);
  });

  it('5) list_approved entrega legenda, data e links assinados da versão aprovada', async () => {
    const res = await inbox(KEY_SOCIAL, { action: 'list_approved' });
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(1);
    const [item] = res.body.items;
    expect(item).toMatchObject({ code: 'R03', content_kind: 'reels_editado', caption: 'Legenda v2', publish_date: '2026-12-10', version: 2 });
    expect(item.media.map((m: any) => m.kind)).toEqual(['video', 'image']);
    expect(item.media[0].url).toBe(`https://local/sign/${item.media[0].path}`);
  });

  it('6) o Social Media agenda, reagenda e publica; o dono não consegue mais mexer', async () => {
    const ag = await inbox(KEY_SOCIAL, { action: 'mark_scheduled', ...R03, scheduled_at: '2026-12-10T12:00:00-03:00' });
    expect(ag.status).toBe(200);
    expect(ag.body.item).toMatchObject({ status: 'Agendado', version: 2 });
    expect(Date.parse(ag.body.item.scheduled_at)).toBe(Date.parse('2026-12-10T15:00:00Z'));
    expect((await inbox(KEY_SOCIAL, { action: 'mark_scheduled', ...R03, scheduled_at: '2026-12-11T12:00:00-03:00' })).status).toBe(200);
    expect((await inbox(KEY_SOCIAL, { action: 'list_approved' })).body.items).toEqual([]);
    const mexe = await inbox(KEY_REELS, { action: 'upsert_item', item: { ...R03, title: 'R03 - Cursor 3', caption: 'outra' } });
    expect(mexe.status).toBe(409);

    const pub = await inbox(KEY_SOCIAL, { action: 'mark_published', ...R03, published_url: 'https://www.instagram.com/reel/ABC/' });
    expect(pub.body.item).toMatchObject({ status: 'Published', published_url: 'https://www.instagram.com/reel/ABC/' });
    const { rows } = await db.query<{ status_changed_by: string }>(`select status_changed_by from public.content_production_items where code = 'R03'`);
    expect(rows[0].status_changed_by).toBe('Social Media');
    expect((await inbox(KEY_SOCIAL, { action: 'mark_published', ...R03, published_url: 'https://www.instagram.com/reel/ABC/' })).status).toBe(200);
  });

  it('7) limpeza: dry run lista só o mp4 antigo; a rodada real apaga só ele e marca o anexo', async () => {
    // Um Reel publicado agora (recente) e um aprovado: os dois não podem ser tocados.
    const R04 = { code: 'R04', content_kind: 'reels_editado' };
    await inbox(KEY_REELS, { action: 'upsert_item', item: { ...R04, title: 'R04' } });
    const mp4R04 = await upload(KEY_REELS, R04, 'video/mp4', 1_000);
    await inbox(KEY_REELS, { action: 'attach_file', ...R04, path: mp4R04, order: 0, kind: 'video' });
    await victor('R04', 'reels_editado', 'approve', null);
    await inbox(KEY_SOCIAL, { action: 'mark_published', ...R04, published_url: 'https://www.instagram.com/reel/R04/' });
    const R05 = { code: 'R05', content_kind: 'reels_editado' };
    await inbox(KEY_REELS, { action: 'upsert_item', item: { ...R05, title: 'R05' } });
    const mp4R05 = await upload(KEY_REELS, R05, 'video/mp4', 1_000);
    await inbox(KEY_REELS, { action: 'attach_file', ...R05, path: mp4R05, order: 0, kind: 'video' });
    await victor('R05', 'reels_editado', 'approve', null);

    // Recém-publicado: nada a limpar.
    expect((await cleanup()).body).toMatchObject({ ok: true, dry_run: true, items: [], files_count: 0 });

    // O R03 foi publicado há 31 dias (e os arquivos dele são de antes disso).
    await db.query(`update public.content_production_items set status_changed_at = now() - interval '31 days' where code = 'R03'`);
    const r03Id = await idOf('R03');
    const r03Files = [...bucket.keys()].filter((p) => p.includes(r03Id));
    for (const p of r03Files) bucket.set(p, { ...bucket.get(p)!, created_at: new Date(Date.now() - 40 * DAY).toISOString() });

    const seco = await cleanup();
    expect(seco.status).toBe(200);
    expect(seco.body.dry_run).toBe(true);
    expect(seco.body.items).toHaveLength(1);
    const listados = seco.body.items[0].files.map((f: any) => f.path);
    // As duas versões do mp4 (a v1 ficou no bucket depois da troca), nada de imagem.
    expect(listados).toHaveLength(2);
    expect(listados.every((p: string) => p.endsWith('.mp4'))).toBe(true);
    expect(seco.body.bytes).toBe(42_000_000);
    expect(bucket.size).toBe(5); // dry run não apaga

    const real = await cleanup({ dry_run: false });
    expect(real.status).toBe(200);
    expect(real.body.items[0].attachments_marked).toBe(1);
    for (const p of listados) expect(bucket.has(p)).toBe(false);
    expect(bucket.has(mp4R04)).toBe(true);
    expect(bucket.has(mp4R05)).toBe(true);
    expect([...bucket.keys()].filter((p) => p.endsWith('.jpg'))).toHaveLength(1);

    const { rows } = await db.query<{ status: string; published_url: string; attachments: any[] }>(
      `select status, published_url, attachments from public.content_production_items where code = 'R03'`);
    expect(rows[0]).toMatchObject({ status: 'Published', published_url: 'https://www.instagram.com/reel/ABC/' });
    expect(rows[0].attachments).toHaveLength(2);
    expect(rows[0].attachments[0]).toMatchObject({ kind: 'video', deleted_at: expect.any(String) });
    expect(rows[0].attachments[1].deleted_at).toBeUndefined();

    // Rodar de novo não acha mais nada.
    expect((await cleanup({ dry_run: false })).body).toMatchObject({ items: [], files_count: 0 });
  });

  async function idOf(code: string) {
    const { rows } = await db.query<{ id: string }>(`select id from public.content_production_items where code = $1`, [code]);
    return rows[0].id;
  }
});
