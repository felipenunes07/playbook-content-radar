// Prova da migração que deixa os bots entregarem GIF e PDF no bucket
// bot-deliveries (o resto da lista e o limite de 50 MB não mudam).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');

const STUB = read('./sql/00_storage_stub.sql');
const BUCKET = `
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('bot-deliveries', 'bot-deliveries', false, 52428800,
          array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime']);
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('outro', 'outro', true, 10, array['image/png']);
`;
const MIGRACAO = read('../migrations/20261208190000_entregas_pdf_gif.sql');

const mimes = async (db, id) =>
  (await db.query(`select allowed_mime_types, file_size_limit from storage.buckets where id = $1`, [id])).rows[0];

describe('migração: entregas dos bots em GIF e PDF', () => {
  let db;
  afterEach(async () => { await db?.close(); db = undefined; });

  const montar = async () => {
    db = new PGlite();
    await db.exec(STUB);
    await db.exec(BUCKET);
    await db.exec(MIGRACAO);
  };

  it('acrescenta image/gif e application/pdf e mantém o resto', async () => {
    await montar();
    const row = await mimes(db, 'bot-deliveries');
    expect([...row.allowed_mime_types].sort()).toEqual(
      ['application/pdf', 'image/gif', 'image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime'],
    );
    expect(Number(row.file_size_limit)).toBe(52428800);
    expect((await mimes(db, 'outro')).allowed_mime_types).toEqual(['image/png']);
  });

  it('rodar de novo não duplica nada', async () => {
    await montar();
    await db.exec(MIGRACAO);
    const row = await mimes(db, 'bot-deliveries');
    expect(row.allowed_mime_types.filter((m) => m === 'application/pdf')).toHaveLength(1);
    expect(row.allowed_mime_types.filter((m) => m === 'image/gif')).toHaveLength(1);
    expect(row.allowed_mime_types).toHaveLength(7);
  });
});
