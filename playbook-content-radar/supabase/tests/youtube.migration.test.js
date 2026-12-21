// Prova no PGlite: a página YouTube. O Victor manda o link do vídeo pela Nova
// ideia (destino capa_youtube, bot YouTube), o bot vê no feed e entrega as
// capas pelo inbox_upsert_item com o code da ideia. A migração roda de novo
// sem mudar nada.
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
  '../migrations/20261206120000_revisao_editar_texto.sql',
  '../migrations/20261210120000_post_transacional_linkedin.sql',
  '../migrations/20261210150000_post_fundo_de_funil.sql',
  '../migrations/20261214220000_cheat_sheet.sql',
  '../migrations/20261214120000_nova_ideia.sql',
  '../migrations/20261214240000_nova_ideia_rascunho.sql',
].map(read);
const MIGRACAO = read('../migrations/20261221120000_youtube.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração — página YouTube', { timeout: 60_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
  };
  const upsert = (kind = 'capa_youtube', code = 'NI-0A1B2C3D') => db.query(`select public.inbox_upsert_item('YouTube', $1::jsonb)`,
    [JSON.stringify({ code, content_kind: kind, title: 'Claude Cowork para vendas', caption: 'Claude Cowork ACABOU com o trabalho manual', platform: 'YouTube' })]);
  const ideia = (kind = 'capa_youtube') => db.query(`select * from public.send_new_idea($1, $2, 'Victor')`, [kind, 'https://youtu.be/QWpNXBMeG00 vídeo do cowork']);
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };

  it('antes da migração o banco recusa a capa e a Nova ideia do YouTube', async () => {
    await montar();
    expect((await erro(upsert())).message).toMatch(/content_kind inválido/);
    expect(await erro(ideia())).toBeInstanceOf(Error);
  });

  it('o link vai para o bot YouTube e a entrega chega em Aguardando Victor', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const { rows: [sent] } = await ideia();
    expect(sent.target_bot).toBe('YouTube');
    const feed = (await db.query(`select target_bot, target_kind, idea from public.v_new_idea_feed`)).rows;
    expect(feed).toEqual([{ target_bot: 'YouTube', target_kind: 'capa_youtube', idea: 'https://youtu.be/QWpNXBMeG00 vídeo do cowork' }]);
    await upsert('capa_youtube', sent.code);
    const row = (await db.query(`select status, template_name, origin_bot, content_kind from public.content_production_items where code = $1`, [sent.code])).rows[0];
    expect(row).toEqual({ status: 'Aguardando Victor', template_name: 'Capas do YouTube', origin_bot: 'YouTube', content_kind: 'capa_youtube' });
  });

  it('os tipos de antes continuam valendo e rodar de novo não muda nada', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const antes = (await db.query(`select pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure) d`)).rows[0].d;
    await db.exec(MIGRACAO);
    const depois = (await db.query(`select pg_get_functiondef('public.inbox_upsert_item(text, jsonb)'::regprocedure) d`)).rows[0].d;
    expect(depois).toBe(antes);
    await upsert('cheat_sheet', 'CS01');
    expect((await erro(upsert('capa_inventada', 'X01'))).message).toMatch(/content_kind inválido/);
    expect((await ideia('lead_magnet')).rows[0].target_bot).toBe('Lead Magnet');
  });
});
