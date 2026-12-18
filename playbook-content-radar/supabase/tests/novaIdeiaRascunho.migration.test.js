// Rascunho da Nova ideia e Nova ideia do Lead Magnet (Victor, 14/12/2026), no PGlite.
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
  '../migrations/20261214120000_nova_ideia.sql',
].map(read);
const MIGRACAO = read('../migrations/20261214240000_nova_ideia_rascunho.sql');
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: rascunho da Nova ideia', { timeout: 60_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });
  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE]) await db.exec(sql);
    // Ideia mandada antes da migração: continua mandada.
    await db.query(`select * from public.send_new_idea('post_linkedin', 'ideia antiga', 'Victor')`);
    await db.exec(MIGRACAO);
  };
  const draft = async (idea = 'anotada', kind = 'post_linkedin_fundo', id = null) =>
    (await db.query('select * from public.save_new_idea_draft($1, $2, $3, $4)', [kind, idea, 'Victor', id])).rows[0];
  const feed = async () => (await db.query('select idea from public.v_new_idea_feed order by created_at')).rows.map((r) => r.idea);

  it('a ideia que já tinha sido mandada continua no feed do bot', async () => {
    await montar();
    expect(await feed()).toEqual(['ideia antiga']);
  });

  it('rascunho não aparece para o bot; mandado aparece com a hora do envio', async () => {
    await montar();
    const d = await draft();
    expect(d.code).toMatch(/^NI-[0-9A-F]{8}$/);
    expect(d.sent_at).toBeNull();
    expect(await feed()).toEqual(['ideia antiga']);
    await db.query(`update public.content_new_ideas set created_at = now() - interval '2 days' where id = $1`, [d.id]);
    const { rows: [sent] } = await db.query('select * from public.send_new_idea_draft($1, $2, $3)', [d.id, '  texto final  ', 'Felipe']);
    expect(sent).toMatchObject({ idea: 'texto final', target_bot: 'LinkedIn Fundo de Funil' });
    expect(sent.sent_at).not.toBeNull();
    // O bot lê por created_at: o envio conta como novo.
    expect(Date.now() - new Date(sent.created_at).getTime()).toBeLessThan(60_000);
    expect(await feed()).toEqual(['ideia antiga', 'texto final']);
  });

  it('salvar de novo atualiza o texto; depois de mandado não muda nem apaga', async () => {
    await montar();
    const d = await draft('v1');
    expect((await draft('v2', 'post_linkedin_fundo', d.id)).idea).toBe('v2');
    await db.query('select * from public.send_new_idea_draft($1, $2, $3)', [d.id, 'v3', 'Victor']);
    expect((await db.query('select * from public.save_new_idea_draft($1, $2, $3, $4)', ['post_linkedin_fundo', 'v4', 'Victor', d.id])).rows).toEqual([]);
    expect((await db.query('select * from public.send_new_idea_draft($1, $2, $3)', [d.id, 'v5', 'Victor'])).rows).toEqual([]);
    expect((await db.query('select public.delete_new_idea_draft($1) as ok', [d.id])).rows[0].ok).toBe(false);
  });

  it('apaga rascunho', async () => {
    await montar();
    const d = await draft();
    expect((await db.query('select public.delete_new_idea_draft($1) as ok', [d.id])).rows[0].ok).toBe(true);
    expect((await db.query('select count(*)::int n from public.content_new_ideas where id = $1', [d.id])).rows[0].n).toBe(0);
  });

  it('Lead Magnet: vai ao bot Lead Magnet e a entrega é um roteiro com o code', async () => {
    await montar();
    const { rows: [lm] } = await db.query(`select * from public.send_new_idea('lead_magnet', 'guia de agentes', 'Victor')`);
    expect(lm.target_bot).toBe('Lead Magnet');
    await db.query(`select public.inbox_upsert_item('Lead Magnet', jsonb_build_object('code', $1::text, 'content_kind', 'roteiro', 'title', 'LM guia'))`, [lm.code]);
    const { rows: [row] } = await db.query('select delivered, delivered_title from public.v_new_idea_feed where request_id = $1', [lm.id]);
    expect(row).toEqual({ delivered: true, delivered_title: 'LM guia' });
  });

  it('o anon não chama as funções do rascunho', async () => {
    await montar();
    await db.exec('set role anon');
    await expect(db.query(`select * from public.save_new_idea_draft('post_linkedin', 'x', 'Victor', null)`)).rejects.toThrow(/permission denied/);
    await db.exec('reset role');
  });
});
