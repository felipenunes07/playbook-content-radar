// Ciclo do pedido a partir do roteiro com os handlers de verdade
// (production-room e production-inbox) contra um Postgres de verdade (PGlite)
// com todas as migrações da Sala de Produção. Sem storage: nada aqui sobe arquivo.
//   Victor pede na tela → o bot certo lê em `requests` → entrega com upsert_item
//   usando o code do roteiro → a tela mostra "Já criado" e o feed marca delivered.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleInbox, type InboxDeps, parseBotKeys } from '../functions/_shared/productionInbox.ts';
import { DETAIL_COLUMNS, handleRoom, LIST_COLUMNS, type RoomDeps } from '../functions/_shared/productionRoom.ts';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const KEY_SHOW = 'showrunner-chave-de-teste-00000001';
const KEY_CARROSSEL = 'carrossel-twitter-chave-de-teste-01';
const KEY_AVATAR = 'reels-avatar-chave-de-teste-000001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_SHOW]: 'Showrunner', [KEY_CARROSSEL]: 'Carrossel Twitter', [KEY_AVATAR]: 'Reels Avatar' }));
const unused = async (): Promise<never> => { throw new Error('não usado aqui'); };

describe('ciclo do pedido: roteiro → pedido do Victor → bot lê → bot entrega → tela mostra', { timeout: 60_000 }, () => {
  let db: PGlite;

  // Como o PostgREST: roda como service_role e o JSON sai do to_jsonb.
  async function asService<T>(sql: string, params: unknown[] = []): Promise<T> {
    return db.transaction(async (tx) => {
      await tx.exec('set local role service_role');
      const { rows } = await tx.query<{ j: T }>(sql, params);
      return rows[0]?.j as T;
    });
  }
  const rows = <T>(sql: string, params: unknown[] = []) =>
    asService<T[]>(`select coalesce(jsonb_agg(to_jsonb(x)), '[]') as j from (${sql}) x`, params);

  const inboxDeps: InboxDeps = {
    keys: KEYS,
    findItem: (code, kind) => asService(
      `select to_jsonb(i) as j from public.content_production_items i where code = $1 and content_kind = $2`, [code, kind]),
    upsertItem: (bot, item) => asService(
      `select to_jsonb(r) as j from public.inbox_upsert_item($1, $2::jsonb) r`, [bot, JSON.stringify(item)]),
    createSignedUploadUrl: unused,
    statObject: async () => null,
    uuid: () => 'x',
    feed: async () => [],
    requests: (since, targetBot, limit) => rows(
      `select * from public.v_content_request_feed
        where target_bot = $1 and created_at > $2::timestamptz
        order by created_at, request_id limit $3`, [targetBot, since, limit]),
    listApproved: async () => [],
    createSignedUrls: async () => ({}),
    markScheduled: unused,
    markPublished: unused,
  };

  const roomDeps: RoomDeps = {
    listItems: async () => [],
    facetRows: async () => [],
    reviewItemIds: async () => [],
    getItem: (id) => asService(`select to_jsonb(x) as j from (select ${DETAIL_COLUMNS} from public.content_production_items where id = $1) x`, [id]),
    getChildren: (parentId) => rows(
      `select ${LIST_COLUMNS} from public.content_production_items where parent_id = $1 and origin_bot is not null order by created_at`, [parentId]),
    getVersions: async () => [],
    getReviews: async () => [],
    signUrls: async () => ({}),
    reviewItem: unused,
    getRequests: (id) => rows(
      `select id, source_item_id, target_kind, target_bot, comment, requested_by, created_at
         from public.content_production_requests where source_item_id = $1`, [id]),
    requestDerivative: (input) => asService(
      `select to_jsonb(r) as j from public.request_content_derivative($1, $2, $3, $4) r`,
      [input.item_id, input.target_kind, input.comment, input.reviewer]),
  };

  const inbox = async (key: string, body: Record<string, unknown>) =>
    (await handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, inboxDeps)) as { status: number; body: Record<string, any> };
  const room = async (body: Record<string, unknown>) =>
    (await handleRoom({ method: 'POST', body: JSON.stringify(body) }, roomDeps)) as { status: number; body: Record<string, any> };

  let roteiroId = '';
  const since = '2026-01-01T00:00:00Z';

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
      '../migrations/20261202140000_sala_producao_fase3.sql',
      '../migrations/20261202150000_sala_producao_fase4.sql',
      '../migrations/20261203120000_sala_producao_capas.sql',
      '../migrations/20261204120000_sala_producao_pedidos.sql']) {
      await db.exec(read(f));
    }
    const criado = await inbox(KEY_SHOW, { action: 'upsert_item', item: {
      code: 'R10', content_kind: 'roteiro', title: 'R10 - Claude Code em 60s', script: 'GANCHO: ...', caption: 'Legenda',
      source_links: [{ url: 'https://example.com/fonte', label: 'Fonte' }],
    } });
    expect(criado.status).toBe(201);
    roteiroId = criado.body.item.id;
  }, 60_000);

  afterAll(async () => {
    await db.close();
  });

  it('1) roteiro sem pedido: os três tipos aparecem livres; nenhum bot tem pedido', async () => {
    const res = await room({ action: 'get', id: roteiroId });
    expect(res.body.derivatives.map((d: any) => [d.target_kind, d.target_bot, d.request, d.delivered])).toEqual([
      ['carrossel', 'Carrossel Twitter', null, null],
      ['reels_avatar', 'Reels Avatar', null, null],
      ['post_tweet', 'Carrossel Twitter', null, null],
    ]);
    expect((await inbox(KEY_CARROSSEL, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('2) Victor pede carrossel e Reels com avatar; pedir de novo devolve o mesmo; o roteiro não muda', async () => {
    const carrossel = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'carrossel', comment: 'Foco no slide 3', reviewer: 'Victor' });
    expect(carrossel.status).toBe(201);
    expect(carrossel.body.request).toMatchObject({ target_kind: 'carrossel', target_bot: 'Carrossel Twitter', comment: 'Foco no slide 3', requested_by: 'Victor' });
    const avatar = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'reels_avatar', reviewer: 'Felipe' });
    expect(avatar.status).toBe(201);
    const repetido = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'carrossel', comment: 'outro', reviewer: 'Felipe' });
    expect(repetido).toMatchObject({ status: 200, body: { created: false, request: { id: carrossel.body.request.id, comment: 'Foco no slide 3' } } });
    const naoPode = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'post_tweet', reviewer: 'Ana' });
    expect(naoPode.status).toBe(403);
    const roteiro = await room({ action: 'get', id: roteiroId });
    expect(roteiro.body.item).toMatchObject({ status: 'Aguardando Victor', version: 1 });
  });

  it('3) cada bot só vê o seu pedido, com o roteiro junto; paginação com next_since', async () => {
    const carrossel = await inbox(KEY_CARROSSEL, { action: 'requests', since });
    expect(carrossel.body.items).toHaveLength(1);
    expect(carrossel.body.items[0]).toMatchObject({
      target_kind: 'carrossel', comment: 'Foco no slide 3', requested_by: 'Victor', delivered: false,
      roteiro: { code: 'R10', title: 'R10 - Claude Code em 60s', script: 'GANCHO: ...', version: 1, source_links: [{ url: 'https://example.com/fonte', label: 'Fonte' }] },
    });
    expect(carrossel.body.next_since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+\+00:00$/);
    expect((await inbox(KEY_CARROSSEL, { action: 'requests', since: carrossel.body.next_since })).body.items).toEqual([]);
    const avatar = await inbox(KEY_AVATAR, { action: 'requests', since });
    expect(avatar.body.items.map((r: any) => r.target_kind)).toEqual(['reels_avatar']);
    expect((await inbox(KEY_SHOW, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('4) o Carrossel Twitter entrega com o code do roteiro: liga ao roteiro, delivered vira true e a tela mostra "Já criado"', async () => {
    const entrega = await inbox(KEY_CARROSSEL, { action: 'upsert_item', item: { code: 'R10', content_kind: 'carrossel', title: 'R10 - carrossel' } });
    expect(entrega.status).toBe(201);
    expect(entrega.body.item.parent_id).toBe(roteiroId);
    const feed = await inbox(KEY_CARROSSEL, { action: 'requests', since });
    expect(feed.body.items[0].delivered).toBe(true);
    const tela = await room({ action: 'get', id: roteiroId });
    const byKind = Object.fromEntries(tela.body.derivatives.map((d: any) => [d.target_kind, d]));
    expect(byKind.carrossel.delivered).toMatchObject({ id: entrega.body.item.id, code: 'R10', content_kind: 'carrossel', status: 'Aguardando Victor' });
    expect(byKind.reels_avatar).toMatchObject({ delivered: null, request: { target_bot: 'Reels Avatar', requested_by: 'Felipe' } });
    expect(byKind.post_tweet).toMatchObject({ delivered: null, request: null });
  });

  it('5) pedir a partir de algo que não é roteiro é recusado (400)', async () => {
    const carrossel = await inbox(KEY_CARROSSEL, { action: 'upsert_item', item: { code: 'R10', content_kind: 'carrossel', title: 'R10 - carrossel' } });
    const res = await room({ action: 'request_derivative', item_id: carrossel.body.item.id, target_kind: 'post_tweet', reviewer: 'Victor' });
    expect(res).toMatchObject({ status: 400, body: { code: 'invalid' } });
    expect(res.body.error).toMatch(/roteiro/);
  });
});
