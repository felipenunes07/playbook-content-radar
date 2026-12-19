// Prova no PGlite: o Reels só vira "Agendado" no dia que o time escolheu no hub
// (o caso do R19 em 10/12, agendado pelo bot sem dia escolhido).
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
const MIGRACAO = read('../migrations/20261210160000_dia_do_reels_no_hub.sql');
const REAGENDAR = read('../migrations/20261210170000_reagendar_pelo_hub.sql');
const CANCELAR = read('../migrations/20261210180000_cancelar_agendamento_pelo_hub.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — dia e hora do Reels escolhidos no hub', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(MIGRACAO);
    await db.exec(REAGENDAR);
    await db.exec(CANCELAR);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const criar = async (code, kind = 'reels_editado') => {
    await db.query(`select public.inbox_upsert_item('Reels Editor', $1::jsonb)`, [JSON.stringify({ code, content_kind: kind, title: `${code}`, caption: 'Legenda' })]);
    const it = await one(`select id from public.content_production_items where code = $1 and content_kind = $2`, [code, kind]);
    await db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [it.id]);
    return it.id;
  };
  const estado = (id) => one(`select status, publish_date::text, publish_time, scheduled_at from public.content_production_items where id = $1`, [id]);
  const marcarDia = (id, dia, hora = '11:00', by = 'Felipe') => db.query(`select * from public.set_publish_slot($1, $2, $3::date, $4)`, [id, by, dia, hora]);
  const agendar = (code, quando, kind = 'reels_editado') => db.query(`select * from public.inbox_mark_scheduled('Social Media', $1, $2, $3::timestamptz)`, [code, kind, quando]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('R19: sem dia escolhido no hub o bot não consegue marcar Agendado', async () => {
    await montar();
    const id = await criar('R19');
    const e = await erro(agendar('R19', '2026-12-11T11:00:00-03:00'));
    expect(e.code).toBe('55000');
    expect(e.message).toMatch(/R19 não tem dia escolhido no hub/);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', scheduled_at: null });
  });

  it('com dia escolhido: agenda nesse dia e recusa outro dia', async () => {
    await montar();
    const id = await criar('R20');
    await marcarDia(id, '2026-12-12', '09:30');
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_date: '2026-12-12', publish_time: '09:30' });
    const e = await erro(agendar('R20', '2026-12-11T11:00:00-03:00'));
    expect(e.message).toMatch(/R20 foi marcado para 12\/12\/2026 no hub/);
    // 23h30 de Brasília do dia 12 ainda é dia 12, mesmo já sendo dia 13 em UTC.
    await agendar('R20', '2026-12-12T23:30:00-03:00');
    expect(await estado(id)).toMatchObject({ status: 'Agendado' });
  });

  it('set_publish_slot: só vídeo editado aprovado, com dia e hora válidos', async () => {
    await montar();
    const id = await criar('R21');
    expect((await erro(marcarDia(id, '2026-12-12', '25:00'))).code).toBe('22023');
    expect((await erro(marcarDia(id, '2026-12-12', '11:00', ' '))).code).toBe('22023');
    expect((await erro(db.query(`select * from public.set_publish_slot($1, 'Felipe', null, '11:00')`, [id]))).code).toBe('22023');
    const carrossel = await criar('C01', 'carrossel');
    expect((await erro(marcarDia(carrossel, '2026-12-12'))).code).toBe('P0002');
    await db.query(`update public.content_production_items set status = 'Published' where id = $1`, [id]);
    const e = await erro(marcarDia(id, '2026-12-13'));
    expect(e.code).toBe('55000');
    expect(e.message).toMatch(/R21 está Published/);
  });

  it('cancelar pelo hub: Reels agendado volta para Aprovado sem dia; publicado não cancela', async () => {
    await montar();
    const id = await criar('R19');
    await marcarDia(id, '2026-12-15', '11:00');
    await agendar('R19', '2026-12-15T11:00:00-03:00');
    await db.query(`select * from public.clear_publish_slot($1, 'Felipe')`, [id]);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_date: null, publish_time: null, scheduled_at: null });
    const e = await erro(agendar('R19', '2026-12-15T11:00:00-03:00'));
    expect(e.code).toBe('55000');
    await db.query(`update public.content_production_items set status = 'Published' where id = $1`, [id]);
    expect((await erro(db.query(`select * from public.clear_publish_slot($1, 'Felipe')`, [id]))).code).toBe('55000');
  });

  it('R19: Reels já agendado pelo bot, o time troca o dia no hub e ele volta para Aprovado esperando o reagendamento', async () => {
    await montar();
    const id = await criar('R19');
    await db.query(`update public.content_production_items set status = 'Agendado', scheduled_at = '2026-12-11T14:00:00Z' where id = $1`, [id]);
    await marcarDia(id, '2026-12-15', '11:00');
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_date: '2026-12-15', publish_time: '11:00', scheduled_at: null });
    await agendar('R19', '2026-12-15T11:00:00-03:00');
    expect(await estado(id)).toMatchObject({ status: 'Agendado' });
  });

  it('carrossel e post continuam agendando como antes, sem dia escolhido', async () => {
    await montar();
    const id = await criar('C02', 'carrossel');
    await agendar('C02', '2026-12-11T11:00:00-03:00', 'carrossel');
    expect(await estado(id)).toMatchObject({ status: 'Agendado' });
  });

  it('hora fora do formato não entra nem direto na tabela', async () => {
    await montar();
    const id = await criar('R22');
    const e = await erro(db.query(`update public.content_production_items set publish_time = '9h' where id = $1`, [id]));
    expect(e.code).toBe('23514');
  });
});
