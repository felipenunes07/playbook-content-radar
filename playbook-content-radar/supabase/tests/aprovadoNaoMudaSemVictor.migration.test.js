// Prova no PGlite: vídeo editado aprovado e com material não recebe versão nova
// de bot (o caso do R19 em 09/12). A edição do Victor e o "Voltar para Edição"
// continuam funcionando.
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
  '../migrations/20261209160000_ajustes_de_edicao.sql',
  '../migrations/20261209180000_voltar_para_edicao.sql',
  '../migrations/20261209200000_material_do_reels.sql',
].map(read);
const MIGRACAO = read('../migrations/20261210090000_aprovado_nao_muda_sem_victor.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — aprovado com material não muda sem o Victor', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const upsert = (code, fields = {}) => db.query(`select public.inbox_upsert_item('Reels Editor', $1::jsonb)`,
    [JSON.stringify({ code, content_kind: 'reels_editado', title: `${code} reels`, caption: 'Legenda v1', ...fields })]);
  const estado = (code) => one(`select id, version, status, caption from public.content_production_items where code = $1 and content_kind = 'reels_editado'`, [code]);
  const aprovar = (id, version = 1) => db.query(`select public.review_content_item($1, $2, 'approve', null, 'Victor')`, [id, version]);
  const material = (code) => db.query(`select * from public.inbox_deliver_material('Instagram Magnet', $1, 'https://playbooklab.notion.site/x', 'RETRO')`, [code]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('R19: aprovado com material, o bot manda legenda nova e o banco recusa sem mexer no vídeo', async () => {
    await montar();
    await upsert('R19');
    const v = await estado('R19');
    await aprovar(v.id);
    await material('R19');
    const e = await erro(upsert('R19', { caption: 'Legenda v2' }));
    expect(e.code).toBe('55000');
    expect(e.message).toMatch(/R19 já foi aprovado pelo Victor e tem material/);
    expect(await estado('R19')).toMatchObject({ version: 1, status: 'Aprovado', caption: 'Legenda v1' });
  });

  it('reenvio igual não é versão nova e passa', async () => {
    await montar();
    await upsert('R19');
    const v = await estado('R19');
    await aprovar(v.id);
    await material('R19');
    await upsert('R19');
    expect(await estado('R19')).toMatchObject({ version: 1, status: 'Aprovado' });
  });

  it('aprovado sem material ainda aceita versão nova de bot (fora da fase Material, nada muda)', async () => {
    await montar();
    await upsert('R20');
    const v = await estado('R20');
    await aprovar(v.id);
    await upsert('R20', { caption: 'Legenda v2' });
    expect(await estado('R20')).toMatchObject({ version: 2, status: 'Aguardando Victor', caption: 'Legenda v2' });
  });

  it('Voltar para Edição libera a versão nova do bot', async () => {
    await montar();
    await upsert('R19');
    const v = await estado('R19');
    await aprovar(v.id);
    await material('R19');
    await db.query('select * from public.reopen_edit($1, $2)', [v.id, 'Victor']);
    await upsert('R19', { caption: 'Legenda v2' });
    expect(await estado('R19')).toMatchObject({ version: 2, status: 'Aguardando Victor', caption: 'Legenda v2' });
  });

  it('a edição do Victor no hub continua valendo e mantém Aprovado', async () => {
    await montar();
    await upsert('R19');
    const v = await estado('R19');
    await aprovar(v.id);
    await material('R19');
    await db.query(`select public.edit_content_text($1, 1, null, 'Legenda do Victor', 'Victor')`, [v.id]);
    expect(await estado('R19')).toMatchObject({ version: 2, status: 'Aprovado', caption: 'Legenda do Victor' });
  });
});
