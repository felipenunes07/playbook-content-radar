// Prova da migração de capas (opções de capa + capa escolhida na decisão) no
// PGlite. Roda o MESMO SQL da prova em Docker (supabase/tests/sql/30_prova_capas.sql).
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
].map(read);
const CAPAS = read('../migrations/20261203120000_sala_producao_capas.sql');
const PROVA = read('./sql/30_prova_capas.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — capas', { timeout: 30_000 }, () => {
  let db;

  const montar = async (capas = CAPAS) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(capas);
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
    await db.exec(CAPAS);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: se aprovar sem capa passar, falha', async () => {
    const semRegra = CAPAS.replace(
      "if p_decision = 'approve' and cardinality(v_options) > 0 and v_effective is null then",
      'if false then',
    );
    expect(semRegra).not.toBe(CAPAS);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/aprovar sem capa devia ser recusado/);
  });

  it('a prova pega regressão: se aceitar capa fora das opções, falha', async () => {
    const semRegra = CAPAS.replace('if v_cover is not null and not (v_cover = any (v_options)) then', 'if false then');
    expect(semRegra).not.toBe(CAPAS);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/capa fora das opções devia ser recusada/);
  });
});
