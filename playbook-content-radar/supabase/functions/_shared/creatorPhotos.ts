// Foto de perfil dos criadores de referência (tabela reference_creators).
// A Bright Data devolve o link da foto no CDN do Instagram, que expira em
// poucos dias; por isso a foto é copiada para o bucket público creator-photos
// e a tabela guarda o link do Storage. Renova a cada 30 dias; se a busca
// falha, espera 24 h para tentar de novo (cada busca custa na Bright Data).

export type CreatorRow = {
  id: string;
  handle: string | null;
  ativo: boolean;
  foto_url: string | null;
  foto_atualizada_em: string | null;
};

export type PhotoDeps = {
  candidates(): Promise<CreatorRow[]>;
  scrape(urls: string[]): Promise<Record<string, unknown>[]>;
  download(url: string): Promise<{ bytes: Uint8Array; type: string }>;
  upload(handle: string, bytes: Uint8Array, type: string): Promise<string>;
  save(id: string, patch: { foto_url?: string; foto_atualizada_em: string }): Promise<void>;
};

const DAY = 86_400_000;
const RENEW_AFTER = 30 * DAY;
const RETRY_AFTER = DAY;
const MAX_PER_RUN = 10;

export const instagramUrl = (handle: string) => `https://www.instagram.com/${handle}/`;

export function needsPhoto(row: CreatorRow, now: Date): boolean {
  if (!row.ativo || !row.handle) return false;
  if (!row.foto_atualizada_em) return true;
  const age = now.getTime() - new Date(row.foto_atualizada_em).getTime();
  return age >= (row.foto_url ? RENEW_AFTER : RETRY_AFTER);
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Registro do dataset de perfis do Instagram → @ e link da foto. */
export function photoOf(row: Record<string, unknown>): { handle: string; photo: string } | null {
  if (row.error || row.error_code) return null;
  const fromUrl = (text(row.url) ?? text(row.profile_url) ?? text((row.input as any)?.url) ?? '')
    .match(/instagram\.com\/([^/?#]+)/i)?.[1];
  const handle = (text(row.account) ?? text(row.username) ?? fromUrl ?? '').replace(/^@/, '').toLowerCase();
  const photo = text(row.profile_image_link) ?? text(row.profile_pic_url_hd) ?? text(row.profile_pic_url) ?? text(row.avatar);
  return handle && photo ? { handle, photo } : null;
}

export async function refreshPhotos(deps: PhotoDeps, now = new Date()) {
  const due = (await deps.candidates()).filter((row) => needsPhoto(row, now)).slice(0, MAX_PER_RUN);
  const result = { checked: due.length, saved: 0, failed: 0 };
  if (!due.length) return result;

  const found = new Map<string, string>();
  for (const row of await deps.scrape(due.map((c) => instagramUrl(c.handle!)))) {
    const hit = photoOf(row ?? {});
    if (hit) found.set(hit.handle, hit.photo);
  }

  const at = now.toISOString();
  for (const creator of due) {
    const photo = found.get(creator.handle!);
    try {
      if (!photo) throw new Error('sem foto');
      const { bytes, type } = await deps.download(photo);
      const url = await deps.upload(creator.handle!, bytes, type);
      await deps.save(creator.id, { foto_url: `${url}?v=${now.getTime()}`, foto_atualizada_em: at });
      result.saved += 1;
    } catch {
      await deps.save(creator.id, { foto_atualizada_em: at });
      result.failed += 1;
    }
  }
  return result;
}
