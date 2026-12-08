// Prova da migração dos criadores de referência no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const MIGRACAO = read('../migrations/20261208210000_criadores_de_referencia.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  -- Igual ao Supabase: tabela nova em public nasce com tudo liberado para anon/authenticated.
  alter default privileges in schema public grant all on tables to anon, authenticated;
`;

describe('migração — criadores de referência', { timeout: 30_000 }, () => {
  let db;
  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(MIGRACAO);
  };
  afterEach(async () => { await db?.close(); db = undefined; });

  const ativos = async () => (await db.query(
    'select handle, nome, idioma from public.reference_creators where ativo order by handle',
  )).rows;

  it('cria a tabela com os 5 de hoje: 4 ativos e o Ben AI pausado sem handle', async () => {
    await montar();
    expect(await ativos()).toEqual([
      { handle: 'fabianocarvalhojr', nome: 'Fabiano Carvalho', idioma: 'pt' },
      { handle: 'nateherkai', nome: 'Nate Herk', idioma: 'en' },
      { handle: 'nick_saraev', nome: 'Nick Saraev', idioma: 'en' },
      { handle: 'robonuggets', nome: 'RoboNuggets', idioma: 'en' },
    ]);
    const ben = (await db.query("select handle, ativo from public.reference_creators where nome = 'Ben AI'")).rows;
    expect(ben).toEqual([{ handle: null, ativo: false }]);
  });

  it('rodar de novo não duplica nada', async () => {
    await montar();
    await db.exec(MIGRACAO);
    expect((await db.query('select count(*)::int n from public.reference_creators')).rows[0].n).toBe(5);
  });

  it('recusa handle com @ ou maiúscula, repetido, e ativo sem handle', async () => {
    await montar();
    await expect(db.query("insert into public.reference_creators (handle) values ('@fulano')")).rejects.toThrow();
    await expect(db.query("insert into public.reference_creators (handle) values ('Fulano')")).rejects.toThrow();
    await expect(db.query("insert into public.reference_creators (handle) values ('nick_saraev')")).rejects.toThrow();
    await expect(db.query("insert into public.reference_creators (nome, ativo) values ('Sem perfil', true)")).rejects.toThrow();
  });

  it('o app (anon) lê, adiciona e pausa, mas não apaga', async () => {
    await montar();
    await db.exec('set role anon');
    await db.query("insert into public.reference_creators (handle, url, nome, adicionado_por) values ('fulano', 'https://www.instagram.com/fulano/', 'Fulano', 'Felipe')");
    await db.query("update public.reference_creators set ativo = false, observacao = 'pausado' where handle = 'fulano'");
    expect((await db.query("select ativo, observacao from public.reference_creators where handle = 'fulano'")).rows)
      .toEqual([{ ativo: false, observacao: 'pausado' }]);
    await expect(db.query("delete from public.reference_creators where handle = 'fulano'")).rejects.toThrow();
    await expect(db.query('truncate public.reference_creators')).rejects.toThrow();
  });
});
