// Prova no PGlite: no calendário, o Repositórios da Semana é da comunidade
// (Whop), agendado e publicado; os outros bots continuam como estavam.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const ANTES = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
  '../migrations/20261210120000_post_transacional_linkedin.sql',
  '../migrations/20261210160000_dia_do_reels_no_hub.sql',
  '../migrations/20261214201708_agendamento_pelo_hub.sql',
  '../migrations/20261218220000_copy_por_rede.sql',
].map(read);
const MIGRACAO = read('../migrations/20261219130000_calendario_comunidade.sql');
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;
const BOT = 'Repositórios da Semana';
const QUANDO = '2030-01-11T17:00:00.000Z';
const LINK = 'https://whop.com/experiences/exp_x/app/posts/post_x';

describe('migração: Repositórios da Semana na comunidade', { timeout: 60_000 }, () => {
  let db;
  let antes;
  const linha = async (code) => (await db.query(`select * from public.v_calendar_publications where code = $1`, [code])).rows[0];
  const por = (code, sql, params = []) => db.query(`update public.content_production_items set ${sql} where code = '${code}'`, params);
  const criar = async (code, kind, bot, platform) => {
    await db.query(`select public.inbox_upsert_item($1, $2::jsonb)`, [bot, JSON.stringify({ code, content_kind: kind, title: code, caption: 'Copy' })]);
    await por(code, 'platform = $1', [platform]);
  };

  beforeAll(async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...ANTES]) await db.exec(sql);
    await criar('RS-A', 'video_longo', BOT, 'YouTube');
    await por('RS-A', `status = 'Agendado', scheduled_at = $1`, [QUANDO]);
    await criar('C1', 'carrossel', 'Carrossel Twitter', 'Instagram');
    await por('C1', `status = 'Agendado', scheduled_at = $1`, [QUANDO]);
    await criar('L1', 'post_linkedin', 'Post LinkedIn', 'LinkedIn');
    await por('L1', `status = 'Agendado', scheduled_at = $1`, [QUANDO]);
    antes = { rs: await linha('RS-A'), c1: await linha('C1'), l1: await linha('L1') };
    await db.exec(MIGRACAO);
  }, 120_000);
  afterAll(async () => { await db?.close(); });

  it('agendado: era Instagram, vira comunidade, no mesmo horário', async () => {
    expect(antes.rs).toMatchObject({ network: 'instagram', source: 'social_media' });
    expect(await linha('RS-A')).toEqual({ ...antes.rs, network: 'comunidade', source: 'repositorios' });
  });

  it('não depende da plataforma do item', async () => {
    for (const p of ['', 'LinkedIn', 'Instagram', 'YouTube']) {
      await por('RS-A', 'platform = $1', [p]);
      expect((await linha('RS-A')).network).toBe('comunidade');
    }
  });

  it('os outros bots não mudam, e o publicado deles continua fora (vem pela coleta)', async () => {
    expect(await linha('C1')).toEqual(antes.c1);
    expect(await linha('L1')).toEqual(antes.l1);
    await por('C1', `status = 'Published', published_url = 'https://instagram.com/p/x'`);
    expect(await linha('C1')).toBeUndefined();
  });

  it('publicado continua no calendário, no horário agendado e com o link do Whop', async () => {
    await por('RS-A', `status = 'Published', published_url = $1`, [LINK]);
    const r = await linha('RS-A');
    expect(r).toMatchObject({ network: 'comunidade', status: 'publicado', post_url: LINK, source: 'repositorios' });
    expect(new Date(r.scheduled_for).toISOString()).toBe(QUANDO);
  });

  it('publicado sem horário agendado entra no momento em que virou Published', async () => {
    await criar('RS-B', 'video_longo', BOT, 'YouTube');
    await por('RS-B', `status = 'Published', published_url = $1`, [LINK]);
    const { rows: [i] } = await db.query(`select status_changed_at from public.content_production_items where code = 'RS-B'`);
    expect((await linha('RS-B')).scheduled_for).toEqual(i.status_changed_at);
  });

  it('agendado pelo hub mantém a copy daquela rede (copy_por_rede)', async () => {
    await criar('L2', 'post_linkedin', 'Post LinkedIn', 'LinkedIn');
    const { rows: [i] } = await db.query(`select id from public.content_production_items where code = 'L2'`);
    await db.query(`insert into public.content_publications (item_id, network, scheduled_for, status, created_by, caption) values ($1, 'linkedin', $2, 'agendado', 'Victor', 'Copy só do LinkedIn')`, [i.id, QUANDO]);
    expect((await linha('L2')).caption).toBe('Copy só do LinkedIn');
  });

  it('aguardando, aprovado ou reprovado não entra; a chave pública só lê', async () => {
    await criar('RS-C', 'video_longo', BOT, 'YouTube');
    for (const s of ['Aguardando Victor', 'Aprovado', 'Reprovado']) {
      await por('RS-C', 'status = $1', [s]);
      expect(await linha('RS-C')).toBeUndefined();
    }
    await db.exec('set role anon');
    expect((await linha('RS-A')).network).toBe('comunidade');
    await db.exec('reset role');
  });
});
