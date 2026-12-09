// Prova da migração "ajustes de edição" no PGlite: Victor e Felipe juntam
// ajustes (comentário, minuto e print) no vídeo editado e mandam todos de uma vez.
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
const MIGRACAO = read('../migrations/20261209160000_ajustes_de_edicao.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — ajustes de edição', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const video = async () => {
    await db.query(`select public.inbox_upsert_item('Reels Editor', '{"code":"R8","content_kind":"reels_editado","title":"R8 reels"}')`);
    return one(`select id, version from public.content_production_items where code = 'R8'`);
  };
  const nota = (id, { version = 1, at = null, comment = 'corta', path = null, by = 'Victor' } = {}) =>
    db.query(`insert into public.content_edit_notes (item_id, version, at_seconds, comment, image_path, author) values ($1, $2, $3, $4, $5, $6) returning *`,
      [id, version, at, comment, path, by]);
  const mandar = (id, version = 1, by = 'Victor') => db.query('select * from public.send_edit_notes($1, $2, $3)', [id, version, by]);

  it('manda os ajustes juntos como um pedido de ajuste, em ordem de minuto, e marca cada um como mandado', async () => {
    await montar();
    const v = await video();
    await nota(v.id, { at: 31, comment: 'Música alta no final' });
    await nota(v.id, { at: 4, comment: 'Corta o respiro antes do gancho', path: `edit-notes/${v.id}/a.png` });
    await nota(v.id, { comment: 'Legenda cobrindo o rosto', by: 'Felipe' });
    const { rows: [item] } = await mandar(v.id);
    expect(item).toMatchObject({ id: v.id, status: 'Ajustar' });
    const review = await one(`select id, decision, comment, reviewer from public.content_reviews where item_id = $1`, [v.id]);
    expect(review).toMatchObject({ decision: 'adjust', reviewer: 'Victor' });
    expect(review.comment).toBe([
      'Ajustes da edição (v1):',
      '1. [0:04] Corta o respiro antes do gancho (com print) — Victor',
      '2. [0:31] Música alta no final — Victor',
      '3. Legenda cobrindo o rosto — Felipe',
    ].join('\n'));
    const marcadas = await one(`select count(*)::int n from public.content_edit_notes where review_id = $1 and sent_at is not null`, [review.id]);
    expect(marcadas.n).toBe(3);
  });

  it('sem ajuste pendente não manda nada; ajuste de outra versão não entra', async () => {
    await montar();
    const v = await video();
    await expect(mandar(v.id)).rejects.toThrow(/nenhum ajuste/);
    await nota(v.id, { version: 2 });
    await expect(mandar(v.id)).rejects.toThrow(/nenhum ajuste/);
  });

  it('recusa comentário vazio, minuto negativo e print fora da pasta do vídeo', async () => {
    await montar();
    const v = await video();
    await expect(nota(v.id, { comment: '   ' })).rejects.toThrow(/comment/);
    await expect(nota(v.id, { at: -1 })).rejects.toThrow(/at_seconds/);
    await expect(nota(v.id, { path: 'edit-notes/outro/a.png' })).rejects.toThrow(/image_path/);
  });

  it('só a production-room (service_role) lê, grava e manda', async () => {
    await montar();
    const pode = async (role, priv, obj) => (await one(`select has_${obj}_privilege($1, $2, $3) ok`, [role, obj === 'function' ? 'public.send_edit_notes(uuid,int,text)' : 'public.content_edit_notes', priv])).ok;
    expect(await pode('service_role', 'execute', 'function')).toBe(true);
    expect(await pode('anon', 'execute', 'function')).toBe(false);
    expect(await pode('authenticated', 'execute', 'function')).toBe(false);
    expect(await pode('service_role', 'insert', 'table')).toBe(true);
    expect(await pode('anon', 'select', 'table')).toBe(false);
  });

  it('rodar de novo não quebra (idempotente)', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const v = await video();
    await nota(v.id);
    await expect(mandar(v.id)).resolves.toBeTruthy();
  });
});
