// Prova no PGlite: o cheat sheet (content_kind cheat_sheet) entra pelo
// inbox_upsert_item como os outros, com o rótulo próprio, e a migração pode
// rodar de novo sem mudar nada.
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
  '../migrations/20261206120000_revisao_editar_texto.sql',
  '../migrations/20261210120000_post_transacional_linkedin.sql',
  '../migrations/20261210150000_post_fundo_de_funil.sql',
].map(read);
const MIGRACAO = read('../migrations/20261214220000_cheat_sheet.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — cheat sheet', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
  };
  const upsert = (kind = 'cheat_sheet', code = 'CS01') => db.query(`select public.inbox_upsert_item('Cheat Sheet', $1::jsonb)`,
    [JSON.stringify({ code, content_kind: kind, title: 'One-on-one com o time de vendas', caption: 'Baixe e imprima.', platform: 'LinkedIn' })]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };
  const funcao = async () => (await db.query(`select pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure) d`)).rows[0].d;

  it('antes da migração o banco recusa o tipo novo', async () => {
    await montar();
    expect((await erro(upsert())).message).toMatch(/content_kind inválido/);
  });

  it('depois, o bot entrega o cheat sheet e ele chega em Aguardando Victor com o rótulo Cheat sheet', async () => {
    await montar();
    await db.exec(MIGRACAO);
    await upsert();
    const row = (await db.query(`select status, version, template_name, origin_bot, content_kind from public.content_production_items where code = 'CS01'`)).rows[0];
    expect(row).toEqual({ status: 'Aguardando Victor', version: 1, template_name: 'Cheat sheet', origin_bot: 'Cheat Sheet', content_kind: 'cheat_sheet' });
  });

  it('os tipos de antes continuam valendo e tipo inventado continua recusado', async () => {
    await montar();
    await db.exec(MIGRACAO);
    await upsert('post_linkedin_fundo', 'F01');
    await upsert('carrossel', 'C01');
    expect((await erro(upsert('one_pager', 'X01'))).message).toMatch(/content_kind inválido/);
    expect((await erro(db.query(`insert into public.content_production_items (title, template_key, template_name, status, content_kind) values ('x', 'bot_x', 'X', 'Aguardando Victor', 'one_pager')`))).message)
      .toMatch(/content_kind_check/);
  });

  it('rodar de novo não muda a função', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const antes = await funcao();
    await db.exec(MIGRACAO);
    expect(await funcao()).toBe(antes);
    expect(antes.match(/cheat_sheet/g)).toHaveLength(2);
  });
});
