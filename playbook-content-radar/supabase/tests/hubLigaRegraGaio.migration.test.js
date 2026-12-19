// Prova no PGlite de quais DMs aprovadas o hub liga no Gaio e de quem pode mexer nisso.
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
  '../migrations/20261218180000_hub_liga_regra_gaio.sql',
].map(read);
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: o hub liga a regra no Gaio', { timeout: 60_000 }, () => {
  let db;
  beforeAll(async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...SQL]) await db.exec(sql);
  }, 60_000);
  afterAll(async () => { await db?.close(); });

  const aprovada = async (code, status, horas, stage = null) => {
    await db.query(`select public.inbox_upsert_item('Reels Editor', $1::jsonb)`, [JSON.stringify({ code, content_kind: 'reels_editado', title: code })]);
    const { rows: [{ id }] } = await db.query(`update public.content_production_items set status = $2, scheduled_at = now() + make_interval(hours => $3) where code = $1 returning id`, [code, status, horas]);
    await db.query(`insert into public.content_materials (item_id, notion_url, keyword, version, delivered_by) values ($1, 'https://www.notion.so/x', 'CURSOR', 1, 'Instagram Magnet')`, [id]);
    await db.query(`insert into public.content_dm_approvals (item_id, keyword, dm_text, button_url, approved_by, rule_stage) values ($1, 'CURSOR', 'Oi', 'https://www.notion.so/x', 'Victor', $2)`, [id, stage]);
    return id;
  };
  const codes = async () => (await db.query('select code from public.dm_rules_to_build()')).rows.map((r) => r.code).sort();

  it('nasce desligado: nada a fazer até ligar', async () => {
    await aprovada('R01', 'Aprovado', null);
    expect(await codes()).toEqual([]);
    await db.query('update public.content_dm_autopilot set enabled = true');
    expect(await codes()).toEqual(['R01']);
  });

  it('entra o que falta ligar e, já ligado, só quando o Reels vai ao ar', async () => {
    await aprovada('R02', 'Agendado', 24);
    await aprovada('R03', 'Agendado', 24, 'qualquer_post');
    await aprovada('R04', 'Published', -1, 'qualquer_post');
    await aprovada('R05', 'Published', -1, 'post');
    await aprovada('R06', 'Published', -24 * 4);
    await aprovada('R07', 'Ajustar', 24);
    const ajuste = await aprovada('R08', 'Aprovado', 24);
    await db.query('update public.content_dm_approvals set revoked_at = now() where item_id = $1', [ajuste]);
    expect(await codes()).toEqual(['R01', 'R02', 'R04']);
    await db.query('update public.content_dm_autopilot set enabled = false');
    expect(await codes()).toEqual([]);
    await db.query('update public.content_dm_autopilot set enabled = true');
  });

  it('o histórico do material aceita o hub; uma linha só no piloto; link só https', async () => {
    const { rows: [{ id }] } = await db.query(`select id from public.content_production_items where code = 'R01'`);
    await db.query(`insert into public.content_material_events (item_id, kind, actor, comment, keyword) values ($1, 'automacao', 'Hub', 'ligado', 'CURSOR')`, [id]);
    await db.query(`insert into public.content_dm_automations (item_id, workflow_id, keyword, dm_text, button_label, button_url, comment_reply, scope, status, reported_by) values ($1, 'wf-1', 'CURSOR', 'Oi', 'Abrir', 'https://www.notion.so/x', null, 'qualquer_post', 'ligado', 'Hub')`, [id]);
    await expect(db.query('insert into public.content_dm_autopilot (id) values (false)')).rejects.toThrow();
    await expect(db.query(`update public.content_dm_approvals set button_url = 'http://x' where item_id = $1`, [id])).rejects.toThrow();
  });

  it('só a service role lê, escreve e chama a função', async () => {
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      for (const sql of ['select * from public.dm_rules_to_build()', 'select * from public.content_dm_approvals', 'update public.content_dm_autopilot set enabled = true']) {
        await expect(db.query(sql)).rejects.toThrow(/permission denied/);
      }
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    expect(await codes()).toEqual(['R01', 'R02', 'R04']);
    await db.query(`update public.content_dm_autopilot set enabled = true, updated_by = 'Felipe'`);
    await db.exec('reset role');
  });
});
