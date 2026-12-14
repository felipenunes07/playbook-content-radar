/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BotReviewQueue from './BotReviewQueue.jsx';
import PostPublish from './PostPublish.jsx';

afterEach(cleanup);

const ID = '33333333-3333-4333-8333-333333333333';
const CHOSEN = { publish_mode: 'agendar', publish_date: '2099-01-15', publish_time: '11:00', publish_chosen_by: 'Victor', publish_chosen_at: '2026-12-14T12:00:00Z' };
const post = (over) => ({ id: ID, code: 'T08', content_kind: 'post_tweet', origin_bot: 'Carrossel Twitter', status: 'Aprovado', publish_mode: null, publish_date: null, publish_time: null, schedule_progress: [], ...over });
const fakeApi = (over) => ({
  setPublishSlot: vi.fn(async () => ({ ok: true, notified: true })),
  publishNow: vi.fn(async () => ({ ok: true, notified: true })),
  cancelPublishSlot: vi.fn(async () => ({ ok: true, notified: true })),
  requestSchedule: vi.fn(async () => ({ ok: true, notified: true })),
  ...over,
});
function show(item, { api = fakeApi(), user = 'Victor' } = {}) {
  render(<PostPublish item={item} currentUser={user} api={api} onChanged={vi.fn(async () => {})} />);
  return { api, box: within(screen.getByRole('region', { name: /Quando publicar|Publicado/ })) };
}
const click = (box, name) => fireEvent.click(box.getByRole('button', { name }));

describe('PostPublish: publicar agora ou agendar pelo hub', () => {
  it('sem escolha: diz que nada sai e oferece os dois botões', () => {
    const { box } = show(post());
    expect(box.getByText('Nada sai sem a sua escolha.')).toBeInTheDocument();
    expect(box.getAllByRole('button').map((b) => b.textContent.trim())).toEqual(['Publicar agora', 'Agendar']);
  });

  it('Publicar agora só sai depois de confirmar', async () => {
    const { api, box } = show(post());
    click(box, 'Publicar agora');
    expect(api.publishNow).not.toHaveBeenCalled();
    click(box, 'Não');
    click(box, 'Publicar agora');
    click(box, 'Sim, publicar agora');
    await waitFor(() => expect(api.publishNow).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor' }));
    expect(await box.findByText(/Quando publicar, o link aparece aqui/)).toBeInTheDocument();
  });

  it('Agendar manda dia e hora; horário que já passou não deixa agendar', async () => {
    const { api, box } = show(post());
    click(box, 'Agendar');
    expect(box.getByRole('button', { name: 'Agendar' })).toBeDisabled();
    fireEvent.change(box.getByLabelText('Dia'), { target: { value: '2020-01-01' } });
    expect(box.getByRole('alert')).toHaveTextContent('Esse horário já passou');
    expect(box.getByRole('button', { name: 'Agendar' })).toBeDisabled();
    fireEvent.change(box.getByLabelText('Dia'), { target: { value: '2099-01-15' } });
    fireEvent.change(box.getByLabelText('Hora'), { target: { value: '18:30' } });
    click(box, 'Agendar');
    await waitFor(() => expect(api.setPublishSlot).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor', publish_date: '2099-01-15', publish_time: '18:30' }));
    expect(await box.findByText(/Dia salvo e Social Media avisado/)).toBeInTheDocument();
  });

  it('aviso que falhou: a escolha ficou salva e a tela diz o motivo', async () => {
    const { box } = show(post(CHOSEN), { api: fakeApi({ requestSchedule: vi.fn(async () => ({ ok: true, notified: false, notify_error: 'HTTP 409' })) }) });
    expect(box.getByText('Escolhido: qui, 15/01 às 11:00')).toBeInTheDocument();
    click(box, 'Avisar de novo');
    expect(await box.findByText(/não respondeu agora.*Motivo: HTTP 409/)).toBeInTheDocument();
  });

  it('agendado: troca o dia e cancela com confirmação', async () => {
    const { api, box } = show(post({ ...CHOSEN, status: 'Agendado', scheduled_at: '2099-01-15T14:00:00Z' }));
    expect(box.getByText('Agendado para qui, 15/01 às 11:00')).toBeInTheDocument();
    click(box, 'Trocar dia');
    expect(box.getByLabelText('Dia')).toHaveValue('2099-01-15');
    click(box, 'Voltar');
    click(box, 'Cancelar agendamento');
    expect(api.cancelPublishSlot).not.toHaveBeenCalled();
    click(box, 'Sim, cancelar');
    await waitFor(() => expect(api.cancelPublishSlot).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor' }));
  });

  it('bot travado depois da escolha mostra o motivo; travado antes dela, não', () => {
    const stuck = (at) => [{ status: 'bloqueado', message: 'O Zernio recusou a imagem.', created_at: at }];
    show(post({ ...CHOSEN, schedule_progress: stuck('2026-12-14T11:00:00Z') }));
    expect(screen.queryByText(/O Zernio recusou/)).not.toBeInTheDocument();
    cleanup();
    show(post({ ...CHOSEN, schedule_progress: stuck('2026-12-14T13:00:00Z') }));
    expect(screen.getByText(/O Social Media travou: O Zernio recusou a imagem\./)).toBeInTheDocument();
  });

  it('dia escolhido que passou sem agendar: avisa', () => {
    const { box } = show(post({ ...CHOSEN, publish_date: '2020-01-15' }));
    expect(box.getByRole('alert')).toHaveTextContent('já passou e o post não foi agendado');
  });

  it('publicado: mostra o link do post; link estranho não vira link', () => {
    const { box } = show(post({ status: 'Published', published_url: 'https://www.instagram.com/p/abc/' }));
    expect(box.getByRole('link', { name: /Ver o post no ar/ })).toHaveAttribute('href', 'https://www.instagram.com/p/abc/');
    cleanup();
    show(post({ status: 'Published', published_url: 'javascript:alert(1)' }));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.getByText(/o link ainda não foi informado/)).toBeInTheDocument();
  });

  it('escolha ou aba mudou: avisa a lista do lado uma vez por mudança', () => {
    const onStatus = vi.fn();
    const ui = (over) => <PostPublish item={post(over)} currentUser="Victor" api={fakeApi()} onStatus={onStatus} />;
    const { rerender } = render(ui());
    rerender(ui());
    expect(onStatus).not.toHaveBeenCalled();
    rerender(ui(CHOSEN));
    expect(onStatus).toHaveBeenCalledTimes(1);
    rerender(ui({ ...CHOSEN, status: 'Published' }));
    expect(onStatus).toHaveBeenCalledTimes(2);
  });

  it('cancelar o agendamento: o post volta para Aprovado e o aviso continua na tela', async () => {
    const Host = () => {
      const [item, setItem] = React.useState(post({ ...CHOSEN, status: 'Agendado' }));
      return <PostPublish item={item} currentUser="Victor" api={fakeApi()} onChanged={async () => { setItem(post()); }} />;
    };
    render(<Host />);
    const box = within(screen.getByRole('region', { name: 'Quando publicar' }));
    click(box, 'Cancelar agendamento');
    click(box, 'Sim, cancelar');
    expect(await box.findByText('Nada sai sem a sua escolha.')).toBeInTheDocument();
    await waitFor(() => expect(box.getByRole('status')).toHaveTextContent('Agendamento cancelado.'));
  });

  it('quem não revisa vê o estado, sem botões', () => {
    const { box } = show(post(CHOSEN), { user: 'Outra pessoa' });
    expect(box.getByText(/Escolhido:/)).toBeInTheDocument();
    expect(box.queryByRole('button')).not.toBeInTheDocument();
  });

  it('na Revisão: aprovar o post leva à escolha no mesmo detalhe', async () => {
    let status = 'Aguardando Victor';
    const row = () => ({ ...post({ status }), title: 'T08 post', platform: 'Instagram', version: 1, created_at: '2026-12-14T10:00:00Z', parent_id: null, media_kind: 'image', media_count: 1, cover_url: null, review_count: 0 });
    const api = fakeApi({
      list: vi.fn(async () => ({ ok: true, items: [row()], facets: { counts: {}, total: 1, origin_bots: [], platforms: [], content_kinds: [] } })),
      get: vi.fn(async () => ({ ok: true, item: { ...row(), script: null, caption: 'Legenda', source_links: [], inspiration: [], attachments: [{ kind: 'image', provider: 'storage', path: 'a.png', order: 0, signed_url: 'https://signed/a.png' }] }, versions: [], reviews: [], parent: null, children: [] })),
      review: vi.fn(async () => { status = 'Aprovado'; return { ok: true, item: { status }, notified: { Showrunner: true } }; }),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: /T08 post/ }, { timeout: 3000 }));
    const article = await screen.findByRole('article', { name: 'Detalhe do conteúdo' }, { timeout: 3000 });
    expect(within(article).queryByRole('region', { name: 'Quando publicar' })).not.toBeInTheDocument();
    fireEvent.click(await within(article).findByRole('button', { name: /^Aprovar/ }));
    expect(await screen.findByRole('region', { name: 'Quando publicar' })).toHaveTextContent('Nada sai sem a sua escolha.');
    expect(screen.getByText(/Agora escolha: Publicar agora ou Agendar\. Nada sai sem isso\./)).toBeInTheDocument();
  });
});
