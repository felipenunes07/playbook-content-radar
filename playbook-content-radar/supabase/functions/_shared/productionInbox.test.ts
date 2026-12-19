import { describe, expect, it, vi } from 'vitest';
import {
  botForKey,
  constantTimeEqual,
  dbErrorToResponse,
  handleInbox,
  InboxError,
  type InboxDeps,
  type InboxItem,
  MAX_UPLOAD_BYTES,
  botKeysFromEnv,
  parseBotKeys,
  parseInboxRequest,
  pathBelongsToItem,
  uploadPath,
  videoLinkProvider,
} from './productionInbox.ts';

const KEY_REELS = 'reels-editor-chave-de-teste-0001';
const KEY_SHOW = 'showrunner-chave-de-teste-00002';
const KEYS = parseBotKeys(JSON.stringify({ [KEY_REELS]: 'Reels Editor', [KEY_SHOW]: 'Showrunner' }));
const ITEM_ID = '3ea01014-39a4-4def-997f-77b76b069fcd';
const OTHER_ID = '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e';
const FILE_UUID = '0f8fad5b-d9cb-469f-a165-70867728950e';

const rejects = (payload: unknown, message: RegExp) => {
  expect(() => parseInboxRequest(payload)).toThrow(InboxError);
  expect(() => parseInboxRequest(payload)).toThrow(message);
};

const key = { code: 'R03', content_kind: 'reels_editado' };

// Banco e storage falsos, com o que cada teste precisar.
function fakeDeps(opts: {
  item?: InboxItem | null;
  objects?: Record<string, { size: number; mime: string | null }>;
  upsertError?: { code: string; message: string };
  /** A versão atual já tem review do Victor: mudança abre versão nova. */
  reviewed?: boolean;
  /** O banco não viu mudança (reenvio idêntico). */
  noChange?: boolean;
} = {}) {
  const calls: Array<{ bot: string; item: Record<string, unknown> }> = [];
  const options: Array<{ bot: string; code: string; kind: string; options: string[] }> = [];
  const stages: Array<{ bot: string; code: string; kind: string; stage: string | null }> = [];
  const metas: Array<{ bot: string; code: string; kind: string; meta: Record<string, string> }> = [];
  const signed: string[] = [];
  let current = opts.item === undefined ? null : opts.item;
  const deps: InboxDeps = {
    keys: KEYS,
    findItem: async () => current,
    upsertItem: async (bot, item) => {
      calls.push({ bot, item });
      if (opts.upsertError) throw opts.upsertError;
      if (!current) {
        current = { id: ITEM_ID, code: String(item.code), content_kind: String(item.content_kind), origin_bot: bot, version: 1, status: 'Aguardando Victor', updated_at: 't0' };
      } else if (!opts.noChange) {
        current = { ...current, version: current.version + (opts.reviewed ? 1 : 0), updated_at: `${current.updated_at ?? 't'}+`, status: 'Aguardando Victor' };
      }
      return current;
    },
    createSignedUploadUrl: async (path) => {
      signed.push(path);
      return { signedUrl: `https://exemplo.supabase.co/storage/v1/object/upload/sign/bot-deliveries/${path}?token=t`, token: 't' };
    },
    statObject: async (path) => opts.objects?.[path] ?? null,
    uuid: () => FILE_UUID,
    setCaptionOptions: async (bot, code, kind, list) => { options.push({ bot, code, kind, options: list }); },
    setFunnelStage: async (bot, code, kind, stage) => { stages.push({ bot, code, kind, stage }); },
    setMeta: async (bot, code, kind, meta) => { metas.push({ bot, code, kind, meta }); },
    // Ações da Fase 4: testadas em productionInbox.saida.test.ts.
    feed: async () => [],
    requests: async () => [],
    listApproved: async () => [],
    createSignedUrls: async () => ({}),
    markScheduled: async () => { throw new Error('não usado aqui'); },
    markPublished: async () => { throw new Error('não usado aqui'); },
  };
  return { deps, calls, signed, options, stages, metas };
}

const ownItem = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: ITEM_ID, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', version: 1, status: 'Aguardando Victor', updated_at: 't0', ...over,
});

const call = (deps: InboxDeps, body: unknown, botKey: string | null = KEY_REELS, method = 'POST') =>
  handleInbox({ method, botKey, body: typeof body === 'string' ? body : JSON.stringify(body) }, deps);

describe('productionInbox: autenticação', () => {
  it('sem chave → 401', async () => {
    const { deps, calls } = fakeDeps();
    const res = await call(deps, { action: 'upsert_item', item: { ...key, title: 'x' } }, null);
    expect(res.status).toBe(401);
    expect(calls).toHaveLength(0);
  });

  it('chave errada, vazia ou só com o começo certo → 401', async () => {
    const { deps } = fakeDeps();
    for (const bad of ['', 'errada', KEY_REELS.slice(0, -1), `${KEY_REELS}x`, KEY_REELS.toUpperCase()]) {
      const res = await call(deps, { action: 'upsert_item', item: { ...key, title: 'x' } }, bad);
      expect(res.status).toBe(401);
      expect(res.body.error).toMatch(/x-bot-key/);
    }
  });

  it('o nome do bot vem da chave, não do corpo', async () => {
    const { deps, calls } = fakeDeps();
    await call(deps, { action: 'upsert_item', bot: 'Showrunner', origin_bot: 'Showrunner', item: { ...key, title: 'x', origin_bot: 'Showrunner' } });
    expect(calls[0].bot).toBe('Reels Editor');
    expect(calls[0].item).not.toHaveProperty('origin_bot');
  });

  it('confere a chave antes de ler o corpo (corpo inválido sem chave ainda é 401)', async () => {
    const { deps } = fakeDeps();
    expect((await call(deps, '{lixo', null)).status).toBe(401);
  });

  it('só aceita POST', async () => {
    const { deps } = fakeDeps();
    expect((await call(deps, {}, KEY_REELS, 'GET')).status).toBe(405);
  });

  it('constantTimeEqual e botForKey', () => {
    expect(constantTimeEqual('abc', 'abc')).toBe(true);
    expect(constantTimeEqual('abc', 'abd')).toBe(false);
    expect(constantTimeEqual('abc', 'abcd')).toBe(false);
    expect(constantTimeEqual('', '')).toBe(true);
    expect(botForKey(KEY_SHOW, KEYS)).toBe('Showrunner');
    expect(botForKey('', KEYS)).toBeNull();
    expect(botForKey(undefined, KEYS)).toBeNull();
  });

  it('BOT_INBOX_KEYS ausente, inválido ou com chave curta é erro de servidor', () => {
    for (const raw of [undefined, '', 'nao-json', '[]', '{}', '{"curta":"Bot"}', `{"${KEY_REELS}":""}`]) {
      try {
        parseBotKeys(raw);
        throw new Error('devia falhar');
      } catch (error) {
        expect(error).toBeInstanceOf(InboxError);
        expect((error as InboxError).status).toBe(500);
      }
    }
  });
});

describe('botKeysFromEnv: uma chave por segredo (BOT_INBOX_KEYS e BOT_INBOX_KEYS_*)', () => {
  const KEY_LM = 'lead-magnet-chave-de-teste-0003';
  const base = JSON.stringify({ [KEY_REELS]: 'Reels Editor', [KEY_SHOW]: 'Showrunner' });

  it('junta o BOT_INBOX_KEYS com cada BOT_INBOX_KEYS_<bot>; outras variáveis ficam de fora', () => {
    const warn = vi.fn();
    const keys = botKeysFromEnv({
      BOT_INBOX_KEYS: base,
      BOT_INBOX_KEYS_LEAD_MAGNET: JSON.stringify({ [KEY_LM]: 'Lead Magnet' }),
      BOT_INBOX_KEYSX: JSON.stringify({ 'outra-chave-de-teste-000000004': 'Outro' }),
    }, warn);
    expect(botForKey(KEY_LM, keys)).toBe('Lead Magnet');
    expect(botForKey(KEY_REELS, keys)).toBe('Reels Editor');
    expect(botForKey('outra-chave-de-teste-000000004', keys)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('um segredo de bot quebrado não derruba os outros; o log diz qual variável e não mostra o valor', () => {
    const warn = vi.fn();
    const keys = botKeysFromEnv({ BOT_INBOX_KEYS: base, BOT_INBOX_KEYS_LEAD_MAGNET: `{"curta":"Lead Magnet"` }, warn);
    expect(botForKey(KEY_SHOW, keys)).toBe('Showrunner');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toMatch(/BOT_INBOX_KEYS_LEAD_MAGNET/);
    expect(String(warn.mock.calls[0][0])).not.toContain('curta');
  });

  it('sem nenhuma chave em lugar nenhum continua erro de servidor', () => {
    expect(() => botKeysFromEnv({}, vi.fn())).toThrow(InboxError);
    expect(botForKey(KEY_LM, botKeysFromEnv({ BOT_INBOX_KEYS_LEAD_MAGNET: JSON.stringify({ [KEY_LM]: 'Lead Magnet' }) }, vi.fn()))).toBe('Lead Magnet');
  });
});

describe('productionInbox: ação e corpo', () => {
  it('ação desconhecida ou ausente → 400', async () => {
    const { deps } = fakeDeps();
    for (const body of [{ action: 'delete_item' }, { action: 'toString' }, {}, { action: 7 }]) {
      const res = await call(deps, body);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(/Ação desconhecida/);
    }
  });

  it('corpo que não é JSON ou não é objeto → 400', async () => {
    const { deps } = fakeDeps();
    expect((await call(deps, '{lixo')).body.error).toMatch(/JSON válido/);
    expect((await call(deps, '[1]')).body.error).toMatch(/objeto JSON/);
  });

  it('corpo gigante → 413', async () => {
    const { deps } = fakeDeps();
    const res = await call(deps, { action: 'upsert_item', item: { ...key, title: 'x', script: 'a'.repeat(600_000) } });
    expect(res.status).toBe(413);
  });
});

describe('productionInbox: opções de post (caption_options)', () => {
  const base = { code: 'LM-1', content_kind: 'roteiro', title: 'LM 1', script: 'material' };

  it('grava as opções depois do item; sem caption, a primeira opção vira a legenda', async () => {
    const { deps, calls, options } = fakeDeps();
    const res = await call(deps, { action: 'upsert_item', item: { ...base, caption_options: [' Opção A ', 'Opção B', 'Opção C'] } });
    expect(res.status).toBe(201);
    expect(calls[0].item).toMatchObject({ caption: 'Opção A' });
    expect(calls[0].item).not.toHaveProperty('caption_options');
    expect(options).toEqual([{ bot: 'Reels Editor', code: 'LM-1', kind: 'roteiro', options: ['Opção A', 'Opção B', 'Opção C'] }]);
  });

  it('com caption mandada, a caption fica como veio', async () => {
    const { deps, calls } = fakeDeps();
    await call(deps, { action: 'upsert_item', item: { ...base, caption: 'Opção B', caption_options: ['Opção A', 'Opção B'] } });
    expect(calls[0].item).toMatchObject({ caption: 'Opção B' });
  });

  it('null ou lista vazia apaga as opções; ausente não mexe', async () => {
    for (const vazio of [null, []]) {
      const { deps, options } = fakeDeps();
      await call(deps, { action: 'upsert_item', item: { ...base, caption: 'x', caption_options: vazio } });
      expect(options[0].options).toEqual([]);
    }
    const { deps, options } = fakeDeps();
    await call(deps, { action: 'upsert_item', item: { ...base, caption: 'x' } });
    expect(options).toEqual([]);
  });

  it('formato errado é recusado antes de gravar', () => {
    for (const bad of [['só uma'], ['a', 'b', 'c', 'd', 'e', 'f'], ['a', 2], ['a', '   '], 'texto', ['a', 'x'.repeat(5001)]]) {
      rejects({ action: 'upsert_item', item: { ...base, caption_options: bad } }, /caption_options/);
    }
  });

  it('refez o item: a copy nova vira a opção 1 e a copy do post (caso NI-4CD3A739)', async () => {
    const antiga = 'Copy que o Victor escreveu';
    const item = { id: ITEM_ID, code: 'LM-1', content_kind: 'roteiro', origin_bot: 'Reels Editor', version: 6, status: 'Ajustar', updated_at: 't', caption: antiga, edited_by: 'Victor' } as InboxItem;
    const { deps, calls, options } = fakeDeps({ item });
    deps.pastTexts = async () => [{ caption: 'Copy da versão 1' }, { caption: antiga }];
    await call(deps, { action: 'upsert_item', item: { ...base, caption_options: [antiga, 'Copy nova A', 'Copy nova B'] } });
    expect(options[0].options).toEqual(['Copy nova A', 'Copy nova B', antiga]);
    expect(calls[0].item).toMatchObject({ caption: 'Copy nova A' });
  });

  it('refez com caption nova mandada: ela é a opção 1', async () => {
    const item = { id: ITEM_ID, code: 'LM-1', content_kind: 'roteiro', origin_bot: 'Reels Editor', version: 2, status: 'Ajustar', updated_at: 't', caption: 'Velha' } as InboxItem;
    const { deps, calls, options } = fakeDeps({ item });
    await call(deps, { action: 'upsert_item', item: { ...base, caption: 'Nova B', caption_options: ['Velha', 'Nova A', 'Nova B'] } });
    expect(options[0].options).toEqual(['Nova B', 'Nova A', 'Velha']);
    expect(calls[0].item).toMatchObject({ caption: 'Nova B' });
  });

  it('refez sem copy nova: nada muda de ordem', async () => {
    const item = { id: ITEM_ID, code: 'LM-1', content_kind: 'roteiro', origin_bot: 'Reels Editor', version: 2, status: 'Ajustar', updated_at: 't', caption: 'B' } as InboxItem;
    const { deps, options } = fakeDeps({ item });
    deps.pastTexts = async () => [{ caption: 'A' }];
    await call(deps, { action: 'upsert_item', item: { ...base, caption_options: ['A', 'B'] } });
    expect(options[0].options).toEqual(['A', 'B']);
  });

  it('se o item não gravou, as opções não são gravadas', async () => {
    const { deps, options } = fakeDeps({ upsertError: { code: '42501', message: 'item de outro bot' } });
    const res = await call(deps, { action: 'upsert_item', item: { ...base, caption_options: ['a', 'b'] } });
    expect(res.status).toBe(403);
    expect(options).toEqual([]);
  });
});

describe('productionInbox: etapa do funil (funnel_stage)', () => {
  const base = { code: 'SC01', content_kind: 'carrossel', title: 'Pare de reexplicar seu contexto' };

  it('grava a etapa depois do item, sem mandar o campo para o upsert', async () => {
    const { deps, calls, stages } = fakeDeps();
    const res = await call(deps, { action: 'upsert_item', item: { ...base, funnel_stage: ' Topo ' } });
    expect(res.status).toBe(201);
    expect(calls[0].item).not.toHaveProperty('funnel_stage');
    expect(stages).toEqual([{ bot: 'Reels Editor', code: 'SC01', kind: 'carrossel', stage: 'topo' }]);
  });

  it('null apaga a etapa; ausente não mexe', async () => {
    const { deps, stages } = fakeDeps();
    await call(deps, { action: 'upsert_item', item: { ...base, funnel_stage: null } });
    expect(stages[0].stage).toBeNull();
    const other = fakeDeps();
    await call(other.deps, { action: 'upsert_item', item: base });
    expect(other.stages).toEqual([]);
  });

  it('etapa fora de topo, meio e fundo é recusada antes de gravar', () => {
    for (const bad of ['meio-baixo', '', 3, ['topo']]) {
      rejects({ action: 'upsert_item', item: { ...base, funnel_stage: bad } }, /funnel_stage/);
    }
  });

  it('se o item não gravou, a etapa não é gravada', async () => {
    const { deps, stages } = fakeDeps({ upsertError: { code: '42501', message: 'item de outro bot' } });
    const res = await call(deps, { action: 'upsert_item', item: { ...base, funnel_stage: 'fundo' } });
    expect(res.status).toBe(403);
    expect(stages).toEqual([]);
  });
});

describe('productionInbox: fundo de funil (meta e referência de LinkedIn)', () => {
  const base = { code: 'F01', content_kind: 'post_linkedin_fundo', title: 'F01', caption: 'post' };

  it('grava meta depois do item, sem mandar meta para a inbox_upsert_item', async () => {
    const { deps, calls, metas } = fakeDeps();
    const res = await call(deps, { action: 'upsert_item', item: { ...base, meta: { angulo: ' objeção ', modelo: 'PAS', pedido: 'DM' } } });
    expect(res.status).toBe(201);
    expect(calls[0].item).not.toHaveProperty('meta');
    expect(metas).toEqual([{ bot: 'Reels Editor', code: 'F01', kind: 'post_linkedin_fundo', meta: { angulo: 'objeção', modelo: 'PAS', pedido: 'DM' } }]);
  });

  it('null ou {} apaga; ausente não mexe', async () => {
    for (const vazio of [null, {}]) {
      const { deps, metas } = fakeDeps();
      await call(deps, { action: 'upsert_item', item: { ...base, meta: vazio } });
      expect(metas[0].meta).toEqual({});
    }
    const { deps, metas } = fakeDeps();
    await call(deps, { action: 'upsert_item', item: base });
    expect(metas).toEqual([]);
  });

  it('meta com chave estranha, texto vazio ou longo é recusada', () => {
    for (const bad of [{ tema: 'x' }, { angulo: '  ' }, { angulo: 'x'.repeat(81) }, { pedido: 2 }, ['x'], 'texto']) {
      rejects({ action: 'upsert_item', item: { ...base, meta: bad } }, /meta/);
    }
  });

  it('referência aceita author, excerpt e model (opcionais) e recusa formato errado', () => {
    const req = parseInboxRequest({ action: 'upsert_item', item: { ...base, inspiration: [{
      url: 'https://www.linkedin.com/feed/update/urn:li:activity:1', platform: 'LinkedIn', creator: 'gteijeira',
      author: ' Gabriel Teijeira ', excerpt: 'Começo do post...', model: 'antes e depois',
    }] } }) as any;
    expect(req.item.inspiration[0]).toMatchObject({ author: 'Gabriel Teijeira', excerpt: 'Começo do post...', model: 'antes e depois' });
    const semExtras = parseInboxRequest({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com/a' }] } }) as any;
    expect(semExtras.item.inspiration[0]).not.toHaveProperty('author');
    rejects({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com/a', excerpt: 'x'.repeat(1001) }] } }, /excerpt/);
    rejects({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com/a', author: 3 }] } }, /author/);
  });
});

describe('productionInbox: upsert_item', () => {
  const item = {
    code: 'R03',
    content_kind: 'roteiro',
    title: 'R03 - Cursor 3',
    script: 'Gancho...\n',
    caption: 'Legenda',
    source_links: [{ url: 'https://cursor.com/blog', label: 'Blog' }],
    inspiration: [{ url: 'https://www.instagram.com/reel/abc', platform: 'Instagram', posted_at: '2026-11-30', views: 120000 }],
    publish_date: '2026-12-10',
  };

  it('aceita o item completo e manda para a RPC', async () => {
    const { deps, calls } = fakeDeps();
    const res = await call(deps, { action: 'upsert_item', item });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ ok: true, item: { id: ITEM_ID, version: 1, result: 'created' } });
    expect(calls[0].item).toEqual({ ...item, source_links: [{ url: 'https://cursor.com/blog', label: 'Blog' }] });
  });

  it('versão atual já revisada + mudança → 200 new_version', async () => {
    const { deps } = fakeDeps({ item: ownItem({ content_kind: 'roteiro', status: 'Ajustar' }), reviewed: true });
    const res = await call(deps, { action: 'upsert_item', item });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ version: 2, status: 'Aguardando Victor', result: 'new_version' });
  });

  it('versão atual sem review + mudança → 200 updated, mesma versão', async () => {
    const { deps } = fakeDeps({ item: ownItem({ content_kind: 'roteiro' }) });
    const res = await call(deps, { action: 'upsert_item', item });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ version: 1, result: 'updated' });
  });

  it('reenvio idêntico → 200 unchanged', async () => {
    const { deps } = fakeDeps({ item: ownItem({ content_kind: 'roteiro' }), noChange: true });
    const res = await call(deps, { action: 'upsert_item', item });
    expect(res.status).toBe(200);
    expect(res.body.item).toMatchObject({ version: 1, result: 'unchanged' });
  });

  it('campo ausente não vai para a RPC; null vai (apaga)', () => {
    const parsed = parseInboxRequest({ action: 'upsert_item', item: { code: 'R03', content_kind: 'roteiro', title: 't', caption: null } });
    expect(parsed).toEqual({ action: 'upsert_item', item: { code: 'R03', content_kind: 'roteiro', title: 't', caption: null } });
  });

  it('aceita o cheat sheet (one-pager de vendas) como tipo', () => {
    const parsed = parseInboxRequest({ action: 'upsert_item', item: { code: 'CS01', content_kind: 'cheat_sheet', title: 'One-on-one com o time de vendas' } });
    expect(parsed).toEqual({ action: 'upsert_item', item: { code: 'CS01', content_kind: 'cheat_sheet', title: 'One-on-one com o time de vendas' } });
  });

  it('recusa item sem os obrigatórios ou com tipos errados', () => {
    const base = { code: 'R03', content_kind: 'roteiro', title: 't' };
    rejects({ action: 'upsert_item' }, /item deve ser um objeto/);
    rejects({ action: 'upsert_item', item: { ...base, code: undefined } }, /code é obrigatório/);
    rejects({ action: 'upsert_item', item: { ...base, code: 'R 03' } }, /code aceita só/);
    rejects({ action: 'upsert_item', item: { ...base, code: 'x'.repeat(41) } }, /code passa de 40/);
    rejects({ action: 'upsert_item', item: { ...base, content_kind: 'story' } }, /content_kind deve ser/);
    rejects({ action: 'upsert_item', item: { ...base, title: '  ' } }, /title é obrigatório/);
    rejects({ action: 'upsert_item', item: { ...base, title: 't'.repeat(301) } }, /title passa de 300/);
    rejects({ action: 'upsert_item', item: { ...base, script: 42 } }, /script deve ser texto/);
    rejects({ action: 'upsert_item', item: { ...base, caption: 'c'.repeat(5001) } }, /caption passa de 5000/);
    rejects({ action: 'upsert_item', item: { ...base, publish_date: '10/12/2026' } }, /AAAA-MM-DD/);
    rejects({ action: 'upsert_item', item: { ...base, publish_date: '2026-02-30' } }, /data válida/);
    rejects({ action: 'upsert_item', item: { ...base, source_links: 'https://x.com' } }, /source_links deve ser uma lista/);
    rejects({ action: 'upsert_item', item: { ...base, source_links: Array(21).fill({ url: 'https://x.com' }) } }, /no máximo 20/);
    rejects({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com', views: -1 }] } }, /views deve ser/);
    rejects({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com', posted_at: 'ontem' }] } }, /posted_at/);
    rejects({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com', creator: 'nick saraev!' }] } }, /creator/);
    expect((parseInboxRequest({ action: 'upsert_item', item: { ...base, inspiration: [{ url: 'https://x.com', creator: '@Nick_Saraev' }] } }) as any).item.inspiration[0].creator).toBe('nick_saraev');
  });

  it('URL que não é http(s) é recusada', () => {
    const base = { code: 'R03', content_kind: 'roteiro', title: 't' };
    for (const url of ['javascript:alert(1)', 'ftp://x.com/a', 'data:text/html,oi', 'file:///etc/passwd', 'x.com', '', 'https://user:senha@x.com']) {
      expect(() => parseInboxRequest({ action: 'upsert_item', item: { ...base, source_links: [{ url }] } })).toThrow(InboxError);
      expect(() => parseInboxRequest({ action: 'upsert_item', item: { ...base, inspiration: [{ url }] } })).toThrow(InboxError);
    }
    expect(() => parseInboxRequest({ action: 'upsert_item', item: { ...base, source_links: [{ url: 'http://x.com/a' }] } })).not.toThrow();
  });

  it('erro do banco vira status HTTP com a mensagem', async () => {
    const { deps } = fakeDeps({ upsertError: { code: '42501', message: 'item R03 (roteiro) pertence a Showrunner, não a Reels Editor' } });
    const res = await call(deps, { action: 'upsert_item', item });
    expect(res).toEqual({ status: 403, body: { ok: false, error: 'item R03 (roteiro) pertence a Showrunner, não a Reels Editor' } });
    expect(dbErrorToResponse({ code: '55000', message: 'já está Published' }).status).toBe(409);
    expect(dbErrorToResponse({ code: '22023', message: 'x' }).status).toBe(400);
    expect(dbErrorToResponse({ code: 'XX000', message: 'segredo interno' })).toEqual({ status: 500, body: { ok: false, error: 'Erro interno ao gravar o item' } });
  });
});

describe('productionInbox: request_upload', () => {
  const upload = { action: 'request_upload', ...key, file_name: 'r03.mp4', mime: 'video/mp4', size: 20_000_000 };

  it('devolve link assinado no caminho items/<id>/v<versão>/<uuid>.<ext>', async () => {
    const { deps, signed } = fakeDeps({ item: ownItem({ version: 2 }) });
    const res = await call(deps, upload);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, path: `items/${ITEM_ID}/v2/${FILE_UUID}.mp4`, method: 'PUT', headers: { 'content-type': 'video/mp4' } });
    expect(signed).toEqual([`items/${ITEM_ID}/v2/${FILE_UUID}.mp4`]);
  });

  it('mime fora do bucket é recusado', () => {
    for (const mime of ['video/quicktime', 'text/html', 'application/zip', undefined]) {
      rejects({ ...upload, mime, file_name: 'a.mov' }, /mime não aceito/);
    }
  });

  it('GIF e PDF entram, cada um com a sua extensão', async () => {
    for (const [mime, fileName, ext] of [['image/gif', 'demo.GIF', 'gif'], ['application/pdf', 'material.pdf', 'pdf']]) {
      const { deps } = fakeDeps({ item: ownItem() });
      const res = await call(deps, { ...upload, mime, file_name: fileName });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ path: `items/${ITEM_ID}/v1/${FILE_UUID}.${ext}`, headers: { 'content-type': mime } });
    }
    rejects({ ...upload, mime: 'application/pdf', file_name: 'material.png' }, /terminar em \.pdf/);
  });

  it('tamanho acima de 50 MB, zero ou não inteiro é recusado', () => {
    rejects({ ...upload, size: MAX_UPLOAD_BYTES + 1 }, /maior que 50 MB/);
    rejects({ ...upload, size: 0 }, /size deve ser/);
    rejects({ ...upload, size: 1.5 }, /size deve ser/);
    rejects({ ...upload, size: '100' }, /size deve ser/);
    expect(() => parseInboxRequest({ ...upload, size: MAX_UPLOAD_BYTES })).not.toThrow();
  });

  it('extensão do arquivo tem que combinar com o mime', () => {
    rejects({ ...upload, file_name: 'r03.png' }, /terminar em \.mp4/);
    expect(() => parseInboxRequest({ ...upload, mime: 'image/jpeg', file_name: 'slide1.JPEG' })).not.toThrow();
  });

  it('item inexistente → 404; item de outro bot → 403', async () => {
    expect((await call(fakeDeps().deps, upload)).status).toBe(404);
    const res = await call(fakeDeps({ item: ownItem({ origin_bot: 'Showrunner' }) }).deps, upload);
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/pertence a Showrunner/);
    expect((await call(fakeDeps({ item: ownItem({ origin_bot: null }) }).deps, upload)).body.error).toMatch(/um humano/);
  });
});

describe('productionInbox: attach_file', () => {
  const path = `items/${ITEM_ID}/v1/${FILE_UUID}.mp4`;
  const attach = { action: 'attach_file', ...key, path, order: 0, kind: 'video', width: 1080, height: 1920, duration_s: 45.2 };

  it('confere o arquivo no bucket e acrescenta em attachments', async () => {
    const { deps, calls } = fakeDeps({ item: ownItem(), objects: { [path]: { size: 12_345_678, mime: 'video/mp4' } } });
    const res = await call(deps, attach);
    expect(res.status).toBe(200);
    // Ainda sem review do Victor: o anexo entra na versão 1.
    expect(res.body.item).toMatchObject({ version: 1, result: 'updated' });
    expect(calls[0]).toEqual({
      bot: 'Reels Editor',
      item: {
        ...key,
        append_attachments: [{ kind: 'video', provider: 'storage', path, mime: 'video/mp4', size: 12_345_678, order: 0, width: 1080, height: 1920, duration_s: 45.2 }],
      },
    });
  });

  it('carrossel: vários arquivos numa chamada, replace troca a lista inteira', async () => {
    const paths = Array.from({ length: 7 }, (_, i) => `items/${ITEM_ID}/v1/0f8fad5b-d9cb-469f-a165-7086772895${String(i).padStart(2, '0')}.jpg`);
    const objects = Object.fromEntries(paths.map((p) => [p, { size: 300_000, mime: 'image/jpeg' }]));
    const { deps, calls } = fakeDeps({ item: ownItem({ content_kind: 'carrossel' }), objects });
    const res = await call(deps, {
      action: 'attach_file', code: 'R03', content_kind: 'carrossel', replace: true,
      files: paths.map((p, order) => ({ path: p, order, kind: 'image', width: 1080, height: 1350 })),
    });
    expect(res.status).toBe(200);
    const sent = calls[0].item.attachments as Array<{ path: string; order: number }>;
    expect(sent.map((a) => a.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(calls[0].item).not.toHaveProperty('append_attachments');
  });

  describe('opções de capa (role cover_option)', () => {
    const p = (n: number) => `items/${ITEM_ID}/v1/0f8fad5b-d9cb-469f-a165-7086772895${String(n).padStart(2, '0')}.png`;
    const objects = Object.fromEntries([1, 2, 3, 11, 12].map((n) => [p(n), { size: 200_000, mime: 'image/png' }]));
    const card = (n: number) => ({ kind: 'image', provider: 'storage', path: p(n), mime: 'image/png', size: 200_000, order: n, width: null, height: null });
    const cover = (n: number) => ({ ...card(n), role: 'cover_option' });
    const carrossel = (attachments: unknown[]) => ownItem({ content_kind: 'carrossel', attachments });

    it('guarda role cover_option no anexo', async () => {
      const { deps, calls } = fakeDeps({ item: carrossel([]), objects });
      const res = await call(deps, {
        action: 'attach_file', code: 'R03', content_kind: 'carrossel',
        files: [1, 2, 3].map((n) => ({ path: p(n), order: n, kind: 'image', role: 'cover_option' })),
      });
      expect(res.status).toBe(200);
      expect(calls[0].item.append_attachments).toEqual([cover(1), cover(2), cover(3)]);
    });

    it('replace das capas mantém os cards; replace dos cards mantém as capas', async () => {
      const atual = [card(11), card(12), cover(1), cover(2)];
      const capas = fakeDeps({ item: carrossel(atual), objects });
      await call(capas.deps, { action: 'attach_file', code: 'R03', content_kind: 'carrossel', replace: true,
        files: [{ path: p(3), order: 1, kind: 'image', role: 'cover_option' }] });
      expect(capas.calls[0].item.attachments).toEqual([card(11), card(12), { ...cover(3), order: 1 }]);

      const cards = fakeDeps({ item: carrossel(atual), objects });
      await call(cards.deps, { action: 'attach_file', code: 'R03', content_kind: 'carrossel', replace: true,
        files: [{ path: p(3), order: 3, kind: 'image' }] });
      expect(cards.calls[0].item.attachments).toEqual([cover(1), cover(2), card(3)]);
    });

    it('replace com cards e capas misturados é recusado', async () => {
      const { deps, calls } = fakeDeps({ item: carrossel([]), objects });
      const res = await call(deps, { action: 'attach_file', code: 'R03', content_kind: 'carrossel', replace: true,
        files: [{ path: p(1), order: 1, kind: 'image' }, { path: p(2), order: 1, kind: 'image', role: 'cover_option' }] });
      expect(res.status).toBe(400);
      expect(calls).toHaveLength(0);
    });

    it('role desconhecido ou capa em vídeo é recusado', () => {
      rejects({ ...attach, role: 'capa' }, /role deve ser/);
      rejects({ ...attach, role: 'cover_option' }, /opção de capa precisa ser imagem/);
    });
  });

  it('path de outro item é recusado (403), mesmo que o arquivo exista', async () => {
    const outro = `items/${OTHER_ID}/v1/${FILE_UUID}.mp4`;
    const { deps, calls } = fakeDeps({ item: ownItem(), objects: { [outro]: { size: 1, mime: 'video/mp4' } } });
    const res = await call(deps, { ...attach, path: outro });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/não é deste item/);
    expect(calls).toHaveLength(0);
  });

  it('path fora do formato (../, outra pasta, outra extensão) é recusado', () => {
    for (const bad of [
      `items/${ITEM_ID}/v1/../${OTHER_ID}/v1/${FILE_UUID}.mp4`,
      `items/${ITEM_ID}/${FILE_UUID}.mp4`,
      `outros/${ITEM_ID}/v1/${FILE_UUID}.mp4`,
      `items/${ITEM_ID}/v1/${FILE_UUID}.mov`,
      `items/${ITEM_ID}/v0/${FILE_UUID}.mp4`,
      `/items/${ITEM_ID}/v1/${FILE_UUID}.mp4`,
    ]) {
      expect(pathBelongsToItem(bad, ITEM_ID)).toBe(false);
    }
    expect(pathBelongsToItem(uploadPath(ITEM_ID, 3, FILE_UUID, 'image/webp'), ITEM_ID)).toBe(true);
    expect(pathBelongsToItem(uploadPath(ITEM_ID, 1, FILE_UUID, 'image/gif'), ITEM_ID)).toBe(true);
    expect(pathBelongsToItem(uploadPath(ITEM_ID, 1, FILE_UUID, 'application/pdf'), ITEM_ID)).toBe(true);
  });

  it('PDF entra como documento (kind document) e GIF como imagem', async () => {
    const pdf = `items/${ITEM_ID}/v1/${FILE_UUID}.pdf`;
    const { deps, calls } = fakeDeps({ item: ownItem(), objects: { [pdf]: { size: 2_000_000, mime: 'application/pdf' } } });
    const res = await call(deps, { action: 'attach_file', ...key, path: pdf, order: 0, kind: 'document' });
    expect(res.status).toBe(200);
    expect(calls[0].item.append_attachments).toEqual([{ kind: 'document', provider: 'storage', path: pdf, mime: 'application/pdf', size: 2_000_000, order: 0, width: null, height: null }]);
    expect((await call(deps, { action: 'attach_file', ...key, path: pdf, order: 0, kind: 'image' })).status).toBe(400);

    const gif = `items/${ITEM_ID}/v1/${FILE_UUID}.gif`;
    const gifDeps = fakeDeps({ item: ownItem(), objects: { [gif]: { size: 900_000, mime: 'image/gif' } } });
    expect((await call(gifDeps.deps, { action: 'attach_file', ...key, path: gif, order: 0, kind: 'image' })).status).toBe(200);
    expect((await call(gifDeps.deps, { action: 'attach_file', ...key, path: gif, order: 0, kind: 'document' })).status).toBe(400);
  });

  it('opção de capa não pode ser PDF', () => {
    rejects({ action: 'attach_file', ...key, path: `items/${ITEM_ID}/v1/${FILE_UUID}.pdf`, order: 0, kind: 'document', role: 'cover_option' }, /opção de capa precisa ser imagem/);
  });

  it('arquivo que não foi enviado → 404', async () => {
    const res = await call(fakeDeps({ item: ownItem() }).deps, attach);
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/PUT na upload_url/);
  });

  it('kind que não combina com o arquivo, ou mime gravado diferente, é recusado', async () => {
    const objects = { [path]: { size: 10, mime: 'video/mp4' } };
    expect((await call(fakeDeps({ item: ownItem(), objects }).deps, { ...attach, kind: 'image' })).status).toBe(400);
    const outroMime = fakeDeps({ item: ownItem(), objects: { [path]: { size: 10, mime: 'image/png' } } });
    expect((await call(outroMime.deps, attach)).body.error).toMatch(/enviado como image\/png/);
  });

  it('valida os campos', () => {
    rejects({ ...attach, kind: 'audio' }, /kind deve ser/);
    rejects({ ...attach, order: -1 }, /order deve ser/);
    rejects({ ...attach, order: undefined }, /order é obrigatório/);
    rejects({ ...attach, width: 0 }, /width deve ser/);
    rejects({ ...attach, duration_s: -3 }, /duration_s/);
    rejects({ ...attach, path: undefined }, /path é obrigatório/);
    rejects({ ...attach, files: [] }, /pelo menos 1/);
    rejects({ ...attach, files: Array(11).fill({ path, order: 0, kind: 'video' }) }, /no máximo 10/);
    rejects({ ...attach, files: [{ path, order: 0, kind: 'video' }, { path, order: 1, kind: 'video' }] }, /duas vezes/);
    rejects({ ...attach, replace: 'sim' }, /replace deve ser/);
  });
});

describe('productionInbox: detach_file', () => {
  const p = (n: number) => `items/${ITEM_ID}/v1/0f8fad5b-d9cb-469f-a165-7086772895${String(n).padStart(2, '0')}.png`;
  const gif = `items/${ITEM_ID}/v1/${FILE_UUID}.gif`;
  const style = (n: number) => ({ kind: 'image', provider: 'storage', path: p(n), order: n, role: 'cover_option' });
  const gifCard = { kind: 'image', provider: 'storage', path: gif, order: 0 };
  const post = () => ownItem({ content_kind: 'post_linkedin', attachments: [style(1), gifCard, style(2)] });
  const k = { code: 'R03', content_kind: 'post_linkedin' };

  it('tira o card pelo path e mantém as opções de estilo', async () => {
    const { deps, calls } = fakeDeps({ item: post() });
    const res = await call(deps, { action: 'detach_file', ...k, path: gif });
    expect(res.status).toBe(200);
    expect(calls[0].item).toEqual({ ...k, attachments: [style(1), style(2)] });
  });

  it('aceita vários em paths e pode deixar a lista vazia', async () => {
    const { deps, calls } = fakeDeps({ item: post() });
    const res = await call(deps, { action: 'detach_file', ...k, paths: [gif, p(1), p(2)] });
    expect(res.status).toBe(200);
    expect(calls[0].item.attachments).toEqual([]);
  });

  it('path que não está no item dá 404 e não mexe em nada', async () => {
    const { deps, calls } = fakeDeps({ item: post() });
    const res = await call(deps, { action: 'detach_file', ...k, paths: [gif, p(9)] });
    expect(res.status).toBe(404);
    expect(calls).toHaveLength(0);
  });

  it('sem path, lista vazia ou path repetido é recusado', () => {
    rejects({ action: 'detach_file', ...k }, /Mande path/);
    rejects({ action: 'detach_file', ...k, paths: [] }, /Mande path/);
    rejects({ action: 'detach_file', ...k, paths: [gif, gif] }, /duas vezes/);
  });
});

describe('productionInbox: add_link', () => {
  const link = { action: 'add_link', code: 'V01', content_kind: 'video_longo', order: 0 };

  it('aceita YouTube e Drive', () => {
    expect(videoLinkProvider('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('youtube');
    expect(videoLinkProvider('https://youtube.com/watch?v=dQw4w9WgXcQ&t=10s')).toBe('youtube');
    expect(videoLinkProvider('https://youtu.be/dQw4w9WgXcQ')).toBe('youtube');
    expect(videoLinkProvider('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('youtube');
    expect(videoLinkProvider('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('youtube');
    expect(videoLinkProvider('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ/view?usp=sharing')).toBe('drive');
    expect(videoLinkProvider('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQ')).toBe('drive');
  });

  it('recusa outros links', () => {
    for (const url of [
      'https://vimeo.com/123456',
      'https://www.youtube.com/channel/UCabc',
      'https://www.youtube.com/watch',
      'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ',
      'https://evil.com/youtu.be/dQw4w9WgXcQ',
      'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQ',
      'https://docs.google.com/file/d/1AbCdEfGhIjKlMnOpQ',
      'https://www.instagram.com/reel/abc',
    ]) {
      expect(() => videoLinkProvider(url)).toThrow(/Link não aceito/);
    }
    rejects({ ...link, url: 'javascript:alert(1)' }, /http/);
  });

  it('acrescenta o link com capa e provider', async () => {
    const { deps, calls } = fakeDeps({ item: ownItem({ code: 'V01', content_kind: 'video_longo' }) });
    const res = await call(deps, { ...link, url: 'https://youtu.be/dQw4w9WgXcQ', cover_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg' });
    expect(res.status).toBe(200);
    expect(calls[0].item).toEqual({
      code: 'V01', content_kind: 'video_longo',
      append_attachments: [{ kind: 'link', provider: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ', cover_url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg', order: 0 }],
    });
  });

  it('capa precisa ser http(s); order é obrigatório', () => {
    rejects({ ...link, url: 'https://youtu.be/dQw4w9WgXcQ', cover_url: 'ftp://x/capa.jpg' }, /cover_url precisa começar/);
    rejects({ ...link, url: 'https://youtu.be/dQw4w9WgXcQ', order: undefined }, /order é obrigatório/);
  });
});

// T09 (14/12/2026): o Victor reescreveu a copy e pediu só o GIF; o bot mandou a
// versão nova com a copy antiga dele. A copy do Victor não pode voltar atrás.
describe('productionInbox: a copy que o Victor escreveu não volta para uma antiga', () => {
  const COPY_BOT = 'Seu vendedor liga para quem lembra.';
  const COPY_VICTOR = 'Vendedor que liga pra qualquer um vai continuar convertendo pouco.';
  const t09 = { code: 'T09', content_kind: 'post_linkedin', title: 'T09' };
  const editedByVictor = () => ({
    ...ownItem({ code: 'T09', content_kind: 'post_linkedin', origin_bot: 'Reels Editor', version: 3, status: 'Ajustar' }),
    edited_by: 'Victor', caption: COPY_VICTOR, script: null,
  });
  const withPast = (deps: InboxDeps, past: Array<{ script?: string | null; caption?: string | null }>) => {
    deps.pastTexts = vi.fn(async () => past);
    return deps;
  };

  it('bot mandou a copy de uma versão antiga: fica a do Victor, e a resposta avisa', async () => {
    const { deps, calls } = fakeDeps({ item: editedByVictor(), reviewed: true });
    withPast(deps, [{ caption: COPY_BOT }]);
    const res = await call(deps, { action: 'upsert_item', item: { ...t09, caption: COPY_BOT } });
    expect(res.status).toBe(200);
    expect(calls[0].item).toMatchObject({ caption: COPY_VICTOR });
    expect(res.body).toMatchObject({ ok: true, kept_victor_text: ['caption'] });
    expect(String(res.body.warning)).toMatch(/copy que o Victor escreveu/);
  });

  it('copy nova de verdade (o Victor pediu para mudar) passa', async () => {
    const { deps, calls } = fakeDeps({ item: editedByVictor(), reviewed: true });
    withPast(deps, [{ caption: COPY_BOT }]);
    const res = await call(deps, { action: 'upsert_item', item: { ...t09, caption: 'Copy reescrita com o ajuste' } });
    expect(calls[0].item).toMatchObject({ caption: 'Copy reescrita com o ajuste' });
    expect(res.body).not.toHaveProperty('kept_victor_text');
  });

  it('versão atual escrita pelo bot (sem edição do Victor): não mexe', async () => {
    const { deps, calls } = fakeDeps({ item: { ...editedByVictor(), edited_by: null }, reviewed: true });
    const past = vi.fn(async () => [{ caption: COPY_BOT }]);
    deps.pastTexts = past;
    await call(deps, { action: 'upsert_item', item: { ...t09, caption: COPY_BOT } });
    expect(calls[0].item).toMatchObject({ caption: COPY_BOT });
    expect(past).not.toHaveBeenCalled();
  });

  it('sem caption no envio (só o GIF): não consulta nada', async () => {
    const { deps, calls } = fakeDeps({ item: editedByVictor(), reviewed: true });
    const past = vi.fn(async () => []);
    deps.pastTexts = past;
    await call(deps, { action: 'upsert_item', item: { ...t09 } });
    expect(calls[0].item).not.toHaveProperty('caption');
    expect(past).not.toHaveBeenCalled();
  });

  it('vale também para o roteiro (script)', async () => {
    const item = { ...editedByVictor(), content_kind: 'roteiro', code: 'R20', script: 'Roteiro do Victor', caption: null };
    const { deps, calls } = fakeDeps({ item, reviewed: true });
    withPast(deps, [{ script: 'Roteiro antigo do bot' }]);
    const res = await call(deps, { action: 'upsert_item', item: { code: 'R20', content_kind: 'roteiro', title: 'R20', script: 'Roteiro antigo do bot' } });
    expect(calls[0].item).toMatchObject({ script: 'Roteiro do Victor' });
    expect(res.body).toMatchObject({ kept_victor_text: ['script'] });
  });
});
