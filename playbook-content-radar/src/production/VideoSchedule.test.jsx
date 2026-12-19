/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import VideoSchedule, { schedulesVideo } from './VideoSchedule.jsx';

const when = '2030-01-10T14:00:00Z';
const base = { id: 'v1', code: 'RS-2030-01-10', content_kind: 'video_longo', origin_bot: 'Repositórios da Semana', status: 'Aprovado', scheduled_at: null, video_schedule: null };
const row = (over = {}) => ({ scheduled_at: when, created_by: 'Felipe', attempts: 0, sent_at: null, failed_at: null, last_error: null, ...over });
const agendado = (over) => ({ ...base, status: 'Agendado', scheduled_at: when, video_schedule: row(over) });
const show = (item, user = 'Felipe') => {
  const api = {
    scheduleVideo: vi.fn(async () => ({})), cancelVideoSchedule: vi.fn(async () => ({})), retryVideoNotice: vi.fn(async () => ({ notified: true })),
  };
  const onChanged = vi.fn();
  render(<VideoSchedule item={item} api={api} currentUser={user} onChanged={onChanged} />);
  return { api, onChanged };
};
const button = (name) => screen.queryByRole('button', { name });

afterEach(cleanup);

describe('Agendar o vídeo longo', () => {
  it('só no vídeo do Repositórios da Semana, aprovado ou agendado, com a função nova', () => {
    expect(schedulesVideo(base)).toBe(true);
    expect(schedulesVideo({ ...base, status: 'Aguardando Victor' })).toBe(false);
    expect(schedulesVideo({ ...base, origin_bot: 'Reels Editor' })).toBe(false);
    const { video_schedule: _, ...antigo } = base;
    expect(schedulesVideo(antigo)).toBe(false);
  });

  it('aprovado: escolhe dia e hora e agenda; horário passado não passa', async () => {
    const { api, onChanged } = show(base);
    expect(button('Agendar')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2020-01-10' } });
    expect(button('Agendar')).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('já passou');
    fireEvent.change(screen.getByLabelText('Dia'), { target: { value: '2030-01-10' } });
    fireEvent.change(screen.getByLabelText('Hora'), { target: { value: '18:30' } });
    fireEvent.click(button('Agendar'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.scheduleVideo).toHaveBeenCalledWith({ id: 'v1', reviewer: 'Felipe', date: '2030-01-10', time: '18:30' });
  });

  it('agendado: muda partindo do horário salvo, e cancela só depois de confirmar', async () => {
    const { api } = show(agendado());
    fireEvent.click(button('Mudar horário'));
    expect(screen.getByLabelText('Dia')).toHaveValue('2030-01-10');
    expect(screen.getByLabelText('Hora')).toHaveValue('11:00');
    fireEvent.click(button('Salvar horário'));
    await waitFor(() => expect(api.scheduleVideo).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Cancelar agendamento' }));
    expect(api.cancelVideoSchedule).not.toHaveBeenCalled();
    fireEvent.click(button('Sim, cancelar'));
    await waitFor(() => expect(api.cancelVideoSchedule).toHaveBeenCalledWith({ id: 'v1', reviewer: 'Felipe' }));
  });

  it('agendado pelo próprio bot: mostra o horário e não deixa mexer', () => {
    show({ ...agendado(), video_schedule: null });
    expect(screen.getByText(/O próprio bot agendou/)).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });

  it('bot recém-avisado: sem botões; meia hora depois sem publicar: avisa e libera', () => {
    show(agendado({ attempts: 1, sent_at: new Date().toISOString() }));
    expect(screen.getByText(/Bot avisado em/)).toBeInTheDocument();
    expect(screen.queryAllByRole('button')).toHaveLength(0);
    cleanup();
    show(agendado({ attempts: 1, sent_at: new Date(Date.now() - 31 * 60_000).toISOString() }));
    expect(screen.getByRole('alert')).toHaveTextContent('ainda não saiu');
    expect(button('Mudar horário')).toBeInTheDocument();
  });

  it('falhou: mostra o motivo e avisa de novo', async () => {
    const { api, onChanged } = show(agendado({ attempts: 8, failed_at: when, last_error: 'HTTP 503' }));
    expect(screen.getByRole('alert')).toHaveTextContent('HTTP 503');
    fireEvent.click(button('Avisar de novo e publicar agora'));
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(api.retryVideoNotice).toHaveBeenCalledWith({ id: 'v1', reviewer: 'Felipe' });
  });

  it('quem não revisa só vê', () => {
    show(base, 'Outra pessoa');
    expect(screen.queryAllByRole('button')).toHaveLength(0);
  });
});
