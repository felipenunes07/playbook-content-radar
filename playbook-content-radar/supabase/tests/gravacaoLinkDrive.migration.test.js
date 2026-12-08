// Prova da migração do vídeo por link do Drive (vídeo acima de 50 MB) no PGlite.
// Roda o MESMO SQL da prova (supabase/tests/sql/91_prova_gravacao_link.sql).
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
  '../migrations/20261207130000_gravacao_do_victor.sql',
].map(read);
const LINK = read('../migrations/20261208120000_gravacao_link_drive.sql');
const GRAVACAO_PROVA = read('./sql/90_prova_gravacao.sql');
const PROVA = read('./sql/91_prova_gravacao_link.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — vídeo por link do Drive', { timeout: 30_000 }, () => {
  let db;

  const montar = async (link = LINK) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(link);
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
    await db.exec(LINK);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('o upload de arquivo continua valendo (a prova da gravação passa depois da migração)', async () => {
    await montar();
    const results = await db.exec(GRAVACAO_PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: se aceitar link fora do Drive, falha', async () => {
    const semRegra = LINK.replaceAll('^https://drive\\.google\\.com/file/d/[A-Za-z0-9_-]{10,}', '^https://');
    expect(semRegra).not.toBe(LINK);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/link fora do Drive devia ser recusado/);
  });
});
