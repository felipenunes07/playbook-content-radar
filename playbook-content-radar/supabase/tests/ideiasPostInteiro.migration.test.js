// Prova da migração do post inteiro (texto completo + mídias das ideias) no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = read('./sql/00_ideas_atual.sql');
const IDEIAS = read('../migrations/20261205120000_ideias_dos_bots.sql');
const POST = read('../migrations/20261208120000_ideias_post_inteiro.sql');
const PROVA_ANTIGA = read('./sql/50_prova_ideias.sql');
const PROVA = read('./sql/95_prova_post_inteiro.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — post inteiro nas ideias', { timeout: 30_000 }, () => {
  let db;

  const montar = async (post = POST) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(BASE);
    await db.exec(IDEIAS);
    await db.exec(post);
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

  it('a prova antiga das ideias continua passando', async () => {
    await montar();
    const results = await db.exec(PROVA_ANTIGA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('rodar de novo não quebra (idempotente)', async () => {
    await montar();
    await db.exec(POST);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: se trocar a imagem do Estúdio, falha', async () => {
    const semRegra = POST.replace(/elsif v_cur\.origin_bot is not null\s+and nullif\(btrim\(v_cur\.final_post_text\), ''\) is null then/, 'else');
    expect(semRegra).not.toBe(POST);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/imagem do Estúdio/);
  });

  it('a prova pega regressão: se só preencher vazio, falha', async () => {
    const semRegra = POST.replace("if v_full is not null and v_full is distinct from v_cur.full_text then",
      'if v_full is not null and v_cur.full_text is null then');
    expect(semRegra).not.toBe(POST);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/não trocou o texto/);
  });
});
