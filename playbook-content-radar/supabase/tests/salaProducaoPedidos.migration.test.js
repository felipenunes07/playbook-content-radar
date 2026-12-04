// Prova da migração de pedidos (o Victor pede carrossel, Reels com avatar ou
// post tweet a partir de um roteiro) no PGlite. Roda o MESMO SQL da prova em
// Docker (supabase/tests/sql/40_prova_pedidos.sql).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { DERIVATIVE_BOTS } from '../functions/_shared/productionRoom.ts';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
].map(read);
const PEDIDOS = read('../migrations/20261204120000_sala_producao_pedidos.sql');
const PROVA = read('./sql/40_prova_pedidos.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — pedidos a partir do roteiro', { timeout: 30_000 }, () => {
  let db;

  const montar = async (pedidos = PEDIDOS) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(pedidos);
  };

  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  it('passa em todas as asserções da prova SQL', async () => {
    await montar();
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('rodar de novo não quebra (idempotente)', async () => {
    await montar();
    await db.exec(PEDIDOS);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('o bot de cada tipo é o mesmo no banco e na Edge Function', async () => {
    await montar();
    await db.exec(`select public.inbox_upsert_item('Showrunner', '{"code":"PB1","content_kind":"roteiro","title":"PB1"}')`);
    const { rows: [{ id }] } = await db.query(`select id from public.content_production_items where code = 'PB1'`);
    for (const [kind, bot] of Object.entries(DERIVATIVE_BOTS)) {
      const { rows } = await db.query('select target_bot from public.request_content_derivative($1, $2, null, $3)', [id, kind, 'Victor']);
      expect(rows[0].target_bot).toBe(bot);
    }
  });

  it('a prova pega regressão: se pedir duas vezes duplicar, falha', async () => {
    const semRegra = PEDIDOS.replace(
      '  constraint content_production_requests_one_per_kind unique (source_item_id, target_kind),\n',
      '',
    ).replace('on conflict on constraint content_production_requests_one_per_kind do nothing', '');
    expect(semRegra).not.toBe(PEDIDOS);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/o segundo pedido devia devolver o existente|pedido duplicado/);
  });

  it('a prova pega regressão: se aceitar pedido a partir de um Reel, falha', async () => {
    const semRegra = PEDIDOS.replace("if v_src.content_kind is distinct from 'roteiro' or v_src.code is null then", 'if false then');
    expect(semRegra).not.toBe(PEDIDOS);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/pedido a partir de um Reel devia ser recusado/);
  });
});
