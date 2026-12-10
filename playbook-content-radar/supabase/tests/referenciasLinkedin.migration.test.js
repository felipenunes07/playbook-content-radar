// Prova no PGlite: a tabela das referências do LinkedIn aceita perfil e post,
// recusa link repetido ou de fora do LinkedIn, e o hub (anon) lê, grava e
// pausa, mas não apaga.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const MIGRACAO = read('../migrations/20261210130000_referencias_linkedin.sql');

describe('migração — referências do LinkedIn', { timeout: 30_000 }, () => {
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
    await db.exec(MIGRACAO);
  };
  const add = (url, tipo = 'perfil') => db.query(`insert into public.linkedin_references (url, tipo, adicionado_por) values ($1, $2, 'Felipe')`, [url, tipo]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('salva perfil e post, ativos por padrão', async () => {
    await montar();
    await add('https://www.linkedin.com/in/zane-czepek/');
    await add('https://www.linkedin.com/posts/fulano_stack-activity-1-x', 'post');
    const rows = (await db.query(`select tipo, ativo from public.linkedin_references order by tipo`)).rows;
    expect(rows).toEqual([{ tipo: 'perfil', ativo: true }, { tipo: 'post', ativo: true }]);
  });

  it('recusa link repetido, de fora do LinkedIn e tipo inventado', async () => {
    await montar();
    await add('https://www.linkedin.com/in/zane-czepek/');
    expect((await erro(add('https://www.linkedin.com/in/zane-czepek/'))).code).toBe('23505');
    expect((await erro(add('https://www.instagram.com/fulano/'))).message).toMatch(/linkedin_references_url_check/);
    expect((await erro(add('https://www.linkedin.com/in/outro/', 'empresa'))).message).toMatch(/tipo_check/);
  });

  it('o anon lê, grava e pausa, mas não apaga', async () => {
    await montar();
    await db.exec(`set role anon`);
    await add('https://www.linkedin.com/in/zane-czepek/');
    await db.query(`update public.linkedin_references set ativo = false`);
    expect((await db.query(`select ativo from public.linkedin_references`)).rows).toEqual([{ ativo: false }]);
    expect((await erro(db.query(`delete from public.linkedin_references`))).message).toMatch(/permission denied/);
  });

  it('rodar de novo não quebra', async () => {
    await montar();
    await db.exec(MIGRACAO);
  });
});
