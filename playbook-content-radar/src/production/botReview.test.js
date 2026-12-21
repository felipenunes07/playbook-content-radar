import { describe, expect, it } from 'vitest';
import {
  DERIVATIVE_KINDS, decisionBlock, derivativePayload, derivativeState, driveId, embedUrl, groupMedia, requestBlock, reviewPayload, safeHref,
  versionDiff, versionMedia, waitingNotice, youtubeId, decisionToast, REPOS_BOT, onePagerFiles, newsLine, nextStep, timelineLabel, returnedLabel, revisionNotice,
  materialTrack, airSlot, airLabel, monthGrid, phaseHint, wordDiff, kindLabel, downloadHref, feedFold, versionPosts, linkedinMedia, pinPoint, pinsComment, joinComment, VARIATIONS_COMMENT, gifComment, RECORDING_KIND, RECORDING_MAX_BYTES, driveFileLink, recordingLinkPayload, recordingMime, recordingPayload, recordingProblem,
  tabLabel, youtubePairs, youtubePickComment,
} from './botReview.js';

describe('links e embeds', () => {
  it('safeHref só deixa http(s)', () => {
    expect(safeHref('https://cursor.com/x')).toBe('https://cursor.com/x');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,oi')).toBeNull();
    expect(safeHref('nada')).toBeNull();
    expect(safeHref(null)).toBeNull();
  });

  it('YouTube: watch, youtu.be e shorts viram youtube-nocookie', () => {
    for (const url of ['https://www.youtube.com/watch?v=aqz-KE-bpKQ', 'https://youtu.be/aqz-KE-bpKQ', 'https://youtube.com/shorts/aqz-KE-bpKQ', 'https://m.youtube.com/watch?v=aqz-KE-bpKQ&t=3']) {
      expect(youtubeId(url)).toBe('aqz-KE-bpKQ');
      expect(embedUrl({ url })).toBe('https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ');
    }
    expect(youtubeId('https://evil.com/watch?v=aqz-KE-bpKQ')).toBeNull();
  });

  it('Drive vira /preview; outro host não embute', () => {
    expect(driveId('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing')).toBe('1AbCdEfGhIjKlMnOp');
    expect(embedUrl({ url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view' })).toBe('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview');
    expect(embedUrl({ url: 'https://vimeo.com/123' })).toBeNull();
  });

  it('groupMedia ordena por order', () => {
    const g = groupMedia([{ kind: 'image', order: 2, path: 'b' }, { kind: 'video', order: 0, path: 'v' }, { kind: 'image', order: 1, path: 'a' }]);
    expect(g.images.map((a) => a.path)).toEqual(['a', 'b']);
    expect(g.videos).toHaveLength(1);
  });

  it('groupMedia separa os PDFs (kind document)', () => {
    const g = groupMedia([{ kind: 'document', order: 0, path: 'm.pdf' }, { kind: 'image', order: 1, path: 'a.gif' }]);
    expect(g.documents.map((a) => a.path)).toEqual(['m.pdf']);
    expect(g.images.map((a) => a.path)).toEqual(['a.gif']);
  });
});

describe('decisão', () => {
  const item = { id: 'x', version: 3, status: 'Aguardando Victor' };
  it('ajuste e reprovação exigem comentário; aprovação não', () => {
    expect(decisionBlock(item, 'approve', '', 'Victor')).toBeNull();
    expect(decisionBlock(item, 'adjust', '  ', 'Victor')).toMatch(/comentário/);
    expect(decisionBlock(item, 'reject', 'não', 'Victor')).toBeNull();
  });
  it('só revisores, só status que aceitam decisão, sem aprovar de novo', () => {
    expect(decisionBlock(item, 'approve', '', 'Junior')).toMatch(/Só Victor ou Felipe/);
    expect(decisionBlock({ ...item, status: 'Agendado' }, 'reject', 'x', 'Victor')).toMatch(/não aceita/);
    expect(decisionBlock({ ...item, status: 'Aprovado' }, 'approve', '', 'Victor')).toMatch(/Já está aprovado/);
    expect(decisionBlock({ ...item, status: 'Aprovado' }, 'adjust', 'x', 'Felipe')).toBeNull();
  });
  it('payload leva a versão que está na tela e o comentário aparado', () => {
    expect(reviewPayload(item, 'adjust', ' oi ', 'Victor')).toEqual({ id: 'x', version: 3, decision: 'adjust', comment: 'oi', reviewer: 'Victor' });
    expect(reviewPayload(item, 'approve', '', 'Felipe')).toEqual({ id: 'x', version: 3, decision: 'approve', comment: null, reviewer: 'Felipe' });
  });
});

describe('versionDiff', () => {
  const item = { version: 2, title: 'T', script: 'novo', caption: 'igual', attachments: [{ path: 'v2.mp4' }], source_links: [] };
  const versions = [{ version: 1, snapshot: { title: 'T', script: 'velho', caption: 'igual', attachments: [{ path: 'v1.mp4' }], source_links: [] } }];
  const reviews = [
    { version: 1, decision: 'approve', created_at: '2026-12-01T09:00:00Z' },
    { version: 1, decision: 'adjust', comment: 'primeiro', created_at: '2026-12-01T10:00:00Z' },
    { version: 1, decision: 'adjust', comment: 'último', created_at: '2026-12-01T11:00:00Z' },
  ];
  it('mostra só o que mudou e o último pedido de ajuste da versão anterior', () => {
    const diff = versionDiff(item, versions, reviews);
    expect(diff.fields.map((f) => f.key)).toEqual(['script', 'attachments']);
    expect(diff.trigger.comment).toBe('último');
    expect(diff).toMatchObject({ previousVersion: 1, currentVersion: 2 });
  });
  it('versão 1 ou sem snapshot: nada a comparar', () => {
    expect(versionDiff({ ...item, version: 1 }, versions, reviews)).toBeNull();
    expect(versionDiff(item, [], reviews)).toBeNull();
  });
});

describe('pedidos a partir do roteiro', () => {
  it('estado de cada tipo: entregue vale mais que pedido; sem nada, livre', () => {
    expect(derivativeState({ request: { id: 'q' }, delivered: { id: 'x' } })).toBe('delivered');
    expect(derivativeState({ request: null, delivered: { id: 'x' } })).toBe('delivered');
    expect(derivativeState({ request: { id: 'q' }, delivered: null })).toBe('requested');
    expect(derivativeState({ request: null, delivered: null })).toBe('free');
    expect(derivativeState(undefined)).toBe('free');
  });

  it('só quem decide pode pedir', () => {
    expect(requestBlock('Victor')).toBeNull();
    expect(requestBlock('Felipe')).toBeNull();
    expect(requestBlock('Junior')).toBe('Só Victor ou Felipe pedem.');
    expect(requestBlock(undefined)).toMatch(/Só Victor ou Felipe/);
  });

  it('payload igual ao que a função espera; observação vazia vira null', () => {
    const item = { id: 'r', version: 3 };
    expect(derivativePayload(item, 'reels_avatar', '  foco no passo 2 ', 'Victor')).toEqual({ item_id: 'r', target_kind: 'reels_avatar', comment: 'foco no passo 2', reviewer: 'Victor' });
    expect(derivativePayload(item, 'post_tweet', '   ', 'Felipe')).toEqual({ item_id: 'r', target_kind: 'post_tweet', comment: null, reviewer: 'Felipe' });
  });

  it('os tipos da tela são os mesmos da Edge Function', async () => {
    const { DERIVATIVE_KINDS: room } = await import('../../supabase/functions/_shared/productionRoom.ts');
    expect(DERIVATIVE_KINDS).toEqual(room);
  });
});

describe('andamento e novidades', () => {
  const item = (over) => ({ code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', status: 'Ajustar', version: 1, progress: null, ...over });

  it('nextStep diz com quem está o item', () => {
    expect(nextStep(item())).toBe('Esperando Reels Editor ler o ajuste');
    expect(nextStep(item({ progress: { status: 'recebido' } }))).toBe('Reels Editor recebeu; falta começar a v2');
    expect(nextStep(item({ progress: { status: 'em_producao' } }))).toBe('Reels Editor está fazendo a v2');
    expect(nextStep(item({ progress: { status: 'bloqueado' } }))).toBeNull();
    expect(nextStep(item({ status: 'Aprovado' }))).toBe('Esperando o Social Media agendar');
    expect(nextStep(item({ status: 'Aprovado', content_kind: 'roteiro' }))).toBeNull();
    expect(nextStep(item({ status: 'Published' }))).toBeNull();
  });

  it('decisionToast diz para quem foi e quando o bot vê', () => {
    const at = new Date(2026, 11, 5, 14, 32);
    expect(decisionToast('adjust', item(), at)).toMatch(/^R03 · Ajuste enviado ao Reels Editor às 14:32\./);
    expect(decisionToast('reject', item(), at)).toMatch(/^R03 · Reprovado às 14:32\. O Reels Editor vê/);
    expect(decisionToast('approve', item({ content_kind: 'roteiro', origin_bot: 'Showrunner' }), at))
      .toBe('R03 · Roteiro aprovado às 14:32 e foi para a aba Gravação. Quando gravar, envie o vídeo no próprio roteiro.');
    expect(decisionToast('approve', item({ content_kind: 'roteiro', origin_bot: 'Lead Magnet' }), at)).toMatch(/Roteiro aprovado às 14:32\. O Lead Magnet/);
  });

  it('decisionToast: vídeo do Repositórios da Semana escolhe o dia no hub e avisa o próprio bot', () => {
    const at = new Date(2026, 11, 5, 14, 32);
    const video = item({ content_kind: 'video_longo', origin_bot: REPOS_BOT });
    expect(decisionToast('approve', video, at)).toMatch(/escolha o dia e a hora/);
    expect(decisionToast('adjust', video, at, { [REPOS_BOT]: true })).toMatch(/O Repositórios da Semana foi avisado agora/);
    expect(decisionToast('reject', video, at, { [REPOS_BOT]: true })).toMatch(/O Repositórios da Semana foi avisado agora/);
  });

  it('decisionToast: Segundo Cérebro é avisado direto, e o roteiro aprovado sai da página para a Gravação', () => {
    const at = new Date(2026, 11, 5, 14, 32);
    const sc = (over = {}) => item({ code: 'SC02', content_kind: 'carrossel', origin_bot: 'Segundo Cérebro', ...over });
    expect(decisionToast('adjust', sc(), at, { 'Segundo Cérebro': true }))
      .toBe('SC02 · Ajuste enviado às 14:32. O Segundo Cérebro foi avisado agora e vai refazer. Acompanhe na aba Com o bot; quando ele entregar, vai para a aba Ajuste feito.');
    expect(decisionToast('approve', sc(), at, { 'Segundo Cérebro': true })).toMatch(/Agende em Publicação/);
    expect(decisionToast('reject', sc(), at, { 'Segundo Cérebro': true })).toMatch(/O Segundo Cérebro foi avisado agora e guarda o motivo/);
    expect(decisionToast('approve', sc({ content_kind: 'roteiro' }), at, { 'Segundo Cérebro': true }))
      .toBe('SC02 · Roteiro aprovado às 14:32. Saiu desta página e foi para a Gravação, na página Instagram.');
  });

  it('decisionToast: vídeo editado aprovado vai para a aba Material com o Instagram Magnet', () => {
    const at = new Date(2026, 11, 5, 14, 32);
    expect(decisionToast('approve', item(), at, { Showrunner: true, 'Instagram Magnet': true }))
      .toBe('R03 · Aprovado às 14:32 e foi para a aba Material. O Instagram Magnet foi avisado e monta o material no Notion; depois o Social Media agenda.');
    expect(decisionToast('approve', item(), at, { Showrunner: true, 'Instagram Magnet': false }))
      .toBe('R03 · Aprovado às 14:32 e foi para a aba Material. O Instagram Magnet não respondeu agora: use "Mandar de novo" no bloco Material do vídeo.');
  });

  it('decisionToast diz quem já foi acordado na hora (notified da production-room)', () => {
    const at = new Date(2026, 11, 5, 14, 32);
    expect(decisionToast('adjust', item(), at, { Showrunner: true }))
      .toBe('R03 · Ajuste enviado às 14:32. O Showrunner foi avisado agora e passa para o Reels Editor refazer; a linha do tempo mostra quando ele pegar.');
    expect(decisionToast('adjust', item({ content_kind: 'roteiro', origin_bot: 'Showrunner' }), at, { Showrunner: true }))
      .toBe('R03 · Ajuste enviado às 14:32. O Showrunner foi avisado agora e já vai refazer; a linha do tempo mostra quando ele pegar.');
    expect(decisionToast('approve', item({ content_kind: 'carrossel' }), at, { Showrunner: true, 'Social Media': true }))
      .toBe('R03 · Aprovado às 14:32. O Social Media foi avisado agora e vai agendar no Zernio.');
    expect(decisionToast('reject', item(), at, { Showrunner: true }))
      .toBe('R03 · Reprovado às 14:32. O Showrunner foi avisado agora e guarda o motivo para os próximos.');
    // Aviso que falhou: volta para o texto de "na próxima leitura".
    expect(decisionToast('approve', item({ content_kind: 'carrossel' }), at, { Showrunner: true, 'Social Media': false })).toMatch(/lista de aprovados do Social Media agendar/);
    expect(decisionToast('adjust', item(), at, { Showrunner: false })).toMatch(/Ele vê na próxima vez que ler as decisões/);
  });

  it('timelineLabel e newsLine', () => {
    expect(timelineLabel({ kind: 'andamento', status: 'bloqueado', by: 'Reels Avatar', text: 'sem roteiro' }))
      .toEqual({ title: 'Bot travou', detail: 'Reels Avatar: sem roteiro', tone: 'bad' });
    expect(timelineLabel({ kind: 'publicado', url: 'javascript:alert(1)' }).url).toBeNull();
    expect(newsLine({ kind: 'nova_versao', version: 3, code: 'C1', title: 'T', origin_bot: 'Carrossel Twitter' }))
      .toEqual({ what: 'Versão 3 pronta para revisar', detail: 'Carrossel Twitter', title: 'C1 · T', revision: true });
    expect(newsLine({ kind: 'nova_versao', version: 1, code: 'R03', title: 'R03 - post', origin_bot: 'X' }))
      .toMatchObject({ what: 'Novo para revisar', title: 'R03 - post', revision: false });
  });
});

describe('versão nova depois da decisão', () => {
  const returned = (decision) => ({ from_version: 1, decision, reviewer: 'Victor', at: '2026-12-01T12:00:00Z' });

  it('returnedLabel: selo do cartão só para versão que voltou e ainda espera o Victor', () => {
    expect(returnedLabel({ version: 2, status: 'Aguardando Victor', returned: returned('adjust') })).toBe('Ajuste feito · v2');
    expect(returnedLabel({ version: 3, status: 'Aguardando Victor', returned: returned('reject') })).toBe('Refeito · v3');
    // Victor reescreveu o texto com o item em Ajustar: o bot ainda não refez.
    expect(returnedLabel({ version: 2, status: 'Ajustar', returned: returned('adjust') })).toBeNull();
    expect(returnedLabel({ version: 2, status: 'Aguardando Victor', returned: null })).toBeNull();
    expect(returnedLabel({ version: 1, status: 'Aguardando Victor' })).toBeNull();
  });

  const item = { version: 2, origin_bot: 'Reels Editor', status: 'Aguardando Victor' };
  const diff = (over = {}) => ({ previousVersion: 1, currentVersion: 2, fields: [], trigger: null, editedBy: null, ...over });
  const trigger = (decision) => ({ version: 1, decision, reviewer: 'Victor', comment: 'Corta o início', created_at: '2026-12-01T12:00:00Z' });

  it('revisionNotice: diz quem refez e depois de quê', () => {
    expect(revisionNotice(item, diff({ trigger: trigger('adjust') }), [trigger('adjust')]))
      .toMatch(/^Versão 2 pronta: o Reels Editor refez depois do ajuste que Victor pediu em \d{2}\/12/);
    expect(revisionNotice(item, diff({ trigger: trigger('reject') }), []))
      .toMatch(/^Versão 2 pronta: o Reels Editor refez depois que Victor reprovou a versão 1 em /);
    expect(revisionNotice(item, diff({ editedBy: 'Felipe' }), [])).toBe('Versão 2: Felipe reescreveu o texto da versão 1.');
    expect(revisionNotice(item, diff(), [])).toBe('Versão 2: o Reels Editor mandou uma versão nova.');
    const timeline = [
      { kind: 'andamento', version: 1, by: 'Social Media', status: 'bloqueado', text: 'Legenda fora das regras: pergunta curta antes do CTA.', at: '2026-12-09T15:40:00Z' },
      { kind: 'andamento', version: 1, by: 'Reels Editor', status: 'em_producao', text: 'Trocando só a legenda; vídeo igual.', at: '2026-12-09T15:42:00Z' },
      { kind: 'entregue', version: 2, by: 'Reels Editor', at: '2026-12-09T15:43:00Z' },
    ];
    expect(revisionNotice(item, diff(), [], timeline)).toBe(
      'Versão 2: o Social Media pediu a mudança ("Legenda fora das regras: pergunta curta antes do CTA."). O Reels Editor respondeu: "Trocando só a legenda; vídeo igual."');
    expect(revisionNotice(item, diff(), [], timeline.slice(1))).toBe('Versão 2: o Reels Editor mandou uma versão nova ("Trocando só a legenda; vídeo igual.").');
  });

  it('revisionNotice: some depois que alguém decide sobre a versão atual, e não existe na v1', () => {
    expect(revisionNotice(item, diff({ trigger: trigger('adjust') }), [trigger('adjust'), { ...trigger('approve'), version: 2 }])).toBeNull();
    expect(revisionNotice({ ...item, version: 1 }, null, [])).toBeNull();
    expect(revisionNotice(item, null, [])).toBeNull();
  });
});

describe('edição de texto', () => {
  it('payload aparado, vazio vira null; detecta mudança ignorando espaço', async () => {
    const { editPayload, draftChanged, editBlock } = await import('./botReview.js');
    const item = { id: 'x', version: 4, status: 'Ajustar', script: 'a', caption: null };
    expect(editPayload(item, { script: ' b ', caption: '  ' }, 'Victor')).toEqual({ id: 'x', version: 4, script: 'b', caption: null, editor: 'Victor' });
    expect(draftChanged(item, { script: ' a ', caption: '' })).toBe(false);
    expect(draftChanged(item, { script: 'a', caption: 'nova' })).toBe(true);
    expect(editBlock(item, 'Victor')).toBeNull();
    expect(editBlock({ ...item, status: 'Published' }, 'Victor')).toMatch(/não aceita edição/);
    expect(editBlock(item, 'Junior')).toMatch(/editam/);
  });

  it('o que mudou: versão feita pelo Victor mostra quem editou e não o pedido do bot', async () => {
    const { versionDiff } = await import('./botReview.js');
    const item = { version: 3, script: 'meu texto', caption: 'c' };
    const versions = [{ version: 2, created_by: 'Victor', snapshot: { script: 'texto do bot', caption: 'c' } }];
    const reviews = [{ version: 2, decision: 'adjust', comment: 'x', created_at: '2026-12-01' }];
    const diff = versionDiff(item, versions, reviews);
    expect(diff.editedBy).toBe('Victor');
    expect(diff.trigger).toBeNull();
    expect(diff.fields.map((f) => f.key)).toEqual(['script']);
    const bot = versionDiff(item, [{ ...versions[0], created_by: 'Showrunner' }], reviews);
    expect(bot.editedBy).toBeNull();
    expect(bot.trigger.comment).toBe('x');
  });
});

describe('gravação do Victor (vídeo para o Reels Editor)', () => {
  const MB = 1024 * 1024;
  const file = (name, size, type = '') => {
    const f = new File(['x'], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };

  it('a linha do Reels editado e o limite do bucket', () => {
    expect(RECORDING_KIND).toBe('reels_editado');
    expect(RECORDING_MAX_BYTES).toBe(50 * MB);
  });

  it('recordingMime: o tipo do navegador; sem ele (Windows com .mov), pela extensão', () => {
    expect(recordingMime(file('a.mp4', 1, 'video/mp4'))).toBe('video/mp4');
    expect(recordingMime(file('a.MOV', 1, ''))).toBe('video/quicktime');
    expect(recordingMime(file('a.mp4', 1, 'application/octet-stream'))).toBe('video/mp4');
    expect(recordingMime(file('a.webm', 1, 'video/webm'))).toBeNull();
    expect(recordingMime(null)).toBeNull();
  });

  it('recordingProblem: formato, vazio e acima de 50 MB (com o que fazer); dentro do limite, null', () => {
    expect(recordingProblem(file('a.webm', MB, 'video/webm'))).toBe('O vídeo precisa ser MP4 ou MOV.');
    expect(recordingProblem(file('a.mp4', 0, 'video/mp4'))).toBe('O arquivo está vazio.');
    expect(recordingProblem(file('a.mp4', 50 * MB + 1, 'video/mp4')))
      .toBe('O vídeo tem 51 MB e o limite de envio é 50 MB. Suba no Google Drive e cole o link abaixo.');
    expect(recordingProblem(file('a.mov', 50 * MB, ''))).toBeNull();
  });

  it('recordingPayload: o path do upload e a observação limpa', () => {
    expect(recordingPayload({ id: 'r1' }, 'recordings/r1/x.mp4', '  ', 'Victor'))
      .toEqual({ item_id: 'r1', recording_path: 'recordings/r1/x.mp4', comment: null, reviewer: 'Victor' });
    expect(recordingPayload({ id: 'r1' }, 'recordings/r1/x.mp4', ' Corta ', 'Felipe').comment).toBe('Corta');
  });

  it('driveFileLink: os jeitos de compartilhar um arquivo do Drive viram o link padrão; pasta e outro site, null', () => {
    const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view';
    for (const raw of [DRIVE, `${DRIVE}?usp=sharing`, ' https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr ',
      'https://drive.google.com/open?id=1AbCdEfGhIjKlMnOpQr', 'https://drive.google.com/uc?id=1AbCdEfGhIjKlMnOpQr&export=download']) {
      expect(driveFileLink(raw)).toBe(DRIVE);
    }
    for (const raw of ['https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr', 'https://youtube.com/watch?v=x',
      'http://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view', 'https://drive.google.com.evil.com/file/d/1AbCdEfGhIjKlMnOpQr', '', null]) {
      expect(driveFileLink(raw)).toBeNull();
    }
  });

  it('recordingLinkPayload: o link padrão e a observação limpa', () => {
    expect(recordingLinkPayload({ id: 'r1' }, 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view', ' Corta ', 'Victor'))
      .toEqual({ item_id: 'r1', recording_url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view', comment: 'Corta', reviewer: 'Victor' });
  });
});

describe('versões: aguardando a próxima e prévia de cada uma', () => {
  const ajuste = { id: 'r1', version: 1, decision: 'adjust', comment: 'Música tá muito alta', reviewer: 'Victor', created_at: '2026-12-04T15:41:00Z' };
  const item = (over = {}) => ({ status: 'Ajustar', version: 1, origin_bot: 'Reels Avatar', progress: null, ...over });
  const NOW = new Date('2026-12-08T12:00:00Z');

  it('waitingNotice: diz qual versão falta, o ajuste pedido, onde o bot está e há quanto tempo', () => {
    const n = waitingNotice(item({ progress: { status: 'em_producao', created_at: '2026-12-07T09:31:00Z' } }), [ajuste], NOW);
    expect(n.title).toBe('Aguardando a v2 do Reels Avatar');
    expect(n.request).toMatch(/^Victor pediu ajuste na v1 em .*: “Música tá muito alta”$/);
    expect(n.state).toMatch(/^O Reels Avatar começou a v2 em .* e ainda não entregou\.$/);
    expect(n.preview).toBe('A prévia abaixo ainda é a v1, a que recebeu o ajuste.');
    expect(n.days).toBe(3);
  });

  it('waitingNotice: bot ainda não leu, ou recebeu e não começou', () => {
    expect(waitingNotice(item(), [ajuste], NOW).state).toBe('O Reels Avatar ainda não leu o ajuste.');
    expect(waitingNotice(item({ progress: { status: 'recebido', created_at: '2026-12-07T09:31:00Z' } }), [ajuste], NOW).state)
      .toMatch(/^O Reels Avatar recebeu em .* e ainda não começou\.$/);
  });

  it('waitingNotice: só em Ajustar e sem bot travado', () => {
    expect(waitingNotice(item({ status: 'Aguardando Victor' }), [ajuste], NOW)).toBeNull();
    expect(waitingNotice(item({ progress: { status: 'bloqueado', created_at: '2026-12-07T09:31:00Z' } }), [ajuste], NOW)).toBeNull();
    expect(waitingNotice(null, [], NOW)).toBeNull();
  });

  it('versionMedia: a atual primeiro e cada anterior com a mídia da foto', () => {
    const atual = [{ kind: 'video', path: 'v2.mp4' }];
    const velho = [{ kind: 'video', path: 'v1.mp4' }];
    expect(versionMedia({ version: 2, attachments: atual, created_at: 'x' }, [{ version: 1, created_at: '2026-12-01T10:00:00Z', snapshot: { attachments: velho } }]))
      .toEqual([{ version: 2, current: true, attachments: atual }, { version: 1, current: false, attachments: velho }]);
    expect(versionMedia({ version: 1, attachments: atual }, [])).toEqual([]);
    expect(versionMedia({ version: 2, attachments: atual }, [{ version: 1, snapshot: { attachments: [] } }])).toEqual([]);
  });
});

describe('decisionToast: vídeo aprovado de novo com material', () => {
  it('diz que o material continua e quem foi avisado', () => {
    const item = { code: 'R19', content_kind: RECORDING_KIND, origin_bot: 'Reels Editor' };
    const t = decisionToast('approve', item, new Date('2026-12-09T15:00:00Z'), { Showrunner: true, 'Social Media': true });
    expect(t).toMatch(/O material continua o mesmo, e o Social Media foi avisado para montar a DM no Gaio e agendar\./);
    expect(decisionToast('approve', item, new Date(), { 'Social Media': false })).toMatch(/Social Media não respondeu agora/);
  });
});

describe('materialTrack: onde está o material do Reels', () => {
  const ask = (at, over = {}) => ({ kind: 'pedido', actor: 'Victor', comment: null, notion_url: null, keyword: null, notified: true, created_at: at, ...over });
  const mat = (at) => ({ notion_url: 'https://notion.so/r19', keyword: 'RETRO', version: 1, delivered_at: at, delivered_by: 'Instagram Magnet' });
  const states = (t) => t.steps.map((s) => `${s.label}:${s.state}`);

  it('nada pedido ainda', () => {
    const t = materialTrack({ status: 'Aprovado', material: null, events: [], progress: [] });
    expect(states(t)).toEqual(['Pedido:todo', 'Preparando:todo', 'Entregue:todo', 'Dia:todo', 'DM no Gaio:todo', 'Agendado:todo']);
    expect(t.headline).toMatchObject({ tone: 'idle', who: 'Victor', text: 'Ainda não foi pedido ao Instagram Magnet.' });
  });

  describe('de quem é a vez depois da entrega (R19)', () => {
    const delivered = '2026-12-09T14:30:00Z';
    const base = { status: 'Aprovado', material: mat(delivered), publishDate: '2026-12-12', events: [ask('2026-12-09T14:00:00Z')], progress: [] };
    const at = (iso) => new Date(iso).getTime();
    const agendar = (iso, over = {}) => ask(iso, { kind: 'agendar', ...over });

    it('logo depois da entrega o Social Media está montando a DM, sem botão de cobrar', () => {
      const t = materialTrack({ ...base, now: at('2026-12-09T14:35:00Z') });
      expect(t.headline).toMatchObject({ tone: 'busy', who: 'Social Media', text: 'O Social Media está montando a DM no Gaio.', nudge: false });
    });

    it('10 min sem resposta do Social Media: pede para cobrar', () => {
      const t = materialTrack({ ...base, now: at('2026-12-09T14:41:00Z') });
      expect(t.headline).toMatchObject({ tone: 'warn', who: 'Social Media', text: 'O Social Media ainda não respondeu. Cobre de novo.', nudge: true });
    });

    it('cobrar zera a espera; aviso que não chegou pede para cobrar na hora', () => {
      const cobrado = materialTrack({ ...base, events: [...base.events, agendar('2026-12-09T15:00:00Z')], now: at('2026-12-09T15:02:00Z') });
      expect(cobrado.headline).toMatchObject({ tone: 'busy', nudge: false });
      const falhou = materialTrack({ ...base, events: [...base.events, agendar('2026-12-09T15:00:00Z', { notified: false })], now: at('2026-12-09T15:01:00Z') });
      expect(falhou.headline).toMatchObject({ tone: 'warn', text: 'O aviso não chegou ao Social Media. Cobre de novo.', nudge: true });
    });

    it('o Social Media respondeu: a frase dele aparece e não pede para cobrar', () => {
      const sp = [{ status: 'em_producao', message: 'Conferindo a legenda.', created_at: '2026-12-09T14:32:00Z' }];
      const t = materialTrack({ ...base, scheduleProgress: sp, now: at('2026-12-09T15:30:00Z') });
      expect(t.headline).toMatchObject({ tone: 'busy', who: 'Social Media', detail: 'Conferindo a legenda.', nudge: false });
    });

    it('travou e depois destravou: a trava antiga não fica na tela', () => {
      const sp = [
        { status: 'bloqueado', message: 'Legenda fora das regras', created_at: '2026-12-09T15:40:00Z' },
        { status: 'em_producao', message: 'Legenda v2 conferida e ok.', created_at: '2026-12-09T16:11:00Z' },
      ];
      const regra = { status: 'rascunho', keyword: 'RETRO', updated_at: '2026-12-09T16:11:00Z' };
      const t = materialTrack({ ...base, automation: regra, scheduleProgress: sp, now: at('2026-12-09T16:20:00Z') });
      expect(t.headline).toMatchObject({ tone: 'action', who: 'Victor', text: 'Sua vez: confira a DM do Gaio e aprove.' });
      expect(t.steps[4].state).toBe('now');
    });

    it('travado: pede para mandar de novo depois de resolver', () => {
      const sp = [{ status: 'bloqueado', message: 'Zernio fora do ar', created_at: '2026-12-09T14:40:00Z' }];
      const t = materialTrack({ ...base, scheduleProgress: sp, now: at('2026-12-09T14:41:00Z') });
      expect(t.headline).toMatchObject({ tone: 'blocked', who: 'Social Media', text: 'Social Media travou: Zernio fora do ar', nudge: true });
    });

    it('pediu mudança na DM: a vez volta para o Social Media', () => {
      const regra = { status: 'rascunho', keyword: 'RETRO', updated_at: '2026-12-09T15:00:00Z' };
      const t = materialTrack({ ...base, automation: regra, events: [...base.events, ask('2026-12-09T15:10:00Z', { kind: 'dm_ajuste', comment: 'mais curta' })], now: at('2026-12-09T15:12:00Z') });
      expect(t.headline).toMatchObject({ tone: 'busy', who: 'Social Media', text: 'O Social Media está mudando a DM.' });
    });

    describe('dia e hora do Reels', () => {
      const ligada = { status: 'ligado', keyword: 'RETRO', updated_at: '2026-12-10T20:08:00Z' };
      const semDia = [{ status: 'bloqueado', message: 'Falta o dia: escolha o dia de publicação no cartão do Material.', created_at: '2026-12-10T20:25:00Z' }];

      it('DM ligada e sem dia: a vez é de quem revisa, mesmo com o Social Media travado pedindo o dia', () => {
        const t = materialTrack({ ...base, publishDate: null, automation: ligada, scheduleProgress: semDia, now: at('2026-12-10T20:30:00Z') });
        expect(t.headline).toMatchObject({ tone: 'action', who: 'Victor', text: 'Sua vez: escolha o dia e a hora do Reels.' });
        expect(t.needsSlot).toBe(true);
        expect(states(t)).toEqual(['Pedido:done', 'Preparando:done', 'Entregue:done', 'Dia:now', 'DM no Gaio:done', 'Agendado:todo']);
      });

      it('entregue e sem dia: o Social Media não age; a vez é de quem revisa escolher o dia', () => {
        const t = materialTrack({ ...base, publishDate: null, now: at('2026-12-09T15:30:00Z') });
        expect(states(t)).toEqual(['Pedido:done', 'Preparando:done', 'Entregue:done', 'Dia:now', 'DM no Gaio:todo', 'Agendado:todo']);
        expect(t.headline).toMatchObject({ tone: 'action', who: 'Victor', text: 'Sua vez: escolha o dia e a hora do Reels.' });
        expect(t.waitingSocial).toBe(false);
      });

      it('dia escolhido: a trava de antes do aviso sai da tela e a vez passa para o Social Media', () => {
        const events = [...base.events, agendar('2026-12-10T20:31:00Z', { actor: 'Felipe', comment: '2026-12-12 11:00' })];
        const t = materialTrack({ ...base, automation: ligada, events, scheduleProgress: semDia, publishDate: '2026-12-12', now: at('2026-12-10T20:32:00Z') });
        expect(t.headline).toMatchObject({ tone: 'busy', who: 'Social Media', text: 'DM ligada no Gaio. Falta o Social Media agendar.', nudge: false });
        expect(t.needsSlot).toBe(false);
      });

      it('travou de novo depois do aviso: a trava nova aparece', () => {
        const events = [...base.events, agendar('2026-12-10T20:31:00Z')];
        const sp = [...semDia, { status: 'bloqueado', message: 'Zernio recusou o vídeo', created_at: '2026-12-10T20:33:00Z' }];
        const t = materialTrack({ ...base, automation: ligada, events, scheduleProgress: sp, publishDate: '2026-12-12', now: at('2026-12-10T20:34:00Z') });
        expect(t.headline).toMatchObject({ tone: 'blocked', who: 'Social Media', text: 'Social Media travou: Zernio recusou o vídeo' });
      });
    });
  });

  it('pedido: esperando o bot, depois recebido, montando ou travado', () => {
    const events = [ask('2026-12-09T14:00:00Z')];
    const t = materialTrack({ status: 'Aprovado', material: null, events, progress: [] });
    expect(states(t)).toEqual(['Pedido:done', 'Preparando:now', 'Entregue:todo', 'Dia:todo', 'DM no Gaio:todo', 'Agendado:todo']);
    expect(t.steps[0]).toMatchObject({ at: '2026-12-09T14:00:00Z', by: 'Victor' });
    expect(t.headline.text).toBe('Esperando o Instagram Magnet pegar o pedido.');
    const old = { status: 'em_producao', message: null, created_at: '2026-12-08T10:00:00Z' };
    expect(materialTrack({ status: 'Aprovado', material: null, events, progress: [old] }).headline.text).toBe('Esperando o Instagram Magnet pegar o pedido.');
    expect(materialTrack({ status: 'Aprovado', material: null, events, progress: [{ status: 'em_producao', message: null, created_at: '2026-12-09T14:02:00Z' }] }).headline)
      .toMatchObject({ tone: 'busy', who: 'Instagram Magnet', text: 'O Instagram Magnet está montando o material.' });
    const travado = materialTrack({ status: 'Aprovado', material: null, events, progress: [{ status: 'bloqueado', message: 'Sem acesso ao Notion', created_at: '2026-12-09T14:03:00Z' }] });
    expect(travado.steps[1].state).toBe('blocked');
    expect(travado.headline).toMatchObject({ tone: 'blocked', text: 'Travado: Sem acesso ao Notion' });
    expect(materialTrack({ status: 'Aprovado', material: null, events: [ask('2026-12-09T14:00:00Z', { notified: false })], progress: [] }).headline)
      .toMatchObject({ tone: 'warn', text: 'O Instagram Magnet não respondeu ao pedido. Mande de novo.' });
  });

  it('DM no Gaio: rascunho pede a aprovação, ligada espera o agendamento, travada mostra o motivo', () => {
    const base = { status: 'Aprovado', material: mat('2026-12-09T14:30:00Z'), publishDate: '2026-12-12', events: [ask('2026-12-09T14:00:00Z')], progress: [] };
    const regra = (status) => ({ status, keyword: 'RETRO', updated_at: '2026-12-09T15:00:00Z' });
    const rascunho = materialTrack({ ...base, automation: regra('rascunho') });
    expect(states(rascunho)).toEqual(['Pedido:done', 'Preparando:done', 'Entregue:done', 'Dia:done', 'DM no Gaio:now', 'Agendado:todo']);
    expect(rascunho.headline).toMatchObject({ tone: 'action', who: 'Victor', text: 'Sua vez: confira a DM do Gaio e aprove.' });
    expect(rascunho.dmApproved).toBe(false);
    const aprovada = materialTrack({ ...base, automation: regra('rascunho'), events: [...base.events, ask('2026-12-09T15:10:00Z', { kind: 'dm_aprovada' })], now: new Date('2026-12-09T15:11:00Z').getTime() });
    expect(aprovada.headline).toMatchObject({ tone: 'busy', who: 'Social Media', text: 'DM aprovada. O Social Media liga a regra no Gaio e agenda.' });
    expect(aprovada.dmApproved).toBe(true);
    const ligada = materialTrack({ ...base, automation: regra('ligado'), now: new Date('2026-12-09T15:01:00Z').getTime() });
    expect(states(ligada)).toEqual(['Pedido:done', 'Preparando:done', 'Entregue:done', 'Dia:done', 'DM no Gaio:done', 'Agendado:now']);
    expect(ligada.headline).toMatchObject({ tone: 'busy', who: 'Social Media', text: 'DM ligada no Gaio. Falta o Social Media agendar.' });
    expect(ligada.steps[4].at).toBe('2026-12-09T15:00:00Z');
    const travado = materialTrack({ ...base, automation: regra('rascunho'), scheduleProgress: [{ status: 'bloqueado', message: 'Zernio recusou o vídeo', created_at: '2026-12-09T16:00:00Z' }] });
    expect(travado.headline).toMatchObject({ tone: 'blocked', text: 'Social Media travou: Zernio recusou o vídeo' });
    expect(travado.steps[4].state).toBe('blocked');
  });

  it('entregue, ajuste pedido depois da entrega e agendado', () => {
    const entregue = materialTrack({ status: 'Aprovado', material: mat('2026-12-09T14:30:00Z'), publishDate: '2026-12-12', events: [ask('2026-12-09T14:00:00Z')], progress: [], now: new Date('2026-12-09T14:31:00Z').getTime() });
    expect(states(entregue)).toEqual(['Pedido:done', 'Preparando:done', 'Entregue:done', 'Dia:done', 'DM no Gaio:now', 'Agendado:todo']);
    expect(entregue.headline).toMatchObject({ tone: 'busy', who: 'Social Media', text: 'O Social Media está montando a DM no Gaio.' });
    const ajuste = materialTrack({ status: 'Aprovado', material: mat('2026-12-09T14:30:00Z'), events: [ask('2026-12-09T14:00:00Z'), ask('2026-12-09T15:00:00Z', { kind: 'ajuste', comment: 'troca' })], progress: [] });
    expect(states(ajuste)).toEqual(['Ajuste pedido:done', 'Preparando:now', 'Entregue:todo', 'Dia:todo', 'DM no Gaio:todo', 'Agendado:todo']);
    const agendado = materialTrack({ status: 'Agendado', scheduled_at: '2026-12-12T12:00:00Z', material: mat('2026-12-09T14:30:00Z'), automation: { status: 'ligado' }, events: [], progress: [] });
    expect(states(agendado)).toEqual(['Pedido:done', 'Preparando:done', 'Entregue:done', 'Dia:done', 'DM no Gaio:done', 'Agendado:done']);
    expect(agendado.steps[5].at).toBe('2026-12-12T12:00:00Z');
    expect(agendado.headline.tone).toBe('done');
  });

  it('agendado com a regra do Gaio desligada: a DM fica travada, mesmo se o bot disse que ligou', () => {
    const base = { status: 'Agendado', scheduled_at: '2026-12-18T13:00:00Z', material: mat('2026-12-17T10:00:00Z'), events: [], progress: [] };
    const semRegra = materialTrack({ ...base, automation: { status: 'rascunho' } });
    expect(states(semRegra)[4]).toBe('DM no Gaio:blocked');
    expect(semRegra.headline).toMatchObject({ tone: 'blocked', text: 'Quem comentar RETRO pode ficar sem o Direct. A regra do Gaio ainda não foi ligada.' });
    const mentiu = materialTrack({ ...base, automation: { status: 'ligado' }, ruleCheck: { problem: 'A regra está desligada no Gaio.' } });
    expect(mentiu.headline.text).toMatch(/A regra está desligada no Gaio/);
    expect(materialTrack({ ...base, automation: { status: 'rascunho' }, ruleCheck: { problem: null } }).headline.tone).toBe('done');
    // Material sem palavra-chave não tem DM para conferir.
    expect(materialTrack({ ...base, material: { ...base.material, keyword: null } }).headline.tone).toBe('done');
  });

  it('com o hub ligando a regra: diz que é o hub, mostra a falha na hora e depois espera o Social Media agendar', () => {
    const at = '2026-12-17T10:00:00Z';
    const ev = (kind, actor, created_at) => ({ kind, actor, created_at, notified: true });
    const base = { status: 'Aprovado', publishDate: '2026-12-20', material: mat(at), progress: [], automation: { status: 'rascunho', updated_at: at }, events: [ev('dm_aprovada', 'Victor', '2026-12-17T11:00:00Z')], now: Date.parse('2026-12-17T11:01:00Z') };
    expect(materialTrack({ ...base, hubDm: 'pendente' })).toMatchObject({ hubPending: true, dmProblem: null, headline: { who: 'Hub', tone: 'busy' } });
    expect(materialTrack({ ...base, hubDm: 'pendente', ruleCheck: { problem: 'O link não abre.' } }).headline).toMatchObject({ tone: 'blocked', text: expect.stringMatching(/O link não abre/) });
    const ligada = { ...base, hubDm: 'ligada', automation: { status: 'ligado', reported_by: 'Hub', updated_at: '2026-12-17T11:02:00Z' }, events: [...base.events, ev('automacao', 'Hub', '2026-12-17T11:02:00Z')] };
    expect(materialTrack({ ...ligada, now: Date.parse('2026-12-17T11:05:00Z') }).headline).toMatchObject({ who: 'Social Media', tone: 'busy' });
    expect(materialTrack({ ...ligada, now: Date.parse('2026-12-17T11:13:00Z') }).headline).toMatchObject({ tone: 'warn', nudge: true });
  });
});

describe('wordDiff: só o que mudou fica marcado', () => {
  const show = (parts) => parts.map((p) => (p.type === 'same' ? p.text : p.type === 'add' ? `[+${p.text}]` : `[-${p.text}]`)).join('');

  it('texto igual vira um trecho só, sem marca', () => {
    expect(wordDiff('Agora o Claude cuida do Instagram.', 'Agora o Claude cuida do Instagram.')).toEqual([{ type: 'same', text: 'Agora o Claude cuida do Instagram.' }]);
  });

  it('R17: a frase que mudou sai inteira e entra inteira, sem picotar nas palavras soltas iguais', () => {
    const v1 = 'É de graça.\nEle ainda escreve a legenda, planeja a semana e dá uma nota de 0 a 100 pro seu perfil.\nFim.';
    const v2 = 'É de graça.\nEle ainda escreve a legenda, agenda e publica posts com a sua aprovação.\nFim.';
    expect(show(wordDiff(v1, v2))).toBe(
      'É de graça.\nEle ainda escreve a legenda, [-planeja a semana e dá uma nota de 0 a 100 pro seu perfil.][+agenda e publica posts com a sua aprovação.]\nFim.',
    );
  });

  it('mudança não atravessa a linha em branco que ficou igual (R03)', () => {
    const v1 = 'Testei: o que melhorou e onde ainda erra.\n\nLink na bio.';
    const v2 = 'Testei: o que melhorou, onde ainda erra e como usar amanhã.\n\nComente CURSOR.';
    expect(show(wordDiff(v1, v2))).toBe(
      'Testei: o que [-melhorou e onde ainda erra.][+melhorou, onde ainda erra e como usar amanhã.]\n\n[-Link na bio.][+Comente CURSOR.]',
    );
  });

  it('linha nova no fim aparece só como entrada', () => {
    expect(show(wordDiff('Um.', 'Um.\nDois.'))).toBe('Um.[+\nDois.]');
  });

  it('vazio de um lado', () => {
    expect(wordDiff('', 'Oi')).toEqual([{ type: 'add', text: 'Oi' }]);
    expect(wordDiff('Oi', '')).toEqual([{ type: 'del', text: 'Oi' }]);
  });
});

describe('phaseHint: o que tira o item da fase em que ele está', () => {
  const at = (journey, status, extra = {}) => phaseHint({ journey, status, content_kind: journey === 'video' ? 'reels_editado' : 'roteiro', origin_bot: 'Showrunner', ...extra });
  it('cada fase diz o próximo passo e quem faz', () => {
    expect(at('roteiro', 'Aguardando Victor')).toMatch(/Aprovar leva para a Gravação/);
    expect(at('roteiro', 'Ajustar')).toMatch(/Showrunner.*versão nova/);
    expect(at('gravacao', 'Aprovado')).toMatch(/Vai para a Edição quando você subir o vídeo gravado/);
    expect(at('edicao', 'Aprovado')).toMatch(/Reels Editor está editando/);
    expect(at('video', 'Aguardando Victor')).toMatch(/Aprovar leva para o Material.*ajuste.*Reels Editor.*Voltar para Gravação/);
    expect(at('video', 'Ajustar')).toMatch(/Reels Editor está refazendo/);
    expect(at('video', 'Aprovado')).toMatch(/Material.*Instagram Magnet.*Social Media.*Agendado/);
    expect(at('video', 'Agendado')).toMatch(/publicado/);
  });
  it('fora da esteira de vídeo, nada', () => {
    expect(phaseHint({ journey: null, status: 'Aguardando Victor', content_kind: 'carrossel' })).toBeNull();
    expect(phaseHint(null)).toBeNull();
  });
});

describe('post transacional do LinkedIn', () => {
  const post = { code: 'T01', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', version: 1 };
  const at = new Date('2026-12-10T14:05:00');

  it('tem rótulo próprio', () => {
    expect(kindLabel('post_linkedin')).toBe('Post LinkedIn');
    expect(kindLabel('post_linkedin_fundo')).toBe('Post fundo de funil');
  });

  it('aprovado fica pronto para postar, sem esperar o Social Media', () => {
    expect(nextStep({ ...post, status: 'Aprovado' })).toBe('Pronto para agendar');
  });

  it('o aviso da decisão fala do bot dono, nunca do Social Media nem do Showrunner', () => {
    const notified = { 'Post LinkedIn': true };
    expect(decisionToast('approve', post, at, notified)).toBe('T01 · Aprovado às 14:05. Agende em Publicação, ao lado do post: escolha a rede, o dia e a hora.');
    expect(decisionToast('adjust', post, at, notified)).toBe('T01 · Ajuste enviado às 14:05. O Post LinkedIn foi avisado agora e vai refazer. Acompanhe na aba Com o bot; quando ele entregar, vai para a aba Ajuste feito.');
    expect(decisionToast('adjust', post, at, { 'Post LinkedIn': false })).toBe('T01 · Ajuste enviado ao Post LinkedIn às 14:05. Ele vê na próxima vez que ler as decisões; quando abrir, a linha do tempo mostra "Bot recebeu".');
    expect(decisionToast('reject', post, at, notified)).toBe('T01 · Reprovado às 14:05. O Post LinkedIn foi avisado agora e guarda o motivo para os próximos.');
  });
});

describe('cheat sheet (one-pager de vendas)', () => {
  const sheet = { code: 'CS01', content_kind: 'cheat_sheet', origin_bot: 'Cheat Sheet', version: 1 };
  const at = new Date('2026-12-14T14:05:00');

  it('tem rótulo próprio', () => {
    expect(kindLabel('cheat_sheet')).toBe('Cheat sheet');
  });

  it('aprovado fica pronto para baixar, sem esperar o Social Media', () => {
    expect(nextStep({ ...sheet, status: 'Aprovado' })).toBe('Pronto para baixar e postar');
  });

  it('o aviso da decisão fala do bot dono, nunca do Social Media nem do Showrunner', () => {
    const notified = { 'Cheat Sheet': true };
    expect(decisionToast('approve', sheet, at, notified)).toBe('CS01 · Aprovado às 14:05. Baixe o arquivo aqui mesmo para postar ou mandar como lead magnet.');
    expect(decisionToast('adjust', sheet, at, notified)).toBe('CS01 · Ajuste enviado às 14:05. O Cheat Sheet foi avisado agora e vai refazer. Acompanhe na aba Com o bot; quando ele entregar, vai para a aba Ajuste feito.');
    expect(decisionToast('reject', sheet, at, notified)).toBe('CS01 · Reprovado às 14:05. O Cheat Sheet foi avisado agora e guarda o motivo para os próximos.');
  });

  it('onePagerFiles: PDF e imagens na ordem, cada um com link de baixar e nome', () => {
    const signed = (p) => `https://x.supabase.co/storage/v1/object/sign/bot-deliveries/${p}?token=t`;
    const files = onePagerFiles([
      { kind: 'image', path: 'items/cs01/v1/one-pager.png', signed_url: signed('items/cs01/v1/one-pager.png'), order: 1 },
      { kind: 'document', path: 'items/cs01/v1/one-pager.pdf', signed_url: signed('items/cs01/v1/one-pager.pdf'), order: 0, size: 2_400_000 },
      { kind: 'link', url: 'https://docs.google.com/spreadsheets/d/abc', order: 2 },
      { kind: 'image', path: 'items/cs01/v1/sem-link.png', order: 3 },
    ], 'CS01');
    expect(files.map((f) => [f.type, f.label, f.href])).toEqual([
      ['pdf', 'PDF', `${signed('items/cs01/v1/one-pager.pdf')}&download=CS01-one-pager.pdf`],
      ['image', 'Imagem', `${signed('items/cs01/v1/one-pager.png')}&download=CS01-one-pager.png`],
      ['link', 'docs.google.com', 'https://docs.google.com/spreadsheets/d/abc'],
    ]);
    expect(files[0].src).toBe(signed('items/cs01/v1/one-pager.pdf'));
    expect(onePagerFiles(null)).toEqual([]);
  });
});

it('a aba do que está com o bot refazendo se chama Com o bot', () => {
  expect(tabLabel('Ajustar')).toBe('Com o bot');
  expect(tabLabel('Published')).toBe('Publicado');
  expect(tabLabel('Aprovado')).toBe('Aprovado');
});

describe('downloadHref: baixar o GIF do post', () => {
  it('link assinado do Supabase ganha download= com o nome do arquivo', () => {
    const a = { kind: 'image', path: 'items/t01/v1/ferramentas.gif', signed_url: 'https://x.supabase.co/storage/v1/object/sign/bot-deliveries/items/t01/v1/ferramentas.gif?token=abc' };
    expect(downloadHref(a, 'T01')).toBe('https://x.supabase.co/storage/v1/object/sign/bot-deliveries/items/t01/v1/ferramentas.gif?token=abc&download=T01-ferramentas.gif');
  });

  it('link de fora fica como está; sem link, null', () => {
    expect(downloadHref({ kind: 'image', url: 'https://cdn.example/x.gif' }, 'T01')).toBe('https://cdn.example/x.gif');
    expect(downloadHref({ kind: 'image' }, 'T01')).toBeNull();
  });
});

describe('feedFold: onde o feed do LinkedIn corta a copy', () => {
  it('corta depois da 3ª linha (linha vazia conta)', () => {
    const text = 'Gancho forte.\nSegunda linha.\n\nCorpo que só aparece no mais.';
    expect(feedFold(text)).toEqual({ head: 'Gancho forte.\nSegunda linha.', folded: true });
  });

  it('linha longa corta perto de 210 caracteres, numa palavra inteira', () => {
    const text = `${'palavra '.repeat(40)}fim`;
    const { head, folded } = feedFold(text);
    expect(folded).toBe(true);
    expect(head.length).toBeLessThanOrEqual(210);
    expect(head.endsWith('palavra')).toBe(true);
  });

  it('texto curto não corta', () => {
    expect(feedFold('Só uma linha.')).toEqual({ head: 'Só uma linha.', folded: false });
    expect(feedFold('')).toEqual({ head: '', folded: false });
  });
});

describe('versionPosts: as versões de um post para pôr lado a lado', () => {
  const gif = (v) => [{ kind: 'image', path: `items/t/v${v}/post.gif` }];
  const item = { version: 3, caption: 'copy 3', attachments: gif(3) };

  it('traz a atual e as anteriores, da mais antiga para a mais nova, com legenda e mídia', () => {
    const versions = [
      { version: 2, snapshot: { caption: 'copy 2', attachments: gif(2) } },
      { version: 1, snapshot: { caption: 'copy 1', attachments: gif(1) } },
    ];
    expect(versionPosts(item, versions)).toEqual([
      { version: 1, current: false, caption: 'copy 1', attachments: gif(1) },
      { version: 2, current: false, caption: 'copy 2', attachments: gif(2) },
      { version: 3, current: true, caption: 'copy 3', attachments: gif(3) },
    ]);
  });

  it('versão anterior só com legenda entra (o bot pode ter mudado só o texto)', () => {
    const out = versionPosts(item, [{ version: 2, snapshot: { caption: 'copy 2' } }]);
    expect(out.map((v) => v.version)).toEqual([2, 3]);
    expect(out[0].attachments).toEqual([]);
  });

  it('sem versão anterior guardada não há o que comparar', () => {
    expect(versionPosts({ version: 1, caption: 'x' }, [])).toEqual([]);
    expect(versionPosts(item, [{ version: 3, snapshot: { caption: 'copy 3' } }])).toEqual([]);
    expect(versionPosts(null, [])).toEqual([]);
  });
});

describe('linkedinMedia: o que a prévia do post mostra', () => {
  const opt = (n) => ({ kind: 'image', role: 'cover_option', path: `items/t/v1/estilo${n}.png`, order: n });
  const gif = { kind: 'image', path: 'items/t/v1/post.gif', order: 0 };

  it('com GIF, mostra o GIF mesmo com estilo escolhido', () => {
    expect(linkedinMedia([opt(1), opt(2), gif], opt(2).path)).toEqual([gif]);
  });
  it('com GIF, quem clicou numa opção vê a opção; sem opção escolhida continua no GIF', () => {
    expect(linkedinMedia([opt(1), opt(2), gif], opt(2).path, true)).toEqual([opt(2)]);
    expect(linkedinMedia([opt(1), opt(2), gif], null, true)).toEqual([gif]);
  });
  it('sem GIF, mostra o estilo escolhido; sem escolha, o primeiro', () => {
    expect(linkedinMedia([opt(1), opt(2)], opt(2).path)).toEqual([opt(2)]);
    expect(linkedinMedia([opt(2), opt(1)], null)).toEqual([opt(1)]);
  });
  it('sem nada, vazio', () => {
    expect(linkedinMedia([], null)).toEqual([]);
    expect(linkedinMedia(null, null)).toEqual([]);
  });
});

describe('pontos marcados na imagem', () => {
  const rect = { left: 100, top: 50, width: 200, height: 400 };

  it('pinPoint dá a posição em % da largura e da altura, presa entre 0 e 100', () => {
    expect(pinPoint(rect, 150, 250)).toEqual({ x: 25, y: 50 });
    expect(pinPoint(rect, 0, 9999)).toEqual({ x: 0, y: 100 });
    expect(pinPoint({ left: 0, top: 0, width: 0, height: 0 }, 10, 10)).toEqual({ x: 0, y: 0 });
  });

  it('pinsComment escreve cada ponto numerado, com onde fica e o que mudar', () => {
    const text = pinsComment([{ x: 25, y: 50, text: ' Logo maior ' }, { x: 80, y: 10, text: '' }], 'no estilo 2');
    expect(text).toBe([
      'Pontos marcados na imagem (no estilo 2). A posição é em % da largura (x) e da altura (y), contando do canto de cima à esquerda:',
      '1. x 25%, y 50%: Logo maior',
      '2. x 80%, y 10%: olhe este ponto',
    ].join('\n'));
    expect(pinsComment([], 'no GIF')).toBe('');
  });

  it('joinComment junta os pedaços que têm texto, com uma linha em branco entre eles', () => {
    expect(joinComment(' a ', '', null, 'b')).toBe('a\n\nb');
    expect(joinComment('', null)).toBe('');
  });

  it('os pedidos prontos dizem ao bot o que fazer', () => {
    expect(gifComment(3)).toBe('Faça o GIF animado no estilo 3.');
    expect(VARIATIONS_COMMENT).toMatch(/outras variações para este mesmo post/);
  });
});

describe('quando vai ao ar (Agendado e calendário)', () => {
  it('airSlot: o agendamento do Zernio vale, no horário de Brasília; sem ele, o dia e a hora do hub', () => {
    expect(airSlot({ scheduled_at: '2026-12-11T14:00:00+00:00', publish_date: null })).toEqual({ day: '2026-12-11', time: '11:00' });
    expect(airSlot({ scheduled_at: '2026-12-12T02:30:00Z' })).toEqual({ day: '2026-12-11', time: '23:30' });
    expect(airSlot({ scheduled_at: null, publish_date: '2026-12-15', publish_time: '18:30' })).toEqual({ day: '2026-12-15', time: '18:30' });
    expect(airSlot({ scheduled_at: null, publish_date: '2026-12-15', publish_time: null })).toEqual({ day: '2026-12-15', time: null });
    expect(airSlot({ scheduled_at: null, publish_date: null })).toBeNull();
  });

  it('airLabel: dia da semana, dia/mês e hora', () => {
    expect(airLabel({ scheduled_at: '2026-12-11T14:00:00+00:00' })).toBe('sex, 11/12 às 11:00');
    expect(airLabel({ publish_date: '2026-12-15', publish_time: null })).toBe('ter, 15/12');
    expect(airLabel({})).toBeNull();
  });

  it('monthGrid: semanas de segunda a domingo, com os dias do mês', () => {
    const weeks = monthGrid(2026, 11);
    expect(weeks[0]).toEqual([null, '2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(weeks.flat().filter(Boolean)).toHaveLength(31);
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks.at(-1)).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', null, null, null]);
  });

  it('materialTrack agendado: diz quando vai ao ar, sem "material entregue"', () => {
    const t = materialTrack({ status: 'Agendado', scheduled_at: '2026-12-11T14:00:00+00:00', publishDate: '2026-12-11', material: { notion_url: 'https://x.notion.site/a', keyword: 'A', delivered_at: '2026-12-09T14:30:00Z' }, automation: { status: 'ligado' } });
    expect(t.headline.text).toBe('Agendado no Zernio: vai ao ar sex, 11/12 às 11:00.');
  });
});

describe('capas do YouTube', () => {
  const capa = (i) => ({ path: `items/x/v1/capa-${i}.jpg`, kind: 'image', role: 'cover_option', order: i });
  const item = {
    code: 'NI-0A1B2C3D', content_kind: 'capa_youtube', origin_bot: 'YouTube',
    attachments: [capa(2), capa(1), capa(3)],
    caption_options: ['Título um', 'Título dois', 'Título três'],
  };

  it('junta capa N com título N pela ordem', () => {
    expect(youtubePairs(item).map((p) => [p.cover.path, p.title])).toEqual([
      ['items/x/v1/capa-1.jpg', 'Título um'], ['items/x/v1/capa-2.jpg', 'Título dois'], ['items/x/v1/capa-3.jpg', 'Título três'],
    ]);
  });

  it('o comentário leva a capa e o título; o título pode ser de outro par', () => {
    expect(youtubePickComment(item, 'items/x/v1/capa-2.jpg')).toBe('Capa 2 com o título 2: "Título dois"');
    expect(youtubePickComment(item, 'items/x/v1/capa-2.jpg', 2)).toBe('Capa 2 com o título 3: "Título três"');
    expect(youtubePickComment(item, null)).toBe('');
    expect(youtubePickComment({ ...item, content_kind: 'carrossel' }, 'items/x/v1/capa-2.jpg')).toBe('');
  });

  it('aprovado: o aviso manda baixar a capa, e a decisão vai direto ao bot YouTube', () => {
    const when = new Date('2026-12-21T14:05:00-03:00');
    expect(decisionToast('approve', item, when)).toMatch(/Baixe a capa e copie o título/);
    expect(decisionToast('adjust', item, when, { YouTube: true })).toMatch(/O YouTube foi avisado agora/);
  });
});
