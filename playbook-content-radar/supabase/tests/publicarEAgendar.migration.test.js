// Prova no PGlite: post tweet, carrossel e Reels com avatar só saem com a
// escolha do time no hub (Publicar agora, ou Agendar com dia e hora).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const SQL = [
  './sql/00_storage_stub.sql',
  './sql/00_schema_atual.sql',
  '../migrations/20261202120000_sala_producao_fase1.sql',
  '../migrations/20261202130000_sala_producao_fase2.sql',
  '../migrations/20261202140000_sala_producao_fase3.sql',
  '../migrations/20261202150000_sala_producao_fase4.sql',
  '../migrations/20261203120000_sala_producao_capas.sql',
  '../migrations/20261210160000_dia_do_reels_no_hub.sql',
  '../migrations/20261210170000_reagendar_pelo_hub.sql',
  '../migrations/20261210180000_cancelar_agendamento_pelo_hub.sql',
].map(read);
const MIGRACAO = read('../migrations/20261214120000_publicar_e_agendar_no_hub.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

const DIA = '2099-12-20';
const POSTS = ['post_tweet', 'carrossel', 'reels_avatar'];

describe('migração — Publicar agora e Agendar pelo hub', { timeout: 60_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of SQL) await db.exec(sql);
    await db.exec(MIGRACAO);
    await db.exec(MIGRACAO); // rodar duas vezes não quebra
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const entregar = (code, kind, bot = 'Bot de Teste') =>
    db.query(`select public.inbox_upsert_item($1, $2::jsonb)`, [bot, JSON.stringify({ code, content_kind: kind, title: code, caption: 'Legenda' })]);
  const criar = async (code, kind, bot) => {
    await entregar(code, kind, bot);
    const it = await one(`select id from public.content_production_items where code = $1 and content_kind = $2`, [code, kind]);
    await db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [it.id]);
    return it.id;
  };
  const estado = (id) => one(`select status, publish_mode, publish_chosen_by, publish_date::text, publish_time, scheduled_at from public.content_production_items where id = $1`, [id]);
  const marcar = (id, dia = DIA, hora = '11:00', by = 'Felipe') => db.query(`select * from public.set_publish_slot($1, $2, $3::date, $4)`, [id, by, dia, hora]);
  const agora = (id, by = 'Felipe') => db.query(`select * from public.publish_now($1, $2)`, [id, by]);
  const cancelar = (id, by = 'Felipe') => db.query(`select * from public.clear_publish_slot($1, $2)`, [id, by]);
  const agendar = (code, kind, quando = `${DIA}T11:00:00-03:00`) => db.query(`select * from public.inbox_mark_scheduled('Social Media', $1, $2, $3::timestamptz)`, [code, kind, quando]);
  const publicar = (code, kind) => db.query(`select * from public.inbox_mark_published('Social Media', $1, $2, 'https://www.instagram.com/p/abc/')`, [code, kind]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it.each(POSTS)('%s: sem escolha o bot não agenda; com dia e hora, só naquele minuto de Brasília', async (kind) => {
    await montar();
    const id = await criar('X01', kind);
    const sem = await erro(agendar('X01', kind));
    expect(sem.code).toBe('55000');
    expect(sem.message).toMatch(/ninguém escolheu no hub quando publicar o X01/);

    await marcar(id);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_mode: 'agendar', publish_chosen_by: 'Felipe', publish_date: DIA, publish_time: '11:00' });
    const outro = await erro(agendar('X01', kind, `${DIA}T11:30:00-03:00`));
    expect(outro.code).toBe('55000');
    expect(outro.message).toMatch(/X01 foi marcado para 20\/12\/2099 às 11:00/);
    await agendar('X01', kind, `${DIA}T14:00:00Z`);
    expect(await estado(id)).toMatchObject({ status: 'Agendado', publish_mode: 'agendar' });
  });

  it('Publicar agora: marca o modo, o bot não pode só agendar e o Publicado fecha', async () => {
    await montar();
    const id = await criar('C01', 'carrossel');
    await agora(id);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_mode: 'agora', publish_chosen_by: 'Felipe', publish_date: null, publish_time: null });
    const e = await erro(agendar('C01', 'carrossel'));
    expect(e.code).toBe('55000');
    expect(e.message).toMatch(/mandou publicar o C01 agora; publique e use mark_published/);
    await publicar('C01', 'carrossel');
    expect(await estado(id)).toMatchObject({ status: 'Published', publish_mode: 'agora' });
    expect((await erro(agora(id))).code).toBe('55000');
    expect((await erro(marcar(id))).code).toBe('55000');
    expect((await erro(cancelar(id))).code).toBe('55000');
  });

  it('já agendado: trocar o dia, publicar agora e cancelar voltam para Aprovado sem scheduled_at', async () => {
    await montar();
    const id = await criar('T01', 'post_tweet');
    await marcar(id);
    await agendar('T01', 'post_tweet');
    await marcar(id, '2099-12-21', '09:30', 'Victor');
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_mode: 'agendar', publish_chosen_by: 'Victor', publish_date: '2099-12-21', publish_time: '09:30', scheduled_at: null });
    await agendar('T01', 'post_tweet', '2099-12-21T09:30:00-03:00');
    await agora(id);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_mode: 'agora', publish_date: null, scheduled_at: null });
    await cancelar(id);
    expect(await estado(id)).toMatchObject({ status: 'Aprovado', publish_mode: null, publish_chosen_by: null, publish_date: null, scheduled_at: null });
    expect((await erro(agendar('T01', 'post_tweet'))).message).toMatch(/ninguém escolheu/);
  });

  it('horário que já passou não vale para post', async () => {
    await montar();
    const id = await criar('T02', 'post_tweet');
    const e = await erro(marcar(id, '2020-01-01', '11:00'));
    expect(e.code).toBe('22023');
    expect(e.message).toMatch(/esse horário já passou/);
    expect((await estado(id)).publish_mode).toBeNull();
  });

  it('versão nova do bot derruba a escolha: aprovar de novo pede outra', async () => {
    await montar();
    const id = await criar('C02', 'carrossel');
    await marcar(id);
    await db.query(`select public.inbox_upsert_item('Bot de Teste', $1::jsonb)`, [JSON.stringify({ code: 'C02', content_kind: 'carrossel', title: 'C02 novo', caption: 'Outra' })]);
    expect(await estado(id)).toMatchObject({ status: 'Aguardando Victor', publish_mode: null });
    await db.query(`select public.review_content_item($1, 2, 'approve', null, 'Victor')`, [id]);
    expect((await erro(agendar('C02', 'carrossel'))).message).toMatch(/ninguém escolheu/);
  });

  it('Reels editado: guarda o modo, mantém as regras de antes e não tem Publicar agora', async () => {
    await montar();
    const id = await criar('R01', 'reels_editado');
    expect((await erro(agora(id))).code).toBe('P0002');
    expect((await erro(agendar('R01', 'reels_editado'))).message).toMatch(/R01 não tem dia escolhido no hub/);
    await marcar(id);
    expect((await estado(id)).publish_mode).toBe('agendar');
    // No Reels a trava continua sendo só o dia.
    await agendar('R01', 'reels_editado', `${DIA}T18:00:00-03:00`);
    expect((await estado(id)).status).toBe('Agendado');
  });

  it('vídeo longo e Repositórios da Semana seguem como antes; roteiro não se agenda pelo hub', async () => {
    await montar();
    await criar('V01', 'video_longo');
    await agendar('V01', 'video_longo');
    const repo = await criar('S01', 'carrossel', 'Repositórios da Semana');
    expect((await erro(agora(repo))).code).toBe('P0002');
    expect((await erro(marcar(repo))).code).toBe('P0002');
    await agendar('S01', 'carrossel');
    const roteiro = await criar('R05', 'roteiro');
    expect((await erro(marcar(roteiro))).code).toBe('P0002');
  });

  it('só a service_role chama, e quem manda publicar é obrigatório', async () => {
    await montar();
    const id = await criar('T03', 'post_tweet');
    expect((await erro(agora(id, ' '))).code).toBe('22023');
    for (const papel of ['anon', 'authenticated']) {
      await db.exec(`set role ${papel}`);
      expect((await erro(agora(id))).code).toBe('42501');
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    await agora(id);
    await db.exec('reset role');
  });
});
