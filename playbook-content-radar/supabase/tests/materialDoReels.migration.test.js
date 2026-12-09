// Prova da migração "material do Reels" no PGlite: o Instagram Magnet entrega o
// link do Notion do vídeo aprovado, antes do Social Media agendar.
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
].map(read);
const MIGRACAO = read('../migrations/20261209200000_material_do_reels.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;
const URL1 = 'https://playbook.notion.site/R8-material-abc123';

describe('migração — material do Reels', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const video = async (code = 'R8', kind = 'reels_editado', bot = 'Reels Editor') => {
    await db.query(`select public.inbox_upsert_item($1, $2::jsonb)`, [bot, JSON.stringify({ code, content_kind: kind, title: `${code} vídeo` })]);
    return one(`select id, version from public.content_production_items where code = $1 and content_kind = $2`, [code, kind]);
  };
  const aprovar = (id) => db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [id]);
  const entregar = (code = 'R8', url = URL1, keyword = 'RETROSPECTIVA', bot = 'Instagram Magnet') =>
    db.query('select * from public.inbox_deliver_material($1, $2, $3, $4)', [bot, code, url, keyword]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('entrega o link do Notion do vídeo aprovado; entregar de novo troca o link', async () => {
    await montar();
    const v = await video();
    await aprovar(v.id);
    const { rows: [m] } = await entregar();
    expect(m).toMatchObject({ item_id: v.id, code: 'R8', version: 1, notion_url: URL1, keyword: 'RETROSPECTIVA', status: 'Aprovado' });
    await entregar('R8', 'https://www.notion.so/R8-v2', '  claude ');
    expect(await one('select notion_url, keyword, delivered_by from public.content_materials where item_id = $1', [v.id]))
      .toEqual({ notion_url: 'https://www.notion.so/R8-v2', keyword: 'CLAUDE', delivered_by: 'Instagram Magnet' });
    expect(await one('select count(*)::int as n from public.content_materials')).toEqual({ n: 1 });
  });

  it('só vídeo editado aprovado, link https e sem palavra vazia', async () => {
    await montar();
    const v = await video();
    expect((await erro(entregar())).code).toBe('55000'); // ainda em revisão
    await aprovar(v.id);
    expect((await erro(entregar('R8', 'http://notion.so/x'))).code).toBe('22023');
    expect((await erro(entregar('R99'))).code).toBe('P0002');
    const r = await video('R9', 'roteiro', 'Showrunner');
    await aprovar(r.id);
    expect((await erro(entregar('R9'))).code).toBe('P0002'); // roteiro não tem material
    const { rows: [semPalavra] } = await entregar('R8', URL1, '   ');
    expect(semPalavra.keyword).toBeNull();
  });

  it('só o service_role chama', async () => {
    await montar();
    expect(await one(`select has_function_privilege('authenticated', 'public.inbox_deliver_material(text,text,text,text)', 'execute') as a,
      has_function_privilege('service_role', 'public.inbox_deliver_material(text,text,text,text)', 'execute') as s`)).toEqual({ a: false, s: true });
  });
});
