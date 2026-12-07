// Prova da migração de pedidos a partir de uma ideia (o Victor curte uma pauta
// no quadro Lead Magnet e pede ao bot Lead Magnet) no PGlite. Roda o MESMO SQL
// da prova em Docker (supabase/tests/sql/80_prova_pedidos_de_ideia.sql).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { IDEA_DELIVERY_KIND, IDEA_REQUEST_BOTS } from '../functions/_shared/ideaRequests.ts';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  './sql/00_ideas_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
].map(read);
const MIGRACAO = read('../migrations/20261206180000_pedidos_de_ideia.sql');
const PROVA = read('./sql/80_prova_pedidos_de_ideia.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — pedidos a partir de uma ideia (bot Lead Magnet)', { timeout: 30_000 }, () => {
  let db;

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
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
    await db.exec(MIGRACAO);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('o bot e o tipo de entrega da Edge Function batem com o banco', async () => {
    expect(IDEA_REQUEST_BOTS).toEqual({ lead_magnet: 'Lead Magnet' });
    expect(IDEA_DELIVERY_KIND).toBe('roteiro');
    expect(MIGRACAO).toMatch(/target_kind = 'lead_magnet' and target_bot = 'Lead Magnet'/);
    expect(MIGRACAO).toMatch(/content_kind = 'roteiro'/);
  });
});
