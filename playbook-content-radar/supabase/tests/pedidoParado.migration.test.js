// Prova no PGlite da regra de "pedido parado": quais pedidos a production-room
// avisa de novo sozinha (R09 e R10 ficaram 5 dias sem ninguém avisar o bot).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const BASE = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
  '../migrations/20261204120000_sala_producao_pedidos.sql',
  '../migrations/20261205130000_sala_producao_andamento.sql',
].map(read);
const MIGRACAO = read('../migrations/20261214230000_pedido_parado.sql');
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: pedido parado', { timeout: 60_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, MIGRACAO]) await db.exec(sql);
  };
  /** Roteiro R10 e um pedido de Reels com avatar (o editado vem numa migração depois; a regra é a mesma) feito há `horas`. */
  const pedido = async (horas, code = 'R10') => {
    const { rows: [rot] } = await db.query(
      `select (public.inbox_upsert_item('Showrunner', jsonb_build_object('code', $1::text, 'content_kind', 'roteiro', 'title', $2::text))).id`, [code, `${code} roteiro`]);
    const { rows: [req] } = await db.query(
      `insert into public.content_production_requests (source_item_id, target_kind, target_bot, requested_by, created_at)
       values ($1, 'reels_avatar', 'Reels Avatar', 'Victor', now() - make_interval(hours => $2)) returning id`, [rot.id, horas]);
    return { roteiro: rot.id, request: req.id };
  };
  const parados = async () => (await db.query('select * from public.stuck_production_requests(10) as id')).rows.map((r) => r.id);

  it('pedido sem entrega e sem andamento há mais de 3 h está parado; o recente não', async () => {
    await montar();
    const velho = await pedido(5);
    await pedido(1, 'R11');
    expect(await parados()).toEqual([velho.request]);
  });

  it('andamento do bot nas últimas 3 h tira da lista; andamento velho não', async () => {
    await montar();
    const p = await pedido(120);
    await db.query(`insert into public.content_item_progress (item_id, version, bot, status, created_at) values ($1, 1, 'Reels Avatar', 'em_producao', now() - interval '5 days')`, [p.roteiro]);
    expect(await parados()).toEqual([p.request]);
    await db.query(`insert into public.content_item_progress (item_id, version, bot, status) values ($1, 1, 'Reels Avatar', 'em_producao')`, [p.roteiro]);
    expect(await parados()).toEqual([]);
  });

  it('entregue (item com o mesmo code e tipo) sai da lista', async () => {
    await montar();
    await pedido(5);
    await db.query(`select public.inbox_upsert_item('Reels Avatar', '{"code":"R10","content_kind":"reels_avatar","title":"R10 avatar"}'::jsonb)`);
    expect(await parados()).toEqual([]);
  });

  it('aviso nas últimas 6 h espera; depois de 3 avisos para de insistir', async () => {
    await montar();
    const p = await pedido(48);
    await db.query(`insert into public.content_request_nudges (request_id, ok, created_at) values ($1, false, now() - interval '1 hour')`, [p.request]);
    expect(await parados()).toEqual([]);
    await db.query(`update public.content_request_nudges set created_at = now() - interval '7 hours'`);
    expect(await parados()).toEqual([p.request]);
    await db.query(`insert into public.content_request_nudges (request_id, ok, created_at) values ($1, false, now() - interval '20 hours'), ($1, true, now() - interval '30 hours')`, [p.request]);
    expect(await parados()).toEqual([]);
  });

  it('pedido de mais de 30 dias fica de fora', async () => {
    await montar();
    await pedido(24 * 31);
    expect(await parados()).toEqual([]);
  });

  it('o anon não lê os avisos nem chama a função', async () => {
    await montar();
    await db.exec('set role anon');
    await expect(db.query('select * from public.stuck_production_requests(10)')).rejects.toThrow(/permission denied/);
    await expect(db.query('select * from public.content_request_nudges')).rejects.toThrow(/permission denied/);
    await db.exec('reset role');
  });
});
