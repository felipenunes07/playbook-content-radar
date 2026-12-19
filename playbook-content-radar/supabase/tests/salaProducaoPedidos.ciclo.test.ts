// Ciclo do pedido a partir do roteiro com os handlers de verdade
// (production-room e production-inbox) contra um Postgres de verdade (PGlite)
// com todas as migrações da Sala de Produção. Storage falso: o "upload" da
// gravação do Victor só marca o arquivo como presente.
//   Victor pede na tela → o bot certo é avisado pela rotina de webhook (falsa
//   aqui) → lê em `requests` → entrega com upsert_item usando o code do roteiro
//   → a tela mostra "Já criado" e o feed marca delivered.
//   Gravação: o Victor sobe o vídeo → pedido de Reels editado → o Reels Editor
//   é avisado, baixa pelo link do `requests` e entrega → a limpeza apaga o
//   vídeo 30 dias depois de o Reels editado ficar Published.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type CleanupDeps, handleCleanup } from '../functions/_shared/productionCleanup.ts';
import { handleInbox, type InboxDeps, parseBotKeys } from '../functions/_shared/productionInbox.ts';
import { DETAIL_COLUMNS, handleRoom, LIST_COLUMNS, type RoomDeps } from '../functions/_shared/productionRoom.ts';

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const KEY_SHOW = 'showrunner-chave-de-teste-00000001';
const KEY_CARROSSEL = 'carrossel-twitter-chave-de-teste-01';
const KEY_AVATAR = 'reels-avatar-chave-de-teste-000001';
const KEY_EDITOR = 'reels-editor-chave-de-teste-000001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_SHOW]: 'Showrunner', [KEY_CARROSSEL]: 'Carrossel Twitter', [KEY_AVATAR]: 'Reels Avatar', [KEY_EDITOR]: 'Reels Editor' }));
const unused = async (): Promise<never> => { throw new Error('não usado aqui'); };
const WEBHOOKS = {
  'Carrossel Twitter': { url: 'https://bots.example/rotinas/carrossel-twitter', secret: 'rotina-carrossel-segredo-de-teste' },
  'Reels Avatar': { url: 'https://bots.example/rotinas/reels-avatar', secret: 'rotina-avatar-segredo-de-teste' },
  'Reels Editor': { url: 'https://bots.example/rotinas/reels-editor', secret: 'rotina-editor-segredo-de-teste' },
};
const REQUEST_COLUMNS = 'id, source_item_id, target_kind, target_bot, comment, requested_by, created_at, recording_path';

describe('ciclo do pedido: roteiro → pedido do Victor → bot lê → bot entrega → tela mostra', { timeout: 60_000 }, () => {
  let db: PGlite;
  // Avisos que a production-room mandou (url + corpo), no lugar do fetch.
  const avisos: Array<{ url: string; body: Record<string, unknown> }> = [];
  // Storage falso: path -> arquivo que "subiu".
  const stored: Record<string, { size: number; mime: string; created_at?: string }> = {};
  const signed = async (paths: string[]) => Object.fromEntries(paths.filter((p) => stored[p]).map((p) => [p, `https://signed/${p}`]));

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
    createSignedUrls: signed,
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
    getProgress: async () => [],
    news: async () => [],
    signUrls: signed,
    reviewItem: unused,
    getRequests: (id) => rows(`select ${REQUEST_COLUMNS} from public.content_production_requests where source_item_id = $1`, [id]),
    requestDerivative: (input) => asService(
      `select to_jsonb(r) as j from public.request_content_derivative($1, $2, $3, $4) r`,
      [input.item_id, input.target_kind, input.comment, input.reviewer]),
    getRequest: (id) => asService(
      `select to_jsonb(x) as j from (select ${REQUEST_COLUMNS} from public.content_production_requests where id = $1) x`, [id]),
    requestRecording: (input) => asService(
      `select to_jsonb(r) as j from public.request_recording_edit($1, $2, $3, $4) r`,
      [input.item_id, input.recording_path, input.comment, input.reviewer]),
    createSignedUploadUrl: async (path) => ({ signedUrl: `https://upload/${path}`, token: 't' }),
    statObject: async (path) => stored[path] ?? null,
    editText: unused,
    webhooks: WEBHOOKS,
    postWebhook: async (url, init) => {
      avisos.push({ url, body: JSON.parse(init.body) });
      return { status: 200 };
    },
    warn: () => {},
  };

  // Limpeza: candidatos e marcação pelas funções SQL; os donos das pastas de
  // recordings/ com as mesmas três leituras que o index.ts faz pelo PostgREST.
  const CRON_KEY = 'cron-key-de-teste-com-mais-de-24';
  let clock = new Date();
  const folderOf = (prefix: string, p: string) => (p.startsWith(`${prefix}/`) ? p.slice(prefix.length + 1) : null);
  const cleanupDeps: CleanupDeps = {
    cronKey: CRON_KEY,
    now: () => clock,
    candidates: (cutoff, limit) => rows(
      `select * from public.production_cleanup_candidates($1::timestamptz, $2)`, [cutoff, limit]),
    listFolder: async (prefix) => Object.entries(stored)
      .filter(([p]) => folderOf(prefix, p) && !folderOf(prefix, p)!.includes('/'))
      .map(([p, f]) => ({ name: folderOf(prefix, p)!, mime: f.mime, size: f.size, created_at: f.created_at ?? null })),
    listSubfolders: async (prefix) => [...new Set(Object.keys(stored)
      .map((p) => folderOf(prefix, p))
      .filter((rest): rest is string => !!rest && rest.includes('/'))
      .map((rest) => rest.split('/')[0]))],
    recordingOwners: (ids) => rows(`
      select r.id as roteiro_id, r.code,
             (select q.recording_path from public.content_production_requests q
               where q.source_item_id = r.id and q.target_kind = 'reels_editado') as recording_path,
             coalesce((select jsonb_agg(jsonb_build_object('status', e.status, 'status_changed_at', e.status_changed_at))
                         from public.content_production_items e
                        where e.content_kind = 'reels_editado' and e.code = r.code), '[]') as edits
        from public.content_production_items r where r.id = any($1::uuid[])`, [ids]),
    removeObjects: async (paths) => { for (const p of paths) delete stored[p]; },
    markDeleted: (itemId, paths, status, at) => asService(
      `select public.production_mark_media_deleted($1, $2::text[], $3, $4::timestamptz) as j`, [itemId, paths, status, at]),
  };
  const cleanup = async () =>
    (await handleCleanup({ method: 'POST', cronKey: CRON_KEY, body: JSON.stringify({ dry_run: false }) }, cleanupDeps)) as { status: number; body: Record<string, any> };

  const inbox = async (key: string, body: Record<string, unknown>) =>
    (await handleInbox({ method: 'POST', botKey: key, body: JSON.stringify(body) }, inboxDeps)) as { status: number; body: Record<string, any> };
  const room = async (body: Record<string, unknown>) =>
    (await handleRoom({ method: 'POST', body: JSON.stringify(body) }, roomDeps)) as { status: number; body: Record<string, any> };

  let roteiroId = '';
  let gravacao = '';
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
      '../migrations/20261204120000_sala_producao_pedidos.sql',
      '../migrations/20261207130000_gravacao_do_victor.sql',
      '../migrations/20261208200000_opcoes_de_post.sql',
      '../migrations/20261210160000_dia_do_reels_no_hub.sql',
      '../migrations/20261210170000_reagendar_pelo_hub.sql',
      '../migrations/20261210180000_cancelar_agendamento_pelo_hub.sql',
      '../migrations/20261211120000_fundo_de_funil.sql',
      '../migrations/20261216120000_etapa_do_funil.sql',
      '../migrations/20261219120000_ja_publiquei.sql',
      '../migrations/20261219140000_desfazer_publicado.sql']) {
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

  it('1) roteiro sem pedido: post tweet e Reels com avatar aparecem livres (sem carrossel); nenhum bot tem pedido', async () => {
    const res = await room({ action: 'get', id: roteiroId });
    expect(res.body.derivatives.map((d: any) => [d.target_kind, d.target_bot, d.request, d.delivered])).toEqual([
      ['post_tweet', 'Carrossel Twitter', null, null],
      ['reels_avatar', 'Reels Avatar', null, null],
      ['reels_editado', 'Reels Editor', null, null],
    ]);
    expect((await inbox(KEY_CARROSSEL, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('2) Victor pede post tweet e Reels com avatar (cada bot é avisado); pedir de novo devolve o mesmo; carrossel é recusado; o roteiro não muda', async () => {
    const tweet = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'post_tweet', comment: 'Só a frase do gancho', reviewer: 'Victor' });
    expect(tweet.status).toBe(201);
    expect(tweet.body).toMatchObject({ notified: true, request: { target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: 'Só a frase do gancho', requested_by: 'Victor' } });
    const avatar = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'reels_avatar', reviewer: 'Felipe' });
    expect(avatar.status).toBe(201);
    expect(avisos).toEqual([
      { url: WEBHOOKS['Carrossel Twitter'].url, body: {
        type: 'pedido_do_roteiro', timestamp: expect.any(String), event: 'pedido_do_roteiro', request_id: tweet.body.request.id, code: 'R10', target_kind: 'post_tweet',
        title: 'R10 - Claude Code em 60s', comment: 'Só a frase do gancho', requested_by: 'Victor' } },
      { url: WEBHOOKS['Reels Avatar'].url, body: expect.objectContaining({ request_id: avatar.body.request.id, target_kind: 'reels_avatar', code: 'R10' }) },
    ]);
    const repetido = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'post_tweet', comment: 'outro', reviewer: 'Felipe' });
    expect(repetido).toMatchObject({ status: 200, body: { created: false, notified: false, request: { id: tweet.body.request.id, comment: 'Só a frase do gancho' } } });
    expect(avisos).toHaveLength(2);
    const carrossel = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'carrossel', reviewer: 'Victor' });
    expect(carrossel).toMatchObject({ status: 400, body: { ok: false } });
    const naoPode = await room({ action: 'request_derivative', item_id: roteiroId, target_kind: 'post_tweet', reviewer: 'Ana' });
    expect(naoPode.status).toBe(403);
    const roteiro = await room({ action: 'get', id: roteiroId });
    expect(roteiro.body.item).toMatchObject({ status: 'Aguardando Victor', version: 1 });
  });

  it('3) cada bot só vê o seu pedido, com o roteiro junto; paginação com next_since', async () => {
    const tweet = await inbox(KEY_CARROSSEL, { action: 'requests', since });
    expect(tweet.body.items).toHaveLength(1);
    expect(tweet.body.items[0]).toMatchObject({
      request_id: avisos[0].body.request_id,
      target_kind: 'post_tweet', comment: 'Só a frase do gancho', requested_by: 'Victor', delivered: false,
      roteiro: { code: 'R10', title: 'R10 - Claude Code em 60s', script: 'GANCHO: ...', version: 1, source_links: [{ url: 'https://example.com/fonte', label: 'Fonte' }] },
    });
    expect(tweet.body.next_since).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+\+00:00$/);
    expect((await inbox(KEY_CARROSSEL, { action: 'requests', since: tweet.body.next_since })).body.items).toEqual([]);
    const avatar = await inbox(KEY_AVATAR, { action: 'requests', since });
    expect(avatar.body.items.map((r: any) => r.target_kind)).toEqual(['reels_avatar']);
    expect((await inbox(KEY_SHOW, { action: 'requests', since })).body.items).toEqual([]);
  });

  it('4) "avisar de novo" reenvia o aviso de um pedido aberto', async () => {
    const pedidoAvatar = avisos[1].body.request_id;
    const res = await room({ action: 'notify_request', request_id: pedidoAvatar, reviewer: 'Victor' });
    expect(res).toEqual({ status: 200, body: { ok: true, notified: true } });
    // mesmo aviso; só o timestamp do envio muda
    const semHora = (a: any) => ({ ...a, body: { ...a.body, timestamp: null } });
    expect(semHora(avisos[2])).toEqual(semHora(avisos[1]));
  });

  it('5) o Carrossel Twitter entrega com o code do roteiro: liga ao roteiro, delivered vira true, a tela mostra "Já criado" e avisar de novo é recusado', async () => {
    const entrega = await inbox(KEY_CARROSSEL, { action: 'upsert_item', item: { code: 'R10', content_kind: 'post_tweet', title: 'R10 - post tweet' } });
    expect(entrega.status).toBe(201);
    expect(entrega.body.item.parent_id).toBe(roteiroId);
    const feed = await inbox(KEY_CARROSSEL, { action: 'requests', since });
    expect(feed.body.items[0].delivered).toBe(true);
    const tela = await room({ action: 'get', id: roteiroId });
    const byKind = Object.fromEntries(tela.body.derivatives.map((d: any) => [d.target_kind, d]));
    expect(byKind.post_tweet.delivered).toMatchObject({ id: entrega.body.item.id, code: 'R10', content_kind: 'post_tweet', status: 'Aguardando Victor' });
    expect(byKind.reels_avatar).toMatchObject({ delivered: null, request: { target_bot: 'Reels Avatar', requested_by: 'Felipe' } });
    const deNovo = await room({ action: 'notify_request', request_id: avisos[0].body.request_id, reviewer: 'Victor' });
    expect(deNovo).toMatchObject({ status: 409, body: { code: 'delivered' } });
    expect(avisos).toHaveLength(3);
  });

  it('7) gravação: o Victor sobe o vídeo, o Reels Editor é avisado, baixa pelo requests e entrega; mandar de novo não duplica', async () => {
    const link = await room({ action: 'recording_upload', item_id: roteiroId, mime: 'video/quicktime', size: 20 * 1024 * 1024, reviewer: 'Victor' });
    expect(link.status).toBe(200);
    const path = link.body.path;
    gravacao = path;
    expect(path).toMatch(new RegExp(`^recordings/${roteiroId}/[0-9a-f-]{36}\\.mov$`));

    // Antes do PUT terminar, não vira pedido.
    const cedo = await room({ action: 'request_recording', item_id: roteiroId, recording_path: path, reviewer: 'Victor' });
    expect(cedo).toMatchObject({ status: 404, body: { code: 'missing_upload' } });

    stored[path] = { size: 20 * 1024 * 1024, mime: 'video/quicktime' };
    const antes = avisos.length;
    const pedido = await room({ action: 'request_recording', item_id: roteiroId, recording_path: path, comment: 'Usa a segunda tomada', reviewer: 'Victor' });
    expect(pedido).toMatchObject({ status: 201, body: { created: true, notified: true,
      request: { target_kind: 'reels_editado', target_bot: 'Reels Editor', recording_path: path, comment: 'Usa a segunda tomada' } } });
    expect(avisos.slice(antes)).toEqual([{ url: WEBHOOKS['Reels Editor'].url, body: expect.objectContaining({
      event: 'pedido_do_roteiro', request_id: pedido.body.request.id, code: 'R10', target_kind: 'reels_editado', comment: 'Usa a segunda tomada' }) }]);

    const feed = await inbox(KEY_EDITOR, { action: 'requests', since });
    expect(feed.body.items).toHaveLength(1);
    expect(feed.body.items[0]).toMatchObject({
      request_id: pedido.body.request.id, target_kind: 'reels_editado', delivered: false, roteiro: { code: 'R10' },
      recording: { path, url: `https://signed/${path}`, mime: 'video/quicktime' },
    });
    // Os outros bots não veem o vídeo.
    expect((await inbox(KEY_AVATAR, { action: 'requests', since })).body.items.map((r: any) => r.target_kind)).toEqual(['reels_avatar']);

    const tela = await room({ action: 'get', id: roteiroId });
    const linha = tela.body.derivatives.find((d: any) => d.target_kind === 'reels_editado');
    expect(linha).toMatchObject({ request: { recording_path: path }, delivered: null, recording: { path, url: `https://signed/${path}` } });

    const deNovo = await room({ action: 'request_recording', item_id: roteiroId, recording_path: path, reviewer: 'Felipe' });
    expect(deNovo).toMatchObject({ status: 200, body: { created: false, notified: false, request: { id: pedido.body.request.id } } });
    expect(avisos).toHaveLength(antes + 1);

    const entrega = await inbox(KEY_EDITOR, { action: 'upsert_item', item: { code: 'R10', content_kind: 'reels_editado', title: 'R10 - reels' } });
    expect(entrega.status).toBe(201);
    expect(entrega.body.item.parent_id).toBe(roteiroId);
    expect((await inbox(KEY_EDITOR, { action: 'requests', since })).body.items[0].delivered).toBe(true);
    const depois = await room({ action: 'get', id: roteiroId });
    expect(depois.body.derivatives.find((d: any) => d.target_kind === 'reels_editado').delivered)
      .toMatchObject({ id: entrega.body.item.id, content_kind: 'reels_editado' });
  });

  it('6) pedir a partir de algo que não é roteiro é recusado (400)', async () => {
    const tweet = await inbox(KEY_CARROSSEL, { action: 'upsert_item', item: { code: 'R10', content_kind: 'post_tweet', title: 'R10 - post tweet' } });
    const res = await room({ action: 'request_derivative', item_id: tweet.body.item.id, target_kind: 'reels_avatar', reviewer: 'Victor' });
    expect(res).toMatchObject({ status: 400, body: { code: 'invalid' } });
    expect(res.body.error).toMatch(/roteiro/);
  });

  it('8) limpeza: o vídeo fica enquanto o Reels editado está em revisão e sai 30 dias depois de Published; sobra de envio sai em 24 horas', async () => {
    expect(stored[gravacao]).toBeDefined();
    const sobra = `recordings/${roteiroId}/00000000-0000-4000-8000-000000000000.mp4`;
    stored[sobra] = { size: 5, mime: 'video/mp4', created_at: new Date(Date.now() - 25 * 3600_000).toISOString() };

    clock = new Date();
    const hoje = await cleanup();
    expect(hoje.status).toBe(200);
    expect(hoje.body.recordings).toEqual([{ roteiro_id: roteiroId, code: 'R10', files: [{ path: sobra, size: 5, reason: 'sobra' }] }]);
    expect(stored[sobra]).toBeUndefined();
    expect(stored[gravacao]).toBeDefined();

    await db.query(`update public.content_production_items set status = 'Published' where code = 'R10' and content_kind = 'reels_editado'`);
    clock = new Date(Date.now() + 29 * 86_400_000);
    expect((await cleanup()).body.recordings).toEqual([]);
    expect(stored[gravacao]).toBeDefined();

    clock = new Date(Date.now() + 31 * 86_400_000);
    const depois = await cleanup();
    expect(depois.body.recordings).toEqual([{ roteiro_id: roteiroId, code: 'R10', files: [{ path: gravacao, size: 20 * 1024 * 1024, reason: 'entregue' }] }]);
    expect(stored[gravacao]).toBeUndefined();

    // A tela segue mostrando "Já criado" e o bot vê o pedido entregue, sem link para o vídeo apagado.
    const tela = await room({ action: 'get', id: roteiroId });
    expect(tela.status).toBe(200);
    expect(tela.body.derivatives.find((d: any) => d.target_kind === 'reels_editado')).toMatchObject({ delivered: { code: 'R10' }, recording: { path: gravacao, url: null } });
    const feed = await inbox(KEY_EDITOR, { action: 'requests', since });
    expect(feed.body.items[0]).toMatchObject({ delivered: true, recording: { path: gravacao, url: null } });
  });
});
