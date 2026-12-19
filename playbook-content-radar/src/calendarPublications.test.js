import { describe, expect, it } from 'vitest';
import { calendarEntries, calendarItems, KIND_LABELS, previewMedia } from './calendarPublications.js';

const row = (over = {}) => ({
  id: 'p1', item_id: 'i1', network: 'linkedin', scheduled_for: '2026-12-16T12:30:00Z', status: 'agendado', post_url: null, error: null,
  published_at: null, code: 'T09', title: 'T09', content_kind: 'post_linkedin', caption: 'Vendedor que liga pra qualquer um\n\nsegue', source: 'hub', ...over,
});

describe('calendário: publicações do hub', () => {
  it('usa a primeira linha da copy como título, com a rede, o horário e o tipo', () => {
    const [e] = calendarEntries([row()], []);
    expect(e).toMatchObject({
      key: 'pub-p1', platform: 'linkedin', status: 'agendado', title: 'Vendedor que liga pra qualquer um', code: 'T09',
      kind: 'Transacional', time: '09:30', dayKey: '2026-12-16', source: 'hub',
    });
  });

  it('publicado que a coleta já trouxe no mesmo dia e rede não aparece duas vezes', () => {
    const pub = row({ status: 'publicado', published_at: '2026-12-16T12:31:00Z', post_url: 'https://li/1' });
    const coletado = { platform: 'linkedin', published_at: '2026-12-16T12:31:10Z' };
    expect(calendarEntries([pub], [coletado])).toEqual([]);
    expect(calendarEntries([pub], [{ platform: 'instagram', published_at: '2026-12-16T12:31:10Z' }])).toHaveLength(1);
  });

  it('dia é o de Brasília: 23h30 do dia 16 continua no dia 16', () => {
    const [e] = calendarEntries([row({ scheduled_for: '2026-12-17T02:30:00Z' })], []);
    expect(e.dayKey).toBe('2026-12-16');
    expect(e.time).toBe('23:30');
  });

  it('sem copy usa o título do item; ordena pelo horário', () => {
    const list = calendarEntries([row({ id: 'b', scheduled_for: '2026-12-16T20:00:00Z', caption: null, title: 'C12 — carrossel', content_kind: 'carrossel' }), row({ id: 'a' })], []);
    expect(list.map((e) => e.key)).toEqual(['pub-a', 'pub-b']);
    expect(list[1]).toMatchObject({ title: 'C12 — carrossel', kind: KIND_LABELS.carrossel });
  });
});

describe('calendário: agendado direto no Zernio', () => {
  const z = (over = {}) => ({ id: 'z1-linkedin', zernio_post_id: 'z1', network: 'linkedin', scheduled_for: '2026-12-18T14:00:00.000Z', caption: 'Post feito no app do Zernio\nresto', ...over });

  it('entra como agendado, marcado como do Zernio', () => {
    const [e] = calendarEntries([], [], [z()]);
    expect(e).toMatchObject({ key: 'zernio-z1-linkedin', platform: 'linkedin', status: 'agendado', source: 'zernio', title: 'Post feito no app do Zernio', kind: 'Zernio', time: '11:00', dayKey: '2026-12-18' });
  });

  it('o mesmo post que o hub ou o Social Media já mostram (rede e minuto iguais) aparece uma vez só', () => {
    const doHub = row({ scheduled_for: '2026-12-18T14:00:00Z' });
    expect(calendarEntries([doHub], [], [z()]).map((e) => e.source)).toEqual(['hub']);
    expect(calendarEntries([doHub], [], [z({ id: 'z1-instagram', network: 'instagram' })])).toHaveLength(2);
    expect(calendarEntries([doHub], [], [z({ scheduled_for: '2026-12-18T15:00:00.000Z' })])).toHaveLength(2);
  });
});

describe('calendário: um formato só para o cartão, o dia e o detalhe', () => {
  it('agendado do hub leva a copy inteira para o detalhe', () => {
    const [item] = calendarItems(calendarEntries([row()], []), [], []);
    expect(item).toMatchObject({ key: 'pub-p1', source: 'hub', status: 'agendado', text: 'Vendedor que liga pra qualquer um\n\nsegue', dayKey: '2026-12-16', time: '09:30' });
  });

  it('coletado vira publicado, no dia de Brasília, com as métricas', () => {
    const post = { key: 'li-1', platform: 'linkedin', owner_name: 'Victor Baggio', published_at: '2026-12-17T02:10:00Z', title: 'Gancho', text: 'Gancho\n\ncorpo', url: 'https://li/1', likes: 10, comments: 3, shares: 1, views: 900, engagement_total: 14 };
    const [item] = calendarItems([], [post], []);
    expect(item).toMatchObject({ source: 'coletado', status: 'publicado', dayKey: '2026-12-16', time: '23:10', owner: 'Victor Baggio', text: 'Gancho\n\ncorpo' });
    expect(item.metrics).toEqual({ likes: 10, comments: 3, shares: 1, views: 900, engagement: 14 });
  });

  it('pauta agendada no dia, sem horário, fica depois dos horários do mesmo dia', () => {
    const idea = { id: 'x', title: 'Pauta', scheduledAt: '2026-12-16', scheduledAssignee: 'Victor', finalPostText: 'Texto final', summary: 'resumo' };
    const list = calendarItems(calendarEntries([row()], []), [], [idea, { id: 'y', title: 'Sem data' }]);
    expect(list.map((i) => i.key)).toEqual(['pub-p1', 'idea-x']);
    expect(list[1]).toMatchObject({ source: 'pauta', status: 'agendado', time: '', text: 'Texto final', owner: 'Victor', idea });
  });

  it('Repositórios da Semana (RS-) é da comunidade na Whop, não do Instagram', () => {
    const rs = row({ id: 'rs', network: 'instagram', source: 'social_media', code: 'RS-2026-12-16', content_kind: 'video_longo' });
    expect(calendarEntries([rs], [])[0].platform).toBe('comunidade');
    // agendado de verdade no Instagram pelo hub continua Instagram
    expect(calendarEntries([row({ network: 'instagram', code: 'C12', content_kind: 'carrossel' })], [])[0].platform).toBe('instagram');
  });

  it('título sem o negrito do markdown', () => {
    const [e] = calendarEntries([row({ caption: '**🧰 Repositórios da Semana #03**\nresto', content_kind: 'video_longo' })], []);
    expect(e).toMatchObject({ title: '🧰 Repositórios da Semana #03', kind: 'Vídeo longo' });
  });

  it('Repositórios da Semana publicado na comunidade fica no calendário, mesmo com Instagram coletado no dia', () => {
    const rs = row({ network: 'comunidade', status: 'publicado', scheduled_for: '2026-12-18T17:00:00Z', post_url: 'https://whop.com/x', content_kind: 'video_longo', source: 'repositorios' });
    const coletado = { platform: 'instagram', published_at: '2026-12-18T17:00:00Z' };
    const zernio = { id: 'z9', network: 'instagram', scheduled_for: '2026-12-18T17:00:00Z', caption: 'Reels' };
    const list = calendarItems(calendarEntries([rs], [coletado], [zernio]), [], []);
    expect(list).toHaveLength(2);
    expect(list.find((i) => i.platform === 'comunidade')).toMatchObject({ status: 'publicado', origin: 'repositorios', url: 'https://whop.com/x', dayKey: '2026-12-18', time: '14:00' });
  });

  it('coletado sem data não entra', () => {
    expect(calendarItems([], [{ key: 'k', platform: 'youtube', published_at: null }], [])).toEqual([]);
  });
});

describe('calendário: mídia da prévia', () => {
  const opt = (path) => ({ kind: 'image', role: 'cover_option', path, signed_url: `https://s/${path}` });

  it('post do LinkedIn mostra a capa escolhida, não as outras opções', () => {
    const prod = { content_kind: 'post_linkedin', cover_path: 'b', attachments: [opt('a'), opt('b'), opt('c')] };
    expect(previewMedia({}, prod)).toEqual([{ kind: 'image', src: 'https://s/b' }]);
  });

  it('Instagram: capa escolhida primeiro, depois as imagens e o vídeo; link fica de fora', () => {
    const prod = {
      content_kind: 'carrossel', cover_path: 'b',
      attachments: [opt('a'), opt('b'), { kind: 'link', url: 'https://yt' }, { kind: 'image', path: 'c2', signed_url: 'https://s/c2' }, { kind: 'video', path: 'v', signed_url: 'https://s/v' }],
    };
    expect(previewMedia({}, prod).map((m) => m.src)).toEqual(['https://s/b', 'https://s/c2', 'https://s/v']);
  });

  it('sem capa escolhida, a primeira opção vira a capa', () => {
    const prod = { content_kind: 'video_longo', cover_path: null, attachments: [opt('a'), opt('b')] };
    expect(previewMedia({}, prod)).toEqual([{ kind: 'image', src: 'https://s/a' }]);
  });

  it('coletado usa a mídia do post; vídeo pelo tipo', () => {
    expect(previewMedia({ media: 'https://m/1', mediaType: 'video/mp4' })).toEqual([{ kind: 'video', src: 'https://m/1' }]);
    expect(previewMedia({ media: 'https://m/2' })).toEqual([{ kind: 'image', src: 'https://m/2' }]);
    expect(previewMedia({ media: null })).toEqual([]);
  });
});
