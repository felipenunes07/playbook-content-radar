// Prova da migração "acompanhar o material" no PGlite: cada passo do material
// (pedido, ajuste, entrega, edição) fica no histórico, e o Victor pode editar
// a palavra-chave e o link do Notion pelo hub.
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
  '../migrations/20261209200000_material_do_reels.sql',
].map(read);
const MIGRACAO = read('../migrations/20261209220000_acompanhar_material.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — acompanhar o material', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async (antes) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    if (antes) await antes();
    await db.exec(MIGRACAO);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const video = async (code = 'R8') => {
    await db.query(`select public.inbox_upsert_item('Reels Editor', $1::jsonb)`, [JSON.stringify({ code, content_kind: 'reels_editado', title: `${code} vídeo` })]);
    return one(`select id from public.content_production_items where code = $1 and content_kind = 'reels_editado'`, [code]);
  };
  const aprovar = (id) => db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [id]);
  const eventos = async (id) => (await db.query(
    'select kind, actor, comment, notion_url, keyword from public.content_material_events where item_id = $1 order by created_at, kind', [id])).rows;
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('material entregue antes da migração entra no histórico como entregue', async () => {
    let v;
    await montar(async () => {
      v = await video();
      await aprovar(v.id);
      await db.query(`select * from public.inbox_deliver_material('Instagram Magnet', 'R8', 'https://n.so/r8', 'retro')`);
    });
    expect(await eventos(v.id)).toEqual([{ kind: 'entregue', actor: 'Instagram Magnet', comment: null, notion_url: 'https://n.so/r8', keyword: 'RETRO' }]);
  });

  it('a entrega do bot vai para o histórico; pedido e ajuste a função grava direto', async () => {
    await montar();
    const v = await video();
    await aprovar(v.id);
    await db.query(`insert into public.content_material_events (item_id, kind, actor, notified) values ($1, 'pedido', 'Victor', true)`, [v.id]);
    await db.query(`select * from public.inbox_deliver_material('Instagram Magnet', 'R8', 'https://n.so/r8', 'retro')`);
    await db.query(`insert into public.content_material_events (item_id, kind, actor, comment) values ($1, 'ajuste', 'Victor', 'troca o prompt')`, [v.id]);
    expect((await eventos(v.id)).map((e) => e.kind)).toEqual(['pedido', 'entregue', 'ajuste']);
    expect((await erro(db.query(`insert into public.content_material_events (item_id, kind, actor) values ($1, 'ajuste', 'Victor')`, [v.id]))).message)
      .toMatch(/content_material_events_comment_check/);
  });

  it('edit_material: o Victor troca a palavra-chave e o link; só vídeo aprovado; vai para o histórico', async () => {
    await montar();
    const v = await video();
    expect((await erro(db.query(`select * from public.edit_material($1, 'Victor', 'https://n.so/x', 'x')`, [v.id]))).code).toBe('55000');
    await aprovar(v.id);
    expect((await erro(db.query(`select * from public.edit_material($1, 'Victor', 'http://n.so/x', 'x')`, [v.id]))).code).toBe('22023');
    expect((await erro(db.query(`select * from public.edit_material($1, ' ', 'https://n.so/x', 'x')`, [v.id]))).code).toBe('22023');
    const m = await one(`select * from public.edit_material($1, 'Victor', 'https://n.so/manual', ' claude ')`, [v.id]);
    expect(m).toMatchObject({ item_id: v.id, notion_url: 'https://n.so/manual', keyword: 'CLAUDE', delivered_by: 'Victor' });
    expect(await eventos(v.id)).toEqual([{ kind: 'editado', actor: 'Victor', comment: null, notion_url: 'https://n.so/manual', keyword: 'CLAUDE' }]);
    expect((await erro(db.query(`select * from public.edit_material(gen_random_uuid(), 'Victor', 'https://n.so/x', null)`))).code).toBe('P0002');
  });
});
