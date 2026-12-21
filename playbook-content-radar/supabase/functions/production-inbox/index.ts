// Entrada dos bots na Sala de Produção. Autenticação: cabeçalho x-bot-key,
// conferido contra o segredo BOT_INBOX_KEYS ({"<chave>":"<nome do bot>"}) e os
// BOT_INBOX_KEYS_<bot> (mesmo formato, um segredo por bot).
// O nome do bot vem da chave, nunca do corpo. Não é chamada pelo navegador,
// então não há CORS. Regras e validação em ../_shared/productionInbox.ts.
// Documentação para os bots: docs/production-inbox.md
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { adminClient } from '../_shared/server.ts';
import {
  type ApprovedItem,
  BUCKET,
  type FeedRow,
  handleInbox,
  InboxError,
  type InboxDeps,
  type InboxItem,
  type MarkedItem,
  type ProgressRow,
  botKeysFromEnv,
  type RequestFeedRow,
  type SentNoteRow,
  type DeliveredMaterial,
  type MaterialLink,
} from '../_shared/productionInbox.ts';
import { IDEA_BUCKET, parsePublicPost } from '../_shared/ideaInbox.ts';
import type { IdeaVoteRow, LessonDecisionRow, MediaFeedbackRow, RewriteRow } from '../_shared/botLessons.ts';
import type { MediaFeedRow, MediaRequestRow } from '../_shared/mediaStudio.ts';
import { botWebhooksFromEnv, notifyBot, REVIEWERS, type RoomDeps, SCHEDULING_BOT } from '../_shared/productionRoom.ts';
import { IDEA_FEED_COLUMNS, type IdeaFeedRow } from '../_shared/ideaRequests.ts';
import { REFERENCE_FEED_COLUMNS, type ReferenceFeedRow } from '../_shared/contentReferences.ts';
import { NEW_IDEA_FEED_COLUMNS, type NewIdeaFeedRow } from '../_shared/newIdeas.ts';
import type { YoutubeVoteRow } from '../_shared/youtubeInbox.ts';
import type { LifestyleVoteRow } from '../_shared/lifestyleInbox.ts';

const ITEM_COLUMNS = 'id, code, content_kind, origin_bot, version, status, updated_at, title, parent_id, attachments, edited_by, script, caption';

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function deps(keys: Array<[string, string]>): InboxDeps {
  const client = adminClient();
  const storage = client.storage.from(BUCKET);
  const ideaStorage = client.storage.from(IDEA_BUCKET);
  return {
    keys,
    async findItem(code, kind) {
      const { data, error } = await client
        .from('content_production_items')
        .select(ITEM_COLUMNS)
        .eq('code', code)
        .eq('content_kind', kind)
        .maybeSingle();
      if (error) throw error;
      return data as InboxItem | null;
    },
    async pastTexts(itemId) {
      const { data, error } = await client.from('content_item_versions').select('snapshot').eq('item_id', itemId);
      if (error) throw error;
      return (data ?? []).map((r: { snapshot: Record<string, string | null> | null }) => ({
        script: r.snapshot?.script ?? null,
        caption: r.snapshot?.caption ?? null,
      }));
    },
    async setCaptionOptions(bot, code, kind, options) {
      const { error } = await client.rpc('inbox_set_caption_options', { p_bot: bot, p_code: code, p_kind: kind, p_options: options });
      if (error) throw error;
    },
    async setFunnelStage(bot, code, kind, stage) {
      const { error } = await client.rpc('inbox_set_funnel_stage', { p_bot: bot, p_code: code, p_kind: kind, p_stage: stage });
      if (error) throw error;
    },
    async setMeta(bot, code, kind, meta) {
      const { error } = await client.rpc('inbox_set_meta', { p_bot: bot, p_code: code, p_kind: kind, p_meta: meta });
      if (error) throw error;
    },
    async upsertItem(bot, item) {
      const { data, error } = await client.rpc('inbox_upsert_item', { p_bot: bot, p_item: item });
      if (error) throw error;
      return data as InboxItem;
    },
    async createSignedUploadUrl(path) {
      const { data, error } = await storage.createSignedUploadUrl(path);
      if (error || !data) throw new Error(`Não foi possível criar o link de upload: ${error?.message ?? 'sem resposta'}`);
      return { signedUrl: data.signedUrl, token: data.token };
    },
    async statObject(path) {
      const { data, error } = await storage.info(path);
      if (error || !data) return null;
      return { size: Number(data.size ?? 0), mime: data.contentType ?? null };
    },
    uuid: () => crypto.randomUUID(),
    async feed(since, originBot, limit) {
      let query = client
        .from('v_content_review_feed')
        .select('review_id, created_at, decision, comment, reviewer, version, item_id, code, content_kind, origin_bot, title, status, cover_path')
        .gt('created_at', since)
        .order('created_at', { ascending: true })
        .order('review_id', { ascending: true })
        .limit(limit);
      if (originBot) query = query.eq('origin_bot', originBot);
      const { data, error } = await query;
      if (error) throw error;
      return (data ?? []) as FeedRow[];
    },
    async deliverMaterial(bot, code, notionUrl, keyword) {
      const { data, error } = await client.rpc('inbox_deliver_material', { p_bot: bot, p_code: code, p_notion_url: notionUrl, p_keyword: keyword }).single();
      if (error) throw error;
      return data as DeliveredMaterial;
    },
    async setAutomation(bot, code, report) {
      const { data, error } = await client.rpc('inbox_set_automation', { p_bot: bot, p_code: code, p_payload: report }).single();
      if (error) throw error;
      return data;
    },
    async materials(itemIds) {
      if (!itemIds.length) return [];
      const { data, error } = await client.from('content_materials').select('item_id, notion_url, keyword').in('item_id', itemIds);
      if (error) throw error;
      return (data ?? []) as MaterialLink[];
    },
    // Acorda o Social Media pela rotina de webhook dele (mesma assinatura da production-room).
    async notifyScheduler(payload) {
      const hooks = botWebhooksFromEnv(Deno.env.toObject(), (m) => console.warn(m));
      const notifier = {
        webhooks: hooks,
        warn: (m: string) => console.warn(m),
        async postWebhook(url: string, init: RequestInit) {
          const res = await fetch(url, init);
          if (res.ok) {
            await res.body?.cancel();
            return { status: res.status };
          }
          const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim();
          return { status: res.status, detail };
        },
      } as unknown as RoomDeps;
      return await notifyBot(notifier, SCHEDULING_BOT, payload as unknown as Parameters<typeof notifyBot>[2]);
    },
    async editNotes(reviewIds) {
      const { data, error } = await client.from('content_edit_notes')
        .select('review_id, at_seconds, comment, author, image_path').in('review_id', reviewIds)
        .order('at_seconds', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as SentNoteRow[];
    },
    async requests(since, targetBot, limit) {
      const { data, error } = await client
        .from('v_content_request_feed')
        .select('request_id, created_at, target_kind, target_bot, comment, requested_by, source_item_id, code, title, script, caption, source_links, inspiration, version, status, delivered, recording_path, recording_url')
        .eq('target_bot', targetBot)
        .gt('created_at', since)
        .order('created_at', { ascending: true })
        .order('request_id', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as RequestFeedRow[];
    },
    async ideaRequests(since, targetBot, limit) {
      const { data, error } = await client
        .from('v_idea_request_feed')
        .select(IDEA_FEED_COLUMNS)
        .eq('target_bot', targetBot)
        .gt('created_at', since)
        .order('created_at', { ascending: true })
        .order('request_id', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as IdeaFeedRow[];
    },
    async referenceRequests(since, targetBot, limit) {
      const { data, error } = await client
        .from('v_reference_feed')
        .select(REFERENCE_FEED_COLUMNS)
        .eq('target_bot', targetBot)
        .gt('created_at', since)
        .order('created_at', { ascending: true })
        .order('request_id', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as unknown as ReferenceFeedRow[];
    },
    async newIdeaRequests(since, targetBot, limit) {
      const { data, error } = await client
        .from('v_new_idea_feed')
        .select(NEW_IDEA_FEED_COLUMNS)
        .eq('target_bot', targetBot)
        .gt('created_at', since)
        .order('created_at', { ascending: true })
        .order('request_id', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as unknown as NewIdeaFeedRow[];
    },
    async mediaRequests(since, targetBot, limit) {
      const { data, error } = await client
        .from('v_media_request_feed')
        .select('request_id, created_at, target_bot, note, requested_by, delivered, item_id, code, content_kind, origin_bot, title, caption, script, attachments, cover_path')
        .eq('target_bot', targetBot)
        .gt('created_at', since)
        .order('created_at', { ascending: true })
        .order('request_id', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as unknown as MediaFeedRow[];
    },
    media: {
      async getRequest(id) {
        const { data, error } = await client.from('content_media_requests').select('id, target_bot').eq('id', id).maybeSingle();
        if (error) throw error;
        return data;
      },
      async createSignedUploadUrl(path) {
        const { data, error } = await storage.createSignedUploadUrl(path);
        if (error || !data) throw new Error(`Não foi possível criar o link de upload: ${error?.message ?? 'sem resposta'}`);
        return { signedUrl: data.signedUrl, token: data.token };
      },
      async statObject(path) {
        const { data, error } = await storage.info(path);
        if (error || !data) return null;
        return { size: Number(data.size ?? 0), mime: data.contentType ?? null };
      },
      async deliver(bot, requestId, files, note) {
        const { data, error } = await client.rpc('inbox_deliver_media', { p_bot: bot, p_request_id: requestId, p_files: files, p_note: note }).single();
        if (error) throw error;
        return data as MediaRequestRow;
      },
      uuid: () => crypto.randomUUID(),
    },
    async listApproved(limit) {
      const { data, error } = await client
        .from('content_production_items')
        .select('id, code, content_kind, origin_bot, title, platform, caption, publish_date, publish_time, version, attachments, cover_path')
        .eq('status', 'Aprovado')
        .not('code', 'is', null)
        .neq('content_kind', 'roteiro')
        .order('publish_date', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true })
        .limit(limit);
      if (error) throw error;
      return (data ?? []) as ApprovedItem[];
    },
    async createSignedUrls(paths, expiresIn) {
      const { data, error } = await storage.createSignedUrls(paths, expiresIn);
      if (error) throw new Error(`Não foi possível assinar os links: ${error.message}`);
      const out: Record<string, string> = {};
      for (const row of data ?? []) if (row.path && row.signedUrl && !row.error) out[row.path] = row.signedUrl;
      return out;
    },
    async markScheduled(bot, key, scheduledAt) {
      const { data, error } = await client.rpc('inbox_mark_scheduled', {
        p_bot: bot, p_code: key.code, p_content_kind: key.content_kind, p_scheduled_at: scheduledAt,
      });
      if (error) throw error;
      return data as MarkedItem;
    },
    async markPublished(bot, key, publishedUrl) {
      const { data, error } = await client.rpc('inbox_mark_published', {
        p_bot: bot, p_code: key.code, p_content_kind: key.content_kind, p_published_url: publishedUrl,
      });
      if (error) throw error;
      return data as MarkedItem;
    },
    async setProgress(bot, key, status, message) {
      const { data, error } = await client.rpc('inbox_set_progress', {
        p_bot: bot, p_code: key.code, p_content_kind: key.content_kind, p_status: status, p_message: message,
      });
      if (error) throw error;
      return data as ProgressRow;
    },
    ideas: {
      async upsertIdea(bot, idea) {
        const { data, error } = await client.rpc('inbox_upsert_idea', { p_bot: bot, p_idea: idea });
        if (error) throw error;
        return data;
      },
      async createIdeaUploadUrl(path) {
        const { data, error } = await ideaStorage.createSignedUploadUrl(path);
        if (error || !data) throw new Error(`Não foi possível criar o link de upload: ${error?.message ?? 'sem resposta'}`);
        return { signedUrl: data.signedUrl, token: data.token };
      },
      async statIdeaImage(path) {
        const { data, error } = await ideaStorage.info(path);
        if (error || !data) return null;
        return { size: Number(data.size ?? 0), mime: data.contentType ?? null };
      },
      ideaImageUrl: (path) => ideaStorage.getPublicUrl(path).data.publicUrl,
      uuid: () => crypto.randomUUID(),
      lookupPublicPost,
    },
    youtube: {
      async upsert(bot, idea) {
        const { data, error } = await client.rpc('inbox_upsert_youtube_idea', { p_bot: bot, p_idea: idea });
        if (error) throw error;
        return data;
      },
      async votes(since, limit) {
        const { data, error } = await client
          .from('youtube_video_ideas')
          .select('id, video_url, title, channel_name, views, outlier_factor, proposed_angle, vote, vote_comment, voted_by, voted_at')
          .not('voted_at', 'is', null)
          .gt('voted_at', since)
          .order('voted_at', { ascending: true })
          .limit(limit);
        if (error) throw error;
        return (data ?? []) as YoutubeVoteRow[];
      },
    },
    lifestyle: {
      async upsert(bot, idea) {
        const { data, error } = await client.rpc('inbox_upsert_lifestyle_idea', { p_bot: bot, p_idea: idea });
        if (error) throw error;
        return data;
      },
      async votes(since, limit) {
        const { data, error } = await client
          .from('lifestyle_video_ideas')
          .select('id, platform, post_url, title, author_name, format, proposed_angle, vote, vote_comment, voted_by, voted_at')
          .not('voted_at', 'is', null)
          .gt('voted_at', since)
          .order('voted_at', { ascending: true })
          .limit(limit);
        if (error) throw error;
        return (data ?? []) as LifestyleVoteRow[];
      },
      async storeThumb(postKey, url) {
        const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
        const type = res.headers.get('content-type') || '';
        if (!res.ok || !type.startsWith('image/')) throw new Error(`miniatura ${res.status} ${type}`);
        const path = `lifestyle/${postKey.replace(':', '_')}.jpg`;
        const photos = client.storage.from('creator-photos');
        const { error } = await photos.upload(path, new Uint8Array(await res.arrayBuffer()), { contentType: type, upsert: true });
        if (error) throw error;
        return photos.getPublicUrl(path).data.publicUrl;
      },
    },
    lessons: {
      async mediaFeedback(makerBot, since, limit) {
        let query = client.from('content_media_feedback')
          .select('path, maker_bot, verdict, comment, reviewer, updated_at, item:content_production_items(code, content_kind, title)')
          .gt('updated_at', since).order('updated_at', { ascending: false }).limit(limit);
        if (makerBot) query = query.eq('maker_bot', makerBot);
        const { data, error } = await query;
        if (error) throw error;
        return (data ?? []).map((r) => {
          const item = (Array.isArray(r.item) ? r.item[0] : r.item) as { code?: string; content_kind?: string; title?: string } | null;
          return { ...r, code: item?.code ?? null, content_kind: item?.content_kind ?? null, title: item?.title ?? null };
        }) as MediaFeedbackRow[];
      },
      async decisions(since, originBot, limit) {
        let query = client
          .from('v_content_review_feed')
          .select('created_at, decision, comment, reviewer, version, item_id, code, content_kind, origin_bot, title')
          .gt('created_at', since)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (originBot) query = query.eq('origin_bot', originBot);
        const { data, error } = await query;
        if (error) throw error;
        return (data ?? []) as LessonDecisionRow[];
      },
      async itemTexts(ids) {
        const { data, error } = await client.from('content_production_items').select('id, script, caption').in('id', ids);
        if (error) throw error;
        return data ?? [];
      },
      async rewrites(since, originBot, limit) {
        let query = client
          .from('v_content_text_rewrites')
          .select('item_id, version, editor, created_at, code, content_kind, origin_bot, title, before_script, after_script, before_caption, after_caption')
          .in('editor', [...REVIEWERS])
          .gt('created_at', since)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (originBot) query = query.eq('origin_bot', originBot);
        const { data, error } = await query;
        if (error) throw error;
        return (data ?? []) as RewriteRow[];
      },
      async ideaVotes(voter, since, limit) {
        const { data: votes, error } = await client
          .from('votes')
          .select('idea_id, vote, comment, created_at')
          .eq('voter_name', voter)
          .in('vote', ['like', 'dislike'])
          .gt('created_at', since)
          .order('created_at', { ascending: false })
          .limit(limit);
        if (error) throw error;
        const ids = [...new Set((votes ?? []).map((v) => v.idea_id))];
        if (!ids.length) return [];
        const { data: ideas, error: ideasError } = await client
          .from('ideas')
          .select('id, title, summary, playbook_angle, category')
          .in('id', ids);
        if (ideasError) throw ideasError;
        const byId = new Map((ideas ?? []).map((i) => [i.id, i]));
        return (votes ?? []).flatMap((v): IdeaVoteRow[] => {
          const idea = byId.get(v.idea_id);
          return idea ? [{ vote: v.vote, comment: v.comment, created_at: v.created_at, title: idea.title, summary: idea.summary, playbook_angle: idea.playbook_angle, category: idea.category }] : [];
        });
      },
    },
  };
}

Deno.serve(async (request) => {
  try {
    const keys = botKeysFromEnv(Deno.env.toObject(), (message) => console.warn(message));
    const result = await handleInbox(
      { method: request.method, botKey: request.headers.get('x-bot-key'), body: new Uint8Array(await request.arrayBuffer()) },
      deps(keys),
    );
    if (result.status >= 500) console.error('production-inbox:', result.body);
    return respond(result.status, result.body);
  } catch (error) {
    if (error instanceof InboxError) {
      console.error('production-inbox:', error.message);
      return respond(error.status, { ok: false, error: error.message });
    }
    console.error('production-inbox erro inesperado:', error);
    return respond(500, { ok: false, error: 'Erro interno' });
  }
});

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36';

// Página pública do post (sem login). Curto de propósito: não pode segurar a gravação da ideia.
async function lookupPublicPost(url: string) {
  const page = await fetch(url, { headers: { 'User-Agent': BROWSER_UA, 'Accept-Language': 'pt-BR' }, signal: AbortSignal.timeout(6000) });
  if (!page.ok) return null;
  return parsePublicPost(await page.text());
}
