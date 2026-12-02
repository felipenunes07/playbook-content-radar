// Prova da Fase 2 (bucket bot-deliveries + RPC inbox_upsert_item) no PGlite.
// Roda os MESMOS arquivos SQL da prova em Docker (supabase/tests/sql/), então
// as duas provas não se separam. A prova em Docker: supabase/tests/sql/prova-docker.sh
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

const STORAGE_STUB = read('./sql/00_storage_stub.sql');
const SCHEMA_ATUAL = read('./sql/00_schema_atual.sql');
const FASE1 = read('../migrations/20261202120000_sala_producao_fase1.sql');
const FASE2 = read('../migrations/20261202130000_sala_producao_fase2.sql');
const PROVA = read('./sql/10_prova_inbox_upsert_item.sql');

// No Docker os papéis já existem; aqui criamos os mínimos.
const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — Fase 2', { timeout: 30_000 }, () => {
  let db;

  beforeEach(async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(STORAGE_STUB);
    await db.exec(SCHEMA_ATUAL);
    await db.exec(FASE1);
    await db.exec(FASE2);
  }, 30_000);

  afterEach(async () => {
    await db.close();
  });

  it('passa em todas as asserções da prova SQL', async () => {
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('rodar a Fase 2 de novo não muda o bucket nem quebra', async () => {
    await db.exec(FASE2);
    const { rows } = await db.query(`select id, public, file_size_limit from storage.buckets`);
    expect(rows).toEqual([{ id: 'bot-deliveries', public: false, file_size_limit: 52428800 }]);
  });

  it('a prova pega regressão: se a RPC deixar outro bot sobrescrever, falha', async () => {
    // Troca a checagem de dono por uma que sempre passa e confere que a prova quebra.
    await db.exec(FASE2.replace('if v_cur.origin_bot is distinct from p_bot then', 'if false then'));
    await expect(db.exec(PROVA)).rejects.toThrow(/outro bot devia ser recusado/);
  });

  it('a prova pega regressão: se a RPC versionar sem review, falha', async () => {
    const semRegra = FASE2.replace(/if not exists \((\s+)select 1 from public\.content_reviews/, 'if false and not exists ($1select 1 from public.content_reviews');
    expect(semRegra).not.toBe(FASE2);
    await db.exec(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/mudança sem review devia ficar na versão 1/);
  });

  // Como o Victor revisa (a decisão é gravada pela Edge Function na Fase 3).
  const revisa = (id, version, decision = 'adjust') =>
    db.query(
      `insert into public.content_reviews (item_id, version, decision, comment, reviewer) values ($1, $2, $3, 'ok', 'Victor')`,
      [id, version, decision],
    );

  it('sem review as mudanças ficam na versão atual; cada review abre a próxima', async () => {
    const up = async (item) => {
      await db.exec('set role service_role');
      try {
        const { rows } = await db.query(
          `select id, version, script, caption from public.inbox_upsert_item('Showrunner', $1::jsonb)`,
          [JSON.stringify(item)],
        );
        return rows[0];
      } finally {
        await db.exec('reset role');
      }
    };
    const snaps = async () =>
      (await db.query(`select version, snapshot->>'script' as script from public.content_item_versions order by version`)).rows;

    const criado = await up({ code: 'R10', content_kind: 'roteiro', title: 'R10', script: 'a' });
    expect(criado.version).toBe(1);
    // Três mudanças antes do Victor olhar: continua v1, sem snapshot.
    await up({ code: 'R10', content_kind: 'roteiro', script: 'b' });
    expect(await up({ code: 'R10', content_kind: 'roteiro', caption: 'c' })).toMatchObject({ version: 1, script: 'b', caption: 'c' });
    expect(await snaps()).toEqual([]);

    await revisa(criado.id, 1);
    expect((await up({ code: 'R10', content_kind: 'roteiro', script: 'd' })).version).toBe(2);
    expect((await up({ code: 'R10', content_kind: 'roteiro', script: 'e' })).version).toBe(2);
    await revisa(criado.id, 2, 'reject');
    expect((await up({ code: 'R10', content_kind: 'roteiro', script: 'f' })).version).toBe(3);
    expect(await snaps()).toEqual([{ version: 1, script: 'b' }, { version: 2, script: 'e' }]);
  });
});
