// Prova da migração da etapa do funil: o bot Segundo Cérebro marca cada item
// como topo, meio ou fundo, e a página do hub filtra por isso.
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
].map(read);
const ETAPA = read('../migrations/20261216120000_etapa_do_funil.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: etapa do funil', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, ETAPA]) await db.exec(sql);
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Segundo Cérebro', '{"code":"SC01","content_kind":"carrossel","title":"Pare de reexplicar seu contexto"}')`);
  };
  const marcar = (bot, etapa, code = 'SC01') =>
    db.query(`select funnel_stage from public.inbox_set_funnel_stage($1, $2, 'carrossel', $3)`, [bot, code, etapa]);
  const erro = async (promessa) => { try { await promessa; return null; } catch (e) { return e.code; } };
  const etapa = async () => (await db.query(`select funnel_stage from public.content_production_items where code = 'SC01'`)).rows[0].funnel_stage;

  it('item nasce sem etapa; o bot marca, troca e apaga com null', async () => {
    await montar();
    expect(await etapa()).toBeNull();
    expect((await marcar('Segundo Cérebro', 'topo')).rows[0].funnel_stage).toBe('topo');
    await marcar('Segundo Cérebro', 'fundo');
    expect(await etapa()).toBe('fundo');
    await marcar('Segundo Cérebro', null);
    expect(await etapa()).toBeNull();
  });

  it('etapa inválida, item de outro bot, item que não existe ou já agendado são recusados', async () => {
    await montar();
    expect(await erro(marcar('Segundo Cérebro', 'meio-baixo'))).toBe('22023');
    expect(await erro(marcar('Showrunner', 'topo'))).toBe('42501');
    expect(await erro(marcar('Segundo Cérebro', 'topo', 'SC99'))).toBe('P0002');
    await db.query(`update public.content_production_items set status = 'Agendado' where code = 'SC01'`);
    expect(await erro(marcar('Segundo Cérebro', 'topo'))).toBe('55000');
  });

  it('o CHECK da tabela também barra etapa inválida gravada direto', async () => {
    await montar();
    expect(await erro(db.query(`update public.content_production_items set funnel_stage = 'lateral' where code = 'SC01'`))).toBe('23514');
  });

  it('só o service_role chama a função', async () => {
    await montar();
    const { rows } = await db.query(`select has_function_privilege('authenticated', 'public.inbox_set_funnel_stage(text, text, text, text)', 'execute') as pode`);
    expect(rows[0].pode).toBe(false);
  });

  it('rodar de novo não quebra', async () => {
    await montar();
    await marcar('Segundo Cérebro', 'meio');
    await db.exec(`reset role`);
    await db.exec(ETAPA);
    await db.exec(`set role service_role`);
    expect(await etapa()).toBe('meio');
  });
});
