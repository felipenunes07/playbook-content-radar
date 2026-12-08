// Reprocessa as ideias que os bots mandaram antes de 08/12: troca a miniatura
// (160 a 480 px) pela imagem inteira do post e o resumo de uma linha pelo texto
// inteiro, com a mesma regra da entrada de ideia (applyPublicPost).
//
//   deno run -A scripts/reprocessar-ideias-dos-bots.ts            # só mostra
//   deno run -A scripts/reprocessar-ideias-dos-bots.ts --gravar   # grava em produção
//
// Lê e grava pela CLI do Supabase já logada (supabase db query --linked).
// Sem --gravar, só escreve o SQL na pasta temporária para conferir.

import { applyPublicPost, parsePublicPost, type PublicPost } from '../supabase/functions/_shared/ideaInbox.ts';

const PROJECT_REF = 'xcihctupmfawtawbzwvm';
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';
const PAUSE_MS = 1500;
const SQL_FILE = `${Deno.env.get('TEMP') ?? Deno.env.get('TMPDIR') ?? '/tmp'}/reprocessar-ideias.sql`;

type Idea = { id: string; source_author: string | null; linkedin_url: string; summary: string | null; image_url: string | null; author_avatar: string | null };

const SELECT = `
  select id, source_author, linkedin_url, summary, image_url, author_avatar
  from public.ideas
  where coalesce(manual_status, '') not in ('arquivada', 'publicada')
    and linkedin_url ilike '%linkedin.com/%'
    and (image_url ilike '%/content-production/ideas/%'
         or length(coalesce(summary, '')) < 400
         or coalesce(author_avatar, '') = '')
  order by created_at desc`;

async function query(args: string[]): Promise<unknown[]> {
  const out = await new Deno.Command('supabase', {
    args: ['db', 'query', '--linked', '--project-ref', PROJECT_REF, '--output-format', 'json', ...args],
    stdout: 'piped',
    stderr: 'piped',
  }).output();
  const text = new TextDecoder().decode(out.stdout);
  if (!out.success) throw new Error(`supabase db query falhou: ${new TextDecoder().decode(out.stderr)}\n${text}`);
  const json = JSON.parse(text.slice(text.indexOf('{')));
  if (json._tag === 'Error') throw new Error(JSON.stringify(json.error));
  return json.rows ?? [];
}

async function lookup(url: string): Promise<PublicPost | null> {
  const page = await fetch(url, { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'pt-BR' }, signal: AbortSignal.timeout(10_000) });
  if (!page.ok) return null;
  return parsePublicPost(await page.text());
}

function literal(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  return `'${String(value).replaceAll("'", "''")}'`;
}

function imageKind(url: string | null | undefined): string {
  if (!url) return 'sem imagem';
  if (url.endsWith('#video')) return 'capa do vídeo';
  if (url.endsWith('#documento')) return 'carrossel';
  if (url.includes('/content-production/ideas/')) return 'miniatura do bot';
  return 'imagem do post';
}

const write = Deno.args.includes('--gravar');
const ideas = await query([SELECT]) as Idea[];
console.log(`${ideas.length} ideias para conferir\n`);

const updates: string[] = [];
const tally = { texto: 0, imagem: 0, foto: 0, semPagina: 0, igual: 0 };

for (const [i, idea] of ideas.entries()) {
  let found: PublicPost | null = null;
  try {
    found = await lookup(idea.linkedin_url);
  } catch {
    found = null;
  }
  const label = `${String(i + 1).padStart(3)}. ${(idea.source_author || 'sem autor').padEnd(22).slice(0, 22)}`;
  if (!found) {
    tally.semPagina++;
    console.log(`${label} página não abriu (post apagado ou pede login)`);
  } else {
    const next = applyPublicPost(idea, found);
    const set: string[] = [];
    const notes: string[] = [];
    if (next.summary !== idea.summary) {
      set.push(`summary = ${literal(next.summary)}`);
      notes.push(`texto ${String(idea.summary ?? '').length} → ${String(next.summary).length}`);
      tally.texto++;
    }
    // Só troca a imagem que ainda é a miniatura do bot (ou falta). Imagem que já
    // veio da página fica: o LinkedIn às vezes devolve a página pela metade, e a
    // troca ficaria indo e voltando entre vídeo e foto.
    const stillBotImage = !idea.image_url || idea.image_url.includes('/content-production/ideas/');
    if (stillBotImage && next.image_url !== idea.image_url) {
      set.push(`image_url = ${literal(next.image_url)}`);
      notes.push(`${imageKind(idea.image_url)} → ${imageKind(next.image_url as string)}`);
      tally.imagem++;
    }
    if (next.author_avatar !== idea.author_avatar && next.author_avatar) {
      set.push(`author_avatar = ${literal(next.author_avatar)}`);
      notes.push('foto do autor');
      tally.foto++;
    }
    if (set.length) {
      updates.push(`update public.ideas set ${set.join(', ')} where id = ${literal(idea.id)};`);
      console.log(`${label} ${notes.join(' · ')}`);
    } else {
      tally.igual++;
      console.log(`${label} nada a mudar`);
    }
  }
  if (i < ideas.length - 1) await new Promise((r) => setTimeout(r, PAUSE_MS));
}

console.log(`\nMuda: ${updates.length} ideias (texto ${tally.texto}, imagem ${tally.imagem}, foto do autor ${tally.foto}).`);
console.log(`Sem mudança: ${tally.igual}. Página não abriu: ${tally.semPagina}.`);

const sql = ['begin;', ...updates, 'commit;'].join('\n') + '\n';
await Deno.writeTextFile(SQL_FILE, sql);
console.log(`\nSQL em ${SQL_FILE}`);

if (!updates.length) Deno.exit(0);
if (!write) {
  console.log('Nada gravado. Rode com --gravar para aplicar.');
} else {
  await query(['--file', SQL_FILE]);
  console.log(`Gravado: ${updates.length} ideias.`);
}
