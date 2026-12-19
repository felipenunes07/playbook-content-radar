// Prova no PGlite: página Mídia. O Victor pede mídia de um post a outro bot, o
// bot entrega no pedido, "Usar no post" põe a imagem como capa escolhida, e o
// feedback por arquivo fica guardado (o último vale).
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
].map(read);
const MIGRACAO = read('../migrations/20261218230000_pagina_midia.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: página Mídia', { timeout: 30_000 }, () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, ...BASE, MIGRACAO, MIGRACAO]) await db.exec(sql);
  };
  const one = async (sql, params) => (await db.query(sql, params)).rows[0];
  const post = async (code = 'T03') => {
    await db.query(`select public.inbox_upsert_item('Post LinkedIn', $1::jsonb)`, [JSON.stringify({ code, content_kind: 'post_linkedin', title: code, caption: 'Só texto' })]);
    return (await one(`select id from public.content_production_items where code = $1`, [code])).id;
  };
  const erro = async (p) => { try { await p; } catch (e) { return e; } throw new Error('não deu erro'); };
  const file = (req, n = 1, kind = 'image') => ({ path: `media/${req}/0000000${n}-0000-4000-8000-000000000000.png`, kind, mime: 'image/png', size: 100, order: n - 1 });

  it('pede, o bot entrega, e "Usar no post" vira a capa escolhida, sem tocar a versão', async () => {
    await montar();
    const id = await post();
    const req = await one(`select * from public.request_media($1, 'Carrossel Twitter', '  imagem com print ', 'Victor')`, [id]);
    expect(req).toMatchObject({ target_bot: 'Carrossel Twitter', note: 'imagem com print', requested_by: 'Victor', delivered_at: null });

    const feed = await one(`select * from public.v_media_request_feed where request_id = $1`, [req.id]);
    expect(feed).toMatchObject({ code: 'T03', caption: 'Só texto', delivered: false, origin_bot: 'Post LinkedIn' });

    const f = file(req.id);
    const entregue = await one(`select * from public.inbox_deliver_media('Carrossel Twitter', $1, $2::jsonb, 'formato 4:5')`, [req.id, JSON.stringify([f])]);
    expect(entregue.delivered_at).not.toBeNull();
    expect(entregue.files).toHaveLength(1);

    const antes = await one(`select version from public.content_production_items where id = $1`, [id]);
    const item = await one(`select * from public.hub_use_media($1, $2, 'Victor')`, [req.id, f.path]);
    expect(item.cover_path).toBe(f.path);
    expect(item.version).toBe(antes.version);
    expect(item.attachments).toEqual([expect.objectContaining({ path: f.path, role: 'cover_option', made_by: 'Carrossel Twitter', provider: 'storage' })]);
    expect(await one(`select used_path, used_by from public.content_media_requests where id = $1`, [req.id])).toEqual({ used_path: f.path, used_by: 'Victor' });

    // Usar de novo não duplica o anexo.
    const again = await one(`select * from public.hub_use_media($1, $2, 'Victor')`, [req.id, f.path]);
    expect(again.attachments).toHaveLength(1);
  });

  it('só bot de mídia recebe pedido, e só ele entrega', async () => {
    await montar();
    const id = await post();
    expect((await erro(db.query(`select public.request_media($1, 'Social Media', null, 'Victor')`, [id]))).message).toContain('não faz mídia');
    const req = await one(`select * from public.request_media($1, 'Cheat Sheet', null, 'Victor')`, [id]);
    expect((await erro(db.query(`select public.inbox_deliver_media('Post LinkedIn', $1, $2::jsonb, null)`, [req.id, JSON.stringify([file(req.id)])]))).message).toContain('Cheat Sheet');
    expect((await erro(db.query(`select public.inbox_deliver_media('Cheat Sheet', $1, '[]'::jsonb, null)`, [req.id]))).message).toContain('pelo menos um');
  });

  it('não usa arquivo de outro pedido, nem vídeo como capa, nem troca a mídia de post agendado', async () => {
    await montar();
    const id = await post();
    const req = await one(`select * from public.request_media($1, 'Reels Avatar', null, 'Victor')`, [id]);
    const video = { ...file(req.id, 1), path: `media/${req.id}/v.mp4`, kind: 'video', mime: 'video/mp4' };
    const img = file(req.id, 2);
    await db.query(`select public.inbox_deliver_media('Reels Avatar', $1, $2::jsonb, null)`, [req.id, JSON.stringify([video, img])]);
    expect((await erro(db.query(`select public.hub_use_media($1, 'media/x/y.png', 'Victor')`, [req.id]))).message).toContain('não é deste pedido');
    expect((await erro(db.query(`select public.hub_use_media($1, $2, 'Victor')`, [req.id, video.path]))).message).toContain('só imagem');
    await db.query(`update public.content_production_items set status = 'Agendado' where id = $1`, [id]);
    const e = await erro(db.query(`select public.hub_use_media($1, $2, 'Victor')`, [req.id, img.path]));
    expect(e.message).toContain('agendado');
    expect(e.code).toBe('55000');
  });

  it('feedback: o último vale, e guarda quem fez', async () => {
    await montar();
    const id = await post();
    await db.query(`select public.set_media_feedback('items/a/v1/x.png', $1, 'Post LinkedIn', 'gostei', null, 'Victor')`, [id]);
    const row = await one(`select * from public.set_media_feedback('items/a/v1/x.png', null, null, 'nao_gostei', ' fonte pequena ', 'Felipe')`);
    expect(row).toMatchObject({ verdict: 'nao_gostei', comment: 'fonte pequena', reviewer: 'Felipe', maker_bot: 'Post LinkedIn', item_id: id });
    expect((await one(`select count(*)::int n from public.content_media_feedback`)).n).toBe(1);
    expect((await erro(db.query(`select public.set_media_feedback('p', null, null, 'talvez', null, 'Victor')`))).message).toMatch(/check|verdict/);
  });

  it('o navegador não lê nem grava as tabelas novas', async () => {
    await montar();
    for (const t of ['content_media_requests', 'content_media_feedback']) {
      const g = await one(`select has_table_privilege('anon', 'public.${t}', 'select') a, has_table_privilege('authenticated', 'public.${t}', 'insert') b`);
      expect(g).toEqual({ a: false, b: false });
    }
    expect((await one(`select has_function_privilege('anon', 'public.request_media(uuid,text,text,text)', 'execute') x`)).x).toBe(false);
  });
});
