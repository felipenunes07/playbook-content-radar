// Prova da edição de texto pelo Victor (edit_content_text) no PGlite.
// Roda o mesmo arquivo SQL de supabase/tests/sql/70_prova_editar_texto.sql.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const STORAGE_STUB = read('./sql/00_storage_stub.sql');
const SCHEMA_ATUAL = read('./sql/00_schema_atual.sql');
const FASE1 = read('../migrations/20261202120000_sala_producao_fase1.sql');
const FASE2 = read('../migrations/20261202130000_sala_producao_fase2.sql');
const FASE3 = read('../migrations/20261202140000_sala_producao_fase3.sql');
const EDITAR = read('../migrations/20261206120000_revisao_editar_texto.sql');
const PROVA = read('./sql/70_prova_editar_texto.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: Victor edita o texto na revisão', { timeout: 30_000 }, () => {
  let db;

  const montar = async (editar = EDITAR) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(STORAGE_STUB);
    await db.exec(SCHEMA_ATUAL);
    await db.exec(FASE1);
    await db.exec(FASE2);
    await db.exec(FASE3);
    await db.exec(editar);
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

  it('rodar a migração de novo não quebra (idempotente)', async () => {
    await montar();
    await db.exec(EDITAR);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: se o bot sobrescreve a edição no lugar, falha', async () => {
    const semGuarda = EDITAR.replace('if v_cur.edited_by is null and not exists (', 'if not exists (');
    expect(semGuarda).not.toBe(EDITAR);
    await montar(semGuarda);
    await expect(db.exec(PROVA)).rejects.toThrow(/reenvio do bot sobre texto do Victor devia virar versão 3/);
  });
});
