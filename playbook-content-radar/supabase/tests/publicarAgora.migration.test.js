// Prova no PGlite: "Publicar agora" no bloco Publicação reserva a rede com o
// horário de agora, com as mesmas regras do agendamento.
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
const MIGRACOES = [
  read('../migrations/20261214201708_agendamento_pelo_hub.sql'),
  read('../migrations/20261214222853_publicar_agora_pelo_hub.sql'),
];

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

const daqui = (horas) => new Date(Date.now() + horas * 3600_000).toISOString();

describe('migração: publicar agora pelo hub', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, ...MIGRACOES]) await db.exec(sql);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const criar = async (code, kind = 'post_linkedin', bot = 'Post LinkedIn', aprovar = true) => {
    await db.query(`select public.inbox_upsert_item($1, $2::jsonb)`, [bot, JSON.stringify({ code, content_kind: kind, title: code, caption: 'Copy do post' })]);
    const it = await one(`select id from public.content_production_items where code = $1 and content_kind = $2`, [code, kind]);
    if (aprovar) await db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [it.id]);
    return it.id;
  };
  const agora = (id, rede, by = 'Victor') => one(`select * from public.publish_now_publication($1, $2, $3)`, [id, rede, by]);
  const agendar = (id, rede, quando) => one(`select * from public.schedule_publication($1, $2, $3::timestamptz, 'Victor')`, [id, rede, quando]);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('reserva a rede com o horário de agora e o item vira Agendado até o Zernio responder', async () => {
    await montar();
    const id = await criar('T40');
    const antes = Date.now();
    const row = await agora(id, 'linkedin');
    expect(row).toMatchObject({ network: 'linkedin', status: 'agendado', created_by: 'Victor' });
    expect(Math.abs(new Date(row.scheduled_for).getTime() - antes)).toBeLessThan(60_000);
    expect((await one(`select status from public.content_production_items where id = $1`, [id])).status).toBe('Agendado');
    await db.query(`select public.mark_publication($1, 'publicado', 'https://li/1', null)`, [row.id]);
    expect((await one(`select status, published_url from public.content_production_items where id = $1`, [id]))).toEqual({ status: 'Published', published_url: 'https://li/1' });
  });

  it('mesmas regras do agendamento: aprovado, tipo do hub, rede livre, quem publicou', async () => {
    await montar();
    const pendente = await criar('T41', 'post_linkedin', 'Post LinkedIn', false);
    expect((await erro(agora(pendente, 'linkedin'))).message).toMatch(/Aguardando Victor/);
    const reels = await criar('R40', 'reels_editado', 'Reels Editor');
    expect((await erro(agora(reels, 'instagram'))).message).toMatch(/não é agendado pelo hub/);
    const id = await criar('T42');
    await agendar(id, 'linkedin', new Date(Date.now() + 86_400_000).toISOString());
    expect((await erro(agora(id, 'linkedin'))).message).toMatch(/T42 já está agendado no LinkedIn/);
    expect((await erro(agora(id, 'instagram', ' '))).code).toBe('22023');
    // O agendamento continua exigindo 5 minutos à frente.
    expect((await erro(agendar(id, 'instagram', new Date().toISOString()))).message).toMatch(/5 minutos/);
  });

  it('a chave pública não publica', async () => {
    await montar();
    const id = await criar('T43');
    await db.exec('set role anon');
    expect((await erro(db.query(`select public.publish_now_publication($1, 'linkedin', 'X')`, [id]))).message).toMatch(/permission denied/);
  });
});
