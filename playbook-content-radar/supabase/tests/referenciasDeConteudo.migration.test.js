// Prova da migração de referências de conteúdo (o Victor cola um link ou texto e
// o Showrunner faz o roteiro) no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { REFERENCE_BOT, REFERENCE_DELIVERY_KIND, REFERENCE_FORMATS, REFERENCE_PLATFORMS } from '../functions/_shared/contentReferences.ts';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  './sql/00_ideas_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
].map(read);
const MIGRACAO = read('../migrations/20261209100000_referencias_de_conteudo.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

const send = (db, { url = 'https://lnkd.in/p/de24Enz9', platform = 'linkedin', text = null, note = null, format = null, by = 'Victor' } = {}) =>
  db.query('select * from public.send_content_reference($1, $2, $3, $4, $5, $6)', [url, platform, text, note, format, by]);

describe('migração — referências de conteúdo', { timeout: 30_000 }, () => {
  let db;
  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
  };
  afterEach(async () => { await db?.close(); db = undefined; });

  it('grava com code RF-, formato reels e bot Showrunner por padrão', async () => {
    await montar();
    const { rows: [ref] } = await send(db, { text: '  Meu bot dizia tá pronto  ', note: ' bom roteiro curto ' });
    expect(ref.code).toMatch(/^RF-[0-9A-F]{8}$/);
    expect(ref).toMatchObject({ platform: 'linkedin', pasted_text: 'Meu bot dizia tá pronto', note: 'bom roteiro curto', target_format: 'reels', target_bot: 'Showrunner', requested_by: 'Victor' });
  });

  it('recusa sem link e sem texto, link que não é http, formato ou plataforma fora da lista e sem quem mandou', async () => {
    await montar();
    await expect(send(db, { url: null, platform: 'texto' })).rejects.toThrow(/tem_conteudo/);
    await expect(send(db, { url: 'ftp://x' })).rejects.toThrow(/url_check/);
    await expect(send(db, { format: 'podcast' })).rejects.toThrow(/format_check/);
    await expect(send(db, { platform: 'orkut' })).rejects.toThrow(/platform_check/);
    await expect(send(db, { by: '  ' })).rejects.toThrow(/obrigatório/);
  });

  it('o feed liga a referência ao roteiro entregue com o mesmo code', async () => {
    await montar();
    const { rows: [ref] } = await send(db);
    let { rows: [feed] } = await db.query('select * from public.v_reference_feed where request_id = $1', [ref.id]);
    expect(feed.delivered).toBe(false);
    await db.query(`select public.inbox_upsert_item('Showrunner', jsonb_build_object('code', $1::text, 'content_kind', 'roteiro', 'title', 'R16 — pstack', 'caption', 'roteiro'))`, [ref.code]);
    ({ rows: [feed] } = await db.query('select * from public.v_reference_feed where request_id = $1', [ref.id]));
    expect(feed).toMatchObject({ delivered: true, delivered_status: 'Aguardando Victor', delivered_title: 'R16 — pstack' });
  });

  it('o navegador não lê nem grava: só a service key', async () => {
    await montar();
    const { rows } = await db.query(`
      select has_table_privilege('anon', 'public.content_references', 'select') as anon_le,
             has_table_privilege('anon', 'public.v_reference_feed', 'select') as anon_feed,
             has_function_privilege('anon', 'public.send_content_reference(text, text, text, text, text, text)', 'execute') as anon_manda,
             has_function_privilege('service_role', 'public.send_content_reference(text, text, text, text, text, text)', 'execute') as service_manda`);
    expect(rows[0]).toEqual({ anon_le: false, anon_feed: false, anon_manda: false, service_manda: true });
  });

  it('rodar de novo não quebra', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const { rows: [ref] } = await send(db);
    expect(ref.code).toMatch(/^RF-/);
  });

  it('as listas da Edge Function batem com o banco', () => {
    expect(REFERENCE_BOT).toBe('Showrunner');
    expect(REFERENCE_DELIVERY_KIND).toBe('roteiro');
    expect(MIGRACAO).toContain(`default '${REFERENCE_BOT}'`);
    expect(MIGRACAO).toContain(`platform in (${REFERENCE_PLATFORMS.map((p) => `'${p}'`).join(', ')})`);
    expect(MIGRACAO).toContain(`target_format in (${REFERENCE_FORMATS.map((p) => `'${p}'`).join(', ')})`);
  });
});
