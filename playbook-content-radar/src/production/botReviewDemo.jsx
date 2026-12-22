// MODO DEMONSTRAÇÃO da revisão dos bots. Só existe no `npm run dev` com
// ?demo=bots (ver o fim de src/main.jsx); não entra no build de produção.
// Dados falsos em memória, sem Supabase. As respostas passam pela MESMA lógica
// da Edge Function (handleRoom em supabase/functions/_shared/productionRoom.ts);
// só o banco é simulado, com as regras das RPCs review_content_item,
// edit_content_text e
// request_content_derivative. As rotinas de webhook dos bots também são falsas:
// todo aviso "acorda" o bot (HTTP 200), sem rede.
// Abre o app completo, já na view 'bot-review'. Parâmetros: ?demo=bots&user=Felipe (padrão Victor).
import React from 'react';
import { RoomApiError } from './productionRoomApi.js';
import { DERIVATIVE_BOTS, handleRoom, RECORDING_BOT, RECORDING_KIND } from '../../supabase/functions/_shared/productionRoom.ts';
import { TEAM_MEMBERS } from '../teamConfig.js';
import victorPhoto from '../assets/victor.png';
import { createLinkedinReferencesApi, parseLinkedinLink, sortReferences } from './linkedinReferences.js';

// Vídeo de exemplo público (MDN, licença CC0).
const MP4 = 'https://developer.mozilla.org/shared-assets/videos/flower.mp4';
const YT = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
// PDF e GIF de exemplo públicos (amostra do pdf.js; Wikimedia Commons).
const PDF = 'https://mozilla.github.io/pdf.js/web/compressed.tracemonkey-pldi-09.pdf';
const GIF = 'https://upload.wikimedia.org/wikipedia/commons/2/2c/Rotating_earth_%28large%29.gif';

// Arte do post transacional do demo: grade de ferramentas, como o post real das 10 ferramentas.
const TOOLS = ['Claude', 'tl;dv', 'Workspace', 'ClickUp', 'pipedrive', 'APIFY', 'n8n', 'supabase', 'OpenRouter', 'Tracionei'];
const TOOL_COLORS = ['#d97757', '#1f2bd6', '#4285f4', '#7b68ee', '#1a7f3c', '#f4511e', '#ea4b71', '#3ecf8e', '#111827', '#0a84ff'];
const toolsArt = (() => {
  const cells = TOOLS.map((t, i) => {
    const x = 40 + (i % 5) * 204; const y = 300 + Math.floor(i / 5) * 230;
    return `<rect x="${x}" y="${y}" width="184" height="200" rx="22" fill="#fff" stroke="#e6e8ec"/><text x="${x + 92}" y="${y + 112}" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="${t.length > 8 ? 24 : 30}" fill="${TOOL_COLORS[i]}">${t}</text>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080"><rect width="1080" height="1080" fill="#f3f4f6"/><text x="540" y="170" text-anchor="middle" font-family="Arial" font-weight="bold" font-size="64" fill="#142033">As 10 ferramentas</text><text x="540" y="240" text-anchor="middle" font-family="Arial" font-size="38" fill="#6b7b8f">que mais usamos na Playbook Lab</text>${cells}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
})();
const layersArt = (() => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080"><rect width="1080" height="1080" fill="#f2f5f3"/>${[420, 320, 220].map((r, i) => `<circle cx="540" cy="470" r="${r}" fill="none" stroke="#cfd8d3" stroke-dasharray="${i === 0 ? '6 10' : '0'}"/>`).join('')}<circle cx="540" cy="470" r="120" fill="#dff3e8" stroke="#16a34a" stroke-width="6"/><text x="540" y="482" text-anchor="middle" font-family="Courier New" font-weight="bold" font-size="40" fill="#16a34a">CLAUDE.md</text><text x="90" y="960" font-family="Arial" font-size="64" fill="#142033">4 camadas</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
})();

// One-pager do cheat sheet do demo: página A4 em pé, com blocos para imprimir e rabiscar.
const onePagerArt = (title, rows, accent = '#0a66c2', paper = '#f6f8fa') => {
  const blocks = rows.map((r, i) => {
    const y = 330 + i * 330;
    return `<rect x="90" y="${y}" width="1060" height="290" rx="18" fill="#fff" stroke="#d5dbe3" stroke-width="3"/><text x="130" y="${y + 70}" font-family="Arial" font-weight="bold" font-size="44" fill="${accent}">${i + 1}. ${r}</text>${[0, 1, 2].map((l) => `<line x1="130" x2="1110" y1="${y + 140 + l * 50}" y2="${y + 140 + l * 50}" stroke="#e3e7ec" stroke-width="3"/>`).join('')}`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1754" viewBox="0 0 1240 1754"><rect width="1240" height="1754" fill="${paper}"/><text x="90" y="170" font-family="Arial" font-weight="bold" font-size="72" fill="#142033">${title}</text><text x="90" y="245" font-family="Arial" font-size="36" fill="#56687a">Imprima, rabisque e use na próxima reunião</text>${blocks}<text x="90" y="1700" font-family="Arial" font-size="30" fill="#8a97a6">@playbooklab · placeholder</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};
const oneOnOneArt = onePagerArt('One-on-one de vendas', ['Como foi a semana', 'Números do pipeline', 'Uma call para revisar', 'Próximo passo combinado']);
// CS02 como o CS03 de verdade: 5 opções de layout (PNG, order 0..4).
const CALL_ROWS = ['Abertura e agenda', 'Descoberta da dor', 'Próximo passo marcado', 'Nota e um ponto a treinar'];
const callReviewLayouts = [['#0a66c2', '#f6f8fa'], ['#0d8a5c', '#eef7f2'], ['#b25e00', '#fbf4ea'], ['#5b3aa8', '#f3effa'], ['#c8372b', '#fbefee']]
  .map(([accent, paper], i) => onePagerArt(`Monitoria de call · ${String.fromCharCode(65 + i)}`, CALL_ROWS, accent, paper));

const SLIDE_COLORS = ['#0a66c2', '#142033', '#0d8a5c', '#b25e00', '#5b3aa8', '#c8372b', '#0a66c2'];
const SLIDE_TEXT = [
  'Cursor 3 mudou', 'O modo agente', 'Antes: 1 arquivo', 'Agora: o repo todo',
  'Onde ainda erra', 'Como usar amanhã', 'Salva este post',
];
const slide = (i, total = 7, prefix = '') => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
<rect width="1080" height="1350" fill="${SLIDE_COLORS[i % SLIDE_COLORS.length]}"/>
<text x="90" y="200" font-family="Arial" font-size="56" fill="#ffffffaa">${prefix}${i + 1}/${total}</text>
<text x="90" y="640" font-family="Arial" font-weight="bold" font-size="84" fill="#fff">${SLIDE_TEXT[i % SLIDE_TEXT.length]}</text>
<text x="90" y="1240" font-family="Arial" font-size="44" fill="#ffffffcc">@playbooklab · placeholder</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

const COVER_COLORS = ['#142033', '#0a66c2', '#0d8a5c', '#b25e00', '#c8372b'];
const COVER_TEXT = ['O Cursor 3 mudou tudo', 'Parei de abrir 12 abas', 'O agente lê o repo', 'Cursor 3: vale a pena?', '7 coisas do Cursor 3'];
const coverSvg = (i) => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350" viewBox="0 0 1080 1350">
<rect width="1080" height="1350" fill="${COVER_COLORS[i]}"/>
<text x="90" y="200" font-family="Arial" font-size="52" fill="#ffffffaa">CAPA ${String.fromCharCode(65 + i)}</text>
<text x="90" y="660" font-family="Arial" font-weight="bold" font-size="96" fill="#fff">${COVER_TEXT[i]}</text>
<text x="90" y="1240" font-family="Arial" font-size="44" fill="#ffffffcc">@playbooklab · placeholder</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
};

const ids = {
  diagrama: 'dddddddd-0001-4ddd-8ddd-dddddddddddd',
  noticia: 'dddddddd-0002-4ddd-8ddd-dddddddddddd',
  roteiro: '11111111-1111-4111-8111-111111111111',
  reels: '22222222-2222-4222-8222-222222222222',
  carrossel: '33333333-3333-4333-8333-333333333333',
  video: '44444444-4444-4444-8444-444444444444',
  repos: 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
  tweet: '55555555-5555-4555-8555-555555555555',
  avatar: '66666666-6666-4666-8666-666666666666',
  r03tweet: '77777777-7777-4777-8777-777777777777',
  roteiro05: '88888888-8888-4888-8888-888888888888',
  leadMagnet: '99999999-9999-4999-8999-999999999990',
  transacional: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
  transacional2: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
  fundo: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf1',
  fundo2: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf2',
  fundoPub: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaf0',
  agendado: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
  scTopo: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
  scMeio: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2',
  scFundo: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee3',
  cheat: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
  cheat2: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
  cheatOk: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd0',
  youtube: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1',
};

const ago = (h) => new Date(Date.now() - h * 3600_000).toISOString();

// Variações de copy do post de fundo de funil (o bot manda de 2 a 4).
const FUNNEL_OPTIONS = [
  'Seu time comercial perde 2 horas por dia preenchendo CRM.\n\nNa semana passada montamos para um partner um agente que lê a reunião, preenche o CRM e já deixa o follow-up pronto.\n\nResultado em 30 dias: 9 horas por semana de volta para cada vendedor.\n\nSe você lidera um time comercial de 5 pessoas ou mais, me chama aqui na DM.',
  'Quanto custa um vendedor preenchendo CRM?\n\nFizemos a conta com um partner: 2 horas por dia, por pessoa. Num time de 8, é um vendedor inteiro parado.\n\nMontamos um agente que escuta a reunião e preenche tudo sozinho. Em 30 dias, 9 horas por semana voltaram para cada vendedor.\n\nQuer a mesma conta para o seu time? Me manda CRM na DM que eu faço com você.',
  'Ninguém entrou em vendas para preencher planilha.\n\nMesmo assim, é o que mais ocupa o dia do seu time.\n\nUm agente de IA resolve isso: lê a reunião, atualiza o CRM, escreve o follow-up.\n\nAgenda 30 minutos comigo e eu te mostro rodando. Link nos comentários.',
];

// URL "assinada" do demo: o path do bucket aponta para um arquivo público.
const FILES = {};
const stored = (path, url, extra) => { FILES[path] = url; return { provider: 'storage', path, ...extra }; };

// Dia que vem daqui a n dias, às 11h de Brasília (14h UTC).
const daysAhead = (n) => {
  const d = new Date(Date.now() + n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
  return { day: d, at: `${d}T14:00:00.000Z` };
};

function seed() {
  const slot = daysAhead(3);
  const items = [
    {
      id: ids.agendado, code: 'R19', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R19 - Claude Wrapped (Reels)',
      status: 'Agendado', platform: 'Instagram', version: 2, publish_date: slot.day, publish_time: '11:00', scheduled_at: slot.at,
      created_at: ago(40), updated_at: ago(2), parent_id: null, script: null,
      caption: 'Agora dá pra ver a sua retrospectiva do ano no Claude.\n\nComente RETROSPECTIVA que eu te mando o passo a passo.',
      source_links: [], inspiration: [],
      attachments: [stored('items/r19/v2/final.mp4', MP4, { kind: 'video', mime: 'video/mp4', order: 0, width: 1080, height: 1920 })],
    },
    {
      id: ids.reels, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03 - O que muda no Cursor 3 (Reels)',
      status: 'Aguardando Victor', platform: 'Instagram', version: 2, publish_date: null, created_at: ago(30), updated_at: ago(1),
      parent_id: ids.roteiro, script: null,
      caption: 'O Cursor 3 agora edita o repositório inteiro. Testei por uma semana: o que melhorou, onde ainda erra e como usar amanhã.\n\nComente CURSOR que eu te mando o passo a passo.',
      source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }],
      inspiration: [{ url: 'https://www.instagram.com/reel/DfeW3F8PIsk/', platform: 'Instagram', posted_at: '2026-11-28', views: 182000, creator: 'nick_saraev' }],
      attachments: [
        stored('items/r03/v2/final.mp4', MP4, { kind: 'video', mime: 'video/mp4', order: 0, width: 1080, height: 1920 }),
        ...Array.from({ length: 3 }, (_, i) => stored(`items/r03/v2/capa-${i + 1}.png`, coverSvg(i), { kind: 'image', mime: 'image/png', order: i, width: 1080, height: 1350, role: 'cover_option' })),
      ],
    },
    {
      id: ids.roteiro, code: 'R03', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R03 - O que muda no Cursor 3',
      status: 'Aprovado', platform: 'Instagram', version: 1, publish_date: '2026-12-10', created_at: ago(52), updated_at: ago(48), parent_id: null,
      script: 'GANCHO (0-3s): "O Cursor 3 acabou de fazer meu time parar de abrir 12 abas."\n\nCORPO:\n1. Antes: a IA via um arquivo por vez.\n2. Agora: o modo agente lê o repositório inteiro e propõe a mudança em vários arquivos.\n3. Onde ainda erra: migração de banco e testes que dependem de rede.\n\nCTA: "Comente CURSOR que eu te mando o passo a passo."',
      caption: 'Cursor 3: o que mudou de verdade (e onde ainda erra).',
      source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }, { url: 'https://github.com/getcursor/cursor', label: 'GitHub' }],
      inspiration: [
        { url: 'https://www.instagram.com/reel/DfeW3F8PIsk/', platform: 'Instagram', posted_at: '2026-11-28', views: 182000, creator: 'nick_saraev' },
        { url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', platform: 'YouTube', posted_at: '2026-11-25', views: 1240000 },
      ],
      attachments: [],
    },
    // Pedido do Victor a partir do roteiro R03, já entregue pelo bot (mesmo code).
    {
      id: ids.r03tweet, code: 'R03', content_kind: 'post_tweet', origin_bot: 'Carrossel Twitter', title: 'R03 - post tweet do Cursor 3',
      status: 'Aguardando Victor', platform: 'Instagram', version: 1, publish_date: '2026-12-11', created_at: ago(2), updated_at: ago(2),
      parent_id: ids.roteiro, script: null, caption: 'O Cursor 3 parou de ler um arquivo por vez. Agora ele lê o repositório inteiro.',
      source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }], inspiration: [],
      attachments: [stored('items/r03t/v1/1.png', slide(0, 1, 'Tweet '), { kind: 'image', mime: 'image/png', order: 0, width: 1080, height: 1350 })],
    },
    // Roteiro novo, sem nada pedido ainda: dá para pedir post tweet e Reels com avatar.
    {
      id: ids.roteiro05, code: 'R05', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R05 - 3 atalhos do Claude Code',
      status: 'Aguardando Victor', platform: 'Instagram', version: 1, publish_date: '2026-12-14', created_at: ago(4), updated_at: ago(4), parent_id: null,
      script: 'GANCHO (0-3s): "Três atalhos do Claude Code que eu uso todo dia."\n\n1. /clear entre tarefas.\n2. Esc duas vezes para voltar.\n3. # para salvar uma regra na memória.\n\nCTA: "Salva para testar amanhã."',
      caption: '3 atalhos do Claude Code que economizam meu dia.',
      source_links: [{ url: 'https://docs.claude.com/pt-BR/docs/claude-code/overview', label: 'Documentação' }], inspiration: [{ url: 'https://www.instagram.com/reel/DgfFWcCMSXX/', platform: 'Instagram', posted_at: '2026-12-01', views: 96000, creator: 'nateherkai' }],
      attachments: [],
    },
    {
      id: ids.transacional, code: 'T01', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'As 10 ferramentas da Playbook Lab',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 1, publish_date: null, created_at: ago(1), updated_at: ago(1), parent_id: null,
      script: null,
      caption: 'Essas são as 10 ferramentas que mais usamos aqui na Playbook Lab.\nCom elas mantemos a agência enxuta e extremamente produtiva.\n\n↳ Claude\nÉ o cérebro da operação. Todo mundo no time usa, independente da área.\n\n↳ n8n\nUsamos pra entregar a maioria dos projetos para clientes.\n\n↳ Supabase\nQuando uma ideia precisa virar app interno, dashboard ou base de dados.\n\nTem alguma outra ferramenta que eu deveria estar usando? Comenta aí.',
      source_links: [], inspiration: [],
      // Sem GIF ainda: o bot mandou 4 estilos e espera o Victor escolher um.
      attachments: [toolsArt, layersArt, toolsArt, layersArt].map((art, i) => stored(`items/t01/v1/estilo${i + 1}.png`, art, { kind: 'image', mime: 'image/png', order: i + 1, role: 'cover_option', width: 1080, height: 1080 })),
    },
    {
      id: ids.transacional2, code: 'T02', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'Second Brain em 4 camadas',
      status: 'Aprovado', platform: 'LinkedIn', version: 2, publish_date: null, created_at: ago(30), updated_at: ago(6), parent_id: null,
      script: null,
      caption: 'Meu maior problema com o Claude era a falta de contexto entre as sessões.\n\nHoje eu enxergo o Second Brain em 4 camadas:\n\n1. CLAUDE.md → DNA\n2. Memória → percepção\n3. Skills + rotinas → ação\n4. Conectores + MCPs → integração',
      source_links: [], inspiration: [],
      attachments: [stored('items/t02/v2/camadas.gif', layersArt, { kind: 'image', mime: 'image/gif', order: 0, width: 1080, height: 1080 })],
    },
    {
      id: ids.fundo, code: 'F01', content_kind: 'post_linkedin_fundo', origin_bot: 'LinkedIn Fundo de Funil', title: 'Seu time comercial perde 2 horas por dia no CRM',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 1, publish_date: null, created_at: ago(2), updated_at: ago(2), parent_id: null,
      script: null,
      caption: FUNNEL_OPTIONS[1],
      caption_options: FUNNEL_OPTIONS,
      meta: { angulo: 'Dor operacional (tempo perdido no CRM)', modelo: 'Caso + resultado + convite', pedido: 'DM' },
      source_links: [],
      inspiration: [{
        url: 'https://www.linkedin.com/feed/update/urn:li:activity:7425192361544171520', platform: 'LinkedIn', creator: 'gteijeira',
        author: 'Gabriel Teijeira', posted_at: '2026-11-20', views: null, model: 'Caso + resultado + convite',
        excerpt: 'Meu time comercial gastava 1 dia por semana atualizando o CRM.\n\nColocamos um agente pra fazer isso depois de cada call. Em 3 semanas, o pipeline ficou em dia sem ninguém pedir.\n\nSe você quer ver como funciona, comenta CRM que eu te mostro.',
      }],
      // Como o F01 de verdade: só opções de imagem (role cover_option), sem GIF.
      attachments: [layersArt, toolsArt].map((art, i) => stored(`items/f01/v1/imagem${i + 1}.png`, art, { kind: 'image', mime: 'image/png', order: i + 1, role: 'cover_option', width: 1080, height: 1080 })),
    },
    {
      id: ids.fundo2, code: 'F02', content_kind: 'post_linkedin_fundo', origin_bot: 'LinkedIn Fundo de Funil', title: 'Diagnóstico de 30 minutos do processo comercial',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 2, publish_date: null, created_at: ago(1.5), updated_at: ago(1.5), parent_id: null,
      script: null,
      caption: 'Quase todo time comercial que eu converso tem o mesmo problema: o vendedor vende de dia e preenche planilha de noite.\n\nEsse mês eu abri 5 horários para um diagnóstico de 30 minutos. Eu olho o seu processo e te mostro onde um agente de IA tira trabalho do time.\n\nSem apresentação comercial. Se fizer sentido, a gente conversa depois.\n\nQuer um dos horários? Me manda DIAGNÓSTICO aqui na DM.',
      caption_options: [],
      meta: { angulo: 'Oferta direta', modelo: 'Convite com escassez', pedido: 'Diagnóstico' },
      source_links: [], inspiration: [], attachments: [],
    },
    {
      id: ids.fundoPub, code: 'F00', content_kind: 'post_linkedin_fundo', origin_bot: 'LinkedIn Fundo de Funil', title: 'O follow-up que ninguém faz',
      status: 'Published', platform: 'LinkedIn', version: 1, publish_date: '2026-12-08', created_at: ago(90), updated_at: ago(70), parent_id: null,
      script: null, published_url: 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001', conversations_opened: 4,
      caption: '80% das vendas pedem 5 follow-ups. A maioria dos vendedores desiste no segundo.\n\nA gente colocou um agente que faz o terceiro, o quarto e o quinto por eles.\n\nQuer ver rodando? Me chama na DM.',
      caption_options: [], meta: { angulo: 'Dado de mercado', modelo: 'Número + solução', pedido: 'DM' },
      source_links: [], inspiration: [], attachments: [],
    },
    {
      id: ids.cheat, code: 'CS01', content_kind: 'cheat_sheet', origin_bot: 'Cheat Sheet', title: 'One-on-one com o time de vendas',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 1, publish_date: null, created_at: ago(1), updated_at: ago(1), parent_id: null,
      script: null,
      caption: 'O one-on-one com vendedor vira conversa solta quando não tem roteiro.\n\nEste é o que eu uso: 4 blocos, 30 minutos, uma folha.\n\nImprime, rabisca e me conta se mudou alguma coisa na sua semana.',
      source_links: [], inspiration: [],
      attachments: [
        stored('items/cs01/v1/one-on-one.pdf', PDF, { kind: 'document', mime: 'application/pdf', order: 0, size: 1_048_576 }),
        stored('items/cs01/v1/one-on-one.png', oneOnOneArt, { kind: 'image', mime: 'image/png', order: 1, width: 1240, height: 1754 }),
      ],
    },
    {
      id: ids.cheat2, code: 'CS02', content_kind: 'cheat_sheet', origin_bot: 'Cheat Sheet', title: 'Monitoria de call em uma folha',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 1, publish_date: null, created_at: ago(3), updated_at: ago(3), parent_id: null,
      script: null, caption: 'A planilha de monitoria de call que o gestor preenche ouvindo a gravação.',
      source_links: [], inspiration: [],
      attachments: callReviewLayouts.map((art, i) => stored(`items/cs02/v1/CS02-${String.fromCharCode(65 + i)}.png`, art, { kind: 'image', mime: 'image/png', order: i, width: 1240, height: 1754 })),
    },
    {
      id: ids.cheatOk, code: 'CS00', content_kind: 'cheat_sheet', origin_bot: 'Cheat Sheet', title: 'Checklist de qualificação BANT',
      status: 'Aprovado', platform: 'LinkedIn', version: 2, publish_date: null, created_at: ago(50), updated_at: ago(20), parent_id: null,
      script: null, caption: 'Quatro perguntas antes de marcar a segunda reunião.',
      source_links: [], inspiration: [],
      attachments: [stored('items/cs00/v2/bant.png', onePagerArt('Qualificação BANT', ['Budget', 'Authority', 'Need', 'Timing']), { kind: 'image', mime: 'image/png', order: 0, width: 1240, height: 1754 })],
    },
    // YouTube: 5 capas e 5 títulos de um vídeo longo (capas reais do canal, para ver o tamanho certo).
    {
      id: ids.youtube, code: 'NI-0A1B2C3D', content_kind: 'capa_youtube', origin_bot: 'YouTube', title: 'Prospecção com IA: a estratégia nova',
      status: 'Aguardando Victor', platform: 'YouTube', version: 1, publish_date: null, created_at: ago(0.5), updated_at: ago(0.5), parent_id: null,
      script: null, caption: 'Prospectar é difícil, até você aprender essa estratégia.',
      caption_options: [
        'Prospectar é difícil, até você aprender essa estratégia.',
        'A nova prospecção: como eu acho cliente com IA (sem tráfego pago)',
        'Encontre clientes que precisam do seu serviço AGORA (Claude + Google Maps)',
        'Faturei R$750k prospectando com essa estratégia',
        'Pare de prospectar no escuro: o método que eu uso com Claude',
      ],
      source_links: [{ url: 'https://www.youtube.com/watch?v=kd7ZMWgGAEk', label: 'Vídeo bruto' }], inspiration: [],
      attachments: ['kd7ZMWgGAEk', 'YFSUASAKMO8', 'kDMQ-F4p1WI', 'lobiqN1XDH8', 'uiQCkx1ePD8'].map((v, i) => stored(`items/yt01/v1/capa-${i + 1}.jpg`, `https://i.ytimg.com/vi/${v}/maxresdefault.jpg`, { kind: 'image', mime: 'image/jpeg', role: 'cover_option', order: i + 1, width: 1280, height: 720 })),
    },
    // Segundo Cérebro: um conteúdo de cada etapa, um de cada formato.
    {
      id: ids.scTopo, code: 'SC01', content_kind: 'post_linkedin', origin_bot: 'Segundo Cérebro', funnel_stage: 'topo', title: 'Você reexplica seu negócio para a IA todo dia',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 1, publish_date: null, created_at: ago(1.5), updated_at: ago(1.5), parent_id: null,
      script: null,
      caption: 'Toda conversa nova com a IA começa do zero.\nVocê cola o contexto, explica o cliente, explica o tom. De novo.\n\nO problema não é o prompt. É que a IA não tem memória do seu negócio.\n\nUm segundo cérebro resolve isso: a IA lê os seus arquivos antes de responder.\n\nQuantas vezes por semana você reexplica o seu contexto?',
      source_links: [], inspiration: [],
      attachments: [stored('items/sc01/v1/post.png', layersArt, { kind: 'image', mime: 'image/png', order: 0, width: 1080, height: 1080 })],
    },
    {
      id: ids.scMeio, code: 'SC02', content_kind: 'carrossel', origin_bot: 'Segundo Cérebro', funnel_stage: 'meio', title: 'As 4 partes de um segundo cérebro que não apodrece',
      status: 'Aguardando Victor', platform: 'Instagram', version: 1, publish_date: null, created_at: ago(2.5), updated_at: ago(2.5), parent_id: null,
      script: null, caption: 'Memória, rotinas, manutenção e painel. Salva para montar o seu.',
      source_links: [{ url: 'https://cursosegundocerebro.playbooklab.com.br/', label: 'Curso Segundo Cérebro' }], inspiration: [],
      attachments: Array.from({ length: 5 }, (_, i) => stored(`items/sc02/v1/${i + 1}.png`, slide(i), { kind: 'image', mime: 'image/png', order: i, width: 1080, height: 1350 })),
    },
    {
      id: ids.scFundo, code: 'SC03', content_kind: 'roteiro', origin_bot: 'Segundo Cérebro', funnel_stage: 'fundo', title: 'Em uma tarde: o cérebro que opera o seu negócio',
      status: 'Ajustar', platform: 'Instagram', version: 1, publish_date: null, created_at: ago(6), updated_at: ago(4), parent_id: null,
      script: 'GANCHO (0-3s): Eu montei o cérebro que opera meu negócio em uma tarde.\n\nMostra o painel rodando, a memória e uma rotina disparando.\n\nCTA: comenta CÉREBRO que eu te mando o link do intensivo.',
      caption: 'Comenta CÉREBRO e eu te mando o link.',
      source_links: [{ url: 'https://cursosegundocerebro.playbooklab.com.br/', label: 'Curso Segundo Cérebro' }], inspiration: [], attachments: [],
    },
    // PlaybookLab: os dois bots do Instagram da Playbook Lab.
    {
      id: ids.diagrama, code: 'RD-2026-12-22', content_kind: 'reels_editado', origin_bot: 'Reels Diagrama', title: 'RD - Como um agente de IA decide o próximo passo',
      status: 'Aguardando Victor', platform: 'Instagram', version: 1, publish_date: null, created_at: ago(2), updated_at: ago(2), parent_id: null, script: null,
      caption: 'Um agente de IA não "pensa": ele lê o pedido, escolhe uma ferramenta e confere o resultado. O diagrama mostra o ciclo inteiro.\n\nSalva para rever depois.',
      source_links: [{ url: 'https://www.anthropic.com/engineering/building-effective-agents', label: 'Building effective agents' }], inspiration: [],
      attachments: [
        stored('items/rd/v1/final.mp4', MP4, { kind: 'video', mime: 'video/mp4', order: 0, width: 1080, height: 1920 }),
        stored('items/rd/v1/capa.png', coverSvg(1), { kind: 'image', mime: 'image/png', order: 1, width: 1080, height: 1920 }),
      ],
    },
    {
      id: ids.noticia, code: 'CN-2026-12-22', content_kind: 'carrossel', origin_bot: 'Carrossel Noticia', title: 'CN - A notícia de IA da semana em 6 slides',
      status: 'Aguardando Victor', platform: 'Instagram', version: 1, publish_date: null, created_at: ago(1), updated_at: ago(1), parent_id: null, script: null,
      caption: 'O que mudou nesta semana e o que isso muda para quem usa IA no trabalho.\n\nQual slide te surpreendeu?',
      source_links: [{ url: 'https://example.com/noticia', label: 'Fonte da notícia' }], inspiration: [],
      attachments: Array.from({ length: 6 }, (_, i) => stored(`items/cn/v1/${i + 1}.png`, slide(i), { kind: 'image', mime: 'image/png', order: i, width: 1080, height: 1350 })),
    },
    {
      id: ids.carrossel, code: 'C12', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', title: 'C12 - Cursor 3 em 7 slides',
      status: 'Aguardando Victor', platform: 'Instagram', version: 1, publish_date: '2026-12-12', created_at: ago(5), updated_at: ago(5), parent_id: null,
      script: null, caption: 'Salva para ler depois. Qual slide te surpreendeu?',
      source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }],
      inspiration: [{ url: 'https://x.com/someone/status/1', platform: 'X', posted_at: '2026-11-30', views: 54000 }],
      attachments: [
        ...Array.from({ length: 7 }, (_, i) => stored(`items/c12/v1/${i + 1}.png`, slide(i), { kind: 'image', mime: 'image/png', order: i, width: 1080, height: 1350 })),
        ...Array.from({ length: 5 }, (_, i) => stored(`items/c12/v1/capa-${i + 1}.png`, coverSvg(i), { kind: 'image', mime: 'image/png', order: i, width: 1080, height: 1350, role: 'cover_option' })),
      ],
    },
    {
      id: ids.video, code: 'V01', content_kind: 'video_longo', origin_bot: 'Showrunner', title: 'V01 - Tutorial completo do Cursor 3',
      status: 'Aguardando Victor', platform: 'YouTube', version: 1, publish_date: '2026-12-15', created_at: ago(3), updated_at: ago(3), parent_id: null,
      script: 'Abertura, 3 blocos de demonstração e fechamento com CTA para a newsletter.', caption: 'Tutorial completo do Cursor 3, do zero.',
      source_links: [], inspiration: [],
      attachments: [{ kind: 'link', provider: 'youtube', url: YT, cover_url: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg', order: 0 }],
    },
    {
      id: ids.repos, code: 'RS-2026-12-09', content_kind: 'video_longo', origin_bot: 'Repositórios da Semana', title: 'Repositórios da Semana #02',
      status: 'Aguardando Victor', platform: 'YouTube', version: 1, publish_date: null, created_at: ago(5), updated_at: ago(5), parent_id: null,
      script: 'Os repositórios da semana, um por bloco, com a demonstração de cada um.', caption: 'Repositórios da Semana #02.',
      source_links: [], inspiration: [],
      attachments: [{ kind: 'link', provider: 'youtube', url: YT, cover_url: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg', order: 0 }],
    },
    {
      id: ids.avatar, code: 'R04', content_kind: 'reels_avatar', origin_bot: 'Reels Avatar', title: 'R04 - 3 prompts que eu uso todo dia',
      status: 'Ajustar', platform: 'Instagram', version: 1, publish_date: null, created_at: ago(20), updated_at: ago(18), parent_id: null,
      script: null, caption: '3 prompts que eu uso todo dia.', source_links: [], inspiration: [],
      attachments: [stored('items/r04/v1/avatar.mp4', MP4, { kind: 'video', mime: 'video/mp4', order: 0 })],
    },
    {
      id: ids.leadMagnet, code: 'LM-0A1B2C3D', content_kind: 'roteiro', origin_bot: 'Lead Magnet', title: 'LM - Guia do SDR com IA',
      status: 'Aguardando Victor', platform: 'LinkedIn', version: 1, publish_date: null, created_at: ago(2), updated_at: ago(2), parent_id: null,
      script: 'Guia do SDR com IA\n\n1. Monte a lista com o ICP.\n2. Escreva a primeira mensagem com o contexto do lead.\n3. Siga em 3 toques.',
      caption: 'Montei o guia que eu queria ter quando comecei a prospectar com IA.\n\nComente SDR que eu te mando.',
      source_links: [{ url: 'https://www.linkedin.com/posts/exemplo', label: 'Post original' }], inspiration: [],
      attachments: [
        stored('items/lm/v1/guia.pdf', PDF, { kind: 'document', mime: 'application/pdf', size: 1_016_315, order: 0 }),
        stored('items/lm/v1/demo.gif', GIF, { kind: 'image', mime: 'image/gif', order: 1 }),
      ],
    },
    {
      id: ids.tweet, code: 'T07', content_kind: 'post_tweet', origin_bot: 'Carrossel Twitter', title: 'T07 - "IA não substitui dev"',
      status: 'Reprovado', platform: 'Instagram', version: 1, publish_date: null, created_at: ago(70), updated_at: ago(60), parent_id: null,
      script: null, caption: 'IA não substitui dev. Substitui quem não usa IA.', source_links: [], inspiration: [],
      attachments: [stored('items/t07/v1/1.png', slide(6, 1, 'Tweet '), { kind: 'image', mime: 'image/png', order: 0 })],
    },
  ];
  const versions = [{
    item_id: ids.transacional2, version: 1, created_by: 'Post LinkedIn', created_at: ago(28),
    snapshot: {
      title: 'Second Brain em 4 camadas', script: null,
      caption: 'O Claude esquece tudo entre uma sessão e outra.\n\nPor isso eu organizo o Second Brain em camadas:\n\n1. CLAUDE.md\n2. Memória\n3. Skills\n4. Contexto\n\nQual delas você já usa?',
      source_links: [],
      attachments: [stored('items/t02/v1/camadas.gif', toolsArt, { kind: 'image', mime: 'image/gif', order: 0, width: 1080, height: 1080 })],
    },
  }, {
    item_id: ids.reels, version: 1, created_by: 'Reels Editor', created_at: ago(20),
    snapshot: {
      title: 'R03 - O que muda no Cursor 3 (Reels)', script: null, publish_date: '2026-12-10',
      caption: 'O Cursor 3 agora edita o repositório inteiro. Testei por uma semana: o que melhorou e onde ainda erra.\n\nLink na bio.',
      source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }],
      attachments: [stored('items/r03/v1/rascunho.mp4', MP4, { kind: 'video', mime: 'video/mp4', order: 0 })],
    },
  }];
  const reviews = [
    { id: 'rv-1', item_id: ids.reels, version: 1, decision: 'adjust', comment: 'Corta os 3 primeiros segundos (tela preta) e troca o CTA: "comente CURSOR" em vez de "link na bio".', reviewer: 'Victor', created_at: ago(22) },
    { id: 'rv-2', item_id: ids.roteiro, version: 1, decision: 'approve', comment: null, reviewer: 'Victor', created_at: ago(48) },
    { id: 'rv-3', item_id: ids.avatar, version: 1, decision: 'adjust', comment: 'O avatar está falando rápido demais. Reduz 10% a velocidade.', reviewer: 'Felipe', created_at: ago(18) },
    // F02 voltou do ajuste (v2): na fila, fica no bloco "Voltaram do ajuste".
    { id: 'rv-5', item_id: ids.fundo2, version: 1, decision: 'adjust', comment: 'Tira o "sem apresentação comercial", soa defensivo.', reviewer: 'Victor', created_at: ago(3) },
    { id: 'rv-4', item_id: ids.tweet, version: 1, decision: 'reject', comment: 'Frase batida, já postamos algo parecido em outubro.', reviewer: 'Victor', created_at: ago(60) },
  ];
  // R03: post tweet pedido e entregue; Reels com avatar pedido e aguardando. R05: nada pedido.
  const requests = [
    { id: 'aaaaaaaa-0001-4aaa-8aaa-aaaaaaaaaaaa', source_item_id: ids.roteiro, target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: 'Só a frase do gancho.', requested_by: 'Victor', created_at: ago(8) },
    { id: 'aaaaaaaa-0002-4aaa-8aaa-aaaaaaaaaaaa', source_item_id: ids.roteiro, target_kind: 'reels_avatar', target_bot: 'Reels Avatar', comment: 'Mesmo gancho, versão de 30 segundos.', requested_by: 'Victor', created_at: ago(1) },
  ];
  // Andamento que os bots marcaram (set_progress da production-inbox).
  const progress = [
    { item_id: ids.reels, version: 1, bot: 'Reels Editor', status: 'recebido', message: null, created_at: ago(21.5) },
    { item_id: ids.reels, version: 1, bot: 'Reels Editor', status: 'em_producao', message: 'Cortando a tela preta e trocando o CTA.', created_at: ago(21) },
    { item_id: ids.avatar, version: 1, bot: 'Reels Avatar', status: 'recebido', message: null, created_at: ago(17) },
    { item_id: ids.avatar, version: 1, bot: 'Reels Avatar', status: 'bloqueado', message: 'O HeyGen só aceita velocidade 0,9 ou 1,0. Posso usar 0,9?', created_at: ago(3) },
  ];
  const materials = { [ids.agendado]: { notion_url: 'https://www.notion.so/claude-wrapped', keyword: 'RETROSPECTIVA', version: 1, delivered_at: ago(30), delivered_by: 'Instagram Magnet' } };
  const automations = { [ids.agendado]: { tool: 'Gaio', workflow_id: 'wf-r19', keyword: 'RETROSPECTIVA', dm_text: 'Oi, {{first_name}}! Aqui está o passo a passo.', button_label: 'Abrir material', button_url: 'https://www.notion.so/claude-wrapped', comment_reply: 'Te mandei no Direct!', scope: 'post', status: 'ligado', reported_by: 'Social Media', updated_at: ago(5) } };
  const materialEvents = [{ item_id: ids.agendado, kind: 'agendar', actor: 'Felipe', comment: `${slot.day} 11:00`, notion_url: null, keyword: null, notified: true, created_at: ago(2) }];
  const ruleChecks = { [ids.agendado]: { problem: null, checked_at: ago(0.2) } };
  return { items, versions, reviews, requests, progress, resets: [], notes: [], materials, materialEvents, automations, ruleChecks, approvals: {}, videoSchedules: {}, dmAutopilot: { enabled: true, updated_by: 'Felipe', updated_at: ago(5) } };
}

// Mesma regra da view v_content_news (migração 20261205130000).
function newsRows(db, since) {
  const byId = Object.fromEntries(db.items.map((i) => [i.id, i]));
  const base = (i) => ({ item_id: i.id, code: i.code, content_kind: i.content_kind, origin_bot: i.origin_bot, title: i.title });
  const rows = [
    ...db.items.filter((i) => i.origin_bot).map((i) => ({ ...base(i), kind: 'nova_versao', version: 1, at: i.created_at, detail: null })),
    ...db.versions.map((v) => ({ ...base(byId[v.item_id]), kind: 'nova_versao', version: v.version + 1, at: v.created_at, detail: null })),
    ...db.items.filter((i) => i.origin_bot && ['Agendado', 'Published'].includes(i.status)).map((i) => ({
      ...base(i), kind: i.status === 'Agendado' ? 'agendado' : 'publicado', version: i.version,
      at: i.status_changed_at || i.updated_at, detail: i.status === 'Agendado' ? i.scheduled_at : i.published_url,
    })),
    ...db.progress.filter((p) => p.status === 'bloqueado').map((p) => ({ ...base(byId[p.item_id]), kind: 'bloqueado', version: p.version, at: p.created_at, detail: p.message })),
  ];
  return rows.filter((r) => r.at > since).sort((a, b) => b.at.localeCompare(a.at));
}

const STATUS_AFTER = { approve: 'Aprovado', adjust: 'Ajustar', reject: 'Reprovado' };
const dbError = (code, message) => Object.assign(new Error(message), { code });

// Foto falsa de criador para a demonstração (um círculo com as iniciais).
const creatorFace = (initials, color) => `data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${color}"/><text x="32" y="41" font-family="Arial" font-size="24" font-weight="700" fill="#fff" text-anchor="middle">${initials}</text></svg>`,
)}`;

export function createDemoRoomApi() {
  const db = seed();
  // O carrossel C12 simula o conflito: na primeira decisão o bot "acaba de
  // mandar" a versão 2, e a tela precisa avisar e recarregar.
  let conflictPending = true;
  // Vídeos que o Victor "subiu" no demo: path -> { size, mime, url local }.
  const uploaded = {};
  const publications = [];

  const deps = {
    async listItems(filters) {
      return db.items
        .filter((i) => i.origin_bot && Object.entries(filters).every(([k, v]) => (k === 'origin_bots' ? v.includes(i.origin_bot) : i[k] === v)))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
    },
    async facetRows() { return db.items.filter((i) => i.origin_bot); },
    async recordedItemIds() {
      return db.requests.filter((r) => r.target_kind === RECORDING_KIND).map((r) => r.source_item_id);
    },
    async recordingResets() { return db.resets; },
    async getEditNotes(itemId, version) {
      return db.notes.filter((n) => n.item_id === itemId && n.version === version && !n.sent_at)
        .sort((a, b) => (a.at_seconds ?? 1e9) - (b.at_seconds ?? 1e9) || a.created_at.localeCompare(b.created_at));
    },
    async addEditNote(note) {
      const row = { id: `note-${db.notes.length + 1}`, ...note, created_at: new Date().toISOString(), sent_at: null, review_id: null };
      db.notes.push(row);
      return row;
    },
    async deleteEditNote(noteId) {
      const i = db.notes.findIndex((n) => n.id === noteId && !n.sent_at);
      if (i < 0) return false;
      db.notes.splice(i, 1);
      return true;
    },
    async sendEditNotes({ id, version, reviewer }) {
      const pending = await deps.getEditNotes(id, version);
      if (!pending.length) throw dbError('22023', 'nenhum ajuste pendente para mandar nesta versão');
      const time = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      const comment = [`Ajustes da edição (v${version}):`, ...pending.map((n, i) =>
        `${i + 1}. ${n.at_seconds !== null ? `[${time(n.at_seconds)}] ` : ''}${n.comment}${n.image_path ? ' (com print)' : ''} — ${n.author}`)].join('\n');
      const item = await deps.reviewItem({ id, version, decision: 'adjust', comment, reviewer, cover_path: null });
      const review = db.reviews[db.reviews.length - 1];
      pending.forEach((n) => { n.sent_at = review.created_at; n.review_id = review.id; });
      return { item, comment, review_id: review.id };
    },
    async materialItemIds() { return Object.keys(db.materials); },
    async creatorsByHandle(handles) {
      const all = [
        { handle: 'nick_saraev', nome: 'Nick Saraev', foto_url: creatorFace('NS', '#2563eb') },
        { handle: 'nateherkai', nome: 'Nate Herk', foto_url: creatorFace('NH', '#059669') },
      ];
      return all.filter((c) => handles.includes(c.handle));
    },
    async getMaterial(id) { return db.materials[id] ?? null; },
    async getMaterialEvents(id) { return db.materialEvents.filter((e) => e.item_id === id); },
    async getAutomation(id) { return db.automations[id] ?? null; },
    async getRuleCheck(id) { return db.ruleChecks[id] ?? null; },
    // O hub da demonstração liga a regra 3 s depois da aprovação (demoGaio).
    dmBuilder: {
      async autopilot() { return db.dmAutopilot; },
      async setAutopilot(enabled, by) { db.dmAutopilot = { enabled, updated_by: by, updated_at: new Date().toISOString() }; return db.dmAutopilot; },
      async getApproval(id) { return db.approvals[id] ?? null; },
      async saveApproval(a) { db.approvals[a.item_id] = { ...a, rule_stage: null, revoked_at: null }; },
      async revokeApproval(id) { db.approvals[id].revoked_at = new Date().toISOString(); },
      async releaseApprovals() {
        const open = Object.values(db.approvals).filter((a) => !a.revoked_at && a.rule_stage !== 'post');
        open.forEach((a) => { a.revoked_at = new Date().toISOString(); });
        return open;
      },
    },
    async addMaterialEvent(e) { db.materialEvents.push({ notion_url: null, keyword: null, ...e, created_at: new Date().toISOString() }); },
    async editMaterial({ id, reviewer, notion_url, keyword }) {
      const kw = keyword ? keyword.trim().toUpperCase() : null;
      db.materials[id] = { notion_url, keyword: kw, version: 2, delivered_at: new Date().toISOString(), delivered_by: reviewer };
      db.materialEvents.push({ item_id: id, kind: 'editado', actor: reviewer, comment: null, notion_url, keyword: kw, notified: null, created_at: new Date().toISOString() });
      return db.materials[id];
    },
    async setPublishSlot({ id, publish_date: date, publish_time: time }) {
      const item = db.items.find((i) => i.id === id);
      if (!item) throw dbError('P0002', 'item não existe');
      if (!['Aprovado', 'Agendado'].includes(item.status)) throw dbError('55000', `o ${item.code} está ${item.status}; o dia já foi marcado`);
      item.publish_date = date;
      item.publish_time = time;
      item.status = 'Aprovado';
      item.scheduled_at = null;
      return item;
    },
    async clearPublishSlot({ id }) {
      const item = db.items.find((i) => i.id === id);
      if (!item) throw dbError('P0002', 'item não existe');
      if (!['Aprovado', 'Agendado'].includes(item.status)) throw dbError('55000', `o ${item.code} está ${item.status}`);
      Object.assign(item, { publish_date: null, publish_time: null, status: 'Aprovado', scheduled_at: null });
      return item;
    },
    // Mesmas regras de schedule_video e cancel_video_schedule (migração 20261218210000).
    videos: {
      async get(id) { return db.videoSchedules[id] ?? null; },
      async schedule(id, by, when) {
        const item = db.items.find((i) => i.id === id);
        if (!['Aprovado', 'Agendado'].includes(item.status)) throw dbError('55000', `o ${item.code} está ${item.status}`);
        db.videoSchedules[id] = { scheduled_at: when, created_by: by, attempts: 0, sent_at: null, failed_at: null, last_error: null };
        return Object.assign(item, { status: 'Agendado', scheduled_at: when });
      },
      async cancel(id) {
        delete db.videoSchedules[id];
        return Object.assign(db.items.find((i) => i.id === id), { status: 'Aprovado', scheduled_at: null });
      },
      async claimDue() { return []; },
      async retry(id) {
        const row = db.videoSchedules[id];
        Object.assign(row, { failed_at: null, attempts: row.attempts + 1 });
        return { item_id: id, code: db.items.find((i) => i.id === id).code, scheduled_at: row.scheduled_at, delivery_id: id };
      },
      async saveNotice(id, ok, reason) {
        const at = new Date().toISOString();
        Object.assign(db.videoSchedules[id], ok ? { sent_at: at, last_error: null } : { failed_at: at, last_error: reason });
      },
    },
    async reopenEdit({ id }) {
      const item = db.items.find((i) => i.id === id);
      if (!item) throw dbError('P0002', 'item não existe');
      if (item.content_kind !== 'reels_editado') throw dbError('22023', 'só o vídeo editado volta para a Edição');
      if (item.status !== 'Aprovado') throw dbError('55000', `só vídeo aprovado volta para a Edição (este está ${item.status})`);
      item.status = 'Aguardando Victor';
      return item;
    },
    async sentEditNotes(reviewIds) { return db.notes.filter((n) => reviewIds.includes(n.review_id)); },
    async resetRecording({ item_id: itemId, reviewer }) {
      const src = db.items.find((i) => i.id === itemId);
      if (!src) throw dbError('P0002', 'item não existe');
      if (src.status !== 'Aprovado') throw dbError('55000', 'só roteiro aprovado volta para a Gravação');
      const video = db.items.find((i) => i.parent_id === itemId && i.content_kind === RECORDING_KIND);
      const req = db.requests.find((r) => r.source_item_id === itemId && r.target_kind === RECORDING_KIND);
      if (!req && !video) throw dbError('22023', 'este roteiro ainda não foi gravado');
      const reset = { source_item_id: itemId, code: src.code, title: src.title, request_id: req?.id ?? null,
        video_item_id: video?.id ?? null, video_version: video?.version ?? null, reset_by: reviewer, reset_at: new Date().toISOString() };
      db.resets.push(reset);
      if (req) db.requests.splice(db.requests.indexOf(req), 1);
      return reset;
    },
    async reviewItemIds(itemIds) { return db.reviews.filter((r) => itemIds.includes(r.item_id)); },
    async getItem(id) { return db.items.find((i) => i.id === id) ?? null; },
    async getChildren(parentId) { return db.items.filter((i) => i.parent_id === parentId); },
    async getVersions(itemId) { return db.versions.filter((v) => v.item_id === itemId); },
    async getReviews(itemId) { return db.reviews.filter((r) => r.item_id === itemId); },
    async getProgress(itemIds) { return db.progress.filter((p) => itemIds.includes(p.item_id)); },
    async news(since, limit) { return newsRows(db, since).slice(0, limit); },
    async signUrls(paths) {
      const url = (p) => FILES[p] || uploaded[p]?.url;
      return Object.fromEntries(paths.filter(url).map((p) => [p, url(p)]));
    },
    async reviewItem({ id, version, decision, comment, reviewer, cover_path: coverPath }) {
      const item = db.items.find((i) => i.id === id);
      if (!item) throw dbError('P0002', 'item não existe');
      if (item.id === ids.carrossel && conflictPending) {
        conflictPending = false;
        db.versions.push({ item_id: item.id, version: item.version, created_by: item.origin_bot, created_at: new Date().toISOString(),
          snapshot: { ...item, attachments: item.attachments } });
        item.version += 1;
        item.caption = 'Salva para ler depois. Qual slide te surpreendeu? (v2: CTA novo)';
        item.attachments = item.attachments.map((a, i) => (i === 0 ? { ...a, ...stored('items/c12/v2/1.png', slide(0, 7, 'v2 · '), {}) } : a));
      }
      if (item.version !== version) throw dbError('PV409', `versão desatualizada: você viu a versão ${version}, a atual é a ${item.version}`);
      if (!['Aguardando Victor', 'Ajustar', 'Aprovado'].includes(item.status)) throw dbError('55000', `item está ${item.status}; não aceita decisão`);
      if (item.status === 'Aprovado' && decision === 'approve') throw dbError('55000', 'item já está Aprovado');
      const options = (item.attachments || []).filter((a) => a.role === 'cover_option').map((a) => a.path);
      if (coverPath && !options.includes(coverPath)) throw dbError('22023', 'a capa escolhida não é uma das opções desta versão');
      const effective = coverPath || (options.includes(item.cover_path) ? item.cover_path : null);
      if (decision === 'approve' && options.length && !effective) throw dbError('22023', 'escolha a capa antes de aprovar');
      if (effective) item.cover_path = effective;
      db.reviews.push({ id: `rv-${db.reviews.length + 1}`, item_id: id, version, decision, comment, reviewer, cover_path: effective, created_at: new Date().toISOString() });
      item.status = STATUS_AFTER[decision];
      item.updated_at = new Date().toISOString();
      return item;
    },
    async getRequests(sourceItemId) { return db.requests.filter((r) => r.source_item_id === sourceItemId); },
    async requestDerivative({ item_id: itemId, target_kind: kind, comment, reviewer }) {
      const src = db.items.find((i) => i.id === itemId);
      if (!src) throw dbError('P0002', 'item não existe');
      if (src.content_kind !== 'roteiro' || !src.code) throw dbError('22023', `só dá para pedir a partir de um roteiro (este item é ${src.content_kind})`);
      const existing = db.requests.find((r) => r.source_item_id === itemId && r.target_kind === kind);
      if (existing) return { ...existing, created: false };
      const req = { id: crypto.randomUUID(), source_item_id: itemId, target_kind: kind, target_bot: DERIVATIVE_BOTS[kind],
        comment, requested_by: reviewer, created_at: new Date().toISOString() };
      db.requests.push(req);
      return { ...req, created: true };
    },
    async getRequest(id) { return db.requests.find((r) => r.id === id) ?? null; },
    // Mesmas regras de request_recording_edit (migração 20261207130000).
    async requestRecording({ item_id: itemId, recording_path: path, comment, reviewer }) {
      const src = db.items.find((i) => i.id === itemId);
      if (!src) throw dbError('P0002', 'item não existe');
      if (src.content_kind !== 'roteiro' || !src.code) throw dbError('22023', 'a gravação vai num roteiro com code');
      const existing = db.requests.find((r) => r.source_item_id === itemId && r.target_kind === RECORDING_KIND);
      if (existing) return { ...existing, created: false };
      const req = { id: crypto.randomUUID(), source_item_id: itemId, target_kind: RECORDING_KIND, target_bot: RECORDING_BOT,
        comment, requested_by: reviewer, created_at: new Date().toISOString(), recording_path: path };
      db.requests.push(req);
      return { ...req, created: true };
    },
    // Mesmas regras de request_recording_link (migração 20261208120000).
    async requestRecordingLink({ item_id: itemId, recording_url: url, comment, reviewer }) {
      const src = db.items.find((i) => i.id === itemId);
      if (!src) throw dbError('P0002', 'item não existe');
      if (src.content_kind !== 'roteiro' || !src.code) throw dbError('22023', 'a gravação vai num roteiro com code');
      const existing = db.requests.find((r) => r.source_item_id === itemId && r.target_kind === RECORDING_KIND);
      if (existing) return { ...existing, created: false };
      const req = { id: crypto.randomUUID(), source_item_id: itemId, target_kind: RECORDING_KIND, target_bot: RECORDING_BOT,
        comment, requested_by: reviewer, created_at: new Date().toISOString(), recording_path: null, recording_url: url };
      db.requests.push(req);
      return { ...req, created: true };
    },
    async createSignedUploadUrl(path) { return { signedUrl: `demo://upload/${path}`, token: 'demo' }; },
    async statObject(path) { return uploaded[path] ? { size: uploaded[path].size, mime: uploaded[path].mime } : null; },
    webhooks: Object.fromEntries([...Object.values(DERIVATIVE_BOTS), RECORDING_BOT, 'Showrunner', 'Social Media', 'Post LinkedIn', 'Repositórios da Semana'].map((bot) => [bot, { url: 'https://demo.invalid/rotina', secret: 'demo' }])),
    async postWebhook() { return { status: 200 }; },
    warn() {},
    // Mesmas regras de set_content_result (migração 20261211120000).
    async setResult({ id, reviewer, conversations_opened: n, published_url: url }) {
      const item = db.items.find((i) => i.id === id);
      if (!item) throw dbError('P0002', 'item não existe');
      if (!['Aprovado', 'Agendado', 'Published'].includes(item.status)) throw dbError('55000', `o ${item.code} está ${item.status}; o resultado vem depois de aprovado`);
      Object.assign(item, { conversations_opened: n, published_url: url ?? item.published_url ?? null, result_by: reviewer, updated_at: new Date().toISOString() });
      return item;
    },
    // Mesmas regras de edit_content_text.
    async editText({ id, version, script, caption, editor }) {
      const item = db.items.find((i) => i.id === id);
      if (!item) throw dbError('P0002', 'item não existe');
      if (item.version !== version) throw dbError('PV409', `versão desatualizada: você editou a versão ${version}, a atual é a ${item.version}`);
      if (!['Aguardando Victor', 'Ajustar', 'Aprovado'].includes(item.status)) throw dbError('55000', `item está ${item.status}; não aceita edição`);
      if ((item.script ?? null) === script && (item.caption ?? null) === caption) return item;
      db.versions.push({ item_id: item.id, version: item.version, created_by: editor, created_at: new Date().toISOString(), snapshot: { ...item } });
      Object.assign(item, { script, caption, version: item.version + 1, edited_by: editor, updated_at: new Date().toISOString() });
      return item;
    },
  };

  const demoDeliver = (id) => setTimeout(() => {
    const at = new Date().toISOString();
    db.materials[id] = { notion_url: 'https://www.notion.so/exemplo-material', keyword: 'CURSOR', version: 2, delivered_at: at, delivered_by: 'Instagram Magnet' };
    db.materialEvents.push({ item_id: id, kind: 'entregue', actor: 'Instagram Magnet', comment: null, notion_url: db.materials[id].notion_url, keyword: 'CURSOR', notified: null, created_at: at });
    // Sem dia escolhido o Social Media da demonstração espera, como o de verdade.
    if (db.items.find((i) => i.id === id)?.publish_date) demoGaio(id, 'rascunho', 'Oi, {{first_name}}! Tá aqui o que eu mostrei no vídeo: o link oficial, o passo a passo e o prompt pronto pra colar. Me conta se rodou aí!');
  }, 4000);
  // O "Social Media" da demonstração monta a regra no Gaio 3 s depois e, sem o hub, a liga quando o Victor aprova.
  const demoGaio = (id, status, dmText, reply) => setTimeout(() => {
    const m = db.materials[id];
    if (!m) return;
    const prev = db.automations[id];
    const approval = status === 'ligado' ? db.approvals[id] : null;
    const by = approval && !approval.revoked_at ? 'Hub' : 'Social Media';
    if (by === 'Hub') approval.rule_stage = 'qualquer_post';
    db.automations[id] = {
      tool: 'Gaio', workflow_id: 'wf-demo', keyword: m.keyword, dm_text: dmText ?? prev?.dm_text, button_label: 'Abrir material',
      button_url: m.notion_url, comment_reply: reply !== undefined ? reply : (prev?.comment_reply ?? 'Te mandei no Direct!'), scope: status === 'ligado' && by !== 'Hub' ? 'post' : 'qualquer_post', status,
      reported_by: by, updated_at: new Date().toISOString(),
    };
    db.materialEvents.push({ item_id: id, kind: 'automacao', actor: by, comment: status, notion_url: null, keyword: m.keyword, notified: by === 'Hub' ? true : null, created_at: new Date().toISOString() });
  }, 3000);
  // Página Mídia no demo: pedidos em memória; o bot "entrega" 4 s depois com
  // uma imagem que o demo já tem.
  const mediaRequests = [];
  const mediaFeedback = {};
  const sampleImage = () => Object.keys(FILES).find((p) => /\.(png|jpe?g|webp)$/i.test(p));
  deps.mediaFeedRow = async () => null;
  deps.media = {
    async create(itemId, bot, note, by) {
      if (!db.items.some((i) => i.id === itemId)) throw Object.assign(new Error('post não encontrado'), { code: 'P0002' });
      const row = { id: crypto.randomUUID(), item_id: itemId, target_bot: bot, note, requested_by: by, created_at: new Date().toISOString(), files: [], bot_note: null, delivered_at: null, used_path: null, used_by: null, used_at: null };
      mediaRequests.unshift(row);
      setTimeout(() => {
        const sample = sampleImage();
        if (!sample) return;
        const path = `media/${row.id}/${crypto.randomUUID()}.png`;
        FILES[path] = FILES[sample];
        row.files = [{ path, kind: 'image', mime: 'image/png', size: 1000, order: 0, width: 1080, height: 1350 }];
        row.bot_note = 'Fiz no formato 4:5, com o título em destaque.';
        row.delivered_at = new Date().toISOString();
      }, 4000);
      return row;
    },
    async listRequests(itemId) { return mediaRequests.filter((r) => !itemId || r.item_id === itemId); },
    async posts() {
      return db.items.filter((i) => i.origin_bot && i.status !== 'Reprovado').map((i) => ({ ...i, updated_at: i.updated_at ?? i.created_at }));
    },
    async libraryItems() {
      return db.items.filter((i) => i.origin_bot && (i.attachments ?? []).length).map((i) => ({ ...i, updated_at: i.updated_at ?? i.created_at }));
    },
    async versions(ids) {
      return db.versions.filter((v) => ids.includes(v.item_id)).map((v) => ({ item_id: v.item_id, version: v.version, created_at: v.created_at, attachments: v.snapshot?.attachments ?? null }));
    },
    async feedback(paths) { return paths.map((p) => mediaFeedback[p]).filter(Boolean); },
    async setFeedback(row) { mediaFeedback[row.path] = { ...row, updated_at: new Date().toISOString() }; return mediaFeedback[row.path]; },
    async use(requestId, path, by) {
      const req = mediaRequests.find((r) => r.id === requestId);
      const item = db.items.find((i) => i.id === req.item_id);
      if (['Agendado', 'Published'].includes(item.status)) throw Object.assign(new Error(`o ${item.code} já está agendado; cancele o agendamento para trocar a mídia`), { code: '55000' });
      const file = req.files.find((f) => f.path === path);
      item.attachments = [...(item.attachments ?? []), { kind: 'image', provider: 'storage', path, mime: file.mime, role: 'cover_option', order: 90, made_by: req.target_bot, media_request_id: req.id }];
      item.cover_path = path;
      Object.assign(req, { used_path: path, used_by: by, used_at: new Date().toISOString() });
      return { id: item.id, code: item.code, cover_path: path };
    },
    async signUrls(paths) { return Object.fromEntries(paths.filter((p) => FILES[p]).map((p) => [p, FILES[p]])); },
  };
  const call = async (body) => {
    await new Promise((r) => setTimeout(r, 250));
    const res = await handleRoom({ method: 'POST', body: JSON.stringify(body) }, deps);
    if (res.status >= 400) throw new RoomApiError(res.body.error, { status: res.status, code: res.body.code ?? null });
    return res.body;
  };
  return {
    list: (filters = {}) => call({ action: 'list', ...filters }),
    get: (id) => call({ action: 'get', id }),
    review: (payload) => call({ action: 'review', ...payload }),
    requestDerivative: (payload) => call({ action: 'request_derivative', ...payload }),
    notifyRequest: (payload) => call({ action: 'notify_request', ...payload }),
    recordingUpload: (payload) => call({ action: 'recording_upload', ...payload }),
    requestRecording: (payload) => call({ action: 'request_recording', ...payload }),
    requestRecordingLink: (payload) => call({ action: 'request_recording_link', ...payload }),
    resetRecording: (payload) => call({ action: 'reset_recording', ...payload }),
    addEditNote: (payload) => call({ action: 'add_edit_note', ...payload }),
    editNoteUpload: (payload) => call({ action: 'edit_note_upload', ...payload }),
    deleteEditNote: (payload) => call({ action: 'delete_edit_note', ...payload }),
    sendEditNotes: (payload) => call({ action: 'send_edit_notes', ...payload }),
    reopenEdit: (payload) => call({ action: 'reopen_edit', ...payload }),
    // Na demonstração, pedir o material "entrega" na hora um Notion de exemplo.
    // Na demonstração, o "Instagram Magnet" entrega um Notion de exemplo 4 s depois do pedido ou do ajuste.
    requestMaterial: async (payload) => {
      const res = await call({ action: 'request_material', ...payload });
      demoDeliver(payload.id);
      return res;
    },
    adjustMaterial: async (payload) => {
      const res = await call({ action: 'adjust_material', ...payload });
      demoDeliver(payload.id);
      return res;
    },
    editMaterial: (payload) => call({ action: 'edit_material', ...payload }),
    requestSchedule: async (payload) => {
      const res = await call({ action: 'request_schedule', ...payload });
      demoGaio(payload.id, 'rascunho', 'Oi, {{first_name}}! Aqui está o material do vídeo:');
      return res;
    },
    setPublishSlot: async (payload) => {
      const res = await call({ action: 'set_publish_slot', ...payload });
      if (!db.automations[payload.id]) demoGaio(payload.id, 'rascunho', 'Oi, {{first_name}}! Tá aqui o que eu mostrei no vídeo: o link oficial, o passo a passo e o prompt pronto pra colar. Me conta se rodou aí!');
      return res;
    },
    scheduleVideo: async (payload) => {
      const res = await call({ action: 'schedule_video', ...payload });
      // Na demonstração, marcar 06:00 mostra a tela do aviso que falhou.
      if (payload.time === '06:00') Object.assign(db.videoSchedules[payload.id], { attempts: 1, failed_at: new Date().toISOString(), last_error: 'HTTP 503' });
      return res;
    },
    cancelVideoSchedule: (payload) => call({ action: 'cancel_video_schedule', ...payload }),
    retryVideoNotice: (payload) => call({ action: 'retry_video_notice', ...payload }),
    cancelPublishSlot: (payload) => call({ action: 'cancel_publish_slot', ...payload }),
    approveDm: async (payload) => {
      const res = await call({ action: 'approve_dm', ...payload });
      demoGaio(payload.id, 'ligado', payload.dm_text, payload.dm_text === undefined ? undefined : payload.comment_reply);
      return res;
    },
    setDmAutopilot: (payload) => call({ action: 'set_dm_autopilot', ...payload }),
    adjustDm: async (payload) => {
      const res = await call({ action: 'adjust_dm', ...payload });
      demoGaio(payload.id, 'rascunho', `Oi, {{first_name}}! (ajustado: ${payload.comment}) Aqui está o material:`);
      return res;
    },
    // Upload falso: ~3 s de progresso, cancelável; o vídeo fica num link local.
    upload: (link, file, onProgress, signal) => new Promise((resolve, reject) => {
      let pct = 0;
      const timer = setInterval(() => {
        pct = Math.min(100, pct + 7);
        onProgress?.(pct);
        if (pct < 100) return;
        clearInterval(timer);
        const path = link.upload_url.replace('demo://upload/', '');
        uploaded[path] = { size: file.size, mime: link.headers['content-type'], url: URL.createObjectURL(file) };
        resolve();
      }, 200);
      signal?.addEventListener('abort', () => {
        clearInterval(timer);
        reject(new RoomApiError('Envio cancelado.', { code: 'upload_aborted' }));
      }, { once: true });
    }),
    news: (since) => call({ action: 'news', since }),
    edit: (payload) => call({ action: 'edit', ...payload }),
    setResult: (payload) => call({ action: 'set_result', ...payload }),
    // Agendar pelo hub, de mentira: guarda em memória o que a production-room
    // mandaria ao Zernio (uma linha por rede, com a copy própria se mudou).
    listPublications: async (itemId) => publications.filter((p) => p.item_id === itemId && p.status !== 'cancelado'),
    schedulePublication: async ({ itemId, networks, date, time, reviewer, captions }) => {
      await new Promise((r) => setTimeout(r, 250));
      const results = networks.map((network) => {
        const publication = {
          id: `pub-${publications.length + 1}`, item_id: itemId, network, status: 'agendado', scheduled_for: `${date}T${time}:00-03:00`,
          post_url: null, error: null, created_by: reviewer, published_at: null, caption: captions?.[network] ?? null,
        };
        publications.push(publication);
        return { network, ok: true, publication };
      });
      const item = db.items.find((i) => i.id === itemId);
      if (item) item.status = 'Agendado';
      return { ok: true, results, partial: false };
    },
    cancelPublication: async ({ id }) => {
      const row = publications.find((p) => p.id === id);
      if (row) row.status = 'cancelado';
      return { ok: true, publication: row };
    },
    requestMedia: ({ itemId, bot, note, reviewer }) => call({ action: 'request_media', item_id: itemId, target_bot: bot, note: note || null, reviewer }),
    listMediaRequests: async (itemId) => (await call({ action: 'media_requests', ...(itemId ? { item_id: itemId } : {}) })).requests || [],
    mediaLibrary: () => call({ action: 'media_library' }),
    mediaPosts: () => call({ action: 'media_posts' }),
    mediaFeedback: ({ path, itemId, bot, verdict, comment, reviewer }) => call({ action: 'media_feedback', path, item_id: itemId || null, maker_bot: bot || null, verdict, comment: comment || null, reviewer }),
    useMedia: ({ requestId, path, reviewer }) => call({ action: 'use_media', request_id: requestId, path, reviewer }),
  };
}

/** Abre o app completo (menu lateral, perfil) na Revisão dos bots, com a API falsa. */
// Referências do LinkedIn da página Transacional, em memória (mesmas regras do link).
export function createDemoLinkedinRefsApi() {
  let rows = [
    { id: 'lir-0', url: 'https://www.linkedin.com/in/victorzbaggio/', tipo: 'perfil', nome: 'Victor Baggio', observacao: 'Nossos próprios posts: voz e os transacionais que já funcionaram.', ativo: true, adicionado_por: 'Victor', created_at: ago(10), foto_url: victorPhoto },
    { id: 'lir-1', url: 'https://www.linkedin.com/in/zane-czepek/', tipo: 'perfil', nome: 'Zane Czepek', observacao: 'Listas de ferramentas com logo, ganchos com número.', ativo: true, adicionado_por: 'Felipe', created_at: ago(30) },
    { id: 'lir-2', url: 'https://www.linkedin.com/posts/fulano_stack-de-skills-activity-7400000000000000000-AbCd', tipo: 'post', nome: null, observacao: 'Formato do stack de skills em lista.', ativo: true, adicionado_por: 'Victor', created_at: ago(50) },
    { id: 'lir-3', url: 'https://www.linkedin.com/company/tracionei/', tipo: 'perfil', nome: 'Tracionei', observacao: null, ativo: false, adicionado_por: 'Felipe', created_at: ago(200) },
  ];
  const real = createLinkedinReferencesApi({});
  return {
    list: async () => sortReferences(rows),
    add: async ({ link, nome, observacao, adicionadoPor }) => {
      const parsed = parseLinkedinLink(link);
      if (!parsed) return real.add({ link }); // mesma mensagem de erro do app
      if (rows.some((r) => r.url === parsed.url)) throw new Error('Esse link já está salvo.');
      const row = { id: `lir-${rows.length + 1}`, ...parsed, nome: nome?.trim() || null, observacao: observacao?.trim() || null, ativo: true, adicionado_por: adicionadoPor, created_at: new Date().toISOString() };
      rows = [row, ...rows];
      return row;
    },
    update: async (id, patch) => {
      rows = rows.map((r) => (r.id === id ? { ...r, ...patch } : r));
      return rows.find((r) => r.id === id);
    },
  };
}

export function renderBotReviewDemo(root, App) {
  const param = new URLSearchParams(window.location.search).get('user');
  const user = TEAM_MEMBERS.includes(param) ? param : 'Victor';
  root.render(<App roomApiOverride={createDemoRoomApi()} linkedinRefsApiOverride={createDemoLinkedinRefsApi()} initialUser={user} />);
}
