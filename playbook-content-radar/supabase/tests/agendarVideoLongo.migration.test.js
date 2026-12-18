// Prova no PGlite: o vídeo longo do Repositórios da Semana é agendado no hub e
// o aviso da hora sai uma vez só, só para o horário que está valendo.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const SQL = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
  '../migrations/20261218210000_agendar_video_longo.sql',
].map(read);
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;
const BOT = 'Repositórios da Semana';
const daqui = (min) => new Date(Date.now() + min * 60_000).toISOString();

describe('migração: agendar o vídeo longo', { timeout: 60_000 }, () => {
  let db;
  beforeAll(async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...SQL]) await db.exec(sql);
  }, 60_000);
  afterAll(() => db?.close());
  beforeEach(() => db.exec('delete from public.content_video_schedules'));

  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const all = async (sql, params) => (await db.query(sql, params)).rows;
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };
  const criar = async (code, { bot = BOT, kind = 'video_longo', aprovar = true } = {}) => {
    await db.query('select public.inbox_upsert_item($1, $2::jsonb)', [bot, JSON.stringify({ code, content_kind: kind, title: code })]);
    const { id } = await one('select id from public.content_production_items where code = $1', [code]);
    if (aprovar) await db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [id]);
    return id;
  };
  const agendar = (id, when, by = 'Felipe') => one('select * from public.schedule_video($1, $2, $3::timestamptz)', [id, by, when]);
  const cancelar = (id) => one(`select * from public.cancel_video_schedule($1, 'Felipe')`, [id]);
  const pegar = () => all('select * from public.claim_due_videos(5)');
  const repetir = (id) => one(`select * from public.retry_video_notice($1, 'Felipe')`, [id]);
  const salvar = (d, ok, err = null, final = false) => db.query('select public.save_video_notice($1, $2, $3, $4)', [d, ok, err, final]);
  const linha = (id) => one('select * from public.content_video_schedules where item_id = $1', [id]);
  const item = (id) => one('select status, scheduled_at from public.content_production_items where id = $1', [id]);
  // Faz a hora chegar sem esperar: recua o agendamento inteiro.
  const chegouAHora = async (id, min = 1) => {
    await db.query(`update public.content_video_schedules set scheduled_at = now() - make_interval(mins => $2), next_try_at = now() - make_interval(mins => $2), give_up_at = now() + make_interval(mins => 15 - $2) where item_id = $1`, [id, min]);
    await db.query('update public.content_production_items i set scheduled_at = s.scheduled_at from public.content_video_schedules s where s.item_id = i.id and i.id = $1', [id]);
  };

  it('agenda, muda o horário (número de aviso novo) e cancela', async () => {
    const id = await criar('RS-2030-01-01');
    expect((await agendar(id, daqui(60))).status).toBe('Agendado');
    const antes = await linha(id);
    const novo = daqui(120);
    await agendar(id, novo);
    const depois = await linha(id);
    expect(depois.scheduled_at.toISOString()).toBe(novo);
    expect((await item(id)).scheduled_at.toISOString()).toBe(novo);
    expect(depois.delivery_id).not.toBe(antes.delivery_id);
    await cancelar(id);
    expect(await item(id)).toEqual({ status: 'Aprovado', scheduled_at: null });
    expect(await linha(id)).toBeUndefined();
  });

  it('recusa horário passado, item não aprovado, outro quadro e outro tipo', async () => {
    const id = await criar('RS-2030-01-02');
    expect((await erro(agendar(id, daqui(-1)))).message).toMatch(/ainda não passou/);
    expect((await erro(agendar(id, daqui(60), ' '))).code).toBe('22023');
    expect((await erro(cancelar(id))).code).toBe('55000');
    expect((await erro(agendar(await criar('RS-2030-01-03', { aprovar: false }), daqui(60)))).code).toBe('55000');
    expect((await erro(agendar(await criar('V90', { bot: 'YouTube' }), daqui(60)))).code).toBe('P0002');
    expect((await erro(agendar(await criar('RS-X', { kind: 'reels_editado' }), daqui(60)))).code).toBe('P0002');
  });

  it('item agendado pelo próprio bot (caso do RS-2026-12-16) nunca dispara nem muda pelo hub', async () => {
    const id = await criar('RS-2026-12-16');
    await db.query(`update public.content_production_items set status = 'Agendado', scheduled_at = now() - interval '1 minute' where id = $1`, [id]);
    expect(await pegar()).toEqual([]);
    expect((await erro(agendar(id, daqui(60)))).message).toMatch(/agendado pelo próprio bot/);
    expect((await erro(cancelar(id))).code).toBe('55000');
    expect((await erro(repetir(id))).code).toBe('55000');
  });

  it('antes da hora não sai; na hora sai uma vez e, entregue, nunca mais', async () => {
    const id = await criar('RS-2030-01-04');
    await agendar(id, daqui(60));
    expect(await pegar()).toEqual([]);
    await chegouAHora(id);
    const [aviso, ...resto] = await pegar();
    expect(resto).toEqual([]);
    expect(aviso).toMatchObject({ item_id: id, code: 'RS-2030-01-04', delivery_id: (await linha(id)).delivery_id });
    expect(await pegar()).toEqual([]);
    await salvar(aviso.delivery_id, true);
    await db.query('update public.content_video_schedules set next_try_at = now() - interval \'1 minute\' where item_id = $1', [id]);
    expect(await pegar()).toEqual([]);
    // O bot está publicando: o horário fica travado por meia hora.
    expect((await erro(agendar(id, daqui(60)))).message).toMatch(/espere 30 minutos/);
    expect((await erro(cancelar(id))).code).toBe('55000');
    await db.query(`update public.content_video_schedules set sent_at = now() - interval '31 minutes' where item_id = $1`, [id]);
    expect((await agendar(id, daqui(60))).status).toBe('Agendado');
  });

  it('cancelado, publicado ou com outro horário no item: não dispara', async () => {
    const id = await criar('RS-2030-01-05');
    await agendar(id, daqui(60));
    await chegouAHora(id);
    await db.query(`update public.content_production_items set scheduled_at = now() - interval '3 minutes' where id = $1`, [id]);
    expect(await pegar()).toEqual([]);
    await chegouAHora(id);
    await db.query(`update public.content_production_items set status = 'Published' where id = $1`, [id]);
    expect(await pegar()).toEqual([]);
  });

  it('falha passageira repete com o mesmo número e desiste em 15 minutos; avisar de novo usa o mesmo número', async () => {
    const id = await criar('RS-2030-01-06');
    await agendar(id, daqui(60));
    await chegouAHora(id);
    const [primeiro] = await pegar();
    await salvar(primeiro.delivery_id, false, 'HTTP 503', false);
    expect((await erro(cancelar(id))).code).toBe('55000');
    await db.query(`update public.content_video_schedules set next_try_at = now() where item_id = $1`, [id]);
    const [segundo] = await pegar();
    expect(segundo.delivery_id).toBe(primeiro.delivery_id);
    await salvar(segundo.delivery_id, false, 'HTTP 503', false);
    await db.query(`update public.content_video_schedules set next_try_at = now(), give_up_at = now() where item_id = $1`, [id]);
    expect(await pegar()).toEqual([]);
    expect(await linha(id)).toMatchObject({ last_error: 'HTTP 503', sent_at: null, attempts: 2 });
    expect((await linha(id)).failed_at).not.toBeNull();
    expect((await repetir(id)).delivery_id).toBe(primeiro.delivery_id);
    expect((await erro(repetir(id))).code).toBe('55000');
    await salvar(primeiro.delivery_id, true);
    expect(await linha(id)).toMatchObject({ last_error: null, failed_at: null });
  });

  it('depois da falha a pessoa pode mudar o horário', async () => {
    const id = await criar('RS-2030-01-07');
    await agendar(id, daqui(60));
    await chegouAHora(id);
    const [aviso] = await pegar();
    await salvar(aviso.delivery_id, false, 'sem rotina', true);
    expect((await agendar(id, daqui(60))).status).toBe('Agendado');
    expect(await linha(id)).toMatchObject({ attempts: 0, failed_at: null });
  });

  it('cron parado por muito tempo: vira falha, não publica atrasado', async () => {
    const id = await criar('RS-2030-01-08');
    await agendar(id, daqui(60));
    await chegouAHora(id, 40);
    expect(await pegar()).toEqual([]);
    expect((await linha(id)).last_error).toMatch(/não conseguiu avisar o bot na hora/);
  });

  it('só o servidor usa', async () => {
    for (const f of ['schedule_video(uuid,text,timestamptz)', 'cancel_video_schedule(uuid,text)', 'claim_due_videos(integer)', 'retry_video_notice(uuid,text)', 'save_video_notice(text,boolean,text,boolean)']) {
      const r = await one(`select has_function_privilege('anon', $1, 'execute') a, has_function_privilege('authenticated', $1, 'execute') b, has_function_privilege('service_role', $1, 'execute') c`, [`public.${f}`]);
      expect(r).toEqual({ a: false, b: false, c: true });
    }
    expect((await one(`select relrowsecurity r from pg_class where relname = 'content_video_schedules'`)).r).toBe(true);
  });
});
