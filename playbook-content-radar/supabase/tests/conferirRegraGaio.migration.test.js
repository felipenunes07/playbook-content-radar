// Prova no PGlite de quais Reels a production-room confere no Gaio (R10 foi ao
// ar em 18/12/2026 com a regra "comenta REPOS" ainda em rascunho).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const SQL = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
  '../migrations/20261209200000_material_do_reels.sql',
  '../migrations/20261209220000_acompanhar_material.sql',
  '../migrations/20261209230000_material_agendar.sql',
  '../migrations/20261218150000_conferir_regra_gaio.sql',
].map(read);
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: conferir a regra no Gaio', { timeout: 60_000 }, () => {
  let db;
  beforeAll(async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...SQL]) await db.exec(sql);
  }, 60_000);
  afterAll(async () => { await db?.close(); });

  const reels = async (code, status, horas, keyword = 'REPOS') => {
    await db.query(`select public.inbox_upsert_item('Reels Editor', $1::jsonb)`, [JSON.stringify({ code, content_kind: 'reels_editado', title: code })]);
    const { rows: [{ id }] } = await db.query(`update public.content_production_items set status = $2, scheduled_at = now() + make_interval(hours => $3) where code = $1 returning id`, [code, status, horas]);
    if (keyword !== null) {
      await db.query(`insert into public.content_materials (item_id, notion_url, keyword, version, delivered_by) values ($1, 'https://www.notion.so/x', $2, 1, 'Instagram Magnet')`, [id, keyword]);
    }
    return id;
  };
  const codes = async () => (await db.query('select code from public.dm_rules_to_check()')).rows.map((r) => r.code).sort();

  it('confere agendado e recém-publicado com palavra-chave; o resto fica de fora', async () => {
    await reels('R01', 'Agendado', 24);
    await reels('R02', 'Published', -5);
    const velho = await reels('R03', 'Published', -24 * 4);
    await reels('R04', 'Aprovado', 24);
    await reels('R05', 'Agendado', 24, null);
    expect(await codes()).toEqual(['R01', 'R02']);
    // Sem regra relatada o Reels aparece mesmo assim, com workflow_id nulo.
    expect((await db.query(`select workflow_id from public.dm_rules_to_check() where code = 'R01'`)).rows[0].workflow_id).toBeNull();
    // Problema aberto continua sendo conferido até resolver.
    await db.query(`insert into public.content_dm_rule_checks (item_id, problem) values ($1, 'desligada')`, [velho]);
    expect(await codes()).toEqual(['R01', 'R02', 'R03']);
    await db.query(`update public.content_dm_rule_checks set problem = null`);
    expect(await codes()).toEqual(['R01', 'R02']);
  });

  it('só a service role lê a tabela e chama a função', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      await expect(db.query('select * from public.dm_rules_to_check()')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from public.content_dm_rule_checks')).rejects.toThrow(/permission denied/);
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    expect(await codes()).toEqual(['R01', 'R02']);
    await db.exec('reset role');
  });
});
