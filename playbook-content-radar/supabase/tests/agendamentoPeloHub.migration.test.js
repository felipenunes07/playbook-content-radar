// Prova no PGlite: o Victor agenda pelo hub (sem bot) e o status do item
// acompanha as redes agendadas, publicadas, com falha ou canceladas.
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
  '../migrations/20261210120000_post_transacional_linkedin.sql',
  '../migrations/20261210160000_dia_do_reels_no_hub.sql',
].map(read);
const MIGRACAO = read('../migrations/20261214201708_agendamento_pelo_hub.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

const daqui = (horas) => new Date(Date.now() + horas * 3600_000).toISOString();

describe('migração: agendamento pelo hub', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, MIGRACAO]) await db.exec(sql);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const criar = async (code, kind = 'post_linkedin', bot = 'Post LinkedIn', aprovar = true) => {
    await db.query(`select public.inbox_upsert_item($1, $2::jsonb)`, [bot, JSON.stringify({ code, content_kind: kind, title: code, caption: 'Copy do post' })]);
    const it = await one(`select id from public.content_production_items where code = $1 and content_kind = $2`, [code, kind]);
    if (aprovar) await db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [it.id]);
    return it.id;
  };
  const estado = (id) => one(`select status, scheduled_at, publish_date::text, publish_time, published_url from public.content_production_items where id = $1`, [id]);
  const agendar = (id, rede, quando, by = 'Victor') => one(`select * from public.schedule_publication($1, $2, $3::timestamptz, $4)`, [id, rede, quando, by]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('agenda LinkedIn e Instagram: o item vira Agendado no horário mais cedo', async () => {
    await montar();
    const id = await criar('T20');
    await agendar(id, 'instagram', '2030-01-10T18:00:00-03:00');
    await agendar(id, 'linkedin', '2030-01-10T09:30:00-03:00');
    const s = await estado(id);
    expect(s).toMatchObject({ status: 'Agendado', publish_date: '2030-01-10', publish_time: '09:30' });
    expect(new Date(s.scheduled_at).toISOString()).toBe('2030-01-10T12:30:00.000Z');
  });

  it('recusa rede repetida, horário no passado, rede inválida e sem quem agendou', async () => {
    await montar();
    const id = await criar('T21');
    await agendar(id, 'linkedin', daqui(24));
    expect((await erro(agendar(id, 'linkedin', daqui(48)))).message).toMatch(/T21 já está agendado no LinkedIn/);
    expect((await erro(agendar(id, 'instagram', daqui(-1)))).code).toBe('22023');
    expect((await erro(agendar(id, 'tiktok', daqui(24)))).code).toBe('22023');
    expect((await erro(agendar(id, 'instagram', daqui(24), ' '))).code).toBe('22023');
  });

  it('só agenda aprovado, só os tipos do hub e não o que o Social Media já agendou', async () => {
    await montar();
    const pendente = await criar('T22', 'post_linkedin', 'Post LinkedIn', false);
    expect((await erro(agendar(pendente, 'linkedin', daqui(24)))).message).toMatch(/Aguardando Victor/);
    const reels = await criar('R30', 'reels_editado', 'Reels Editor');
    expect((await erro(agendar(reels, 'instagram', daqui(24)))).message).toMatch(/não é agendado pelo hub/);
    const carrossel = await criar('C30', 'carrossel', 'Carrossel Twitter');
    await db.query(`select public.inbox_mark_scheduled('Social Media', 'C30', 'carrossel', $1::timestamptz)`, [daqui(24)]);
    expect((await erro(agendar(carrossel, 'instagram', daqui(30)))).message).toMatch(/já foi agendado pelo Social Media/);
  });

  it('cancelar a última rede volta para Aprovado; cancelar uma de duas mantém Agendado', async () => {
    await montar();
    const id = await criar('T23');
    const li = await agendar(id, 'linkedin', daqui(24));
    const ig = await agendar(id, 'instagram', daqui(30));
    await db.query(`select public.cancel_publication($1, 'Victor')`, [li.id]);
    expect((await estado(id)).status).toBe('Agendado');
    await db.query(`select public.cancel_publication($1, 'Victor')`, [ig.id]);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', scheduled_at: null, publish_date: null });
    expect((await erro(db.query(`select public.cancel_publication($1, 'Victor')`, [ig.id]))).code).toBe('55000');
    // Depois de cancelar, dá para agendar a mesma rede de novo.
    await agendar(id, 'linkedin', daqui(26));
    expect((await estado(id)).status).toBe('Agendado');
  });

  it('Zernio recusou: a reserva sai e o item volta para Aprovado', async () => {
    await montar();
    const id = await criar('T24');
    const li = await agendar(id, 'linkedin', daqui(24));
    await db.query(`select public.drop_publication($1, 'Victor')`, [li.id]);
    expect((await estado(id)).status).toBe('Aprovado');
    const ig = await agendar(id, 'instagram', daqui(24));
    await db.query(`select public.set_publication_zernio($1, 'zp_1')`, [ig.id]);
    expect((await erro(db.query(`select public.drop_publication($1, 'Victor')`, [ig.id]))).code).toBe('55000');
  });

  it('publicado em todas as redes vira Published com o link; falhou volta para Aprovado', async () => {
    await montar();
    const id = await criar('T25');
    const li = await agendar(id, 'linkedin', daqui(24));
    const ig = await agendar(id, 'instagram', daqui(25));
    await db.query(`select public.mark_publication($1, 'publicado', 'https://www.linkedin.com/feed/update/urn:li:share:1', null)`, [li.id]);
    expect((await estado(id)).status).toBe('Agendado');
    await db.query(`select public.mark_publication($1, 'falhou', null, 'video too short')`, [ig.id]);
    expect(await estado(id)).toMatchObject({ status: 'Published', published_url: 'https://www.linkedin.com/feed/update/urn:li:share:1' });

    const outro = await criar('T26');
    const so = await agendar(outro, 'instagram', daqui(24));
    await db.query(`select public.mark_publication($1, 'falhou', null, 'token expirado')`, [so.id]);
    expect((await estado(outro)).status).toBe('Aprovado');
    expect(await one(`select status, error from public.content_publications where id = $1`, [so.id])).toEqual({ status: 'falhou', error: 'token expirado' });
  });

  it('a view do calendário mostra o que não foi cancelado, com code e rede, e a chave pública não grava', async () => {
    await montar();
    const id = await criar('T27');
    await agendar(id, 'linkedin', daqui(24));
    const ig = await agendar(id, 'instagram', daqui(25));
    await db.query(`select public.cancel_publication($1, 'Victor')`, [ig.id]);
    const { rows } = await db.query(`select code, network, status, source from public.v_calendar_publications`);
    expect(rows).toEqual([{ code: 'T27', network: 'linkedin', status: 'agendado', source: 'hub' }]);
    // O que o Social Media agendou também entra, com a rede da plataforma do item.
    await criar('C31', 'carrossel', 'Carrossel Twitter');
    await db.query(`update public.content_production_items set platform = 'Instagram' where code = 'C31'`);
    await db.query(`select public.inbox_mark_scheduled('Social Media', 'C31', 'carrossel', $1::timestamptz)`, [daqui(24)]);
    const bot = await one(`select network, status, source from public.v_calendar_publications where code = 'C31'`);
    expect(bot).toEqual({ network: 'instagram', status: 'agendado', source: 'social_media' });
    await db.exec('set role anon');
    expect((await db.query(`select count(*)::int n from public.v_calendar_publications`)).rows[0].n).toBe(2);
    expect((await erro(db.query(`select * from public.content_publications`))).message).toMatch(/permission denied/);
    expect((await erro(db.query(`select public.schedule_publication($1, 'linkedin', now() + interval '1 day', 'X')`, [id]))).message).toMatch(/permission denied/);
  });
});
