// Monta, corrige e liga no Gaio a regra "comenta PALAVRA" da DM que o Victor
// aprovou no hub. API oficial: https://gaio.social/developers (escopos
// workflows:read, workflows:write e workflows:publish).
//
// Travas: só a DM aprovada; nunca apaga nem desliga regra; nunca mexe em regra
// sem o código do vídeo no título; nunca cria se já existe uma do mesmo vídeo.

/** Regras feitas à mão que já estão certas no ar (R10 e R19): o hub nunca escreve nelas. */
export const PROTECTED_WORKFLOWS = ['ca03a1b1-b81e-402e-ad0a-7b21b374c681', '86d2cb4a-6374-4c1c-96ba-1bfffcd157c3'];
/** O Instagram do Victor (@victor.baggio.ai) dentro do Gaio. */
export const GAIO_CONNECTION = '70eb8997-f02f-429c-b4e7-2d6a49f76549';
const API = 'https://api.gaio.social/v1';
const MIN = 60_000;

/** Uma linha de dm_rules_to_build: DM aprovada que ainda não está pronta no Gaio. */
export type RuleToBuild = {
  item_id: string; code: string; title: string; scheduled_at: string | null; published_url: string | null; caption: string | null;
  workflow_id: string | null; keyword: string; material_keyword: string | null; dm_text: string; button_label: string | null; button_url: string;
  comment_reply: string | null; approved_at: string; rule_stage: RuleStage | null; problem: string | null; alerted_at: string | null;
};
/** qualquer_post = antes de ir ao ar (palavra exata); post = limitada ao Reels certo. */
export type RuleStage = 'qualquer_post' | 'post';
export type BuildResult =
  | { kind: 'ready'; workflow_id: string; stage: RuleStage }
  | { kind: 'waiting' }                      // nada a fazer agora
  | { kind: 'problem'; problem: string; workflow_id?: string }
  | { kind: 'retry' };                       // falha passageira: a próxima rodada tenta de novo

type Obj = Record<string, any>;
type Reply = { status: number; body: Obj; etag: string | null };
export type GaioCall = (method: 'GET' | 'POST' | 'PATCH', path: string, body?: unknown, headers?: Record<string, string>) => Promise<Reply>;

class Stop extends Error { constructor(public result: BuildResult) { super('stop'); } }
const problem = (text: string): never => { throw new Stop({ kind: 'problem', problem: text }); };

/** Chamada à API do Gaio. A chave só vai no cabeçalho. */
export function gaioCall(key: string, fetcher: typeof fetch = fetch): GaioCall {
  return async (method, path, body, headers = {}) => {
    const res = await fetcher(`${API}${path}`, {
      method, signal: AbortSignal.timeout(15_000),
      headers: { Authorization: `Bearer ${key}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.json().catch(() => ({})) as Obj, etag: res.headers.get('etag') };
  };
}

/** {{first_name}} do hub vira {contact.first_name} do Gaio. */
export const gaioText = (text: string) => text.replace(/\{\{\s*first_name\s*\}\}/g, '{contact.first_name}');

/** O link abre para quem não tem conta? Página do Notion privada também responde 200: pergunta ao próprio Notion. */
export async function linkOpens(url: string, fetcher: typeof fetch = fetch): Promise<boolean | null> {
  try {
    const u = new URL(url);
    if (u.protocol !== 'https:') return false;
    if (/(^|\.)notion\.(site|so|com)$/.test(u.hostname)) {
      const id = u.pathname.match(/([0-9a-f]{32})\/?$/i)?.[1] ?? u.pathname.match(/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/?$/i)?.[1]?.replace(/-/g, '');
      if (!id) return false;
      const blockId = id.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
      const res = await fetcher(`${u.origin}/api/v3/getPublicPageData`, {
        method: 'POST', signal: AbortSignal.timeout(10_000), headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'block-space', blockId, name: 'page', showMoveTo: false, saveParent: false, shouldDuplicate: false, requestedOnPublicDomain: true }),
      });
      if (res.status >= 500 || res.status === 429) return null;
      const page = await res.json().catch(() => ({})) as Obj;
      return res.ok && Boolean(page.publicAccessRole) && page.publicAccessRole !== 'none' && !page.requireLogin && !page.isDeleted;
    }
    const res = await fetcher(url, { signal: AbortSignal.timeout(10_000) });
    await res.body?.cancel();
    return res.status >= 500 || res.status === 429 ? null : res.ok;
  } catch {
    return null;
  }
}

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return (a ?? null) === (b ?? null);
  const [x, y] = [a as Obj, b as Obj];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].every((k) => same(x[k], y[k]));
};

/** Gatilho e mensagens exatamente como aprovados (modelo: a regra do R10). */
export function ruleDefinition(rule: RuleToBuild, postId: string | null, repliesListId: string | null) {
  const reply = rule.comment_reply ? gaioText(rule.comment_reply) : null;
  return {
    channel: { type: 'instagram', connection_id: GAIO_CONNECTION },
    trigger: {
      events: ['comment'], match: postId ? 'contains' : 'equals', keywords: [rule.keyword.trim()],
      posts: postId ? [{ type: 'feed', id: postId }] : null, next_post: false, replies_list_id: repliesListId,
    },
    graph: {
      nodes: {
        root: { type: 'root', data: { next: ['entrega'] }, position: { x: 0, y: 0 } },
        entrega: {
          type: 'buttons', position: { x: 510, y: 0 },
          data: {
            next: [null, null, null, reply ? 'responder' : null, null], group_id: 'grupo_entrega', subtitle: gaioText(rule.dm_text),
            buttons: [{ id: 'abrir_material', url: rule.button_url, title: rule.button_label ?? 'Abrir material' }],
          },
        },
        // Só anotação no desenho: quem responde em público é a replies_list_id do gatilho.
        ...(reply ? { responder: { type: 'comment', data: { next: [null], text: reply }, position: { x: 1020, y: 0 } } } : {}),
      },
    },
  };
}

/** O que está salvo no Gaio é o aprovado? */
export function matchesDefinition(workflow: Obj, want: ReturnType<typeof ruleDefinition>): boolean {
  return same(workflow.trigger, want.trigger) && same(workflow.graph?.nodes, want.graph.nodes);
}

const norm = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** O Reels que saiu: pelo link relatado ou, sem ele, pelo horário e pela legenda. Nunca no chute. */
async function findPost(rule: RuleToBuild, call: GaioCall): Promise<string | null> {
  const query = `connection_id=${GAIO_CONNECTION}`;
  if (rule.published_url) {
    const found = expectOk(await call('GET', `/instagram/posts/lookup?${query}&url=${encodeURIComponent(rule.published_url)}`), [404]);
    if (found.status === 200) return String(found.body.id);
  }
  const caption = norm(rule.caption ?? '').slice(0, 60);
  if (!rule.scheduled_at || caption.length < 20) return null;
  const air = Date.parse(rule.scheduled_at);
  const list = expectOk(await call('GET', `/instagram/posts?${query}&limit=25`)).body.data as Obj[] ?? [];
  const hits = list.filter((p) => p.is_reel && !p.is_ad && Date.parse(p.published_at) >= air - 10 * MIN && norm(p.caption ?? '').startsWith(caption));
  return hits.length === 1 ? String(hits[0].id) : null;
}

function expectOk(reply: Reply, allow: number[] = []): Reply {
  if ((reply.status >= 200 && reply.status < 300) || allow.includes(reply.status)) return reply;
  if (reply.status === 401 || reply.status === 403) problem('O Gaio recusou a chave do hub. Pode ser chave vencida ou sem permissão de criar e publicar automações.');
  if (reply.status === 400 || reply.status === 422) {
    const why = typeof reply.body.message === 'string' ? reply.body.message.slice(0, 200) : 'sem detalhe';
    problem(`O Gaio recusou a regra aprovada: ${why}`);
  }
  // 409, 412 (alguém editou no meio), 429 e 5xx: nada foi sobrescrito, tenta na próxima.
  throw new Stop({ kind: 'retry' });
}

async function sha(text: string) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(hash)].slice(0, 4).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lista com a resposta pública aprovada. O nome leva a marca do texto: texto igual, mesma lista. */
async function repliesList(text: string | null, call: GaioCall): Promise<string | null> {
  if (!text) return null;
  const reply = gaioText(text);
  const made = expectOk(await call('POST', '/replies-lists', { name: `Hub: ${reply.slice(0, 80)} (${await sha(reply)})`, replies: [reply] }), [409]);
  const id = made.status === 409 ? made.body.context?.replies_list_id : made.body.id;
  if (typeof id !== 'string') throw new Stop({ kind: 'retry' });
  return id;
}

/** A regra deste vídeo: a relatada ao hub ou a que tem "(R12)" no título. Duas = ninguém mexe. */
async function findWorkflowId(rule: RuleToBuild, call: GaioCall): Promise<string | null> {
  if (rule.workflow_id) return rule.workflow_id;
  const ids: string[] = [];
  let cursor: string | null = null;
  do {
    const page: Reply = expectOk(await call('GET', `/workflows?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`));
    for (const w of (page.body.data as Obj[]) ?? []) if (String(w.title).includes(`(${rule.code})`)) ids.push(w.id);
    cursor = page.body.next_cursor ?? null;
  } while (cursor);
  if (ids.length > 1) problem(`Há ${ids.length} regras do ${rule.code} no Gaio. Deixe só uma para o hub ligar.`);
  return ids[0] ?? null;
}

export type BuildDeps = {
  call: GaioCall; linkOpens(url: string): Promise<boolean | null>;
  /** Guarda o id assim que a regra existe, antes de publicar: uma queda no meio não cria outra. */
  saveWorkflowId(itemId: string, workflowId: string): Promise<void>;
};

/** Deixa a regra de um vídeo igual à DM aprovada, publicada e conferida. */
export async function buildRule(rule: RuleToBuild, deps: BuildDeps, now: number): Promise<BuildResult> {
  const { call } = deps;
  let id: string | null = null;
  try {
    if (rule.workflow_id && PROTECTED_WORKFLOWS.includes(rule.workflow_id)) return { kind: 'waiting' };
    if ((rule.material_keyword ?? '').trim().toLowerCase() !== rule.keyword.trim().toLowerCase()) {
      problem(`A palavra do material mudou depois da aprovação (${rule.keyword} → ${rule.material_keyword ?? 'nenhuma'}). A DM precisa ser aprovada de novo.`);
    }
    if (/\{\{/.test(gaioText(`${rule.dm_text} ${rule.comment_reply ?? ''}`))) problem('O texto aprovado tem um campo {{...}} que o Gaio não conhece.');

    const air = rule.scheduled_at ? Date.parse(rule.scheduled_at) : null;
    const aired = Boolean(rule.published_url) || (air !== null && air <= now);
    const postId = aired ? await findPost(rule, call) : null;
    if (!postId && rule.rule_stage === 'qualquer_post') {
      // Já ligada para qualquer post. Passou 1 h do horário e o Reels não apareceu: avisa.
      if (air === null ? aired : now > air + 60 * MIN) problem('O hub não achou o Reels no Instagram para limitar a regra a ele. Ela segue ligada em qualquer post, só com a palavra exata.');
      return { kind: 'waiting' };
    }

    const opens = await deps.linkOpens(rule.button_url);
    if (opens === null) return { kind: 'retry' };
    if (!opens) problem('O link do botão não abre para quem não tem conta. A regra não foi ligada.');

    id = await findWorkflowId(rule, call);
    if (id && PROTECTED_WORKFLOWS.includes(id)) return { kind: 'waiting' };
    const title = `comenta ${rule.keyword.trim()} (${rule.code})`;
    let current = id ? expectOk(await call('GET', `/workflows/${encodeURIComponent(id)}`), [404]) : null;
    if (current?.status === 404) problem('A regra relatada ao hub não existe mais no Gaio.');
    if (current && !String(current.body.title).includes(`(${rule.code})`)) problem(`A regra relatada ao hub não tem (${rule.code}) no título: o hub não mexe nela.`);
    if (current && (current.body.channel?.type !== 'instagram' || (current.body.channel.connection_id ?? GAIO_CONNECTION) !== GAIO_CONNECTION)) {
      problem('A regra relatada ao hub é de outra conta do Instagram.');
    }

    // Aberta a qualquer post, a mesma palavra em duas regras faria a errada responder.
    if (!postId) {
      const want = ruleDefinition(rule, null, null);
      const hit = expectOk(await call('POST', '/workflows/triggers/collisions', { channel: want.channel, trigger: want.trigger }));
      const others = ((hit.body.workflows as string[]) ?? []).filter((t) => !t.includes(`(${rule.code})`));
      if (others.length) problem(`A palavra ${rule.keyword} já é usada por outra regra ligada no Gaio: ${others.slice(0, 3).join(', ')}.`);
    }

    const want = ruleDefinition(rule, postId, await repliesList(rule.comment_reply, call));
    const description = `Ligada pelo hub. DM aprovada em ${rule.approved_at.slice(0, 10)}.`;
    if (!current) {
      const made = expectOk(await call('POST', '/workflows', { title, description, ...want, settings: { allow_concurrency: false, keep_run_in_progress: false, start_on_media: true } },
        { 'Idempotency-Key': `hub-dm-${rule.item_id}-${Date.parse(rule.approved_at)}` }));
      id = String(made.body.id);
      await deps.saveWorkflowId(rule.item_id, id);
      current = made;
    } else {
      if (id !== rule.workflow_id) await deps.saveWorkflowId(rule.item_id, id!);
      if (!matchesDefinition(current.body, want)) {
        current = expectOk(await call('PATCH', `/workflows/${id}`, { title, description, trigger: want.trigger, graph: want.graph }, { 'If-Match': etag(current) }));
      }
    }
    if (current.body.status !== 'published' || current.body.has_unpublished_changes) {
      expectOk(await call('POST', `/workflows/${id}/publish`, undefined, { 'If-Match': etag(current) }));
    }

    // Só conta como ligada depois de ler de volta.
    const back = expectOk(await call('GET', `/workflows/${id}`)).body;
    if (back.status !== 'published' || back.has_unpublished_changes) problem('O hub publicou a regra, mas o Gaio ainda mostra ela desligada ou com mudança pendente.');
    if (!matchesDefinition(back, want)) problem('A regra publicada no Gaio ficou diferente da DM aprovada.');
    return { kind: 'ready', workflow_id: id!, stage: postId ? 'post' : 'qualquer_post' };
  } catch (error) {
    if (error instanceof Stop) return error.result.kind === 'problem' && id ? { ...error.result, workflow_id: id } : error.result;
    return { kind: 'retry' };
  }
}

const etag = (reply: Reply) => reply.etag ?? `"${reply.body.revision}"`;
