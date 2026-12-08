// Ideias dos bots com o post inteiro, pela Bright Data.
//
// O Garimpo às vezes manda só um resumo e uma miniatura. A página pública do
// LinkedIn redireciona muitos posts para o cadastro (login), então ler a página
// não basta. O dataset de posts da Bright Data devolve o texto inteiro, as
// imagens do post e a foto do autor mesmo assim. Esta rotina passa nas ideias
// sem texto inteiro (full_text) ou com a miniatura do bot e preenche o que falta.
// O que o bot já mandou inteiro não é trocado.

type Row = Record<string, unknown>;

export type IdeaMediaItem = { type: 'image' | 'gif' | 'video'; url: string; order: number };

export type EnrichIdea = {
  id: string;
  linkedin_url: string;
  full_text: string | null;
  media: IdeaMediaItem[] | null;
  image_url: string | null;
  author_avatar: string | null;
};

export type FoundPost = {
  text?: string;
  imageUrl?: string;
  videoCover?: string;
  isDocument?: boolean;
  authorAvatar?: string;
  media: IdeaMediaItem[];
};

export type IdeaChanges = Partial<Pick<EnrichIdea, 'full_text' | 'media' | 'image_url' | 'author_avatar'>>;

/** found=false: só registra a tentativa. found=true: grava o que mudou e marca como conferida. */
export type EnrichSave = { id: string; found: false } | { id: string; found: true; changes: IdeaChanges };

export type EnrichDeps = {
  cronKey: string | undefined;
  candidates(limit: number): Promise<EnrichIdea[]>;
  scrape(urls: string[]): Promise<Row[]>;
  save(row: EnrichSave): Promise<void>;
};

export const DEFAULT_LIMIT = 5;
const MAX_LIMIT = 20;
/** Miniatura que o bot sobe no nosso Storage: troca pela imagem do post. */
const BOT_THUMB = '/content-production/ideas/';

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const urlOf = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v : (v && typeof v === 'object' ? (v as Row).url ?? (v as Row).image_url ?? (v as Row).video_url : null);
  return typeof s === 'string' && /^https:\/\//.test(s) ? s : null;
};
const urls = (list: unknown) => (Array.isArray(list) ? list : list ? [list] : []).map(urlOf).filter((u): u is string => Boolean(u));

/** Id do post na URL (slug /posts/…-share-<id>, activity:<id>, share:<id>, ugcPost:<id>). */
export function postKey(url: unknown): string | null {
  if (typeof url !== 'string' || !/linkedin\.com\//.test(url)) return null;
  return url.match(/(?:activity|share|ugcPost)[:-](\d{15,})/)?.[1] ?? null;
}

/** Registro do dataset de posts da Bright Data: texto, capa, mídias em ordem e foto do autor. */
export function bdPostToPublic(row: Row): FoundPost | null {
  if (!row || row.error || row.error_code) return null;
  const repost = row.repost && typeof row.repost === 'object' ? (row.repost as Row) : {};
  const text = str(row.post_text) ?? str(repost.repost_text) ?? str(row.original_post_text);
  const out: FoundPost = { media: [] };
  if (text) out.text = text;
  const doc = urlOf(row.document_cover_image);
  const videos = urls(row.videos);
  const images = urls(row.images);
  if (doc) {
    out.imageUrl = doc;
    out.isDocument = true;
  } else if (videos.length || row.video_duration) {
    const cover = urlOf(row.video_thumbnail);
    if (cover) out.videoCover = cover;
    out.media = videos.map((url, order) => ({ type: 'video', url, order }));
  } else if (images.length) {
    out.imageUrl = images[0];
    out.media = images.map((url, order) => ({ type: /\.gif(\?|$)/i.test(url) ? 'gif' : 'image', url, order }));
  }
  const avatar = urlOf(row.author_profile_pic) ?? urlOf(row.user_profile_pic);
  if (avatar) out.authorAvatar = avatar;
  return out.text || out.imageUrl || out.videoCover || out.authorAvatar ? out : null;
}

/** Só o que falta: texto maior, mídias quando não há, capa no lugar da miniatura, foto quando não há. */
export function enrichedIdea(idea: EnrichIdea, found: FoundPost): IdeaChanges {
  const changes: IdeaChanges = {};
  if (found.text && found.text.length > (idea.full_text ?? '').length) changes.full_text = found.text;
  if (found.media.length && !(idea.media ?? []).length) changes.media = found.media;
  const thumb = !idea.image_url || idea.image_url.includes(BOT_THUMB);
  const cover = found.videoCover ? `${found.videoCover}#video` : found.isDocument && found.imageUrl ? `${found.imageUrl}#documento` : found.imageUrl;
  if (thumb && cover) changes.image_url = cover;
  if (found.authorAvatar && !idea.author_avatar) changes.author_avatar = found.authorAvatar;
  return changes;
}

function matchRow(rows: Row[], idea: EnrichIdea): Row | null {
  const key = postKey(idea.linkedin_url);
  return rows.find((r) => {
    const input = r.input && typeof r.input === 'object' ? (r.input as Row).url : null;
    return [input, r.url, r.use_url, r.input_url].some((u) => u === idea.linkedin_url || (key && postKey(u) === key));
  }) ?? null;
}

export async function handleEnrich(key: string | null, body: Row, deps: EnrichDeps) {
  if (!deps.cronKey || key !== deps.cronKey) return { status: 403, body: { ok: false, error: 'x-cron-key inválida' } };
  // Diagnóstico: a resposta crua da Bright Data para URLs dadas, sem gravar nada.
  if (Array.isArray(body.probe_urls)) {
    const rows = await deps.scrape(body.probe_urls.filter((u): u is string => typeof u === 'string').slice(0, 5));
    const cut = (v: unknown) => (typeof v === 'string' ? v.slice(0, 300) : v);
    return { status: 200, body: { ok: true, rows: rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, cut(v)]))) } };
  }
  const limit = Math.min(MAX_LIMIT, Math.max(1, Number(body.limit) || DEFAULT_LIMIT));
  const dryRun = body.dry_run === true;
  const ideas = await deps.candidates(limit);
  if (!ideas.length) return { status: 200, body: { ok: true, dry_run: dryRun, checked: 0, updated: 0, missing: 0 } };

  const rows = await deps.scrape(ideas.map((i) => i.linkedin_url));
  let updated = 0;
  let missing = 0;
  const preview: Row[] = [];
  for (const idea of ideas) {
    const row = matchRow(rows, idea);
    const found = row ? bdPostToPublic(row) : null;
    if (!found) {
      missing++;
      if (!dryRun) await deps.save({ id: idea.id, found: false });
      continue;
    }
    const changes = enrichedIdea(idea, found);
    if (Object.keys(changes).length) updated++;
    if (dryRun) {
      preview.push({
        id: idea.id, text_chars: (changes.full_text ?? idea.full_text ?? '').length,
        media: (changes.media ?? idea.media ?? []).length, image_url: changes.image_url ?? idea.image_url,
      });
    } else {
      await deps.save({ id: idea.id, found: true, changes });
    }
  }
  return { status: 200, body: { ok: true, dry_run: dryRun, checked: ideas.length, updated, missing, ...(dryRun ? { preview } : {}) } };
}
