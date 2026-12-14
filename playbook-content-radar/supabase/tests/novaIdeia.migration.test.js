// Prova da migração da Nova ideia (o Victor escreve ou fala uma ideia do zero e
// manda ao bot da página) no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';
import { NEW_IDEA_BOTS } from '../functions/_shared/newIdeas.ts';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const BASE = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
].map(read);
const MIGRACAO = read('../migrations/20261214120000_nova_ideia.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

const send = (db, { kind = 'post_linkedin', idea = 'Troquei 3 CRMs por um agente', by = 'Victor' } = {}) =>
  db.query('select * from public.send_new_idea($1, $2, $3)', [kind, idea, by]);

describe('migração: Nova ideia', { timeout: 30_000 }, () => {
  let db;
  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, MIGRACAO]) await db.exec(sql);
  };
  afterEach(async () => { await db?.close(); db = undefined; });

  it('grava com code NI- e escolhe o bot pela página', async () => {
    await montar();
    const { rows: [post] } = await send(db, { idea: '  Post sobre o Second Brain  ' });
    expect(post.code).toMatch(/^NI-[0-9A-F]{8}$/);
    expect(post).toMatchObject({ target_kind: 'post_linkedin', target_bot: 'Post LinkedIn', idea: 'Post sobre o Second Brain', requested_by: 'Victor' });
    expect((await send(db, { kind: 'post_linkedin_fundo' })).rows[0].target_bot).toBe('LinkedIn Fundo de Funil');
    expect((await send(db, { kind: 'roteiro' })).rows[0].target_bot).toBe('Showrunner');
  });

  it('recusa ideia vazia, destino fora da lista e sem quem mandou', async () => {
    await montar();
    await expect(send(db, { idea: '   ' })).rejects.toThrow(/ideia é obrigatória/);
    await expect(send(db, { kind: 'carrossel' })).rejects.toThrow(/destino inválido/);
    await expect(send(db, { by: ' ' })).rejects.toThrow(/obrigatório/);
  });

  it('o feed liga a ideia à entrega com o mesmo code e o mesmo tipo', async () => {
    await montar();
    const { rows: [idea] } = await send(db, { kind: 'roteiro' });
    let { rows: [feed] } = await db.query('select * from public.v_new_idea_feed where request_id = $1', [idea.id]);
    expect(feed.delivered).toBe(false);
    await db.query(`select public.inbox_upsert_item('Showrunner', jsonb_build_object('code', $1::text, 'content_kind', 'roteiro', 'title', 'R20 — agentes', 'caption', 'roteiro'))`, [idea.code]);
    ({ rows: [feed] } = await db.query('select * from public.v_new_idea_feed where request_id = $1', [idea.id]));
    expect(feed).toMatchObject({ delivered: true, delivered_status: 'Aguardando Victor', delivered_title: 'R20 — agentes' });
  });

  it('entrega com o code certo mas de outro tipo não conta', async () => {
    await montar();
    const { rows: [idea] } = await send(db, { kind: 'post_linkedin' });
    await db.query(`select public.inbox_upsert_item('Showrunner', jsonb_build_object('code', $1::text, 'content_kind', 'roteiro', 'title', 'x', 'caption', 'x'))`, [idea.code]);
    const { rows: [feed] } = await db.query('select delivered from public.v_new_idea_feed where request_id = $1', [idea.id]);
    expect(feed.delivered).toBe(false);
  });

  it('o navegador não lê nem grava: só a service key', async () => {
    await montar();
    const { rows } = await db.query(`
      select has_table_privilege('anon', 'public.content_new_ideas', 'select') as anon_le,
             has_table_privilege('anon', 'public.v_new_idea_feed', 'select') as anon_feed,
             has_function_privilege('anon', 'public.send_new_idea(text, text, text)', 'execute') as anon_manda,
             has_function_privilege('service_role', 'public.send_new_idea(text, text, text)', 'execute') as service_manda`);
    expect(rows[0]).toEqual({ anon_le: false, anon_feed: false, anon_manda: false, service_manda: true });
  });

  it('rodar de novo não quebra', async () => {
    await montar();
    await db.exec(MIGRACAO);
    expect((await send(db)).rows[0].code).toMatch(/^NI-/);
  });

  it('os bots da Edge Function batem com o banco (a lista vale desde o rascunho)', () => {
    const ATUAL = read('../migrations/20261214240000_nova_ideia_rascunho.sql');
    for (const [kind, bot] of Object.entries(NEW_IDEA_BOTS)) expect(ATUAL).toContain(`when '${kind}' then '${bot}'`);
    expect(ATUAL).toContain(`target_kind in (${Object.keys(NEW_IDEA_BOTS).map((k) => `'${k}'`).join(', ')})`);
  });
});
