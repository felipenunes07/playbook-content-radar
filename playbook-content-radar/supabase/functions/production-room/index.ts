// Tela de revisão do Victor na Sala de Produção. Chamada pelo navegador com a
// chave anon (como notion-development-board), por isso tem CORS e
// verify_jwt = false no config.toml. Usa a service key só aqui dentro.
// Sem PIN e sem login (decisão do Felipe, 02/12): o revisor é o perfil logado
// no app, conferido contra REVIEWERS. Regras e validação em
// ../_shared/productionRoom.ts; a decisão é gravada pela RPC
// public.review_content_item (migração da Fase 3) e o pedido a partir do
// roteiro pela public.request_content_derivative (migração de pedidos).
// Depois de gravar um pedido novo, avisa o bot pela rotina de webhook dele
// (segredos BOT_WEBHOOKS e BOT_WEBHOOKS_<bot>); se o aviso falhar, o pedido continua gravado.
// A edição de texto do Victor vai pela public.edit_content_text
// (20261206120000_revisao_editar_texto.sql).
// A gravação do Victor sobe do navegador direto no bucket (link assinado de
// recording_upload) e vira pedido pela public.request_recording_edit
// (20261207130000_gravacao_do_victor.sql).
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';
import { readGaioWorkflow, type RuleToCheck } from '../_shared/gaioRule.ts';
import { buildRule, gaioCall, linkOpens, type RuleToBuild } from '../_shared/gaioWriter.ts';
import { adminClient, corsHeaders } from '../_shared/server.ts';
import {
  botWebhooksFromEnv,
  BUCKET,
  DETAIL_COLUMNS,
  handleRoom,
  LIST_COLUMNS,
  RECORDING_KIND,
  type ItemRow,
  type NewsRow,
  type ProgressRow,
  type RequestRow,
  type EditNoteRow,
  type MaterialRow,
  type CreatorRow,
  type MaterialEventRow,
  type ApprovalRow,
  type AutomationRow,
  type DmAutopilot,
  type DmBuilder,
  type ResetResult,
  type SentNoteRow,
  type RoomDeps,
  optionsAfterEdit,
} from '../_shared/productionRoom.ts';
import { IDEA_FEED_COLUMNS, type IdeaFeedRow, type SavedIdeaRequest } from '../_shared/ideaRequests.ts';
import { REFERENCE_FEED_COLUMNS, type ReferenceFeedRow, type SavedReference } from '../_shared/contentReferences.ts';
import { NEW_IDEA_FEED_COLUMNS, type NewIdeaFeedRow, type SavedNewIdea } from '../_shared/newIdeas.ts';
import type { VideoNotice, VideoScheduleRow } from '../_shared/videoSchedule.ts';
import type { FeedbackRow, LibraryItem, LibraryVersion, MediaDeps, MediaFeedRow, MediaRequestRow, PostRow } from '../_shared/mediaStudio.ts';
import { accountsFromEnv, PUBLICATION_COLUMNS, zernioClient, type PublicationRow, type PublishItem } from '../_shared/publications.ts';

function respond(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
}

const warn = (message: string) => console.warn(message);
// Lido uma vez por instância. Nunca logar o valor: tem as chaves dos bots.
const webhooks = botWebhooksFromEnv(Deno.env.toObject(), warn);
// Agendamento pelo hub no Zernio. Nunca logar a chave.
const zernioKey = Deno.env.get('ZERNIO_API_KEY')?.trim();
const zernio = zernioKey ? { zernio: zernioClient(zernioKey), accounts: accountsFromEnv(Deno.env.toObject()) } : undefined;
// Confere e, com o piloto ligado, escreve a regra da DM aprovada (escopos workflows:read,
// write e publish; nada de conversas nem mensagens). Nunca logar a chave.
const gaioKey = Deno.env.get('GAIO_API_KEY')?.trim();
const REQUEST_COLUMNS = 'id, source_item_id, target_kind, target_bot, comment, requested_by, created_at, recording_path, recording_url';

const APPROVAL_COLUMNS = 'item_id, keyword, dm_text, button_label, button_url, comment_reply, approved_by, approved_at, revoked_at, rule_stage';

/** Piloto da regra "comenta PALAVRA": content_dm_autopilot e content_dm_approvals. */
function dmBuilder(client: ReturnType<typeof adminClient>, key: string): DmBuilder {
  const approvals = () => client.from('content_dm_approvals');
  const automations = () => client.from('content_dm_automations');
  const call = gaioCall(key);
  return {
    async autopilot() {
      const { data, error } = await client.from('content_dm_autopilot').select('enabled, updated_by, updated_at').single();
      if (error) throw error;
      return data as DmAutopilot;
    },
    async setAutopilot(enabled, by) {
      const { data, error } = await client.from('content_dm_autopilot')
        .update({ enabled, updated_by: by, updated_at: new Date().toISOString() }).eq('id', true)
        .select('enabled, updated_by, updated_at').single();
      if (error) throw error;
      return data as DmAutopilot;
    },
    async getApproval(itemId) {
      const { data, error } = await approvals().select(APPROVAL_COLUMNS).eq('item_id', itemId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as ApprovalRow | null;
    },
    async saveApproval(approval) {
      const { error } = await approvals().upsert({ ...approval, revoked_at: null, rule_stage: null, rule_synced_at: null });
      if (error) throw error;
    },
    async revokeApproval(itemId) {
      const { error } = await approvals().update({ revoked_at: new Date().toISOString() }).eq('item_id', itemId).is('revoked_at', null);
      if (error) throw error;
    },
    async releaseApprovals() {
      const { data, error } = await approvals().update({ revoked_at: new Date().toISOString() })
        .is('revoked_at', null).or('rule_stage.is.null,rule_stage.eq.qualquer_post').select(APPROVAL_COLUMNS);
      if (error) throw error;
      return (data ?? []) as ApprovalRow[];
    },
    async rulesToBuild() {
      const { data, error } = await client.rpc('dm_rules_to_build');
      if (error) throw error;
      return (data ?? []) as RuleToBuild[];
    },
    build: (rule, now) => buildRule(rule, {
      call, linkOpens,
      async saveWorkflowId(itemId, workflowId) {
        const { error } = await automations().update({ workflow_id: workflowId }).eq('item_id', itemId);
        if (error) throw error;
      },
    }, now),
    async saveLive(rule, workflowId, stage) {
      const now = new Date().toISOString();
      const { data, error } = await approvals().update({ rule_stage: stage, rule_synced_at: now })
        .eq('item_id', rule.item_id).eq('approved_at', rule.approved_at).is('revoked_at', null).select('item_id');
      if (error) throw error;
      if (!data?.length) return false;
      const saved = await automations().update({
        workflow_id: workflowId, keyword: rule.keyword, dm_text: rule.dm_text, button_label: rule.button_label, button_url: rule.button_url,
        comment_reply: rule.comment_reply, scope: stage, status: 'ligado', reported_by: 'Hub', updated_at: now,
      }).eq('item_id', rule.item_id);
      if (saved.error) throw saved.error;
      return true;
    },
  };
}

const MEDIA_REQUEST_COLUMNS = 'id, item_id, target_bot, note, requested_by, created_at, files, bot_note, delivered_at, used_path, used_by, used_at';

/** Lista grande em `.in()` estoura o tamanho do endereço: consulta em lotes. */
async function inChunks<T, R>(values: T[], size: number, run: (part: T[]) => Promise<R[]>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < values.length; i += size) out.push(...await run(values.slice(i, i + size)));
  return out;
}

/** Página Mídia: pedidos, biblioteca e feedback (mediaStudio.ts). */
function mediaDeps(client: ReturnType<typeof adminClient>): MediaDeps {
  return {
    async create(itemId, bot, note, by) {
      const { data, error } = await client.rpc('request_media', { p_item_id: itemId, p_target_bot: bot, p_note: note, p_by: by }).single();
      if (error) throw error;
      return data as MediaRequestRow;
    },
    async listRequests(itemId, limit) {
      let query = client.from('content_media_requests').select(MEDIA_REQUEST_COLUMNS);
      if (itemId) query = query.eq('item_id', itemId);
      const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []) as MediaRequestRow[];
    },
    async posts(limit) {
      const { data, error } = await client.from('content_production_items')
        .select('id, code, title, content_kind, origin_bot, status, caption, cover_path, attachments, updated_at')
        .not('origin_bot', 'is', null).not('status', 'eq', 'Reprovado')
        .order('updated_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []) as PostRow[];
    },
    async libraryItems(limit) {
      const { data, error } = await client.from('content_production_items')
        .select('id, code, title, content_kind, origin_bot, status, version, cover_path, attachments, updated_at')
        .not('origin_bot', 'is', null).neq('attachments', '[]')
        .order('updated_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []) as LibraryItem[];
    },
    async versions(itemIds) {
      const data = await inChunks(itemIds, 50, async (ids) => {
        const { data, error } = await client.from('content_item_versions').select('item_id, version, snapshot, created_at').in('item_id', ids);
        if (error) throw error;
        return data ?? [];
      });
      return data.map((v) => ({
        item_id: v.item_id, version: v.version, created_at: v.created_at,
        attachments: ((v.snapshot ?? {}) as { attachments?: unknown }).attachments ?? null,
      })) as LibraryVersion[];
    },
    async feedback(paths) {
      return await inChunks(paths, 40, async (part) => {
        const { data, error } = await client.from('content_media_feedback')
          .select('path, item_id, maker_bot, verdict, comment, reviewer, updated_at').in('path', part);
        if (error) throw error;
        return (data ?? []) as FeedbackRow[];
      });
    },
    async setFeedback(row) {
      const { data, error } = await client.rpc('set_media_feedback', {
        p_path: row.path, p_item_id: row.item_id, p_bot: row.maker_bot, p_verdict: row.verdict, p_comment: row.comment, p_by: row.reviewer,
      }).single();
      if (error) throw error;
      return data as FeedbackRow;
    },
    async use(requestId, path, by) {
      const { data, error } = await client.rpc('hub_use_media', { p_request_id: requestId, p_path: path, p_by: by }).single();
      if (error) throw error;
      const item = data as { id: string; code: string | null; cover_path: string | null };
      return { id: item.id, code: item.code, cover_path: item.cover_path };
    },
    async signUrls(paths) {
      const out: Record<string, string> = {};
      for (let i = 0; i < paths.length; i += 100) {
        const { data, error } = await client.storage.from(BUCKET).createSignedUrls(paths.slice(i, i + 100), 3600);
        if (error) {
          console.error('production-room: falha ao assinar URLs da mídia:', error.message);
          continue;
        }
        for (const entry of data ?? []) if (entry.path && entry.signedUrl && !entry.error) out[entry.path] = entry.signedUrl;
      }
      return out;
    },
  };
}

function deps(): RoomDeps {
  const client = adminClient();
  const items = () => client.from('content_production_items');
  return {
    async listItems(filters, limit) {
      let query = items().select(LIST_COLUMNS).not('origin_bot', 'is', null);
      if (filters.status) query = query.eq('status', filters.status);
      if (filters.content_kind) query = query.eq('content_kind', filters.content_kind);
      if (filters.origin_bot) query = query.eq('origin_bot', filters.origin_bot);
      if (filters.origin_bots?.length) query = query.in('origin_bot', [...filters.origin_bots]);
      if (filters.platform) query = query.eq('platform', filters.platform);
      const { data, error } = await query.order('created_at', { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []) as ItemRow[];
    },
    async facetRows() {
      const { data, error } = await items().select('id, status, content_kind, origin_bot, platform, parent_id, version, funnel_stage').not('origin_bot', 'is', null);
      if (error) throw error;
      return data ?? [];
    },
    async reviewItemIds(itemIds) {
      const { data, error } = await client.from('content_reviews').select('item_id, version, created_at, decision, reviewer').in('item_id', itemIds);
      if (error) throw error;
      return data ?? [];
    },
    async getItem(id) {
      const { data, error } = await items().select(DETAIL_COLUMNS).eq('id', id).maybeSingle();
      if (error) throw error;
      return data as ItemRow | null;
    },
    async getChildren(parentId) {
      const { data, error } = await items().select(LIST_COLUMNS).eq('parent_id', parentId).not('origin_bot', 'is', null)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as ItemRow[];
    },
    async getVersions(itemId) {
      const { data, error } = await client.from('content_item_versions')
        .select('version, snapshot, created_by, created_at').eq('item_id', itemId);
      if (error) throw error;
      return data ?? [];
    },
    async getReviews(itemId) {
      const { data, error } = await client.from('content_reviews')
        .select('id, version, decision, comment, reviewer, created_at').eq('item_id', itemId);
      if (error) throw error;
      return data ?? [];
    },
    async getProgress(itemIds) {
      const { data, error } = await client.from('content_item_progress')
        .select('item_id, version, bot, status, message, created_at').in('item_id', itemIds)
        .order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as ProgressRow[];
    },
    async news(since, limit) {
      const { data, error } = await client.from('v_content_news')
        .select('item_id, code, content_kind, origin_bot, title, kind, version, at, detail')
        .gt('at', since).order('at', { ascending: false }).limit(limit);
      if (error) throw error;
      return (data ?? []) as NewsRow[];
    },
    async signUrls(paths, ttlSeconds) {
      const { data, error } = await client.storage.from(BUCKET).createSignedUrls(paths, ttlSeconds);
      if (error) {
        console.error('production-room: falha ao assinar URLs:', error.message);
        return {};
      }
      const out: Record<string, string> = {};
      for (const entry of data ?? []) if (entry.path && entry.signedUrl && !entry.error) out[entry.path] = entry.signedUrl;
      return out;
    },
    async reviewItem(input) {
      const { data, error } = await client.rpc('review_content_item', {
        p_item_id: input.id,
        p_version: input.version,
        p_decision: input.decision,
        p_comment: input.comment,
        p_reviewer: input.reviewer,
        p_cover_path: input.cover_path,
      });
      if (error) throw error;
      return data as ItemRow;
    },
    // Só os pedidos abertos ao Reels Editor; o vídeo entregue entra pela recordingView (facetRows).
    async recordedItemIds() {
      const { data, error } = await client.from('content_production_requests').select('source_item_id').eq('target_kind', RECORDING_KIND);
      if (error) throw error;
      return (data ?? []).map((r: { source_item_id: string }) => r.source_item_id);
    },
    async recordingResets() {
      const { data, error } = await client.from('content_recording_resets').select('source_item_id, video_version, reset_at');
      if (error) throw error;
      return data ?? [];
    },
    async getEditNotes(itemId, version) {
      const { data, error } = await client.from('content_edit_notes')
        .select('id, version, at_seconds, comment, author, image_path, created_at')
        .eq('item_id', itemId).eq('version', version).is('sent_at', null)
        .order('at_seconds', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as EditNoteRow[];
    },
    async addEditNote(note) {
      const { data, error } = await client.from('content_edit_notes').insert(note)
        .select('id, version, at_seconds, comment, author, image_path, created_at').single();
      if (error) throw error;
      return data as EditNoteRow;
    },
    async deleteEditNote(noteId) {
      const { data, error } = await client.from('content_edit_notes').delete().eq('id', noteId).is('sent_at', null).select('id');
      if (error) throw error;
      return (data ?? []).length > 0;
    },
    async sendEditNotes(input) {
      const { data, error } = await client.rpc('send_edit_notes', { p_item_id: input.id, p_version: input.version, p_reviewer: input.reviewer }).single();
      if (error) throw error;
      const { data: review, error: reviewError } = await client.from('content_reviews').select('id, comment')
        .eq('item_id', input.id).eq('version', input.version).eq('decision', 'adjust')
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
      if (reviewError) throw reviewError;
      return { item: data as ItemRow, comment: review?.comment ?? '', review_id: review?.id ?? null };
    },
    async sentEditNotes(reviewIds) {
      const { data, error } = await client.from('content_edit_notes')
        .select('review_id, at_seconds, comment, author, image_path').in('review_id', reviewIds)
        .order('at_seconds', { ascending: true, nullsFirst: false }).order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as SentNoteRow[];
    },
    async creatorsByHandle(handles) {
      const { data, error } = await client.from('reference_creators').select('handle, nome, foto_url').in('handle', handles);
      if (error) throw error;
      return (data ?? []) as CreatorRow[];
    },
    async materialItemIds() {
      const { data, error } = await client.from('content_materials').select('item_id');
      if (error) throw error;
      return (data ?? []).map((r: { item_id: string }) => r.item_id);
    },
    async getMaterial(itemId) {
      const { data, error } = await client.from('content_materials')
        .select('notion_url, keyword, version, delivered_at, delivered_by').eq('item_id', itemId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as MaterialRow | null;
    },
    async getMaterialEvents(itemId) {
      const { data, error } = await client.from('content_material_events')
        .select('kind, actor, comment, notion_url, keyword, notified, notify_error, created_at').eq('item_id', itemId).order('created_at', { ascending: true });
      if (error) throw error;
      return (data ?? []) as MaterialEventRow[];
    },
    async getAutomation(itemId) {
      const { data, error } = await client.from('content_dm_automations')
        .select('tool, workflow_id, keyword, dm_text, button_label, button_url, comment_reply, scope, status, reported_by, updated_at')
        .eq('item_id', itemId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as AutomationRow | null;
    },
    async getRuleCheck(itemId) {
      const { data, error } = await client.from('content_dm_rule_checks').select('problem, checked_at').eq('item_id', itemId).maybeSingle();
      if (error) throw error;
      return data ?? null;
    },
    async rulesToCheck() {
      const { data, error } = await client.rpc('dm_rules_to_check');
      if (error) throw error;
      return (data ?? []) as RuleToCheck[];
    },
    readGaioRule: gaioKey ? (id) => readGaioWorkflow(id, gaioKey) : undefined,
    async saveRuleCheck(row) {
      const { error } = await client.from('content_dm_rule_checks').upsert(row);
      if (error) throw error;
    },
    dmBuilder: gaioKey ? dmBuilder(client, gaioKey) : undefined,
    // Sem waitUntil a regra só espera a rodada de 15 min.
    background: (work) => { (globalThis as any).EdgeRuntime?.waitUntil(work); },
    async addMaterialEvent(event) {
      const { error } = await client.from('content_material_events').insert(event);
      if (error) throw error;
    },
    async editMaterial(input) {
      const { data, error } = await client.rpc('edit_material', {
        p_item_id: input.id, p_by: input.reviewer, p_notion_url: input.notion_url, p_keyword: input.keyword,
      }).single();
      if (error) throw error;
      return data as MaterialRow;
    },
    async setPublishSlot(input) {
      const { data, error } = await client.rpc('set_publish_slot', {
        p_item_id: input.id, p_by: input.reviewer, p_date: input.publish_date, p_time: input.publish_time,
      }).single();
      if (error) throw error;
      return data as ItemRow;
    },
    async setResult(input) {
      const { data, error } = await client.rpc('set_content_result', {
        p_item_id: input.id, p_by: input.reviewer, p_conversations: input.conversations_opened, p_published_url: input.published_url,
      }).single();
      if (error) throw error;
      return data as ItemRow;
    },
    async unmarkPublished(input) {
      const { data, error } = await client.rpc('unmark_content_published', { p_item_id: input.id, p_by: input.reviewer }).single();
      if (error) throw error;
      return data as ItemRow;
    },
    async markPublished(input) {
      const { data, error } = await client.rpc('mark_content_published', {
        p_item_id: input.id, p_by: input.reviewer, p_published_url: input.published_url,
      }).single();
      if (error) throw error;
      return data as ItemRow;
    },
    async clearPublishSlot(input) {
      const { data, error } = await client.rpc('clear_publish_slot', { p_item_id: input.id, p_by: input.reviewer }).single();
      if (error) throw error;
      return data as ItemRow;
    },
    async reopenEdit(input) {
      const { data, error } = await client.rpc('reopen_edit', { p_item_id: input.id, p_by: input.reviewer }).single();
      if (error) throw error;
      return data as ItemRow;
    },
    async resetRecording(input) {
      const { data, error } = await client.rpc('reset_recording', { p_item_id: input.item_id, p_reset_by: input.reviewer }).single();
      if (error) throw error;
      return data as ResetResult;
    },
    async getRequests(sourceItemId) {
      const { data, error } = await client.from('content_production_requests')
        .select(REQUEST_COLUMNS)
        .eq('source_item_id', sourceItemId);
      if (error) throw error;
      return (data ?? []) as RequestRow[];
    },
    async requestDerivative(input) {
      // A RPC devolve uma linha (returns table): .single() tira do array.
      const { data, error } = await client.rpc('request_content_derivative', {
        p_item_id: input.item_id,
        p_target_kind: input.target_kind,
        p_comment: input.comment,
        p_requested_by: input.reviewer,
      }).single();
      if (error) throw error;
      return data as RequestRow & { created: boolean };
    },
    cronKey: Deno.env.get('CLEANUP_CRON_KEY') || undefined,
    async stuckRequests(limit) {
      const { data, error } = await client.rpc('stuck_production_requests', { p_limit: limit });
      if (error) throw error;
      return ((data ?? []) as Array<string | { stuck_production_requests: string }>)
        .map((r) => (typeof r === 'string' ? r : r.stuck_production_requests));
    },
    async logNudge(requestId, ok, reason) {
      const { error } = await client.from('content_request_nudges').insert({ request_id: requestId, ok, reason });
      if (error) throw error;
    },
    async getRequest(id) {
      const { data, error } = await client.from('content_production_requests')
        .select(REQUEST_COLUMNS)
        .eq('id', id).maybeSingle();
      if (error) throw error;
      return data as RequestRow | null;
    },
    async requestRecording(input) {
      const { data, error } = await client.rpc('request_recording_edit', {
        p_item_id: input.item_id,
        p_recording_path: input.recording_path,
        p_comment: input.comment,
        p_requested_by: input.reviewer,
      }).single();
      if (error) throw error;
      return data as RequestRow & { created: boolean };
    },
    async requestRecordingLink(input) {
      const { data, error } = await client.rpc('request_recording_link', {
        p_item_id: input.item_id,
        p_recording_url: input.recording_url,
        p_comment: input.comment,
        p_requested_by: input.reviewer,
      }).single();
      if (error) throw error;
      return data as RequestRow & { created: boolean };
    },
    async createSignedUploadUrl(path) {
      const { data, error } = await client.storage.from(BUCKET).createSignedUploadUrl(path);
      if (error || !data) throw new Error(`Não foi possível criar o link de upload: ${error?.message ?? 'sem resposta'}`);
      return { signedUrl: data.signedUrl, token: data.token };
    },
    async statObject(path) {
      const { data, error } = await client.storage.from(BUCKET).info(path);
      if (error || !data) return null;
      return { size: Number(data.size ?? 0), mime: data.contentType ?? null };
    },
    webhooks,
    async postWebhook(url, init) {
      const res = await fetch(url, init);
      if (res.ok) {
        await res.body?.cancel(); // 2xx: só o status importa; libera a conexão
        return { status: res.status };
      }
      const detail = (await res.text().catch(() => '')).replace(/\s+/g, ' ').trim();
      return { status: res.status, detail };
    },
    warn,
    async editText(input) {
      const { data: prev } = await items().select('caption, caption_options').eq('id', input.id).maybeSingle();
      const { data, error } = await client.rpc('edit_content_text', {
        p_item_id: input.id,
        p_version: input.version,
        p_script: input.script,
        p_caption: input.caption,
        p_editor: input.editor,
      });
      if (error) throw error;
      // A copy que ficou no post vira a opção 1 (fundo de funil e quem tiver opções).
      const next = optionsAfterEdit(prev?.caption_options, (prev?.caption as string | null) ?? null, input.caption ?? null);
      if (next) {
        const { error: optError } = await items().update({ caption_options: next }).eq('id', input.id);
        if (optError) warn(`opções de copy de ${input.id}: ${optError.message}`);
      }
      return data as ItemRow;
    },
    // Pedido a partir de uma ideia curtida (quadro Lead Magnet): public.request_idea_content
    // e v_idea_request_feed (20261206180000_pedidos_de_ideia.sql).
    ideaRequests: {
      async request(input) {
        // A RPC devolve uma linha (returns table): .single() tira do array.
        const { data, error } = await client.rpc('request_idea_content', {
          p_idea_id: input.idea_id,
          p_target_kind: input.target_kind,
          p_comment: input.comment,
          p_requested_by: input.reviewer,
        }).single();
        if (error) throw error;
        return data as SavedIdeaRequest;
      },
      async list(limit) {
        const { data, error } = await client.from('v_idea_request_feed').select(IDEA_FEED_COLUMNS)
          .order('created_at', { ascending: false }).order('request_id', { ascending: true }).limit(limit);
        if (error) throw error;
        return (data ?? []) as IdeaFeedRow[];
      },
    },
    // Referência de conteúdo para o Showrunner: public.send_content_reference e
    // v_reference_feed (20261209100000_referencias_de_conteudo.sql).
    references: {
      async create(input) {
        const { data, error } = await client.rpc('send_content_reference', {
          p_url: input.url,
          p_platform: input.platform,
          p_pasted_text: input.pasted_text,
          p_note: input.note,
          p_target_format: input.target_format,
          p_requested_by: input.reviewer,
        }).single();
        if (error) throw error;
        return data as SavedReference;
      },
      async list(limit) {
        const { data, error } = await client.from('v_reference_feed').select(REFERENCE_FEED_COLUMNS)
          .order('created_at', { ascending: false }).order('request_id', { ascending: true }).limit(limit);
        if (error) throw error;
        return (data ?? []) as unknown as ReferenceFeedRow[];
      },
    },
    zernio,
    // Vídeo longo do Repositórios da Semana: content_video_schedules, só por RPC.
    videos: {
      async get(itemId) {
        const { data, error } = await client.from('content_video_schedules')
          .select('scheduled_at, created_by, attempts, sent_at, failed_at, last_error').eq('item_id', itemId).maybeSingle();
        if (error) throw error;
        return data as VideoScheduleRow | null;
      },
      async schedule(itemId, by, when) {
        const { data, error } = await client.rpc('schedule_video', { p_item_id: itemId, p_by: by, p_when: when }).single();
        if (error) throw error;
        return data as ItemRow;
      },
      async cancel(itemId, by) {
        const { data, error } = await client.rpc('cancel_video_schedule', { p_item_id: itemId, p_by: by }).single();
        if (error) throw error;
        return data as ItemRow;
      },
      async claimDue() {
        const { data, error } = await client.rpc('claim_due_videos', { p_limit: 5 });
        if (error) throw error;
        return (data ?? []) as VideoNotice[];
      },
      async retry(itemId, by) {
        const { data, error } = await client.rpc('retry_video_notice', { p_item_id: itemId, p_by: by }).single();
        if (error) throw error;
        return data as VideoNotice;
      },
      async saveNotice(deliveryId, ok, reason, final) {
        const { error } = await client.rpc('save_video_notice', { p_delivery_id: deliveryId, p_ok: ok, p_error: reason, p_final: final });
        if (error) throw error;
      },
    },
    // Agendamento pelo hub: content_publications e as RPCs de
    // 20261214201708_agendamento_pelo_hub.sql; mídia baixada do bucket.
    publications: {
      async getItem(id) {
        const { data, error } = await items().select('id, code, title, status, content_kind, caption, cover_path, attachments').eq('id', id).maybeSingle();
        if (error) throw error;
        return data as PublishItem | null;
      },
      async listForItem(itemId) {
        const { data, error } = await client.from('content_publications').select(PUBLICATION_COLUMNS)
          .eq('item_id', itemId).order('created_at', { ascending: false });
        if (error) throw error;
        return (data ?? []) as PublicationRow[];
      },
      async getPublication(id) {
        const { data, error } = await client.from('content_publications').select(PUBLICATION_COLUMNS).eq('id', id).maybeSingle();
        if (error) throw error;
        return data as PublicationRow | null;
      },
      async listDue() {
        const { data, error } = await client.from('content_publications').select(PUBLICATION_COLUMNS)
          .eq('status', 'agendado').not('zernio_post_id', 'is', null)
          .lte('scheduled_for', new Date(Date.now() - 2 * 60_000).toISOString())
          .order('scheduled_for').limit(50);
        if (error) throw error;
        return (data ?? []) as PublicationRow[];
      },
      async reserve(itemId, network, scheduledFor, by) {
        const { data, error } = await client.rpc('schedule_publication', { p_item_id: itemId, p_network: network, p_scheduled_for: scheduledFor, p_by: by }).single();
        if (error) throw error;
        return data as PublicationRow;
      },
      async reserveNow(itemId, network, by) {
        const { data, error } = await client.rpc('publish_now_publication', { p_item_id: itemId, p_network: network, p_by: by }).single();
        if (error) throw error;
        return data as PublicationRow;
      },
      async attachZernio(id, zernioPostId, caption) {
        const { data, error } = await client.rpc('set_publication_zernio', { p_id: id, p_zernio_post_id: zernioPostId, p_caption: caption }).single();
        if (error) throw error;
        return data as PublicationRow;
      },
      async drop(id, by) {
        const { error } = await client.rpc('drop_publication', { p_id: id, p_by: by });
        if (error) throw error;
      },
      async cancel(id, by) {
        const { data, error } = await client.rpc('cancel_publication', { p_id: id, p_by: by }).single();
        if (error) throw error;
        return data as PublicationRow;
      },
      async mark(id, status, url, err) {
        const { data, error } = await client.rpc('mark_publication', { p_id: id, p_status: status, p_url: url, p_error: err }).single();
        if (error) throw error;
        return data as PublicationRow;
      },
      async download(path) {
        const { data, error } = await client.storage.from(BUCKET).download(path);
        if (error || !data) throw new Error(`Não consegui baixar ${path} do bucket`);
        return new Uint8Array(await data.arrayBuffer());
      },
    },
    media: mediaDeps(client),
    async mediaFeedRow(requestId) {
      const { data, error } = await client.from('v_media_request_feed')
        .select('request_id, created_at, target_bot, note, requested_by, delivered, item_id, code, content_kind, origin_bot, title, caption, script, attachments, cover_path')
        .eq('request_id', requestId).maybeSingle();
      if (error) throw error;
      return data as unknown as MediaFeedRow | null;
    },
    newIdeas: {
      async create(input) {
        const { data, error } = await client.rpc('send_new_idea', {
          p_target_kind: input.target_kind,
          p_idea: input.idea,
          p_requested_by: input.reviewer,
        }).single();
        if (error) throw error;
        return data as SavedNewIdea;
      },
      async list(targetKind, limit) {
        const { data, error } = await client.from('v_new_idea_feed').select(NEW_IDEA_FEED_COLUMNS)
          .eq('target_kind', targetKind)
          .order('created_at', { ascending: false }).order('request_id', { ascending: true }).limit(limit);
        if (error) throw error;
        return (data ?? []) as unknown as NewIdeaFeedRow[];
      },
      async saveDraft(input) {
        const { data, error } = await client.rpc('save_new_idea_draft', {
          p_target_kind: input.target_kind,
          p_idea: input.idea,
          p_requested_by: input.reviewer,
          p_id: input.id,
        });
        if (error) throw error;
        return ((data ?? []) as SavedNewIdea[])[0] ?? null;
      },
      async sendDraft(input) {
        const { data, error } = await client.rpc('send_new_idea_draft', {
          p_id: input.id,
          p_idea: input.idea,
          p_requested_by: input.reviewer,
        });
        if (error) throw error;
        return ((data ?? []) as SavedNewIdea[])[0] ?? null;
      },
      async deleteDraft(id) {
        const { data, error } = await client.rpc('delete_new_idea_draft', { p_id: id });
        if (error) throw error;
        return data === true;
      },
      async archive(id) {
        const { data, error } = await client.rpc('archive_new_idea', { p_id: id });
        if (error) throw error;
        return data === true;
      },
      async listDrafts(targetKind, limit) {
        const { data, error } = await client.from('content_new_ideas')
          .select('id, code, target_kind, target_bot, idea, requested_by, created_at')
          .eq('target_kind', targetKind).is('sent_at', null).is('archived_at', null)
          .order('created_at', { ascending: false }).limit(limit);
        if (error) throw error;
        return (data ?? []) as SavedNewIdea[];
      },
    },
  };
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  try {
    const result = await handleRoom({ method: request.method, body: await request.text() }, deps());
    if (result.status >= 500) console.error('production-room:', result.body);
    return respond(result.status, result.body);
  } catch (error) {
    console.error('production-room erro inesperado:', error);
    return respond(500, { ok: false, error: 'Erro interno' });
  }
});
