// Prova da migração da gravação do Victor (o vídeo que ele sobe no hub vira
// pedido de Reels editado) no PGlite. Roda o MESMO SQL da prova em Docker
// (supabase/tests/sql/90_prova_gravacao.sql).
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
  '../migrations/20261204120000_sala_producao_pedidos.sql',
].map(read);
const GRAVACAO = read('../migrations/20261207130000_gravacao_do_victor.sql');
const PEDIDOS_PROVA = read('./sql/40_prova_pedidos.sql');
const PROVA = read('./sql/90_prova_gravacao.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
`;

describe('migração Sala de Produção — gravação do Victor', { timeout: 30_000 }, () => {
  let db;

  const montar = async (gravacao = GRAVACAO) => {
    db = new PGlite();
    await db.exec(PAPEIS);
    for (const sql of BASE) await db.exec(sql);
    await db.exec(gravacao);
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

  it('rodar de novo não quebra (idempotente) e não duplica o .mov no bucket', async () => {
    await montar();
    await db.exec(GRAVACAO);
    const results = await db.exec(PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
    const { rows } = await db.query(`select allowed_mime_types from storage.buckets where id = 'bot-deliveries'`);
    expect(rows[0].allowed_mime_types.filter((m) => m === 'video/quicktime')).toHaveLength(1);
  });

  it('os pedidos de antes continuam valendo (a prova dos pedidos passa depois da migração)', async () => {
    await montar();
    const results = await db.exec(PEDIDOS_PROVA);
    expect(results.at(-1).rows).toEqual([{ resultado: 'PROVA OK' }]);
  });

  it('a prova pega regressão: se aceitar vídeo de outro roteiro, falha', async () => {
    const semRegra = GRAVACAO
      .replace("  if not starts_with(v_path, 'recordings/' || v_src.id::text || '/') then", '  if false then')
      .replace("  and (recording_path is null or starts_with(recording_path, 'recordings/' || source_item_id::text || '/'))\n", '');
    expect(semRegra).not.toBe(GRAVACAO);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/vídeo de outro roteiro devia ser recusado/);
  });

  it('a prova pega regressão: se o segundo envio trocar o vídeo, falha', async () => {
    const semRegra = GRAVACAO.replace(
      'on conflict on constraint content_production_requests_one_per_kind do nothing',
      'on conflict on constraint content_production_requests_one_per_kind do update set recording_path = excluded.recording_path',
    );
    expect(semRegra).not.toBe(GRAVACAO);
    await montar(semRegra);
    await expect(db.exec(PROVA)).rejects.toThrow(/o segundo envio devia devolver o existente|o pedido existente não devia mudar/);
  });
});
