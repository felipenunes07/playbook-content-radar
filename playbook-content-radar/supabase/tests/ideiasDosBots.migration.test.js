// Prova da migração de ideias dos bots (Garimpo LinkedIn → tabela ideas) no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = read('./sql/00_ideas_atual.sql');
const IDEIAS = read('../migrations/20261205120000_ideias_dos_bots.sql');
const PROVA = read('./sql/50_prova_ideias.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — ideias dos bots', { timeout: 30_000 }, () => {
  let db;

  const montar = async (ideias = IDEIAS) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(BASE);
    await db.exec(ideias);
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
    await db.exec(IDEIAS);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: se mexer no status manual, falha', async () => {
    const semRegra = IDEIAS.replace("mock_likes          = coalesce((p_idea->>'likes')::int, mock_likes),",
      "mock_likes          = coalesce((p_idea->>'likes')::int, mock_likes), manual_status = null,");
    expect(semRegra).not.toBe(IDEIAS);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/mexeu em status\/agendamento/);
  });

  it('a prova pega regressão: se duplicar o post, falha', async () => {
    const semRegra = IDEIAS.replace("where public.idea_url_key(linkedin_url) = v_key", 'where linkedin_url = v_url');
    expect(semRegra).not.toBe(IDEIAS);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/devia atualizar|duplicou/);
  });
});
