// Prova da migração do Radar Conteúdo YouTube no PGlite.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, describe, expect, it } from 'vitest';

const read = (rel) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8').replace(/\r\n/g, '\n');
const MIGRACAO = read('../migrations/20261208220000_radar_youtube.sql');

const PAPEIS = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  grant usage on schema public to anon, authenticated, service_role;
  -- Igual ao Supabase: tabela nova em public nasce com tudo liberado para anon/authenticated.
  alter default privileges in schema public grant all on tables to anon, authenticated;
`;

const IDEIA = {
  video_key: 'dQw4w9WgXcQ',
  video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  title: 'Como fechei 10 contratos com um agente de IA',
  channel_name: 'Canal X',
  views: 120000,
  channel_avg_views: 30000,
  outlier_factor: 4,
  proposed_angle: 'Victor mostra o agente que qualifica leads B2B',
};

describe('migração — Radar Conteúdo YouTube', { timeout: 30_000 }, () => {
  let db;
  const montar = async () => {
    db = new PGlite();
    await db.exec(PAPEIS);
    await db.exec(MIGRACAO);
  };
  afterEach(async () => { await db?.close(); db = undefined; });

  const upsert = async (ideia, bot = 'Radar de Conteúdo') => (await db.query(
    'select public.inbox_upsert_youtube_idea($1, $2::jsonb) r', [bot, JSON.stringify(ideia)],
  )).rows[0].r;
  const linhas = async () => (await db.query('select * from public.youtube_video_ideas')).rows;

  it('cria a ideia e o mesmo vídeo não duplica: só renova números e preenche vazios', async () => {
    await montar();
    expect((await upsert(IDEIA)).result).toBe('created');
    await db.query("update public.youtube_video_ideas set vote = 'gostei', vote_comment = 'bom gancho', voted_by = 'Victor'");
    const again = await upsert({ ...IDEIA, title: 'Outro título', views: 150000, why_it_worked: 'Gancho forte', proposed_angle: 'outro' });
    expect(again).toMatchObject({ result: 'updated', filled: ['why_it_worked'] });
    const rows = await linhas();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      title: IDEIA.title, views: 150000, why_it_worked: 'Gancho forte', proposed_angle: IDEIA.proposed_angle,
      vote: 'gostei', vote_comment: 'bom gancho', status: 'ativa', origin_bot: 'Radar de Conteúdo',
    });
  });

  it('carimba voted_at quando o voto ou o comentário mudam', async () => {
    await montar();
    await upsert(IDEIA);
    expect((await linhas())[0].voted_at).toBeNull();
    await db.query("update public.youtube_video_ideas set vote = 'nao_gostei'");
    expect((await linhas())[0].voted_at).toBeInstanceOf(Date);
    await db.query("update public.youtube_video_ideas set vote = null");
    expect((await linhas())[0].voted_at).toBeNull();
  });

  it('recusa vídeo sem id válido, voto fora da lista e status desconhecido', async () => {
    await montar();
    await expect(upsert({ ...IDEIA, video_key: 'curto' })).rejects.toThrow(/video_key/);
    await expect(upsert({ ...IDEIA, title: ' ' })).rejects.toThrow(/title/);
    await upsert(IDEIA);
    await expect(db.query("update public.youtube_video_ideas set vote = 'talvez'")).rejects.toThrow();
    await expect(db.query("update public.youtube_video_ideas set status = 'apagada'")).rejects.toThrow();
  });

  it('o app (anon) lê, vota, comenta e arquiva; não cria, não apaga e não muda o vídeo', async () => {
    await montar();
    await upsert(IDEIA);
    await db.exec('set role anon');
    expect(await linhas()).toHaveLength(1);
    await db.query("update public.youtube_video_ideas set vote = 'gostei', vote_comment = 'ok', voted_by = 'Victor', status = 'arquivada'");
    await expect(db.query("update public.youtube_video_ideas set title = 'x'")).rejects.toThrow();
    await expect(db.query("insert into public.youtube_video_ideas (video_key, video_url, title, origin_bot) values ('aaaaaaaaaaa', 'u', 't', 'b')")).rejects.toThrow();
    await expect(db.query('delete from public.youtube_video_ideas')).rejects.toThrow();
    await expect(db.query('truncate public.youtube_video_ideas')).rejects.toThrow();
    await expect(upsert(IDEIA)).rejects.toThrow();
    await db.exec('reset role');
    expect((await linhas())[0]).toMatchObject({ vote: 'gostei', status: 'arquivada' });
  });

  it('rodar a migração de novo não quebra nem apaga', async () => {
    await montar();
    await upsert(IDEIA);
    await db.exec(MIGRACAO);
    expect(await linhas()).toHaveLength(1);
  });
});
