import { describe, expect, it } from 'vitest';
import { calendarEntries, KIND_LABELS } from './calendarPublications.js';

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
