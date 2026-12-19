// Prova da migração "Desfazer" (Felipe, 19/12/2026): o Victor marcou o T01 como
// publicado sem ter publicado. O "Já publiquei" guarda a etapa de antes e o
// Desfazer volta o post para ela, sem o link.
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
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261219120000_ja_publiquei.sql',
].map(read);
const DESFAZER = read('../migrations/20261219140000_desfazer_publicado.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;
const URL1 = 'https://www.linkedin.com/feed/update/urn:li:activity:1';

describe('migração: Desfazer o Já publiquei', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async (extra = []) => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, ...extra, DESFAZER]) await db.exec(sql);
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Lead Magnet', '{"code":"T01","content_kind":"roteiro","title":"T01","script":"s","caption":"post"}')`);
  };
  const id = async () => (await db.query(`select id from public.content_production_items where code = 'T01'`)).rows[0].id;
  const marcar = async (url = URL1) =>
    db.query(`select status, published_url, published_by_hand_from from public.mark_content_published($1, 'Victor', $2)`, [await id(), url]);
  const desfazer = async (by = 'Victor') =>
    db.query(`select status, published_url, published_by_hand_from, status_changed_by from public.unmark_content_published($1, $2)`, [await id(), by]);
  const status = async (s) => { await db.query(`update public.content_production_items set status = $1 where code = 'T01'`, [s]); };
  const erro = async (p) => { try { await p; return null; } catch (e) { return e.code; } };

  it('Já publiquei guarda a etapa de antes; Desfazer volta para ela, sem o link', async () => {
    await montar();
    expect((await marcar()).rows[0]).toEqual({ status: 'Published', published_url: URL1, published_by_hand_from: 'Aguardando Victor' });
    expect((await desfazer()).rows[0]).toEqual({ status: 'Aguardando Victor', published_url: null, published_by_hand_from: null, status_changed_by: 'Victor' });
  });

  it('volta para Aprovado ou Agendado se era isso; trocar o link não perde a etapa', async () => {
    for (const s of ['Aprovado', 'Agendado', 'Ajustar']) {
      await montar();
      await status(s);
      await marcar();
      await marcar('https://www.linkedin.com/posts/outro');
      expect((await desfazer()).rows[0].status).toBe(s);
      await db.close(); db = undefined;
    }
  });

  it('publicado pelo agendador ou pelo bot não desfaz; nem post que não está publicado', async () => {
    await montar();
    await status('Published');
    expect(await erro(desfazer())).toBe('55000');
    await status('Aprovado');
    expect(await erro(desfazer())).toBe('55000');
    expect(await erro(desfazer(' '))).toBe('22023');
    expect(await erro(db.query(`select public.unmark_content_published('00000000-0000-4000-8000-000000000000', 'Victor')`))).toBe('P0002');
  });

  it('item que já existia não muda; o site não chama direto', async () => {
    await montar();
    const { rows: [r] } = await db.query(`select published_by_hand_from from public.content_production_items where code = 'T01'`);
    expect(r.published_by_hand_from).toBeNull();
    const item = await id();
    await db.exec(`reset role; set role authenticated`);
    expect(await erro(db.query(`select public.unmark_content_published($1, 'Victor')`, [item]))).toBe('42501');
  });
});
