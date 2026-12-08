// Referências de conteúdo: o Victor ou o Felipe colam um link (YouTube, LinkedIn,
// Instagram, X...) e/ou o texto de um conteúdo de que gostaram, e o Showrunner
// faz o nosso roteiro. Vai pela Edge Function production-room (ações
// send_reference e references); a regra fica em
// supabase/functions/_shared/contentReferences.ts.
import { readError, RoomApiError } from '../production/productionRoomApi.js';

export const FORMATS = [
  ['reels', 'Reels curto'],
  ['video_longo', 'Vídeo longo'],
  ['carrossel', 'Carrossel'],
  ['post', 'Post'],
];
export const FORMAT_LABEL = Object.fromEntries(FORMATS);

export const PLATFORM_LABEL = {
  youtube: 'YouTube', linkedin: 'LinkedIn', instagram: 'Instagram', x: 'X', tiktok: 'TikTok', outro: 'Site', texto: 'Texto',
};

const HOSTS = [
  [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube'],
  [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin'],
  [/(^|\.)instagram\.com$/, 'instagram'],
  [/(^|\.)(x\.com|twitter\.com)$/, 'x'],
  [/(^|\.)tiktok\.com$/, 'tiktok'],
];

/** Espelho do detectPlatform da Edge Function (que é quem grava). */
export function detectPlatform(url) {
  const text = String(url || '').trim();
  if (!text) return 'texto';
  try {
    const host = new URL(text).hostname.toLowerCase();
    return HOSTS.find(([re]) => re.test(host))?.[1] ?? 'outro';
  } catch {
    return 'outro';
  }
}

/** "youtube.com/watch?v=1" vira "https://youtube.com/watch?v=1". */
export function normalizeUrl(url) {
  const text = String(url || '').trim();
  if (!text) return '';
  return /^https?:\/\//i.test(text) ? text : `https://${text}`;
}

export function createReferencesApi(client) {
  const call = async (body) => {
    const { data, error } = await client.functions.invoke('production-room', { body });
    if (error) throw await readError(error);
    if (!data?.ok) throw new RoomApiError(data?.error || 'Não deu certo.', { code: data?.code ?? null });
    return data;
  };
  return {
    /** Referências mandadas, mais novas primeiro, com o roteiro quando o bot entregou. */
    list: async () => (await call({ action: 'references' })).items || [],
    /** Manda ao Showrunner. Devolve { notified, reference }. */
    send: ({ url, pastedText, note, format, reviewer }) => call({
      action: 'send_reference',
      url: normalizeUrl(url) || null,
      pasted_text: String(pastedText || '').trim() || null,
      note: String(note || '').trim() || null,
      target_format: format,
      reviewer,
    }),
  };
}
