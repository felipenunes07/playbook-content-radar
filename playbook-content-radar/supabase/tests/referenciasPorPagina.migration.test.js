// Prova no PGlite: as referências do LinkedIn ficam separadas por página
// (Transacional e Fundo de funil); o que já existia vira do Transacional e o
// mesmo link pode estar nas duas páginas, mas não duas vezes na mesma.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const BASE = read('../migrations/20261210130000_referencias_linkedin.sql');
const MIGRACAO = read('../migrations/20261214210000_referencias_por_pagina.sql');
const URL_A = 'https://www.linkedin.com/in/zane-czepek/';

describe('migração — referências do LinkedIn por página', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      grant usage on schema public to anon, authenticated, service_role;
    `);
    await db.exec(BASE);
    await db.query(`insert into public.linkedin_references (url, tipo) values ($1, 'perfil')`, [URL_A]);
    await db.exec(MIGRACAO);
  };
  const add = (pagina, url = URL_A) => db.query(`insert into public.linkedin_references (url, tipo, pagina) values ($1, 'perfil', $2)`, [url, pagina]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('o que já existia é do Transacional', async () => {
    await montar();
    expect((await db.query(`select pagina from public.linkedin_references`)).rows).toEqual([{ pagina: 'transacional' }]);
  });

  it('o mesmo link pode estar no Fundo de funil, mas não duas vezes na mesma página', async () => {
    await montar();
    await add('fundo');
    expect((await erro(add('fundo'))).code).toBe('23505');
    expect((await erro(add('transacional'))).code).toBe('23505');
  });

  it('recusa página inventada', async () => {
    await montar();
    expect((await erro(add('instagram'))).message).toMatch(/pagina_check/);
  });

  it('o anon grava na página que escolher', async () => {
    await montar();
    await db.exec(`set role anon`);
    await add('fundo', 'https://www.linkedin.com/in/outro/');
    await db.exec(`reset role`);
    expect((await db.query(`select count(*)::int n from public.linkedin_references where pagina = 'fundo'`)).rows[0].n).toBe(1);
  });

  it('roda duas vezes sem erro', async () => {
    await montar();
    await db.exec(MIGRACAO);
  });
});
