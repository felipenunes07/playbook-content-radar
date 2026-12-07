// Ciclo do pedido a partir de uma ideia com os handlers de verdade
// (production-room e production-inbox) contra um Postgres de verdade (PGlite).
//   Victor curte uma pauta e pede ao bot no quadro Lead Magnet → o bot Lead
//   Magnet é avisado pela rotina de webhook (falsa aqui) → lê em `requests` com
//   a ideia junto → entrega um roteiro com o code do pedido → o quadro mostra
//   a entrega esperando revisão.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleInbox, type InboxDeps, parseBotKeys } from '../functions/_shared/productionInbox.ts';
import { handleRoom, type RoomDeps } from '../functions/_shared/productionRoom.ts';
import { IDEA_FEED_COLUMNS } from '../functions/_shared/ideaRequests.ts';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const KEY_LEAD = 'lead-magnet-chave-de-teste-0000001';
const KEY_SHOW = 'showrunner-chave-de-teste-00000001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_LEAD]: 'Lead Magnet', [KEY_SHOW]: 'Showrunner' }));
const unused = async (): Promise<never> => { throw new Error('não usado aqui'); };
const WEBHOOKS = {
  'Lead Magnet': { url: 'https://bots.example/rotinas/lead-magnet', secret: 'rotina-lead-magnet-segredo-de-teste' },
};

describe('ciclo do pedido da ideia: pauta curtida → pedido ao bot → bot lê → bot entrega → quadro mostra', { timeout: 60_000 }, () => {
  let db: PGlite;
  const avisos: Array<{ url: string; body: Record<string, unknown> }> = [];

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
    // Sem a migração de pedidos de roteiro aqui: os roteiros não têm pedido.
    requests: async () => [],
    ideaRequests: (since, targetBot, limit) => rows(
      `select ${IDEA_FEED_COLUMNS} from public.v_idea_request_feed
        where target_bot = $1 and created_at > $2::timestamptz
        order by created_at, request_id limit $3`, [targetBot, since, limit]),
    listApproved: async () => [],
    createSignedUrls: async () => ({}),
    markScheduled: unused,
    markPublished: unused,
    setProgress: unused,
  };

  const roomDeps: RoomDeps = {
    listItems: async () => [],
    facetRows: async () => [],
    reviewItemIds: async () => [],
    getItem: async () => null,
    getChildren: async () => [],
    getVersions: async () => [],
    getReviews: async () => [],
    getProgress: async () => [],
    news: async () => [],
    signUrls: async () => ({}),
    reviewItem: unused,
    getRequests: async () => [],
    requestDerivative: unused,
    getRequest: async () => null,
    webhooks: WEBHOOKS,
    postWebhook: async (url, init) => {
      avisos.push({ url, body: JSON.parse(init.body) });
      return { status: 200 };
    },
    warn: () => {},
    ideaRequests: {
      request: (input) => asService(
        `select to_jsonb(r) as j from public.request_idea_content($1, $2, $3, $4) r`,
        [input.idea_id, input.target_kind, input.comment, input.reviewer]),
      list: (limit) => rows(
        `select ${IDEA_FEED_COLUMNS} from public.v_idea_request_feed order by created_at desc, request_id limit $1`, [limit]),
    },
  };

  const inbox = async (key: string, body: Record<string, unknown>) =>
    (await handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, inboxDeps)) as { status: number; body: Record<string, any> };
  const room = async (body: Record<string, unknown>) =>
    (await handleRoom({ method: 'POST', body: JSON.stringify(body) }, roomDeps)) as { status: number; body: Record<string, any> };

  const since = '2026-01-01T00:00:00Z';

  beforeAll(async () => {
    db = new PGlite();
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      grant usage on schema public to anon, authenticated, service_role;
    `);
    for (const f of ['./sql/00_storage_stub.sql', './sql/00_schema_atual.sql', './sql/00_ideas_atual.sql',
      '../migrations/20261202120000_sala_producao_fase1.sql',
      '../migrations/20261202130000_sala_producao_fase2.sql',
      '../migrations/20261202140000_sala_producao_fase3.sql',
      '../migrations/20261202150000_sala_producao_fase4.sql',
      '../migrations/20261203120000_sala_producao_capas.sql',
      '../migrations/20261206180000_pedidos_de_ideia.sql']) {
      await db.exec(read(f));
    }
    await db.exec(`
      insert into public.ideas (id, title, linkedin_url, summary, playbook_angle, category, source_author, image_url, status)
      values ('idea-1', 'BYE BYE SDR agencies', 'https://www.linkedin.com/posts/zane-1', 'Comente SDR que eu mando os 12 workflows',
              'Nossa versão com Claude', 'Vendas', 'Zane Czepek', 'https://example.com/capa.png', 'aprovado');
    `);
  }, 60_000);

  afterAll(async () => {
    await db.close();
  });

  it('1) sem pedido: o quadro não mostra nada e o bot não tem o que fazer', async () => {
    expect(await room({ action: 'idea_requests' })).toEqual({ status: 200, body: { ok: true, items: [], limit: 500 } });
    expect((await inbox(KEY_LEAD, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('2) Victor pede: o bot Lead Magnet é avisado; pedir de novo devolve o mesmo; quem não revisa é recusado', async () => {
    const pedido = await room({ action: 'request_idea', idea_id: 'idea-1', target_kind: 'lead_magnet', comment: 'Foco em SDR B2B', reviewer: 'Victor' });
    expect(pedido.status).toBe(201);
    expect(pedido.body).toMatchObject({
      ok: true, created: true, notified: true,
      request: { idea_id: 'idea-1', target_kind: 'lead_magnet', target_bot: 'Lead Magnet', comment: 'Foco em SDR B2B', requested_by: 'Victor', delivered: null },
    });
    const code = pedido.body.request.code;
    expect(code).toMatch(/^LM-[0-9A-F]{8}$/);
    expect(avisos).toEqual([{ url: WEBHOOKS['Lead Magnet'].url, body: {
      type: 'pedido_da_ideia', timestamp: expect.any(String), event: 'pedido_da_ideia',
      request_id: pedido.body.request.id, code, target_kind: 'lead_magnet', title: 'BYE BYE SDR agencies',
      linkedin_url: 'https://www.linkedin.com/posts/zane-1', comment: 'Foco em SDR B2B', requested_by: 'Victor',
    } }]);

    const repetido = await room({ action: 'request_idea', idea_id: 'idea-1', target_kind: 'lead_magnet', comment: 'outro', reviewer: 'Felipe' });
    expect(repetido).toMatchObject({ status: 200, body: { created: false, notified: false, request: { id: pedido.body.request.id, code, comment: 'Foco em SDR B2B' } } });
    expect(avisos).toHaveLength(1);

    expect((await room({ action: 'request_idea', idea_id: 'idea-1', target_kind: 'lead_magnet', reviewer: 'Junior' })).status).toBe(403);
    expect(await room({ action: 'request_idea', idea_id: 'idea-1', target_kind: 'carrossel', reviewer: 'Victor' })).toMatchObject({ status: 400 });
    expect(await room({ action: 'request_idea', idea_id: 'nao-existe', target_kind: 'lead_magnet', reviewer: 'Victor' }))
      .toMatchObject({ status: 404, body: { code: 'not_found' } });
    expect(await room({ action: 'request_idea', idea_id: 'idea-1', target_kind: 'lead_magnet', reviewer: 'Victor', extra: 1 }))
      .toMatchObject({ status: 400 });
  });

  it('3) o bot Lead Magnet lê o pedido com a ideia e com o code para entregar; outro bot não vê', async () => {
    const feed = await inbox(KEY_LEAD, { action: 'requests', since });
    expect(feed.status).toBe(200);
    expect(feed.body.items).toHaveLength(1);
    expect(feed.body.items[0]).toEqual({
      request_id: avisos[0].body.request_id,
      created_at: expect.any(String),
      target_kind: 'lead_magnet',
      comment: 'Foco em SDR B2B',
      requested_by: 'Victor',
      delivered: false,
      deliver_as: { code: avisos[0].body.code, content_kind: 'roteiro' },
      ideia: {
        id: 'idea-1', title: 'BYE BYE SDR agencies', linkedin_url: 'https://www.linkedin.com/posts/zane-1',
        summary: 'Comente SDR que eu mando os 12 workflows', playbook_angle: 'Nossa versão com Claude', category: 'Vendas',
        source_author: 'Zane Czepek', author_headline: null, image_url: 'https://example.com/capa.png',
      },
    });
    expect((await inbox(KEY_LEAD, { action: 'requests', since: feed.body.next_since })).body.items).toEqual([]);
    expect((await inbox(KEY_SHOW, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('4) o bot entrega um roteiro com o code do pedido: o feed marca entregue e o quadro mostra a entrega esperando o Victor', async () => {
    const code = avisos[0].body.code as string;
    const entrega = await inbox(KEY_LEAD, { action: 'upsert_item', item: {
      code, content_kind: 'roteiro', title: 'Lead magnet: 12 workflows de SDR', caption: 'Comente SDR', script: 'Material do guia',
    } });
    expect(entrega.status).toBe(201);
    expect((await inbox(KEY_LEAD, { action: 'requests', since })).body.items[0].delivered).toBe(true);
    const quadro = await room({ action: 'idea_requests' });
    expect(quadro.body.items).toEqual([{
      id: avisos[0].body.request_id, idea_id: 'idea-1', target_kind: 'lead_magnet', target_bot: 'Lead Magnet', code,
      comment: 'Foco em SDR B2B', requested_by: 'Victor', created_at: expect.any(String),
      delivered: { id: entrega.body.item.id, status: 'Aguardando Victor', title: 'Lead magnet: 12 workflows de SDR' },
    }]);
  });
});
