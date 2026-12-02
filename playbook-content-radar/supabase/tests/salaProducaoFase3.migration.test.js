// Prova da Fase 3 (RPC review_content_item) no PGlite.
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
const FASE3 = read('../migrations/20261202140000_sala_producao_fase3.sql');
const PROVA = read('./sql/20_prova_review_content_item.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — Fase 3', { timeout: 30_000 }, () => {
  let db;

  const montar = async (fase3 = FASE3) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(STORAGE_STUB);
    await db.exec(SCHEMA_ATUAL);
    await db.exec(FASE1);
    await db.exec(FASE2);
    await db.exec(fase3);
  };

  afterEach(async () => {
    await db?.close();
    db = undefined;
  });

  it('passa em todas as asserções da prova SQL', async () => {
    await montar();
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('rodar a Fase 3 de novo não quebra (idempotente)', async () => {
    await montar();
    await db.exec(FASE3);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: sem a checagem de versão, falha', async () => {
    const semVersao = FASE3.replace('if v_cur.version <> p_version then', 'if false then');
    expect(semVersao).not.toBe(FASE3);
    await montar(semVersao);
    await expect(db.exec(PROVA)).rejects.toThrow(/versão desatualizada devia ser recusada/);
  });

  it('a prova pega regressão: se Agendado aceitar decisão, falha', async () => {
    const semTrava = FASE3.replace("v_cur.status not in ('Aguardando Victor', 'Ajustar', 'Aprovado')", 'false');
    expect(semTrava).not.toBe(FASE3);
    await montar(semTrava);
    await expect(db.exec(PROVA)).rejects.toThrow(/Reprovado não devia aceitar decisão|Agendado devia recusar/);
  });

  it('a decisão e o status andam juntos: se o insert do review falhar, o status não muda', async () => {
    await montar();
    await db.exec('set role service_role');
    const { rows: [item] } = await db.query(
      `select id from public.inbox_upsert_item('Showrunner', '{"code":"TX1","content_kind":"roteiro","title":"TX1"}'::jsonb)`,
    );
    await db.exec('reset role');
    // Quebra o insert do review de propósito (trigger que recusa) e confere que o status não andou.
    await db.exec(`
      create function public.recusa_review() returns trigger language plpgsql as $$
      begin raise exception 'falha simulada'; end; $$;
      create trigger recusa_review before insert on public.content_reviews
      for each row execute function public.recusa_review();
    `);
    await db.exec('set role service_role');
    await expect(
      db.query(`select public.review_content_item($1, 1, 'approve', null, 'Victor')`, [item.id]),
    ).rejects.toThrow(/falha simulada/);
    await db.exec('reset role');
    const { rows } = await db.query('select status from public.content_production_items where id = $1', [item.id]);
    expect(rows).toEqual([{ status: 'Aguardando Victor' }]);
  });
});
