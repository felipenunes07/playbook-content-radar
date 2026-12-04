// Prova da migração de andamento dos bots e novidades no PGlite. Roda o MESMO
// SQL da prova em Docker (supabase/tests/sql/60_prova_andamento.sql).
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
].map(read);
const ANDAMENTO = read('../migrations/20261205130000_sala_producao_andamento.sql');
const PROVA = read('./sql/60_prova_andamento.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — andamento e novidades', { timeout: 30_000 }, () => {
  let db;

  const montar = async (andamento = ANDAMENTO) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(andamento);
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
    await db.exec(ANDAMENTO);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: bloqueado sem motivo aceito', async () => {
    const semRegra = ANDAMENTO.replace("if p_status = 'bloqueado' and v_message is null then", 'if false then');
    expect(semRegra).not.toBe(ANDAMENTO);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/bloqueado sem motivo devia ser recusado|content_item_progress_blocked_reason/);
  });

  it('a prova pega regressão: novidades sem a versão nova', async () => {
    const semRegra = ANDAMENTO.replace("'nova_versao', v.version + 1, v.created_at, null", "'nova_versao_x', v.version + 1, v.created_at, null");
    expect(semRegra).not.toBe(ANDAMENTO);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/novidades deviam ter v1 e v2/);
  });
});
