// Prova da migração das opções de post: o bot manda 2 a 5 versões do post e o
// time escolhe uma na pauta (a escolhida vira a legenda pela edit_content_text).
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
const OPCOES = read('../migrations/20261208200000_opcoes_de_post.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: opções de post do bot', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async (opcoes = OPCOES) => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, opcoes]) await db.exec(sql);
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Lead Magnet', '{"code":"LM-1","content_kind":"roteiro","title":"LM 1","script":"material","caption":"opção A"}')`);
  };
  const salvar = (bot, opcoes, code = 'LM-1') =>
    db.query(`select caption_options from public.inbox_set_caption_options($1, $2, 'roteiro', $3::jsonb)`, [bot, code, JSON.stringify(opcoes)]);
  const erro = async (promessa) => { try { await promessa; return null; } catch (e) { return e.code; } };
  const opcoesGravadas = async () => (await db.query(`select caption_options from public.content_production_items where code = 'LM-1'`)).rows[0].caption_options;

  it('item novo nasce sem opções; o bot grava e troca as opções do item dele', async () => {
    await montar();
    expect(await opcoesGravadas()).toEqual([]);
    expect((await salvar('Lead Magnet', ['opção A', 'opção B', 'opção C'])).rows[0].caption_options).toEqual(['opção A', 'opção B', 'opção C']);
    await salvar('Lead Magnet', ['nova A', 'nova B']);
    expect(await opcoesGravadas()).toEqual(['nova A', 'nova B']);
  });

  it('lista vazia apaga as opções', async () => {
    await montar();
    await salvar('Lead Magnet', ['opção A', 'opção B']);
    await salvar('Lead Magnet', []);
    expect(await opcoesGravadas()).toEqual([]);
  });

  it('item de outro bot, item que não existe, formato errado ou item já agendado são recusados', async () => {
    await montar();
    expect(await erro(salvar('Showrunner', ['a', 'b']))).toBe('42501');
    expect(await erro(salvar('Lead Magnet', ['a', 'b'], 'LM-X'))).toBe('P0002');
    expect(await erro(salvar('Lead Magnet', ['só uma']))).toBe('22023');
    expect(await erro(salvar('Lead Magnet', ['a', 'b', 'c', 'd', 'e', 'f']))).toBe('22023');
    expect(await erro(salvar('Lead Magnet', ['a', '   ']))).toBe('22023');
    expect(await erro(salvar('Lead Magnet', ['a', 2]))).toBe('22023');
    await db.query(`update public.content_production_items set status = 'Agendado' where code = 'LM-1'`);
    expect(await erro(salvar('Lead Magnet', ['a', 'b']))).toBe('55000');
  });

  it('escolher uma opção pela edição troca a legenda e mantém as opções', async () => {
    await montar();
    await salvar('Lead Magnet', ['opção A', 'opção B']);
    const { rows: [{ id }] } = await db.query(`select id from public.content_production_items where code = 'LM-1'`);
    await db.query(`select public.edit_content_text($1, 1, 'material', 'opção B', 'Victor')`, [id]);
    const { rows: [row] } = await db.query(`select caption, version, caption_options from public.content_production_items where id = $1`, [id]);
    expect(row).toEqual({ caption: 'opção B', version: 2, caption_options: ['opção A', 'opção B'] });
  });

  it('só o service_role chama a função', async () => {
    await montar();
    const { rows } = await db.query(`select has_function_privilege('authenticated', 'public.inbox_set_caption_options(text, text, text, jsonb)', 'execute') as pode`);
    expect(rows[0].pode).toBe(false);
  });

  it('rodar de novo não quebra', async () => {
    await montar();
    await db.exec(`reset role`);
    await db.exec(OPCOES);
    await db.exec(`set role service_role`);
    await salvar('Lead Magnet', ['a', 'b']);
    expect(await opcoesGravadas()).toEqual(['a', 'b']);
  });
});
