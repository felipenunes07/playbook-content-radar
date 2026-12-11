// Prova da migração da página Fundo de funil: rótulos do post (meta) que o bot
// manda e o resultado (conversas abertas + link) que o hub anota.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const BASE = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261206120000_revisao_editar_texto.sql',
].map(read);
const FUNDO = read('../migrations/20261211120000_fundo_de_funil.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: página Fundo de funil', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, FUNDO]) await db.exec(sql);
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Lead Magnet', '{"code":"F01","content_kind":"roteiro","title":"F01","script":"s","caption":"post"}')`);
  };
  const meta = (bot, m, code = 'F01') =>
    db.query(`select meta from public.inbox_set_meta($1, $2, 'roteiro', $3::jsonb)`, [bot, code, JSON.stringify(m)]);
  const id = async () => (await db.query(`select id from public.content_production_items where code = 'F01'`)).rows[0].id;
  const resultado = async (conversas, url, by = 'Victor') =>
    db.query(`select conversations_opened, published_url from public.set_content_result($1, $2, $3, $4)`, [await id(), by, conversas, url]);
  const status = async (s) => { await db.query(`update public.content_production_items set status = $1 where code = 'F01'`, [s]); };
  const erro = async (promessa) => { try { await promessa; return null; } catch (e) { return e.code; } };

  it('item nasce com meta {} e sem conversas; o bot grava e limpa os rótulos', async () => {
    await montar();
    const { rows: [row] } = await db.query(`select meta, conversations_opened from public.content_production_items where code = 'F01'`);
    expect(row).toEqual({ meta: {}, conversations_opened: null });
    const m = { angulo: 'objeção', modelo: 'PAS', pedido: 'DM' };
    expect((await meta('Lead Magnet', m)).rows[0].meta).toEqual(m);
    expect((await meta('Lead Magnet', {})).rows[0].meta).toEqual({});
  });

  it('meta de outro bot, chave estranha, texto vazio/longo ou item agendado são recusados', async () => {
    await montar();
    expect(await erro(meta('Showrunner', { angulo: 'x' }))).toBe('42501');
    expect(await erro(meta('Lead Magnet', { angulo: 'x' }, 'F99'))).toBe('P0002');
    expect(await erro(meta('Lead Magnet', { tema: 'x' }))).toBe('22023');
    expect(await erro(meta('Lead Magnet', { angulo: ' ' }))).toBe('22023');
    expect(await erro(meta('Lead Magnet', { angulo: 'x'.repeat(81) }))).toBe('22023');
    expect(await erro(meta('Lead Magnet', { angulo: 3 }))).toBe('22023');
    expect(await erro(meta('Lead Magnet', ['x']))).toBe('22023');
    await status('Agendado');
    expect(await erro(meta('Lead Magnet', { angulo: 'x' }))).toBe('55000');
  });

  it('resultado: só depois de aprovado; grava conversas e link, null não apaga o link', async () => {
    await montar();
    expect(await erro(resultado(3, null))).toBe('55000');
    await status('Published');
    expect((await resultado(3, 'https://www.linkedin.com/feed/update/urn:li:activity:1')).rows[0])
      .toEqual({ conversations_opened: 3, published_url: 'https://www.linkedin.com/feed/update/urn:li:activity:1' });
    expect((await resultado(5, null)).rows[0])
      .toEqual({ conversations_opened: 5, published_url: 'https://www.linkedin.com/feed/update/urn:li:activity:1' });
  });

  it('resultado inválido é recusado', async () => {
    await montar();
    await status('Aprovado');
    expect(await erro(resultado(-1, null))).toBe('22023');
    expect(await erro(resultado(1, 'http://x.com'))).toBe('22023');
    expect(await erro(resultado(1, null, ' '))).toBe('22023');
  });

  it('só o service_role chama as funções', async () => {
    await montar();
    const { rows: [r] } = await db.query(`select
      has_function_privilege('authenticated', 'public.inbox_set_meta(text, text, text, jsonb)', 'execute') as a,
      has_function_privilege('authenticated', 'public.set_content_result(uuid, text, integer, text)', 'execute') as b`);
    expect(r).toEqual({ a: false, b: false });
  });

  it('rodar de novo não quebra', async () => {
    await montar();
    await db.exec(`reset role`);
    await db.exec(FUNDO);
    await db.exec(`set role service_role`);
    expect((await meta('Lead Magnet', { pedido: 'diagnóstico' })).rows[0].meta).toEqual({ pedido: 'diagnóstico' });
  });
});
