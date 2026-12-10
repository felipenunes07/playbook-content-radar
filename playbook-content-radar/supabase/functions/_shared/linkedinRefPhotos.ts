// Foto dos perfis das Referências do LinkedIn (tabela linkedin_references).
// Mesma ideia de creatorPhotos.ts: a Bright Data devolve o link da foto no CDN
// do LinkedIn, que expira; a foto é copiada para o bucket público e a tabela
// guarda o link do Storage. Renova a cada 30 dias; se a busca falha, espera
// 24 h para tentar de novo (cada busca custa na Bright Data). Post não tem foto.

export type RefRow = {
  id: string;
  url: string;
  tipo: string;
  ativo: boolean;
  foto_url: string | null;
  foto_atualizada_em: string | null;
};

export type RefPhotoDeps = {
  candidates(): Promise<RefRow[]>;
  /** Raspa perfis de pessoa (`in`) ou páginas de empresa (`company`). */
  scrape(kind: 'in' | 'company', urls: string[]): Promise<Record<string, unknown>[]>;
  download(url: string): Promise<{ bytes: Uint8Array; type: string }>;
  upload(key: string, bytes: Uint8Array, type: string): Promise<string>;
  save(id: string, patch: { foto_url?: string; foto_atualizada_em: string }): Promise<void>;
};

const DAY = 86_400_000;
const RENEW_AFTER = 30 * DAY;
const RETRY_AFTER = DAY;
const MAX_PER_RUN = 10;

/** `in/fulano` ou `company/empresa` a partir do link, em minúsculas; null para post ou link estranho. */
export function profileKey(url: unknown): { kind: 'in' | 'company'; slug: string } | null {
  const match = String(url ?? '').match(/linkedin\.com\/(in|company)\/([^/?#\s]+)/i);
  if (!match) return null;
  let slug = match[2];
  try { slug = decodeURIComponent(slug); } catch { /* fica como veio */ }
  return { kind: match[1].toLowerCase() as 'in' | 'company', slug: slug.toLowerCase() };
}

export function needsPhoto(row: RefRow, now: Date): boolean {
  if (!row.ativo || row.tipo !== 'perfil' || !profileKey(row.url)) return false;
  if (!row.foto_atualizada_em) return true;
  const age = now.getTime() - new Date(row.foto_atualizada_em).getTime();
  return age >= (row.foto_url ? RENEW_AFTER : RETRY_AFTER);
}

const text = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim() : null);

/** Registro da Bright Data (perfil ou empresa) → de quem é e o link da foto. Foto padrão do LinkedIn não conta. */
export function photoOf(row: Record<string, unknown>): { slug: string; photo: string } | null {
  if (row.error || row.error_code || row.default_avatar === true) return null;
  const input = row.input as { url?: unknown } | undefined;
  const key = profileKey(text(row.input_url) ?? text(input?.url) ?? text(row.url) ?? text(row.profile_url) ?? text(row.linkedin_url));
  const slug = key?.slug ?? (text(row.linkedin_id) ?? text(row.id) ?? '').toLowerCase();
  const photo = text(row.avatar) ?? text(row.avatar_url) ?? text(row.profile_pic_url) ?? text(row.logo) ?? text(row.image);
  return slug && photo ? { slug, photo } : null;
}

export async function refreshRefPhotos(deps: RefPhotoDeps, now = new Date()) {
  const due = (await deps.candidates()).filter((row) => needsPhoto(row, now)).slice(0, MAX_PER_RUN);
  const result = { checked: due.length, saved: 0, failed: 0 };
  if (!due.length) return result;

  const found = new Map<string, string>();
  // Pessoa e empresa são datasets diferentes: as duas buscas correm juntas para caber no tempo do worker.
  await Promise.all((['in', 'company'] as const).map(async (kind) => {
    const urls = due.filter((r) => profileKey(r.url)!.kind === kind).map((r) => r.url);
    if (!urls.length) return;
    try {
      for (const row of await deps.scrape(kind, urls)) {
        const hit = photoOf(row ?? {});
        if (hit) found.set(`${kind}/${hit.slug}`, hit.photo);
      }
    } catch { /* quem ficou sem foto é marcado como tentado logo abaixo */ }
  }));

  const at = now.toISOString();
  for (const ref of due) {
    const key = profileKey(ref.url)!;
    const photo = found.get(`${key.kind}/${key.slug}`);
    try {
      if (!photo) throw new Error('sem foto');
      const { bytes, type } = await deps.download(photo);
      const url = await deps.upload(`${key.kind}-${key.slug}`, bytes, type);
      await deps.save(ref.id, { foto_url: `${url}?v=${now.getTime()}`, foto_atualizada_em: at });
      result.saved += 1;
    } catch {
      await deps.save(ref.id, { foto_atualizada_em: at });
      result.failed += 1;
    }
  }
  return result;
}
