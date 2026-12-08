// Ciclo da referência de conteúdo com os handlers de verdade (production-room e
// production-inbox) contra um Postgres de verdade (PGlite).
//   Victor cola um post do LinkedIn em Referências → o Showrunner é avisado pela
//   rotina de webhook (falsa aqui) → lê em `requests` com o texto e o link → entrega
//   um roteiro com o code RF- → a página mostra o roteiro esperando revisão.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handleInbox, type InboxDeps, parseBotKeys } from '../functions/_shared/productionInbox.ts';
import { handleRoom, type RoomDeps } from '../functions/_shared/productionRoom.ts';
import { REFERENCE_FEED_COLUMNS } from '../functions/_shared/contentReferences.ts';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const KEY_LEAD = 'lead-magnet-chave-de-teste-0000001';
const KEY_SHOW = 'showrunner-chave-de-teste-00000001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_LEAD]: 'Lead Magnet', [KEY_SHOW]: 'Showrunner' }));
const unused = async (): Promise<never> => { throw new Error('não usado aqui'); };
const WEBHOOKS = {
  Showrunner: { url: 'https://bots.example/rotinas/showrunner', secret: 'rotina-showrunner-segredo-de-teste' },
};
const TEXTO = 'Meu bot dizia "tá pronto". Não estava. Até eu instalar um plugin chamado pstack.';

describe('ciclo da referência: Victor cola → Showrunner avisado → bot lê → bot entrega → página mostra', { timeout: 60_000 }, () => {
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
    requests: async () => [],
    referenceRequests: (since, targetBot, limit) => rows(
      `select ${REFERENCE_FEED_COLUMNS} from public.v_reference_feed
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
    references: {
      create: (input) => asService(
        `select to_jsonb(r) as j from public.send_content_reference($1, $2, $3, $4, $5, $6) r`,
        [input.url, input.platform, input.pasted_text, input.note, input.target_format, input.reviewer]),
      list: (limit) => rows(
        `select ${REFERENCE_FEED_COLUMNS} from public.v_reference_feed order by created_at desc, request_id limit $1`, [limit]),
    },
  } as RoomDeps;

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
      '../migrations/20261209100000_referencias_de_conteudo.sql']) {
      await db.exec(read(f));
    }
  }, 60_000);

  afterAll(async () => {
    await db.close();
  });

  it('1) sem referência: a página não mostra nada e o bot não tem o que fazer', async () => {
    expect(await room({ action: 'references' })).toEqual({ status: 200, body: { ok: true, items: [], limit: 300 } });
    expect((await inbox(KEY_SHOW, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('2) Victor manda o post do LinkedIn com o texto: o Showrunner é avisado; quem não revisa é recusado', async () => {
    const enviado = await room({
      action: 'send_reference', url: 'https://lnkd.in/p/de24Enz9', pasted_text: TEXTO,
      note: 'Dá um bom roteiro de vídeo curto', target_format: 'reels', reviewer: 'Victor',
    });
    expect(enviado.status).toBe(201);
    expect(enviado.body).toMatchObject({
      ok: true, notified: true,
      reference: { url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', target_bot: 'Showrunner', requested_by: 'Victor', delivered: null },
    });
    const code = enviado.body.reference.code;
    expect(code).toMatch(/^RF-[0-9A-F]{8}$/);
    expect(avisos).toEqual([{ url: WEBHOOKS.Showrunner.url, body: {
      type: 'pedido_de_referencia', timestamp: expect.any(String), event: 'pedido_de_referencia',
      request_id: enviado.body.reference.id, code, url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin',
      target_format: 'reels', note: 'Dá um bom roteiro de vídeo curto', requested_by: 'Victor',
    } }]);
    expect((await room({ action: 'send_reference', url: 'https://x.com/a', reviewer: 'Junior' })).status).toBe(403);
    expect((await room({ action: 'send_reference', reviewer: 'Victor' })).status).toBe(400);
  });

  it('3) o Showrunner lê a referência com o texto e o code para entregar; outro bot não vê', async () => {
    const feed = await inbox(KEY_SHOW, { action: 'requests', since });
    expect(feed.body.items).toEqual([{
      request_id: avisos[0].body.request_id, created_at: expect.any(String), target_kind: 'referencia', requested_by: 'Victor',
      comment: 'Dá um bom roteiro de vídeo curto', delivered: false,
      deliver_as: { code: avisos[0].body.code, content_kind: 'roteiro' },
      referencia: { url: 'https://lnkd.in/p/de24Enz9', platform: 'linkedin', pasted_text: TEXTO, target_format: 'reels' },
    }]);
    expect((await inbox(KEY_SHOW, { action: 'requests', since: feed.body.next_since })).body.items).toEqual([]);
    expect((await inbox(KEY_LEAD, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('4) o Showrunner entrega o roteiro com o code: a página mostra o roteiro esperando o Victor', async () => {
    const code = avisos[0].body.code as string;
    const entrega = await inbox(KEY_SHOW, { action: 'upsert_item', item: {
      code, content_kind: 'roteiro', title: 'R16 — pstack: o "tá pronto" da IA', caption: 'roteiro', script: 'Meu bot dizia que estava pronto...',
    } });
    expect(entrega.status).toBe(201);
    expect((await inbox(KEY_SHOW, { action: 'requests', since })).body.items[0].delivered).toBe(true);
    const pagina = await room({ action: 'references' });
    expect(pagina.body.items[0]).toMatchObject({
      code, delivered: { id: entrega.body.item.id, status: 'Aguardando Victor', title: 'R16 — pstack: o "tá pronto" da IA' },
    });
  });
});
