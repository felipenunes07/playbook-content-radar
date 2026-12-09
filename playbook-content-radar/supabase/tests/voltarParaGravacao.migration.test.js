// Prova da migração "Voltar para Gravação" no PGlite: o Victor manda de novo
// para a fila de Gravação um roteiro que já foi gravado (e talvez já editado).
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
  '../migrations/20261204120000_sala_producao_pedidos.sql',
  '../migrations/20261207130000_gravacao_do_victor.sql',
  '../migrations/20261208120000_gravacao_link_drive.sql',
].map(read);
const MIGRACAO = read('../migrations/20261209140000_voltar_para_gravacao.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — voltar para Gravação', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  // Roteiro R1 aprovado; gravado = pedido ao Reels Editor; editado = vídeo entregue.
  const roteiro = async ({ aprovado = true, gravado = false, editado = false } = {}) => {
    await db.query(`select public.inbox_upsert_item('Showrunner', '{"code":"R1","content_kind":"roteiro","title":"R1","script":"gancho"}')`);
    const r = await one(`select id, version from public.content_production_items where code = 'R1' and content_kind = 'roteiro'`);
    if (aprovado) await db.query(`select * from public.review_content_item($1, $2, 'approve', null, 'Victor', null)`, [r.id, r.version]);
    if (gravado) await db.query('select * from public.request_recording_edit($1, $2, null, $3)', [r.id, `recordings/${r.id}/a.mp4`, 'Victor']);
    if (editado) await db.query(`select public.inbox_upsert_item('Reels Editor', '{"code":"R1","content_kind":"reels_editado","title":"R1 reels"}')`);
    return r.id;
  };
  const voltar = (id, by = 'Victor') => db.query('select * from public.reset_recording($1, $2)', [id, by]);

  it('guarda o pedido no histórico, apaga o pedido e deixa gravar de novo', async () => {
    await montar();
    const id = await roteiro({ gravado: true });
    const { rows: [reset] } = await voltar(id);
    expect(reset).toMatchObject({ source_item_id: id, code: 'R1', title: 'R1', recording_path: `recordings/${id}/a.mp4`, requested_by: 'Victor', video_item_id: null, video_version: null, reset_by: 'Victor' });
    expect(reset.request_id).toBeTruthy();
    expect((await one('select count(*)::int n from public.content_production_requests where source_item_id = $1', [id])).n).toBe(0);
    const { rows: [novo] } = await db.query('select * from public.request_recording_edit($1, $2, null, $3)', [id, `recordings/${id}/b.mp4`, 'Victor']);
    expect(novo.created).toBe(true);
  });

  it('com o vídeo editado já entregue, guarda qual versão dele existia', async () => {
    await montar();
    const id = await roteiro({ gravado: true, editado: true });
    const { rows: [reset] } = await voltar(id, 'Felipe');
    expect(reset.video_item_id).toBeTruthy();
    expect(reset).toMatchObject({ video_version: 1, reset_by: 'Felipe' });
  });

  it('recusa roteiro não aprovado, ainda não gravado, vídeo agendado e sem quem pediu', async () => {
    await montar();
    const naoAprovado = await roteiro({ aprovado: false });
    await expect(voltar(naoAprovado)).rejects.toThrow(/aprovado/);
    await db.query(`delete from public.content_production_items`);
    const semGravar = await roteiro();
    await expect(voltar(semGravar)).rejects.toThrow(/ainda não foi gravado/);
    await expect(voltar(semGravar, '  ')).rejects.toThrow(/obrigatório/);
    await db.query(`select * from public.request_recording_edit($1, $2, null, 'Victor')`, [semGravar, `recordings/${semGravar}/a.mp4`]);
    await db.query(`select public.inbox_upsert_item('Reels Editor', '{"code":"R1","content_kind":"reels_editado","title":"R1 reels"}')`);
    await db.query(`update public.content_production_items set status = 'Agendado' where content_kind = 'reels_editado'`);
    await expect(voltar(semGravar)).rejects.toThrow(/agendado ou publicado/);
  });

  it('só a production-room (service_role) chama a função e lê o histórico', async () => {
    await montar();
    const pode = async (role, priv, obj) => (await one(`select has_${obj}_privilege($1, $2, $3) ok`, [role, obj === 'function' ? 'public.reset_recording(uuid,text)' : 'public.content_recording_resets', priv])).ok;
    expect(await pode('service_role', 'execute', 'function')).toBe(true);
    expect(await pode('anon', 'execute', 'function')).toBe(false);
    expect(await pode('authenticated', 'execute', 'function')).toBe(false);
    expect(await pode('service_role', 'select', 'table')).toBe(true);
    expect(await pode('anon', 'select', 'table')).toBe(false);
  });

  it('rodar de novo não quebra (idempotente)', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const id = await roteiro({ gravado: true });
    await expect(voltar(id)).resolves.toBeTruthy();
  });
});
