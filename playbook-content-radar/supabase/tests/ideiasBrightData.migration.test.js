// Prova da migração das ideias pela Bright Data no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = [
  './sql/00_ideas_atual.sql',
  '../migrations/20261205120000_ideias_dos_bots.sql',
  '../migrations/20261208131922_ideias_post_inteiro.sql',
].map(read);
const MIGRACAO = [
  read('../migrations/20261208160000_ideias_bright_data.sql'),
  read('../migrations/20261208170000_ideias_bright_data_fila.sql'),
].join('\n');
const PROVA = read('./sql/96_prova_ideias_bright_data.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — ideias pela Bright Data', { timeout: 30_000 }, () => {
  let db;
  const montar = async (sql = MIGRACAO) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const base of BASE) await db.exec(base);
    await db.exec(sql);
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

  it('pode rodar duas vezes', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova falha se a fila pegar ideia arquivada', async () => {
    await montar(MIGRACAO.replaceAll("and coalesce(i.manual_status, '') not in ('arquivada', 'publicada')", ''));
    await expect(db.exec(PROVA)).rejects.toThrow(/só a de LinkedIn/);
  });
});
