import { describe, expect, it } from 'vitest';
import { boardStage, boardSummary, canArchive, cardStatus } from './leadMagnetBoard.js';

const pedido = (delivered = null) => ({ id: 'req-1', idea_id: 'a', requested_by: 'Victor', delivered });
const entrega = (status) => pedido({ id: 'item-1', status, title: 'A nossa versão' });

describe('boardStage', () => {
  it('sem pedido ao bot, vale a etapa da produção à mão', () => {
    expect(boardStage({}, null)).toBe('queue');
    expect(boardStage({ manualStatus: 'em_producao' }, null)).toBe('production');
    expect(boardStage({ finalPostText: 'Copy pronta' }, null)).toBe('review');
  });

  it('pedido sem entrega fica em produção, mesmo com a pauta ainda na fila', () => {
    expect(boardStage({}, pedido())).toBe('production');
  });

  it('a entrega do bot decide a coluna pelo status dela', () => {
    expect(boardStage({}, entrega('Aguardando Victor'))).toBe('review');
    expect(boardStage({}, entrega('Ajustar'))).toBe('production');
    expect(boardStage({}, entrega('Aprovado'))).toBe('done');
    expect(boardStage({}, entrega('Agendado'))).toBe('done');
    expect(boardStage({}, entrega('Published'))).toBe('done');
  });

  it('entrega reprovada devolve a pauta para as curtidas', () => {
    expect(boardStage({ manualStatus: 'em_producao' }, entrega('Reprovado'))).toBe('queue');
  });

  it('pauta programada fica em Aprovadas, com ou sem bot', () => {
    expect(boardStage({ scheduledAt: '2026-12-20' }, null)).toBe('done');
    expect(boardStage({ scheduledAt: '2026-12-20' }, entrega('Aguardando Victor'))).toBe('done');
  });
});

describe('cardStatus', () => {
  it('diz com quem está a pauta', () => {
    expect(cardStatus({}, pedido())).toEqual({ text: 'Bot produzindo', tone: 'warn' });
    expect(cardStatus({}, entrega('Aguardando Victor'))).toEqual({ text: 'Bot entregou', tone: 'bot' });
    expect(cardStatus({}, entrega('Ajustar'))).toEqual({ text: 'Bot ajustando', tone: 'warn' });
    expect(cardStatus({}, entrega('Aprovado'))).toEqual({ text: 'Entrega aprovada', tone: 'ok' });
    expect(cardStatus({}, entrega('Reprovado'))).toEqual({ text: 'Entrega reprovada', tone: 'bad' });
    expect(cardStatus({ manualStatus: 'em_producao' }, null)).toEqual({ text: 'Sem pedido ao bot', tone: null });
  });

  it('pauta só curtida não ganha etiqueta: a coluna já diz', () => {
    expect(cardStatus({}, null)).toBeNull();
  });

  it('pauta programada mostra a data', () => {
    expect(cardStatus({ scheduledAt: '2026-12-20' }, null)).toEqual({ text: 'Programado · 20 de dezembro', tone: 'ok' });
  });
});

describe('canArchive', () => {
  it('só a pauta programada não se descarta pelo quadro', () => {
    expect(canArchive({ scheduledAt: '2026-12-20' })).toBe(false);
    expect(canArchive({ manualStatus: 'em_producao' })).toBe(true);
  });
});

describe('boardSummary', () => {
  it('conta cada coluna e só fala das aprovadas quando existem', () => {
    expect(boardSummary({ queue: 11, production: 3, review: 1, done: 0 })).toBe('11 curtidas · 3 em produção · 1 para revisar');
    expect(boardSummary({ queue: 1, production: 0, review: 0, done: 2 })).toBe('1 curtida · 0 em produção · 0 para revisar · 2 aprovadas');
  });
});
