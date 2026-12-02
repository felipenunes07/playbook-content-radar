// Prova da migração da Sala de Produção (Fase 1) num Postgres de verdade (PGlite,
// Postgres compilado para WASM). Monta a tabela content_production_items como está
// hoje no banco (lida em 02/12/2026), põe 13 linhas com os status que existem e
// aplica o arquivo da migração sem mudar nada nele.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const MIGRATION = readFileSync(
  fileURLToPath(new URL('../migrations/20261202120000_sala_producao_fase1.sql', import.meta.url)),
  'utf8',
);

// Estado atual do banco: as três migrações antigas de content_production_items,
// sem o bucket de storage (não existe fora do Supabase).
const SCHEMA_ATUAL = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;

  create table public.content_production_items (
    id uuid primary key default gen_random_uuid(),
    owner_name text not null default 'Victor Baggio',
    title text not null,
    platform text not null default 'LinkedIn',
    template_key text not null,
    template_name text not null,
    status text not null default 'Not started',
    publish_date date,
    campaign text,
    content_url text,
    assigned_to_felipe boolean not null default false,
    sections jsonb not null default '[]'::jsonb,
    source text not null default 'system',
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    notion_source_id uuid,
    description text not null default '',
    attachments jsonb not null default '[]'::jsonb,
    content_type text not null default 'Post',
    priority text not null default 'Media',
    deadline date,
    folder text not null default 'Conteudos',
    assignee text not null default 'Felipe',
    parent_id uuid references public.content_production_items(id) on delete set null
  );
  alter table public.content_production_items enable row level security;
  create unique index content_production_items_notion_source_idx
    on public.content_production_items (notion_source_id);

  create function public.set_content_production_items_updated_at()
  returns trigger language plpgsql as $$
  begin new.updated_at = now(); return new; end; $$;
  create trigger content_production_items_updated_at
  before update on public.content_production_items
  for each row execute function public.set_content_production_items_updated_at();

  -- O Supabase dá tudo a anon/authenticated por padrão nas tabelas novas.
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  grant all on public.content_production_items to anon, authenticated, service_role;
`;

// As 13 linhas como estão no banco remoto (lido em 02/12/2026, tudo em NFC;
// 'Em edição' = hex 456d20656469c3a7c3a36f).
const STATUS_ATUAIS = [
  ...Array(6).fill('Not started'),
  ...Array(2).fill('In progress'),
  ...Array(2).fill('Em edição'),
  ...Array(2).fill('Published'),
  'Cancelled',
];

const COLUNAS_ANTIGAS = `id, owner_name, title, platform, template_key, template_name, status,
  publish_date, campaign, content_url, assigned_to_felipe, sections, source, created_at,
  updated_at, notion_source_id, description, attachments, content_type, priority,
  deadline, folder, assignee, parent_id`;

async function seed(db) {
  for (const [i, status] of STATUS_ATUAIS.entries()) {
    await db.query(
      `insert into public.content_production_items
         (title, template_key, template_name, status, notion_source_id, sections, publish_date)
       values ($1, 'post', 'Post', $2, gen_random_uuid(), $3::jsonb, $4)`,
      [`Item ${i + 1}`, status, JSON.stringify([{ title: 'Gancho', body: `texto ${i}` }]), i % 2 ? '2026-12-10' : null],
    );
  }
  // Um filho, para provar que parent_id continua igual.
  await db.exec(`
    update public.content_production_items
       set parent_id = (select id from public.content_production_items where title = 'Item 1')
     where title = 'Item 2';
  `);
}

const linhasAntigas = async (db) =>
  (await db.query(`select ${COLUNAS_ANTIGAS} from public.content_production_items order by title`)).rows;

async function novoItem(db, extra = {}) {
  const { rows } = await db.query(
    `insert into public.content_production_items
       (title, template_key, template_name, status, code, content_kind, origin_bot)
     values ($1, 'reels', 'Reels', $2, $3, $4, $5) returning id`,
    [
      extra.title ?? 'Reel do bot',
      extra.status ?? 'Aguardando Victor',
      'code' in extra ? extra.code : 'R03',
      'content_kind' in extra ? extra.content_kind : 'reels_editado',
      extra.origin_bot ?? 'Reels Editor',
    ],
  );
  return rows[0].id;
}

const review = (db, itemId, decision, comment) =>
  db.query(
    `insert into public.content_reviews (item_id, version, decision, comment, reviewer)
     values ($1, 1, $2, $3, 'Victor') returning id`,
    [itemId, decision, comment],
  );

// Cada teste sobe um Postgres WASM novo (1–2 s); o padrão de 5 s do Vitest é curto.
describe('migração Sala de Produção — Fase 1', { timeout: 30_000 }, () => {
  let db;
  let antes;

  beforeEach(async () => {
    db = new PGlite();
    await db.exec(SCHEMA_ATUAL);
    await seed(db);
    antes = await linhasAntigas(db);
    await db.exec(MIGRATION);
  }, 30_000);

  afterEach(async () => {
    await db.close();
  });

  it('o seed usa os mesmos bytes do banco remoto', async () => {
    const { rows } = await db.query(
      `select distinct encode(convert_to(status, 'UTF8'), 'hex') as hex
         from public.content_production_items where status like 'Em edi%'`,
    );
    expect(rows).toEqual([{ hex: '456d20656469c3a7c3a36f' }]);
  });

  it('as 13 linhas antigas continuam iguais, com os defaults novos', async () => {
    const depois = await linhasAntigas(db);
    expect(depois).toHaveLength(13);
    expect(depois).toEqual(antes);

    const { rows } = await db.query(`
      select code, content_kind, origin_bot, script, caption, source_links,
             inspiration, version, published_url, scheduled_at
        from public.content_production_items`);
    for (const row of rows) {
      expect(row).toEqual({
        code: null, content_kind: null, origin_bot: null, script: null, caption: null,
        source_links: [], inspiration: [], version: 1, published_url: null, scheduled_at: null,
      });
    }
  });

  it('roda de novo sem erro e sem mudar nada (idempotente)', async () => {
    await db.exec(MIGRATION);
    expect(await linhasAntigas(db)).toEqual(antes);
  });

  it('aceita todos os status da lista e recusa status inválido', async () => {
    // Ready to publish e Programado: o front usa, mas ainda não há linha com eles.
    for (const status of ['Ready to publish', 'Programado', 'Aguardando Victor', 'Aprovado', 'Ajustar', 'Reprovado', 'Agendado']) {
      await novoItem(db, { status, code: `X-${status}` });
    }
    await expect(novoItem(db, { status: 'Done', code: 'X1' })).rejects.toThrow(/status_check/);
    await expect(
      db.query(`update public.content_production_items set status = 'em edição' where title = 'Item 1'`),
    ).rejects.toThrow(/status_check/);
  });

  it('falha inteira se o banco tiver um status fora da lista', async () => {
    const outro = new PGlite();
    try {
      await outro.exec(SCHEMA_ATUAL);
      await seed(outro);
      await outro.exec(`update public.content_production_items set status = 'Done' where title = 'Item 1'`);
      await expect(outro.exec(MIGRATION)).rejects.toThrow(/status_check/);
      // exec roda tudo numa transação: nada da migração ficou para trás.
      const { rows } = await outro.query(
        `select 1 from information_schema.columns where table_name = 'content_production_items' and column_name = 'code'`,
      );
      expect(rows).toHaveLength(0);
    } finally {
      await outro.close();
    }
  });

  it('recusa content_kind fora da lista', async () => {
    await expect(novoItem(db, { content_kind: 'story' })).rejects.toThrow(/content_kind_check/);
  });

  it('recusa code repetido no mesmo content_kind, mas aceita em kind diferente', async () => {
    await novoItem(db, { code: 'R03', content_kind: 'roteiro' });
    await novoItem(db, { code: 'R03', content_kind: 'reels_editado' });
    await expect(novoItem(db, { code: 'R03', content_kind: 'roteiro' })).rejects.toThrow(/code_kind_key/);
  });

  it('recusa code sem content_kind; content_kind sem code passa', async () => {
    await expect(novoItem(db, { code: 'R05', content_kind: null })).rejects.toThrow(/code_needs_kind_check/);
    await novoItem(db, { code: null, content_kind: 'carrossel' });
    await novoItem(db, { code: null, content_kind: 'carrossel' });
  });

  it('aprovação sem comentário passa; ajuste ou reprovação sem comentário é recusado', async () => {
    const item = await novoItem(db);
    await review(db, item, 'approve', null);
    await review(db, item, 'adjust', 'Corta os 3 primeiros segundos');
    for (const decision of ['adjust', 'reject']) {
      for (const comment of [null, '', '   ']) {
        await expect(review(db, item, decision, comment)).rejects.toThrow(/comment_required/);
      }
    }
    await expect(review(db, item, 'maybe', 'x')).rejects.toThrow(/decision_check/);
  });

  it('bloqueia UPDATE, DELETE e TRUNCATE em content_reviews', async () => {
    const item = await novoItem(db);
    await review(db, item, 'reject', 'Fora do tema');
    await expect(db.query(`update public.content_reviews set comment = 'outro'`)).rejects.toThrow(/só de inserção/);
    await expect(db.query(`delete from public.content_reviews`)).rejects.toThrow(/só de inserção/);
    await expect(db.query(`truncate public.content_reviews`)).rejects.toThrow(/só de inserção/);
    const { rows } = await db.query(`select comment from public.content_reviews`);
    expect(rows).toEqual([{ comment: 'Fora do tema' }]);
  });

  it('bloqueia UPDATE e DELETE em content_item_versions', async () => {
    const item = await novoItem(db);
    await db.query(
      `insert into public.content_item_versions (item_id, version, snapshot, created_by)
       values ($1, 1, '{"script":"v1"}', 'Reels Editor')`,
      [item],
    );
    await expect(
      db.query(`insert into public.content_item_versions (item_id, version, snapshot) values ($1, 1, '{}')`, [item]),
    ).rejects.toThrow(/item_id_version_key/);
    await expect(db.query(`update public.content_item_versions set snapshot = '{}'`)).rejects.toThrow(/só de inserção/);
    await expect(db.query(`delete from public.content_item_versions`)).rejects.toThrow(/só de inserção/);
  });

  it('apagar o item apaga as reviews e as versões em cascata', async () => {
    const item = await novoItem(db);
    const outro = await novoItem(db, { code: 'R04' });
    await review(db, item, 'approve', null);
    await review(db, item, 'adjust', 'Legenda maior');
    await review(db, outro, 'approve', null);
    await db.query(
      `insert into public.content_item_versions (item_id, version, snapshot) values ($1, 1, '{}')`,
      [item],
    );

    await db.query(`delete from public.content_production_items where id = $1`, [item]);

    const reviews = await db.query(`select item_id from public.content_reviews`);
    expect(reviews.rows).toEqual([{ item_id: outro }]);
    const versoes = await db.query(`select 1 from public.content_item_versions`);
    expect(versoes.rows).toHaveLength(0);
  });

  it('a view traz uma linha por review com o estado atual do item', async () => {
    const item = await novoItem(db, { title: 'R03 - Cursor 3' });
    await review(db, item, 'adjust', 'Troca a música');
    await db.query(`update public.content_production_items set status = 'Ajustar' where id = $1`, [item]);

    const { rows } = await db.query(`select * from public.v_content_review_feed`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      decision: 'adjust',
      comment: 'Troca a música',
      reviewer: 'Victor',
      version: 1,
      item_id: item,
      code: 'R03',
      content_kind: 'reels_editado',
      origin_bot: 'Reels Editor',
      title: 'R03 - Cursor 3',
      status: 'Ajustar',
    });
    expect(Object.keys(rows[0])).toEqual([
      'review_id', 'created_at', 'decision', 'comment', 'reviewer', 'version',
      'item_id', 'code', 'content_kind', 'origin_bot', 'title', 'status',
    ]);
  });

  it('anon e authenticated não leem nem escrevem nas tabelas novas nem na view', async () => {
    const item = await novoItem(db);
    for (const role of ['anon', 'authenticated']) {
      await db.exec(`set role ${role}`);
      try {
        await expect(db.query(`select * from public.v_content_review_feed`)).rejects.toThrow(/permission denied/);
        await expect(db.query(`select * from public.content_reviews`)).rejects.toThrow(/permission denied/);
        await expect(review(db, item, 'approve', null)).rejects.toThrow(/permission denied/);
        await expect(
          db.query(`insert into public.content_item_versions (item_id, version, snapshot) values ($1, 2, '{}')`, [item]),
        ).rejects.toThrow(/permission denied/);
      } finally {
        await db.exec('reset role');
      }
    }
  });

  it('service_role (Edge Function) insere review e lê a view', async () => {
    const item = await novoItem(db);
    await db.exec('set role service_role');
    try {
      await review(db, item, 'approve', null);
      const { rows } = await db.query(`select decision from public.v_content_review_feed`);
      expect(rows).toEqual([{ decision: 'approve' }]);
    } finally {
      await db.exec('reset role');
    }
  });
});
