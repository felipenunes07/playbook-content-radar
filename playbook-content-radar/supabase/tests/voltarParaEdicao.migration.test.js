// Prova da migração "voltar para Edição" no PGlite: o vídeo editado aprovado
// volta para a revisão (Aguardando Victor) para receber ajustes de novo.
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
  '../migrations/20261209160000_ajustes_de_edicao.sql',
].map(read);
const MIGRACAO = read('../migrations/20261209180000_voltar_para_edicao.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — voltar para Edição', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const item = async (code, kind, bot = 'Reels Editor') => {
    await db.query(`select public.inbox_upsert_item($1, $2::jsonb)`, [bot, JSON.stringify({ code, content_kind: kind, title: `${code} ${kind}` })]);
    return one(`select id, version, status from public.content_production_items where code = $1 and content_kind = $2`, [code, kind]);
  };
  const aprovar = (id, version = 1) => db.query(`select public.review_content_item($1, $2, 'approve', null, 'Victor')`, [id, version]);
  const voltar = (id, by = 'Felipe') => db.query('select * from public.reopen_edit($1, $2)', [id, by]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('vídeo aprovado volta para Aguardando Victor, guarda quem voltou e aceita ajustes de novo', async () => {
    await montar();
    const v = await item('R8', 'reels_editado');
    await aprovar(v.id);
    const { rows: [depois] } = await voltar(v.id);
    expect(depois).toMatchObject({ id: v.id, status: 'Aguardando Victor', version: 1 });
    expect(await one('select item_id, version, reopened_by from public.content_edit_reopens')).toEqual({ item_id: v.id, version: 1, reopened_by: 'Felipe' });
    // Os ajustes funcionam de novo e o pedido de ajuste sai normal.
    await db.query(`insert into public.content_edit_notes (item_id, version, comment, author) values ($1, 1, 'Corta o final', 'Felipe')`, [v.id]);
    const { rows: [ajuste] } = await db.query('select * from public.send_edit_notes($1, 1, $2)', [v.id, 'Felipe']);
    expect(ajuste.status).toBe('Ajustar');
  });

  it('só vídeo editado aprovado volta: roteiro, em revisão, agendado ou sem quem voltou dão erro', async () => {
    await montar();
    const v = await item('R8', 'reels_editado');
    expect((await erro(voltar(v.id))).code).toBe('55000'); // ainda em revisão
    await aprovar(v.id);
    expect((await erro(voltar(v.id, '  '))).code).toBe('22023');
    const r = await item('R9', 'roteiro', 'Showrunner');
    await aprovar(r.id);
    expect((await erro(voltar(r.id))).code).toBe('22023');
    expect((await erro(voltar('00000000-0000-4000-8000-000000000000'))).code).toBe('P0002');
    await db.query(`update public.content_production_items set status = 'Agendado' where id = $1`, [v.id]);
    expect((await erro(voltar(v.id))).code).toBe('55000');
    expect(await one('select count(*)::int as n from public.content_edit_reopens')).toEqual({ n: 0 });
  });

  it('só o service_role chama', async () => {
    await montar();
    const pode = await one(`select has_function_privilege('authenticated', 'public.reopen_edit(uuid,text)', 'execute') as a,
      has_function_privilege('service_role', 'public.reopen_edit(uuid,text)', 'execute') as s`);
    expect(pode).toEqual({ a: false, s: true });
  });
});
