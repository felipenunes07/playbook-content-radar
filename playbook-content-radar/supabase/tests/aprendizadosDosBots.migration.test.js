// Prova da view v_content_text_rewrites (o que o time reescreveu) no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const STORAGE_STUB = read('./sql/00_storage_stub.sql');
const SCHEMA_ATUAL = read('./sql/00_schema_atual.sql');
const FASE1 = read('../migrations/20261202120000_sala_producao_fase1.sql');
const FASE2 = read('../migrations/20261202130000_sala_producao_fase2.sql');
const FASE3 = read('../migrations/20261202140000_sala_producao_fase3.sql');
const EDITAR = read('../migrations/20261206120000_revisao_editar_texto.sql');
const APRENDIZADOS = read('../migrations/20261207120000_aprendizados_dos_bots.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração: aprendizados dos bots (texto reescrito)', { timeout: 30_000 }, () => {
  let db;

  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  const montar = async () => {
    db = new PGlite();
    for (const sql of [PAPEIS, STORAGE_STUB, SCHEMA_ATUAL, FASE1, FASE2, FASE3, EDITAR, APRENDIZADOS]) await db.exec(sql);
  };
  const id = async (code) => (await db.query(`select id from public.content_production_items where code = $1`, [code])).rows[0].id;
  const linhas = async (code) => (await db.query(
    `select version, editor, before_script, after_script, before_caption, after_caption
       from public.v_content_text_rewrites where code = $1 order by version`, [code])).rows;

  it('cada versão substituída traz o texto antes e depois e quem substituiu', async () => {
    await montar();
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Showrunner', '{"code":"AP1","content_kind":"roteiro","title":"AP1","script":"gancho do bot","caption":"legenda do bot"}')`);
    const item = await id('AP1');
    // Victor reescreve o gancho (v1 -> v2), depois Felipe a legenda (v2 -> v3).
    await db.query(`select public.edit_content_text($1, 1, 'gancho do Victor', 'legenda do bot', 'Victor')`, [item]);
    await db.query(`select public.edit_content_text($1, 2, 'gancho do Victor', 'legenda do Felipe', 'Felipe')`, [item]);

    expect(await linhas('AP1')).toEqual([
      { version: 1, editor: 'Victor', before_script: 'gancho do bot', after_script: 'gancho do Victor', before_caption: 'legenda do bot', after_caption: 'legenda do bot' },
      { version: 2, editor: 'Felipe', before_script: 'gancho do Victor', after_script: 'gancho do Victor', before_caption: 'legenda do bot', after_caption: 'legenda do Felipe' },
    ]);
  });

  it('versão nova do bot também aparece, com o nome do bot (a inbox filtra só o time)', async () => {
    await montar();
    await db.exec(`set role service_role`);
    await db.query(`select public.inbox_upsert_item('Showrunner', '{"code":"AP2","content_kind":"roteiro","title":"AP2","script":"v1"}')`);
    const item = await id('AP2');
    await db.query(`select public.review_content_item($1, 1, 'adjust', 'mais curto', 'Victor')`, [item]);
    await db.query(`select public.inbox_upsert_item('Showrunner', '{"code":"AP2","content_kind":"roteiro","title":"AP2","script":"v2"}')`);
    expect(await linhas('AP2')).toEqual([
      { version: 1, editor: 'Showrunner', before_script: 'v1', after_script: 'v2', before_caption: null, after_caption: null },
    ]);
  });

  it('só a service key lê; anon e authenticated não', async () => {
    await montar();
    const { rows } = await db.query(`select
      has_table_privilege('service_role', 'public.v_content_text_rewrites', 'select') as service,
      has_table_privilege('anon', 'public.v_content_text_rewrites', 'select') as anon,
      has_table_privilege('authenticated', 'public.v_content_text_rewrites', 'select') as auth`);
    expect(rows[0]).toEqual({ service: true, anon: false, auth: false });
  });

  it('rodar a migração de novo não quebra', async () => {
    await montar();
    await db.exec(APRENDIZADOS);
  });
});
