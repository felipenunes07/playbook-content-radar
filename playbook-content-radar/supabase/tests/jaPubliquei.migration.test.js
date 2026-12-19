// Prova da migração "Já publiquei" (Felipe, 19/12/2026): o Victor postou direto
// no LinkedIn e marca no hub; o post vai para Publicado com o link.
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
].map(read);
const JA = read('../migrations/20261219120000_ja_publiquei.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;
const URL1 = 'https://www.linkedin.com/feed/update/urn:li:activity:1';

describe('migração: Já publiquei', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, JA]) await db.exec(sql);
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Lead Magnet', '{"code":"T01","content_kind":"roteiro","title":"T01","script":"s","caption":"post"}')`);
  };
  const id = async () => (await db.query(`select id from public.content_production_items where code = 'T01'`)).rows[0].id;
  const marcar = async (url, by = 'Victor') =>
    db.query(`select status, published_url, status_changed_by from public.mark_content_published($1, $2, $3)`, [await id(), by, url]);
  const status = async (s) => { await db.query(`update public.content_production_items set status = $1 where code = 'T01'`, [s]); };
  const erro = async (p) => { try { await p; return null; } catch (e) { return e.code; } };

  it('de Aguardando Victor (ajuste feito) vai direto para Publicado, com o link e quem marcou', async () => {
    await montar();
    expect((await marcar(` ${URL1} `)).rows[0]).toEqual({ status: 'Published', published_url: URL1, status_changed_by: 'Victor' });
  });

  it('vale de Com o bot, Aprovado e Agendado; já publicado só troca o link', async () => {
    for (const s of ['Ajustar', 'Aprovado', 'Agendado']) {
      await montar();
      await status(s);
      expect((await marcar(URL1)).rows[0].status).toBe('Published');
      await db.close(); db = undefined;
    }
    await montar();
    await marcar(URL1);
    expect((await marcar('https://www.linkedin.com/posts/x')).rows[0]).toMatchObject({ status: 'Published', published_url: 'https://www.linkedin.com/posts/x' });
  });

  it('sem link https, sem quem marcou, reprovado ou item que não existe: recusa', async () => {
    await montar();
    expect(await erro(marcar(null))).toBe('22023');
    expect(await erro(marcar('http://x.com'))).toBe('22023');
    expect(await erro(marcar(URL1, ' '))).toBe('22023');
    expect(await erro(db.query(`select public.mark_content_published('00000000-0000-4000-8000-000000000000', 'Victor', $1)`, [URL1]))).toBe('P0002');
    await status('Reprovado');
    expect(await erro(marcar(URL1))).toBe('55000');
  });

  it('o site não chama direto: só a função production-room (service role)', async () => {
    await montar();
    const item = await id();
    await db.exec(`reset role; set role authenticated`);
    expect(await erro(db.query(`select public.mark_content_published($1, 'Victor', $2)`, [item, URL1]))).toBe('42501');
  });
});
