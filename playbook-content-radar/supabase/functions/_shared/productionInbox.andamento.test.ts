// Ação set_progress da production-inbox: o bot marca recebido, em produção ou
// bloqueado. A regra no banco está em supabase/tests/sql/60_prova_andamento.sql.
import { describe, expect, it } from 'vitest';
import { handleInbox, type InboxDeps, parseBotKeys, type ProgressRow } from './productionInbox.ts';

const KEY = 'reels-editor-chave-de-teste-0001';
const KEYS = parseBotKeys(JSON.stringify({ [KEY]: 'Reels Editor' }));

function fakeDeps(dbError?: { code: string; message: string }) {
  const calls: Array<{ bot: string; code: string; kind: string; status: string; message: string | null }> = [];
  const deps = {
    keys: KEYS,
    setProgress: async (bot, key, status, message) => {
      calls.push({ bot, code: key.code, kind: key.content_kind, status, message });
      if (dbError) throw dbError;
      return {
        id: 'p1', item_id: 'i1', version: 2, bot, status, message, created_at: '2026-12-05T13:00:00+00:00',
      } satisfies ProgressRow;
    },
  } as Partial<InboxDeps> as InboxDeps;
  const call = (body: unknown) => handleInbox({ method: 'POST', botKey: KEY, body: JSON.stringify(body) }, deps);
  return { call, calls };
}

const base = { action: 'set_progress', code: 'R07', content_kind: 'reels_editado' };

describe('set_progress', () => {
  it('grava com o bot da chave e devolve o andamento (201)', async () => {
    const { call, calls } = fakeDeps();
    const res = await call({ ...base, status: 'em_producao', message: '  cortando o gancho ' });
    expect(res.status).toBe(201);
    expect(calls).toEqual([{ bot: 'Reels Editor', code: 'R07', kind: 'reels_editado', status: 'em_producao', message: 'cortando o gancho' }]);
    expect(res.body).toEqual({
      ok: true,
      progress: {
        code: 'R07', content_kind: 'reels_editado', version: 2, bot: 'Reels Editor',
        status: 'em_producao', message: 'cortando o gancho', created_at: '2026-12-05T13:00:00+00:00',
      },
    });
  });

  it('recebido sem mensagem vira message null', async () => {
    const { call, calls } = fakeDeps();
    expect((await call({ ...base, status: 'recebido', message: '   ' })).status).toBe(201);
    expect(calls[0].message).toBeNull();
  });

  it.each([
    [{ status: 'pronto' }, /status deve ser um destes: recebido, em_producao, bloqueado/],
    [{}, /status deve ser/],
    [{ status: 'bloqueado' }, /bloqueado precisa de message/],
    [{ status: 'bloqueado', message: '  ' }, /bloqueado precisa de message/],
    [{ status: 'recebido', message: 'x'.repeat(281) }, /message passa de 280/],
    [{ status: 'recebido', message: 3 }, /message deve ser texto/],
  ])('recusa %j sem gravar', async (extra, error) => {
    const { call, calls } = fakeDeps();
    const res = await call({ ...base, ...extra });
    expect(res.status).toBe(400);
    expect(String(res.body.error)).toMatch(error);
    expect(calls).toHaveLength(0);
  });

  it('item que não existe: 404 com a mensagem do banco', async () => {
    const res = await fakeDeps({ code: 'P0002', message: 'item R07 (reels_editado) não existe' }).call({ ...base, status: 'recebido' });
    expect(res).toEqual({ status: 404, body: { ok: false, error: 'item R07 (reels_editado) não existe' } });
  });

  it('erro desconhecido do banco não vaza detalhe', async () => {
    const res = await fakeDeps({ code: 'XX000', message: 'segredo' }).call({ ...base, status: 'recebido' });
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toMatch(/segredo/);
  });
});
