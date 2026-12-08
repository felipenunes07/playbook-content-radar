// Nota Playbook (0 a 100) de uma ideia na votação: quanto ela tem a cara do
// que já funciona para a gente.
//
//   55%  Combina com o que performa: o quanto o tema parece com os posts do
//        Victor no LinkedIn, pesado pelo engajamento desses posts.
//   25%  Gosto do time: quanto o time aprovou ideias do mesmo tema.
//   20%  Tração no original: reações + comentários do post de origem.
//
// Os posts de origem costumam vir em inglês e os da Playbook em português,
// então os termos mais comuns do nicho são traduzidos antes de comparar.

const WEIGHTS = { fit: 0.55, team: 0.25, traction: 0.2 };

const STOPWORDS = new Set(`
a o e de da do das dos em no na nos nas um uma uns umas para pra por com sem que se mais menos como ao aos as os
eu voce voces ele ela nos eles elas meu minha seu sua isso isto esse essa este esta ja nao sim muito muita
the a an and or of to in on for with without is are was were be been it this that these those my your our
you we they he she i me us them how what why when your just from at by as into about not no yes more most
`.split(/\s+/).filter(Boolean));

// Termos do nicho em inglês -> raiz em português.
const TRANSLATE = {
  ai: 'ia', sales: 'vend', sell: 'vend', selling: 'vend', seller: 'vend', prospecting: 'prosp', prospect: 'prosp',
  prospects: 'prosp', outbound: 'prosp', leads: 'lead', agent: 'agent', agents: 'agent', founder: 'fund', founders: 'fund',
  marketing: 'marke', content: 'conte', post: 'post', posts: 'post', meeting: 'reuni', meetings: 'reuni',
  customer: 'clien', customers: 'clien', client: 'clien', clients: 'clien', team: 'time', teams: 'time',
  script: 'scrip', cold: 'frio', email: 'email', revenue: 'recei', growth: 'cresc', hiring: 'contr', skill: 'skill', skills: 'skill',
};

const KEEP_SHORT = new Set(['ia', 'ai', 'b2b', 'sdr', 'crm', 'cta', 'gtm', 'bdr']);

function tokens(text) {
  return String(text || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !STOPWORDS.has(w) && (w.length >= 3 || KEEP_SHORT.has(w)))
    .map((w) => TRANSLATE[w] || w.slice(0, 5));
}

function termFreq(text) {
  const tf = new Map();
  for (const t of tokens(text)) tf.set(t, (tf.get(t) || 0) + 1);
  return tf;
}

function weigh(tf, idf) {
  const vec = new Map();
  let norm = 0;
  for (const [t, n] of tf) {
    const w = (1 + Math.log(n)) * (idf.get(t) ?? idf.default);
    vec.set(t, w);
    norm += w * w;
  }
  return { vec, norm: Math.sqrt(norm) };
}

function cosine(a, b) {
  if (!a.norm || !b.norm) return 0;
  const [small, big] = a.vec.size < b.vec.size ? [a, b] : [b, a];
  let dot = 0;
  for (const [t, w] of small.vec) {
    const o = big.vec.get(t);
    if (o) dot += w * o;
  }
  return dot / (a.norm * b.norm);
}

function percentileRanks(values) {
  const sorted = [...values].sort((x, y) => x - y);
  const n = sorted.length;
  return values.map((v) => {
    if (n <= 1) return 0.5;
    let below = 0;
    while (below < n && sorted[below] < v) below += 1;
    return below / (n - 1);
  });
}

const ideaText = (idea) => [idea.title, idea.summary, idea.playbookAngle, idea.playbookAngle, idea.category].filter(Boolean).join(' ');

export function buildScoreContext({ playbookPosts = [], ideas = [], votes = [] }) {
  const docs = playbookPosts.map((p) => termFreq(`${p.hook || ''} ${p.hook || ''} ${p.content || ''}`));
  const df = new Map();
  for (const tf of docs) for (const t of tf.keys()) df.set(t, (df.get(t) || 0) + 1);
  const idf = new Map();
  for (const [t, n] of df) idf.set(t, Math.log((docs.length + 1) / (n + 1)) + 1);
  idf.default = Math.log(docs.length + 1) + 1;

  const perf = percentileRanks(playbookPosts.map((p) => Number(p.engagement_total) || 0));
  const posts = playbookPosts.map((p, i) => ({ post: p, perf: perf[i], v: weigh(docs[i], idf) }));

  const categoryOf = new Map(ideas.map((i) => [i.id, i.category || '']));
  const taste = new Map();
  for (const v of votes) {
    const cat = categoryOf.get(v.ideaId);
    if (!cat) continue;
    const t = taste.get(cat) || { points: 0, n: 0 };
    t.points += v.vote === 'like' ? 1 : v.vote === 'maybe' ? 0.5 : 0;
    t.n += 1;
    taste.set(cat, t);
  }

  return { idf, posts, taste };
}

export function scoreIdea(idea, ctx) {
  const v = weigh(termFreq(ideaText(idea)), ctx.idf);
  const ranked = ctx.posts
    .map((p) => ({ ...p, sim: cosine(v, p.v) }))
    .filter((p) => p.sim > 0)
    .sort((a, b) => b.sim - a.sim)
    .slice(0, 3);

  let fit = 0;
  if (ranked.length) {
    const relevance = Math.min(1, ranked[0].sim / 0.25);
    const simSum = ranked.reduce((s, p) => s + p.sim, 0);
    const perf = ranked.reduce((s, p) => s + p.sim * p.perf, 0) / simSum;
    fit = relevance * (0.6 + 0.4 * perf);
  }

  const t = ctx.taste.get(idea.category || '');
  const team = t ? (t.points + 1) / (t.n + 2) : 0.5;

  const engagement = (Number(idea.mockLikes) || 0) + (Number(idea.mockCommentsCount) || 0);
  const traction = Math.min(1, Math.log10(1 + engagement) / Math.log10(1 + 2000));

  const score = Math.round(100 * (WEIGHTS.fit * fit + WEIGHTS.team * team + WEIGHTS.traction * traction));
  return {
    score,
    parts: { fit, team, traction },
    teamVotes: t?.n ?? 0,
    closest: ranked[0]?.post ?? null,
  };
}

export function scoreLabel(score) {
  if (score >= 70) return 'Ótima para a Playbook';
  if (score >= 50) return 'Boa para a Playbook';
  if (score >= 30) return 'Pode render';
  return 'Pouco a ver com a gente';
}
