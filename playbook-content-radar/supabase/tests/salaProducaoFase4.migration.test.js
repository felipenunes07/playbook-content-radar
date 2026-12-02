// Prova da Fase 4 (status_changed_*, inbox_mark_*, funções da limpeza) no
// PGlite. Roda os MESMOS arquivos SQL da prova em Docker (supabase/tests/sql/).
// A prova em Docker: supabase/tests/sql/prova-docker.sh
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// CRLF → LF: no Windows o git pode trazer o SQL com CRLF e os replace de várias linhas não acham o trecho.
const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const STORAGE_STUB = read('./sql/00_storage_stub.sql');
const SCHEMA_ATUAL = read('./sql/00_schema_atual.sql');
const FASE1 = read('../migrations/20261202120000_sala_producao_fase1.sql');
const FASE2 = read('../migrations/20261202130000_sala_producao_fase2.sql');
const FASE4 = read('../migrations/20261202150000_sala_producao_fase4.sql');
const PROVA_FASE2 = read('./sql/10_prova_inbox_upsert_item.sql');
const PROVA = read('./sql/20_prova_fase4.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — Fase 4', { timeout: 30_000 }, () => {
  let db;

  beforeEach(async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(STORAGE_STUB);
    await db.exec(SCHEMA_ATUAL);
    await db.exec(FASE1);
    await db.exec(FASE2);
    await db.exec(FASE4);
  }, 30_000);

  afterEach(async () => {
    await db.close();
  });

  it('passa em todas as asserções da prova SQL', async () => {
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA FASE 4 OK' }]);
  });

  it('a prova da Fase 2 continua passando com a Fase 4 aplicada', async () => {
    const results = await db.exec(PROVA_FASE2);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('rodar a Fase 4 de novo não quebra nem muda status_changed_at', async () => {
    const antes = (await db.query(`select id, status_changed_at, updated_at from public.content_production_items`)).rows;
    await db.exec(FASE4);
    const depois = (await db.query(`select id, status_changed_at, updated_at from public.content_production_items`)).rows;
    expect(depois).toEqual(antes);
  });

  it('o bot de mark_* não vaza para a próxima transação', async () => {
    await db.exec(`
      set role service_role;
      select public.inbox_upsert_item('Showrunner', '{"code":"V1","content_kind":"roteiro","title":"V1"}');
      reset role;
      update public.content_production_items set status = 'Aprovado' where code = 'V1';
    `);
    await db.query(`select public.inbox_mark_scheduled('Social Media', 'V1', 'roteiro', now())`);
    expect((await db.query(`select current_setting('app.actor', true) as a`)).rows[0].a ?? '').toBe('');
    await db.query(`update public.content_production_items set status = 'Aprovado' where code = 'V1'`);
    const { rows } = await db.query(`select status_changed_by from public.content_production_items where code = 'V1'`);
    expect(rows[0].status_changed_by).toBeNull();
  });

  it('a prova pega regressão: se mark_scheduled aceitar qualquer status, falha', async () => {
    const semRegra = FASE4.replace(
      `if v_cur.status not in ('Aprovado', 'Agendado') then
    raise exception 'item % (%) está %; só Aprovado ou Agendado pode ser agendado'`,
      `if false then
    raise exception 'item % (%) está %; só Aprovado ou Agendado pode ser agendado'`,
    );
    expect(semRegra).not.toBe(FASE4);
    await db.exec(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/agendar item Aguardando Victor devia recusar/);
  });

  it('a prova pega regressão: se o gatilho mudar status_changed_at em qualquer edição, falha', async () => {
    const semRegra = FASE4.replace('if new.status is distinct from old.status then', 'if true then');
    expect(semRegra).not.toBe(FASE4);
    await db.exec(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/mudar a legenda mexeu em status_changed_at/);
  });
});
