/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import BotReviewQueue, { notionTitle } from './BotReviewQueue.jsx';
import IdeaProductionWorkspace from './IdeaProductionWorkspace.jsx';
import { RoomApiError } from './productionRoomApi.js';

afterEach(cleanup);

const REELS = '22222222-2222-4222-8222-222222222222';
const CARROSSEL = '33333333-3333-4333-8333-333333333333';
const VIDEO = '44444444-4444-4444-8444-444444444444';
const DRIVE = '77777777-7777-4777-8777-777777777777';

const card = (over) => ({
  code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03 reels', status: 'Aguardando Victor',
  platform: 'Instagram', version: 2, publish_date: '2026-12-10', created_at: '2026-12-02T10:00:00Z', parent_id: null,
  media_kind: 'video', media_count: 1, cover_url: null, review_count: 1, ...over,
});

const LIST = {
  ok: true,
  items: [
    card({ id: REELS, returned: { from_version: 1, decision: 'adjust', reviewer: 'Victor', at: '2026-12-01T12:00:00Z' } }),
    card({ id: CARROSSEL, code: 'C12', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', title: 'C12 carrossel', version: 1, media_kind: 'carousel', media_count: 7, cover_url: 'https://signed/1.png', review_count: 0 }),
    card({ id: VIDEO, code: 'V01', content_kind: 'video_longo', title: 'V01 vídeo longo', version: 1, media_kind: 'link', platform: 'YouTube' }),
  ],
  facets: {
    counts: { 'Aguardando Victor': 3, Aprovado: 1 }, total: 4,
    origin_bots: ['Carrossel Twitter', 'Reels Editor'], platforms: ['Instagram', 'YouTube'], content_kinds: [],
  },
};

const detail = (item, extra = {}) => ({
  ok: true,
  item: { script: null, caption: null, source_links: [], inspiration: [], attachments: [], ...item },
  versions: [], reviews: [], parent: null, children: [], ...extra,
});

const DETAILS = {
  [REELS]: detail(
    {
      ...LIST.items[0], caption: 'Legenda nova', script: null,
      source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }],
      inspiration: [{ url: 'https://www.instagram.com/reel/ABC/', platform: 'Instagram', posted_at: '2026-11-28', views: 182000 }],
      attachments: [{ kind: 'video', provider: 'storage', path: 'items/a/v2/final.mp4', order: 0, signed_url: 'https://signed/final.mp4' }],
    },
    {
      versions: [{ version: 1, created_by: 'Reels Editor', created_at: '2026-12-01T10:00:00Z', snapshot: { caption: 'Legenda velha', attachments: [{ kind: 'video', provider: 'storage', path: 'items/a/v1/velho.mp4', order: 0, signed_url: 'https://signed/velho.mp4' }] } }],
      reviews: [{ id: 'r1', version: 1, decision: 'adjust', comment: 'Corta os 3 primeiros segundos', reviewer: 'Victor', created_at: '2026-12-01T12:00:00Z' }],
      parent: card({ id: '11111111-1111-4111-8111-111111111111', content_kind: 'roteiro', title: 'R03 roteiro', status: 'Aprovado' }),
    },
  ),
  [CARROSSEL]: detail({
    ...LIST.items[1],
    attachments: Array.from({ length: 7 }, (_, i) => ({ kind: 'image', provider: 'storage', path: `p${i}.png`, order: 6 - i, signed_url: `https://signed/${6 - i}.png` })),
  }),
  [VIDEO]: detail({ ...LIST.items[2], attachments: [{ kind: 'link', provider: 'youtube', url: 'https://youtu.be/aqz-KE-bpKQ', order: 0 }] }),
  [DRIVE]: detail({ ...card({ id: DRIVE, code: 'V02', content_kind: 'video_longo', title: 'V02 drive' }), attachments: [{ kind: 'link', provider: 'drive', url: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view', order: 0 }] }),
};

function fakeApi(over = {}) {
  return {
    list: vi.fn(async () => LIST),
    get: vi.fn(async (id) => DETAILS[id]),
    review: vi.fn(async () => ({ ok: true, item: { status: 'Aprovado' } })),
    ...over,
  };
}

// O detalhe fica ao lado da lista (como na Sala de produção), não em modal.
async function openCard(title) {
  // 3s: o primeiro detalhe do arquivo às vezes passa de 1s numa máquina carregada.
  fireEvent.click(await screen.findByRole('button', { name: new RegExp(title) }, { timeout: 3000 }));
  const detail = await screen.findByRole('article', { name: 'Detalhe do conteúdo' }, { timeout: 3000 });
  await within(detail).findByRole('heading', { name: title }, { timeout: 3000 });
  return detail;
}
const statusTab = (name) => within(screen.getByRole('navigation', { name: 'Status' })).getByRole('button', { name });

describe('BotReviewQueue', () => {
  it('abre na fila "Aguardando Victor" com a contagem e os cartões', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    expect(await screen.findByText('R03 reels')).toBeInTheDocument();
    expect(api.list).toHaveBeenCalledWith({ status: 'Aguardando Victor' });
    expect(screen.getByTestId('queue-count')).toHaveTextContent('3');
    expect(screen.getByText('C12 carrossel')).toBeInTheDocument();
    expect(screen.getByText(/7 imagens/)).toBeInTheDocument();
  });

  it('na aba de um status o item da lista não repete o status; em Todos, mostra', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const item = () => screen.getByText('R03 reels').closest('button');
    await screen.findByText('R03 reels');
    expect(within(item()).queryByText(/Aguardando Victor/)).not.toBeInTheDocument();
    fireEvent.click(statusTab(/Todos/));
    await waitFor(() => expect(within(item()).getByText(/Aguardando Victor/)).toBeInTheDocument());
  });

  it('aba Gravação: conta os roteiros que faltam gravar e pede a fila de gravação, com os filtros', async () => {
    const api = fakeApi({ list: vi.fn(async (q) => (q.queue ? { ...LIST, items: [] } : { ...LIST, facets: { ...LIST.facets, to_record: 2 } })) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    await screen.findByText('R03 reels');
    const tab = statusTab(/Gravação/);
    expect(tab).toHaveTextContent('2');
    fireEvent.click(tab);
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ queue: 'gravacao' }));
    expect(await screen.findByText('Nada para gravar agora')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Plataforma'), { target: { value: 'Instagram' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ queue: 'gravacao', platform: 'Instagram' }));
  });

  it('filtros por status, tipo, bot e plataforma vão para a função', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    await screen.findByText('R03 reels');
    fireEvent.click(statusTab(/Aprovado/));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ status: 'Aprovado' }));
    fireEvent.change(screen.getByLabelText('Tipo'), { target: { value: 'carrossel' } });
    fireEvent.change(screen.getByLabelText('Bot'), { target: { value: 'Carrossel Twitter' } });
    fireEvent.change(screen.getByLabelText('Plataforma'), { target: { value: 'Instagram' } });
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({
      status: 'Aprovado', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', platform: 'Instagram',
    }));
    fireEvent.click(statusTab(/Todos/));
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', platform: 'Instagram' }));
  });

  it('detalhe do Reel: vídeo, links, ligação com o roteiro, histórico e o que mudou', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    const videos = await within(dialog).findAllByTestId('bot-video');
    expect(videos[0]).toHaveAttribute('src', 'https://signed/final.mp4');
    expect(videos[0]).toHaveAttribute('controls');
    expect(videos[0]).toHaveAttribute('playsinline');
    expect(within(dialog).getByRole('link', { name: /Anúncio oficial/ })).toHaveAttribute('href', 'https://cursor.com/blog');
    const ref = within(dialog).getByRole('region', { name: 'Vídeo de referência' });
    expect(within(ref).queryByTitle('Vídeo de referência 1')).toBeNull();
    fireEvent.click(within(ref).getByRole('button', { name: /Assistir aqui/ }));
    expect(within(ref).getByTitle('Vídeo de referência 1')).toHaveAttribute('src', 'https://www.instagram.com/reel/ABC/embed/');
    expect(within(ref).getByRole('button', { name: /Esconder vídeo/ })).toBeInTheDocument();
    expect(within(ref).getByRole('link', { name: /Abrir no Instagram/ })).toHaveAttribute('href', 'https://www.instagram.com/reel/ABC/');
    // aviso atrás do player: se o navegador bloquear o iframe, ainda dá para abrir o vídeo
    expect(within(ref).getByText(/não carregou aqui/)).toBeInTheDocument();
    expect(within(ref).getByRole('link', { name: /Ver o vídeo no Instagram/ })).toHaveAttribute('href', 'https://www.instagram.com/reel/ABC/');
    expect(within(ref).getByText(/182 mil views/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Roteiro deste conteúdo/)).toBeInTheDocument();
    // O que mudou: versão anterior ao lado da atual, com o comentário que pediu a mudança.
    const diff = within(dialog).getByRole('region', { name: 'O que mudou' });
    expect(within(diff).getByText(/Corta os 3 primeiros segundos/)).toBeInTheDocument();
    // Texto: um bloco só; o que ficou igual sem marca, o que saiu riscado e o que entrou destacado.
    expect(within(diff).getByText('velha', { selector: 'del' })).toBeInTheDocument();
    expect(within(diff).getByText('nova', { selector: 'ins' })).toBeInTheDocument();
    expect(within(diff).queryByText(/Legenda/, { selector: 'del, ins' })).not.toBeInTheDocument();
    expect(within(diff).getAllByTestId('bot-video').map((v) => v.getAttribute('src'))).toEqual(['https://signed/velho.mp4', 'https://signed/final.mp4']);
  });

  it('v2 que voltou do ajuste: selo no cartão e, no topo do item, quem refez e um atalho para o que mudou', async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" />);
    expect(await screen.findByRole('button', { name: /R03 reels/ })).toHaveTextContent('Ajuste feito · v2');
    expect(screen.getByRole('button', { name: /C12 carrossel/ })).not.toHaveTextContent(/Ajuste feito|Refeito/);
    const article = await openCard('R03 reels');
    const note = within(article).getByTestId('revision-note');
    expect(note).toHaveTextContent(/Versão 2 pronta: o Reels Editor refez depois do ajuste que Victor pediu em/);
    fireEvent.click(within(note).getByRole('button', { name: 'Ver o que mudou' }));
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(within(article).getByRole('region', { name: 'O que mudou' }));
    delete Element.prototype.scrollIntoView;
  });

  it('Pedir ajuste e Reprovar ficam desabilitados sem comentário; ajuste manda o payload certo', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    const adjust = await within(dialog).findByRole('button', { name: /Pedir ajuste/ });
    const reject = within(dialog).getByRole('button', { name: /Reprovar/ });
    expect(adjust).toBeDisabled();
    expect(reject).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Aprovar/ })).toBeEnabled();

    fireEvent.change(within(dialog).getByLabelText(/Comentário/), { target: { value: '   ' } });
    expect(adjust).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText(/Comentário/), { target: { value: ' Troca o CTA ' } });
    expect(adjust).toBeEnabled();
    fireEvent.click(adjust);

    await waitFor(() => expect(api.review).toHaveBeenCalledWith({
      id: REELS, version: 2, decision: 'adjust', comment: 'Troca o CTA', reviewer: 'Victor',
    }));
    expect(await screen.findByRole('status')).toHaveTextContent(/R03 · Ajuste enviado ao Reels Editor às \d\d:\d\d\. Ele vê na próxima vez que ler as decisões/);
  });

  it('aprovar manda o perfil logado como revisor (Felipe) e sem comentário', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const dialog = await openCard('R03 reels');
    fireEvent.click(await within(dialog).findByRole('button', { name: /Aprovar/ }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith({ id: REELS, version: 2, decision: 'approve', comment: null, reviewer: 'Felipe' }));
  });

  it('quem não está na lista de revisores não vê os botões', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Junior" />);
    const dialog = await openCard('R03 reels');
    await within(dialog).findAllByTestId('bot-video');
    expect(within(dialog).queryByRole('button', { name: /Aprovar/ })).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Só Victor ou Felipe decidem/)).toBeInTheDocument();
  });

  it('carrossel: imagens na ordem, contador 1/7 e navegação', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" />);
    const dialog = await openCard('C12 carrossel');
    const counter = await within(dialog).findByTestId('carousel-counter');
    expect(counter).toHaveTextContent('1/7');
    const imgs = within(dialog).getAllByRole('img', { name: /Imagem \d de 7/ });
    expect(imgs.map((i) => i.getAttribute('src'))).toEqual([0, 1, 2, 3, 4, 5, 6].map((n) => `https://signed/${n}.png`));
    expect(within(dialog).getByRole('button', { name: 'Imagem anterior' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Próxima imagem' }));
    expect(counter).toHaveTextContent('2/7');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Ir para imagem 7' }));
    expect(counter).toHaveTextContent('7/7');
    expect(within(dialog).getByRole('button', { name: 'Próxima imagem' })).toBeDisabled();
  });

  it('carrossel: clicar na imagem abre em tela cheia, com setas e Esc', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" />);
    const dialog = await openCard('C12 carrossel');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Ver imagem 1 em tela cheia' }));
    const viewer = screen.getByRole('dialog', { name: 'Imagem 1 de 7' });
    expect(within(viewer).getByRole('img')).toHaveAttribute('src', 'https://signed/0.png');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'Imagem 2 de 7' })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: /Imagem \d de 7/ })).toBeNull();
    expect(screen.getByRole('article', { name: 'Detalhe do conteúdo' })).toBeInTheDocument();
  });

  it('YouTube embute com youtube-nocookie e Drive com /preview', async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({ ...LIST, items: [...LIST.items, card({ id: DRIVE, code: 'V02', title: 'V02 drive', media_kind: 'link' })] })),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    let dialog = await openCard('V01 vídeo longo');
    expect(await within(dialog).findByTitle(/Prévia/)).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ');
    dialog = await openCard('V02 drive');
    expect(await within(dialog).findByTitle(/Prévia/)).toHaveAttribute('src', 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview');
  });

  it('conflito de versão: mostra mensagem clara, recarrega e mantém o comentário', async () => {
    let version = 2;
    const api = fakeApi({
      get: vi.fn(async (id) => ({ ...DETAILS[id], item: { ...DETAILS[id].item, version } })),
      review: vi.fn(async () => {
        version = 3;
        throw new RoomApiError('versão desatualizada', { status: 409, code: 'version_conflict' });
      }),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    fireEvent.change(await within(dialog).findByLabelText(/Comentário/), { target: { value: 'Troca o CTA' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Pedir ajuste/ }));
    expect(await within(dialog).findByText(/O bot mandou uma versão nova enquanto você olhava. Recarreguei a versão 3/)).toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(within(dialog).getByLabelText(/Comentário/)).toHaveValue('Troca o CTA');
    expect(within(dialog).getByText(/Decidindo como/, { selector: 'small' })).toHaveTextContent('Decidindo como Victor · versão 3');
  });

  it('editar texto: Reels mostra roteiro e legenda com botão próprio, abre no campo clicado e salva os dois', async () => {
    const api = fakeApi({ edit: vi.fn(async () => ({ ok: true, item: { version: 3 } })) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    // O Reels veio sem roteiro: o bloco aparece mesmo assim, com "Adicionar roteiro".
    expect(await within(dialog).findByText('Sem roteiro.')).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Editar legenda' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Adicionar roteiro' }));

    const script = within(dialog).getByLabelText('Roteiro');
    const caption = within(dialog).getByLabelText('Legenda');
    expect(script).toHaveFocus();
    expect(script).toHaveValue('');
    expect(caption).toHaveValue('Legenda nova');
    const save = within(dialog).getByRole('button', { name: /Salvar texto/ });
    expect(save).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: /Aprovar/ })).toBeDisabled();
    expect(within(dialog).getByText(/Salve ou cancele a edição/)).toBeInTheDocument();

    fireEvent.change(script, { target: { value: '  Gancho com as minhas palavras  ' } });
    fireEvent.change(caption, { target: { value: 'Comente GITHUB' } });
    fireEvent.click(save);

    await waitFor(() => expect(api.edit).toHaveBeenCalledWith({
      id: REELS, version: 2, script: 'Gancho com as minhas palavras', caption: 'Comente GITHUB', editor: 'Victor',
    }));
    expect(await within(dialog).findByText('Texto salvo como versão nova.')).toBeInTheDocument();
    expect(within(dialog).queryByLabelText('Roteiro')).not.toBeInTheDocument();
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('roteiro editado sugere aprovar: o aviso traz o botão, e aprovar manda para a aba Gravação', async () => {
    const R20 = '20202020-2020-4020-8020-202020202020';
    const roteiro = card({ id: R20, code: 'R20', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R20 roteiro', version: 1, media_kind: 'none', media_count: 0 });
    let current = detail({ ...roteiro, script: 'Gancho do bot' });
    const api = fakeApi({
      list: vi.fn(async () => ({ ...LIST, items: [roteiro] })),
      get: vi.fn(async () => current),
      edit: vi.fn(async ({ script }) => {
        current = detail({ ...roteiro, script, version: 2, edited_by: 'Victor' });
        return { ok: true, item: current.item };
      }),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R20 roteiro');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Editar roteiro' }));
    fireEvent.change(within(dialog).getByLabelText('Roteiro'), { target: { value: 'Gancho com as minhas palavras' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Salvar texto/ }));

    const hint = await within(dialog).findByText(/Vai gravar este\?/);
    expect(hint).toHaveTextContent('aba Gravação');
    const note = hint.closest('.brq-notice');
    fireEvent.click(within(note).getByRole('button', { name: 'Aprovar e mandar para Gravação' }));
    await waitFor(() => expect(api.review).toHaveBeenCalledWith(expect.objectContaining({ id: R20, version: 2, decision: 'approve', reviewer: 'Victor' })));
  });

  it('post editado (não é roteiro) não sugere aprovar', async () => {
    const api = fakeApi({ edit: vi.fn(async () => ({ ok: true, item: { version: 3 } })) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Editar legenda' }));
    fireEvent.change(within(dialog).getByLabelText('Legenda'), { target: { value: 'Outra legenda' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Salvar texto/ }));
    expect(await within(dialog).findByText('Texto salvo como versão nova.')).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Aprovar e mandar para Gravação' })).not.toBeInTheDocument();
  });

  it('carrossel não tem roteiro: só a legenda aparece, com o próprio Editar', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" />);
    const dialog = await openCard('C12 carrossel');
    expect(await within(dialog).findByRole('button', { name: /^(Editar|Adicionar) legenda$/ })).toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: /roteiro$/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Sem roteiro.')).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: /^(Editar|Adicionar) legenda$/ }));
    expect(within(dialog).queryByLabelText('Roteiro')).not.toBeInTheDocument();
    expect(within(dialog).getByLabelText('Legenda')).toHaveFocus();
  });

  it('cancelar a edição volta ao texto sem chamar a função', async () => {
    const api = fakeApi({ edit: vi.fn() });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Editar legenda' }));
    expect(within(dialog).getByLabelText('Legenda')).toHaveFocus();
    fireEvent.change(within(dialog).getByLabelText('Legenda'), { target: { value: 'outra' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Cancelar/ }));
    expect(within(dialog).getAllByText('Legenda nova').length).toBeGreaterThan(0);
    expect(within(dialog).getByRole('button', { name: /Aprovar/ })).toBeEnabled();
    expect(api.edit).not.toHaveBeenCalled();
  });

  it('conflito ao salvar: avisa, recarrega e mantém o texto digitado', async () => {
    let version = 2;
    const api = fakeApi({
      get: vi.fn(async (id) => ({ ...DETAILS[id], item: { ...DETAILS[id].item, version } })),
      edit: vi.fn(async () => {
        version = 3;
        throw new RoomApiError('versão desatualizada', { status: 409, code: 'version_conflict' });
      }),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    fireEvent.click(await within(dialog).findByRole('button', { name: 'Editar legenda' }));
    fireEvent.change(within(dialog).getByLabelText('Legenda'), { target: { value: 'Minha legenda' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Salvar texto/ }));
    expect(await within(dialog).findByText(/O bot mandou a versão 3 enquanto você editava/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Legenda')).toHaveValue('Minha legenda');
  });

  it('item agendado e quem não revisa veem o texto sem botão de editar', async () => {
    const agendado = fakeApi({ get: vi.fn(async (id) => ({ ...DETAILS[id], item: { ...DETAILS[id].item, status: 'Agendado' } })) });
    render(<BotReviewQueue api={agendado} currentUser="Victor" />);
    let dialog = await openCard('R03 reels');
    await within(dialog).findAllByText('Legenda nova');
    expect(within(dialog).queryByRole('button', { name: /^(Editar|Adicionar) (roteiro|legenda)$/ })).not.toBeInTheDocument();
    cleanup();
    render(<BotReviewQueue api={fakeApi()} currentUser="Junior" />);
    dialog = await openCard('R03 reels');
    await within(dialog).findAllByText('Legenda nova');
    expect(within(dialog).queryByRole('button', { name: /^(Editar|Adicionar) (roteiro|legenda)$/ })).not.toBeInTheDocument();
  });

  it('erro da função aparece com "Tentar de novo"', async () => {
    const api = fakeApi({ list: vi.fn().mockRejectedValueOnce(new Error('função fora do ar')).mockResolvedValue(LIST) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('função fora do ar');
    fireEvent.click(screen.getByRole('button', { name: /Tentar de novo/ }));
    expect(await screen.findByText('R03 reels')).toBeInTheDocument();
  });
});

const CAPAS = '88888888-8888-4888-8888-888888888888';
const ROTEIRO = '99999999-9999-4999-8999-999999999999';

describe('Capas e vídeo de referência', () => {
  const capasList = { ...LIST, items: [card({ id: CAPAS, code: 'C20', content_kind: 'carrossel', title: 'C20 capas', version: 1, media_kind: 'carousel', media_count: 2 })] };
  const capasDetail = detail({
    ...capasList.items[0],
    attachments: [
      { kind: 'image', provider: 'storage', path: 'items/c/v1/card1.png', order: 1, signed_url: 'https://signed/card1.png' },
      { kind: 'image', provider: 'storage', path: 'items/c/v1/card2.png', order: 2, signed_url: 'https://signed/card2.png' },
      ...[1, 2, 3].map((n) => ({ kind: 'image', provider: 'storage', path: `items/c/v1/capa${n}.png`, order: n, role: 'cover_option', signed_url: `https://signed/capa${n}.png` })),
    ],
  });
  const api = () => fakeApi({ list: vi.fn(async () => capasList), get: vi.fn(async () => capasDetail) });

  it('capa embaixo do conteúdo: o carrossel vem primeiro com a opção 1 de sugestão; clicar numa miniatura escolhe', async () => {
    const a = api();
    render(<BotReviewQueue api={a} currentUser="Victor" />);
    const dialog = await openCard('C20 capas');
    const picker = within(dialog).getByRole('region', { name: 'Capa do post' });
    const carousel = within(dialog).getByLabelText(/Carrossel com/);
    expect(carousel.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Antes de escolher: a opção 1 aparece como card 1, marcada como sugestão, e Aprovar fica travado.
    expect(within(dialog).getByTestId('carousel-counter')).toHaveTextContent('1/3');
    expect(within(dialog).getByAltText('Imagem 1 de 3')).toHaveAttribute('src', 'https://signed/capa1.png');
    expect(within(dialog).getByTestId('cover-tag')).toHaveTextContent('Sugestão');
    const approve = within(dialog).getByRole('button', { name: /Aprovar/ });
    expect(approve).toBeDisabled();
    expect(within(dialog).getByTestId('cover-hint')).toBeInTheDocument();
    const thumbs = within(picker).getAllByRole('button', { name: /Usar a opção \d como capa/ });
    expect(thumbs.map((t) => t.querySelector('img').getAttribute('src'))).toEqual(['https://signed/capa1.png', 'https://signed/capa2.png', 'https://signed/capa3.png']);
    expect(thumbs.every((t) => t.getAttribute('aria-pressed') === 'false')).toBe(true);

    fireEvent.click(thumbs[1]);
    expect(thumbs[1]).toHaveAttribute('aria-pressed', 'true');
    expect(picker).toHaveTextContent('Opção 2 de 3');
    expect(within(dialog).getByAltText('Imagem 1 de 3')).toHaveAttribute('src', 'https://signed/capa2.png');
    expect(within(dialog).getByTestId('cover-tag')).toHaveTextContent('Capa');
    expect(approve).toBeEnabled();
    fireEvent.click(approve);
    await waitFor(() => expect(a.review).toHaveBeenCalledWith({
      id: CAPAS, version: 1, decision: 'approve', comment: null, reviewer: 'Victor', cover_path: 'items/c/v1/capa2.png',
    }));
  });

  it('Ver todas abre as opções lado a lado e um clique escolhe; Desfazer volta à sugestão e trava o Aprovar', async () => {
    render(<BotReviewQueue api={api()} currentUser="Victor" />);
    const dialog = await openCard('C20 capas');
    const picker = within(dialog).getByRole('region', { name: 'Capa do post' });
    fireEvent.click(within(picker).getByRole('button', { name: /Ver todas/ }));
    const compare = screen.getByRole('dialog', { name: 'Comparar capas' });
    const cards = within(compare).getAllByRole('button', { name: /Usar a opção \d como capa/ });
    expect(cards).toHaveLength(3);
    fireEvent.click(cards[2]);
    expect(screen.queryByRole('dialog', { name: 'Comparar capas' })).not.toBeInTheDocument();
    expect(within(picker).getByRole('button', { name: 'Usar a opção 3 como capa' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByAltText('Imagem 1 de 3')).toHaveAttribute('src', 'https://signed/capa3.png');
    // Esc fecha só a comparação, não o card aberto.
    fireEvent.click(within(picker).getByRole('button', { name: /Ver todas/ }));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Comparar capas' })).not.toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('button', { name: 'Desfazer escolha' }));
    expect(within(picker).queryByRole('button', { pressed: true })).toBeNull();
    expect(within(dialog).getByAltText('Imagem 1 de 3')).toHaveAttribute('src', 'https://signed/capa1.png');
    expect(within(dialog).getByTestId('cover-tag')).toHaveTextContent('Sugestão');
    expect(within(dialog).getByRole('button', { name: /Aprovar/ })).toBeDisabled();
  });

  it('Reels: o vídeo vem primeiro e mostra a capa antes do play; a capa não aparece solta como imagem', async () => {
    const REELS_CAPA = '77777777-7777-4777-8777-777777777777';
    const reelsCard = card({ id: REELS_CAPA, code: 'R30', content_kind: 'reels_avatar', origin_bot: 'Reels Avatar', title: 'R30 reels com capa', version: 1, media_kind: 'video' });
    const reelsDetail = detail({
      ...reelsCard,
      attachments: [
        { kind: 'video', provider: 'storage', path: 'items/r/v1/reel.mp4', order: 1, signed_url: 'https://signed/reel.mp4' },
        ...[1, 2].map((n) => ({ kind: 'image', provider: 'storage', path: `items/r/v1/capa${n}.png`, order: n, role: 'cover_option', signed_url: `https://signed/rcapa${n}.png` })),
      ],
    });
    render(<BotReviewQueue api={fakeApi({ list: vi.fn(async () => ({ ...LIST, items: [reelsCard] })), get: vi.fn(async () => reelsDetail) })} currentUser="Victor" />);
    const dialog = await openCard('R30 reels com capa');
    const video = within(dialog).getByTestId('bot-video');
    const picker = within(dialog).getByRole('region', { name: 'Capa do post' });
    expect(video.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(video).toHaveAttribute('poster', 'https://signed/rcapa1.png');
    expect(within(dialog).queryByLabelText(/Carrossel com/)).toBeNull();
    fireEvent.click(within(picker).getByRole('button', { name: 'Usar a opção 2 como capa' }));
    expect(video).toHaveAttribute('poster', 'https://signed/rcapa2.png');
  });

  it('pedir ajuste com capa escolhida manda a capa junto; sem opções, payload não leva cover_path', async () => {
    const a = api();
    render(<BotReviewQueue api={a} currentUser="Victor" />);
    const dialog = await openCard('C20 capas');
    const picker = within(dialog).getByRole('region', { name: 'Capa do post' });
    fireEvent.click(within(picker).getByRole('button', { name: 'Usar a opção 3 como capa' }));
    fireEvent.change(within(dialog).getByLabelText('Comentário para o bot'), { target: { value: 'Card 2 mais curto' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /Pedir ajuste/ }));
    await waitFor(() => expect(a.review).toHaveBeenCalledWith(expect.objectContaining({ decision: 'adjust', cover_path: 'items/c/v1/capa3.png' })));
    cleanup();

    const b = fakeApi();
    render(<BotReviewQueue api={b} currentUser="Victor" />);
    const reels = await openCard('R03 reels');
    expect(within(reels).queryByRole('region', { name: 'Capa do post' })).toBeNull();
    fireEvent.change(within(reels).getByLabelText('Comentário para o bot'), { target: { value: 'ok' } });
    fireEvent.click(within(reels).getByRole('button', { name: /Pedir ajuste/ }));
    await waitFor(() => expect(b.review).toHaveBeenCalled());
    expect(b.review.mock.calls[0][0]).not.toHaveProperty('cover_path');
  });

  it('roteiro: vídeo de referência compacto acima do texto, com miniatura, data e views', async () => {
    const list = { ...LIST, items: [card({ id: ROTEIRO, code: 'R05', content_kind: 'roteiro', title: 'R05 roteiro', media_kind: 'none', media_count: 0 })] };
    const get = vi.fn(async () => detail({
      ...list.items[0], script: 'GANCHO: texto do roteiro',
      inspiration: [{ url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', platform: 'YouTube', posted_at: '2026-11-25', views: 1240000 }],
    }));
    render(<BotReviewQueue api={fakeApi({ list: vi.fn(async () => list), get })} currentUser="Victor" />);
    const dialog = await openCard('R05 roteiro');
    const ref = within(dialog).getByRole('region', { name: 'Vídeo de referência' });
    expect(within(ref).getByRole('img', { name: /Miniatura/ })).toHaveAttribute('src', 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mqdefault.jpg');
    expect(within(ref).getByText(/1,2 mi views/)).toBeInTheDocument();
    fireEvent.click(within(ref).getByRole('button', { name: /Assistir aqui/ }));
    expect(within(ref).getByTitle('Vídeo de referência 1')).toHaveAttribute('src', 'https://www.youtube-nocookie.com/embed/aqz-KE-bpKQ');
    const script = within(dialog).getByText('GANCHO: texto do roteiro');
    expect(ref.compareDocumentPosition(script) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('Sala de produção', () => {
  it('não carrega mais a revisão dos bots no topo (ela tem tela própria no menu)', () => {
    render(<IdeaProductionWorkspace ideas={[]} currentUser="Victor" updateState={() => {}} onOpenStudio={() => {}} onSchedule={() => {}} />);
    expect(screen.queryByText('Revisão dos bots')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Lead Magnet' })).toBeInTheDocument();
  });
});

describe('Revisão dos bots no padrão do app', () => {
  it('abre o primeiro da fila no detalhe, com cabeçalho e abas da Sala de produção', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    expect(screen.getByRole('heading', { level: 1, name: 'Instagram' })).toBeInTheDocument();
    expect(screen.getByText('Sala de produção')).toHaveClass('ipw-eyebrow');
    expect(statusTab(/Aguardando Victor/)).toHaveClass('active');
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(REELS));
    const detail = await screen.findByRole('article', { name: 'Detalhe do conteúdo' });
    expect(detail).toHaveClass('ipw-inspector');
  });
});

describe('Revisão dos bots em grade', () => {
  afterEach(() => { try { localStorage.clear(); } catch { /* sem storage */ } });

  it('a lista continua o padrão; a grade mostra capas e abre o detalhe num modal', async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({
        ...LIST,
        items: [...LIST.items, card({ id: '55555555-5555-4555-8555-555555555555', code: 'R10', content_kind: 'roteiro', title: 'R10 roteiro', media_kind: 'none', media_count: 0, excerpt: 'GANCHO (0-3s): "Esses quatro repositórios grátis valem um curso." 1. O primeiro organiza seus prompts.' })],
      })),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    await screen.findByRole('article', { name: 'Detalhe do conteúdo' });
    expect(screen.getByRole('button', { name: 'Lista' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Grade' }));
    const grid = await screen.findByRole('list', { name: 'Conteúdos em grade' });
    expect(screen.queryByRole('article', { name: 'Detalhe do conteúdo' })).not.toBeInTheDocument();
    expect(within(grid).getByRole('img', { name: 'Capa de C12 carrossel' })).toHaveAttribute('src', 'https://signed/1.png');
    expect(within(grid).getByText('Esses quatro repositórios grátis valem um curso.')).toBeInTheDocument();
    expect(within(grid).getByText('1. O primeiro organiza seus prompts.')).toBeInTheDocument();
    expect(within(grid).queryByText(/GANCHO/)).not.toBeInTheDocument();
    expect(within(grid).getByText('7 imagens')).toBeInTheDocument();

    fireEvent.click(within(grid).getByRole('button', { name: /C12 carrossel/ }));
    const modal = await screen.findByRole('dialog', { name: 'C12 carrossel' });
    expect(await within(modal).findByTestId('carousel-counter')).toHaveTextContent('1/7');
    expect(within(modal).getByRole('button', { name: /Aprovar/ })).toBeEnabled();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(localStorage.getItem('pb_brq_layout')).toBe('grade');
  });

  it('Agendado: o cartão diz quando vai ao ar e há uma visão Calendário com o post no dia', async () => {
    const ag = card({ id: '66666666-6666-4666-8666-666666666666', code: 'R19', content_kind: 'reels_editado', title: 'Claude Wrapped', status: 'Agendado',
      scheduled_at: '2026-12-11T14:00:00+00:00', publish_date: '2026-12-11', publish_time: '11:00', progress: { status: 'em_producao', message: null, bot: 'Social Media' } });
    const api = fakeApi({ list: vi.fn(async () => ({ ...LIST, items: [ag] })), get: vi.fn(async () => detail(ag)) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    await screen.findByText('Claude Wrapped');
    fireEvent.click(statusTab(/Agendado/));
    fireEvent.click(await screen.findByRole('button', { name: 'Grade' }));
    const grid = await screen.findByRole('list', { name: 'Conteúdos em grade' });
    expect(within(grid).getByText(/Vai ao ar sex, 11\/12 às 11:00/)).toBeInTheDocument();
    expect(within(grid).queryByText('Em produção')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Calendário' }));
    const cal = await screen.findByRole('grid', { name: /Calendário de dezembro de 2026/ });
    const day = within(cal).getByRole('gridcell', { name: /11 de dezembro/ });
    fireEvent.click(within(day).getByRole('button', { name: /R19 .*11:00/ }));
    expect(await screen.findByRole('dialog', { name: 'Claude Wrapped' })).toBeInTheDocument();
  });

  it('decidir no modal fecha e mostra o aviso', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Grade' }));
    fireEvent.click(within(await screen.findByRole('list', { name: 'Conteúdos em grade' })).getByRole('button', { name: /R03 reels/ }));
    const modal = await screen.findByRole('dialog', { name: 'R03 reels' });
    fireEvent.click(await within(modal).findByRole('button', { name: /Aprovar/ }));
    await waitFor(() => expect(api.review).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(await screen.findByRole('status')).toHaveTextContent(/R03 · Aprovado às \d\d:\d\d e foi para a aba Material\./);
  });

  it('aprovar o vídeo com o Instagram Magnet acordado na hora: o aviso diz que ele monta o material', async () => {
    const api = fakeApi({ review: vi.fn(async () => ({ ok: true, item: { status: 'Aprovado' }, notified: { Showrunner: true, 'Instagram Magnet': true } })) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Grade' }));
    fireEvent.click(within(await screen.findByRole('list', { name: 'Conteúdos em grade' })).getByRole('button', { name: /R03 reels/ }));
    const modal = await screen.findByRole('dialog', { name: 'R03 reels' });
    fireEvent.click(await within(modal).findByRole('button', { name: /Aprovar/ }));
    expect(await screen.findByRole('status')).toHaveTextContent(/R03 · Aprovado às \d\d:\d\d e foi para a aba Material\. O Instagram Magnet foi avisado e monta o material no Notion/);
  });
});

describe('Criar a partir deste roteiro', () => {
  const R10 = '88888888-8888-4888-8888-888888888888';
  const R10_TWEET = '99999999-9999-4999-8999-999999999999';
  const roteiroCard = card({ id: R10, code: 'R10', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R10 roteiro', status: 'Aprovado', version: 1, media_kind: 'none', media_count: 0 });
  const tweetCard = card({ id: R10_TWEET, code: 'R10', content_kind: 'post_tweet', origin_bot: 'Carrossel Twitter', title: 'R10 post tweet', status: 'Aguardando Victor', version: 1, media_kind: 'image' });
  const tweetRequest = { id: 'q1', target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', comment: 'Só a frase do gancho', requested_by: 'Victor', created_at: '2026-12-04T11:00:00Z' };
  const avatarRequest = { id: 'q2', target_kind: 'reels_avatar', target_bot: 'Reels Avatar', comment: 'Versão de 30 segundos', requested_by: 'Victor', created_at: '2026-12-04T09:30:00Z' };
  // Post tweet no estado pedido ('free', 'requested', 'delivered'); Reels com avatar sempre pedido e aguardando.
  const derivatives = (tweet = 'free') => [
    { target_kind: 'post_tweet', target_bot: 'Carrossel Twitter',
      request: tweet === 'free' ? null : tweetRequest, delivered: tweet === 'delivered' ? tweetCard : null },
    { target_kind: 'reels_avatar', target_bot: 'Reels Avatar', request: avatarRequest, delivered: null },
  ];
  const roteiroDetail = (tweet = 'free') => detail(
    { ...roteiroCard, script: 'GANCHO: texto do roteiro', caption: 'Legenda do roteiro', source_links: [{ url: 'https://cursor.com/blog', label: 'Anúncio oficial' }] },
    { children: tweet === 'delivered' ? [tweetCard] : [], derivatives: derivatives(tweet) },
  );
  const setup = (user = 'Victor', over = {}, tweet = 'free') => {
    const get = vi.fn(async (id) => (id === R10_TWEET ? detail(tweetCard, { parent: roteiroCard }) : roteiroDetail(tweet)));
    const api = fakeApi({ list: vi.fn(async () => ({ ...LIST, items: [roteiroCard] })), get, ...over });
    render(<BotReviewQueue api={api} currentUser={user} />);
    return api;
  };
  const blockOf = (dialog) => within(dialog).getByRole('region', { name: 'Criar a partir deste roteiro' });

  it('só post tweet e Reels com avatar, nessa ordem; entregue abre o item e pedido aguardando tem "Avisar o bot de novo"', async () => {
    const api = setup('Victor', {}, 'delivered');
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);

    expect(within(block).getAllByRole('listitem').map((li) => li.dataset.testid)).toEqual(['derivative-post_tweet', 'derivative-reels_avatar']);
    expect(within(block).queryByTestId('derivative-carrossel')).toBeNull();

    const tweet = within(block).getByTestId('derivative-post_tweet');
    expect(within(tweet).getByRole('button', { name: /Já criado: R10 · Post tweet · Aguardando Victor/ })).toBeInTheDocument();
    expect(within(tweet).queryByRole('button', { name: /^Pedir|Avisar/ })).toBeNull();

    const avatar = within(block).getByTestId('derivative-reels_avatar');
    expect(avatar).toHaveTextContent(/Pedido enviado em .* para Reels Avatar · aguardando/);
    expect(avatar).toHaveTextContent('Versão de 30 segundos');
    expect(within(avatar).getByRole('button', { name: 'Avisar o bot de novo' })).toBeEnabled();
    expect(within(avatar).queryByRole('button', { name: /^Pedir/ })).toBeNull();
    // Nada livre: sem campo de observação.
    expect(within(block).queryByLabelText(/Observação para o bot/)).toBeNull();

    // Fica no Conteúdo depois do roteiro e antes das Fontes.
    const script = within(dialog).getByText('GANCHO: texto do roteiro');
    const fontes = within(dialog).getByRole('link', { name: /Anúncio oficial/ });
    expect(script.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(block.compareDocumentPosition(fontes) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // "Já criado" abre o post tweet entregue no detalhe.
    fireEvent.click(within(tweet).getByRole('button', { name: /Já criado/ }));
    await within(dialog.ownerDocument.body).findByRole('heading', { name: 'R10 post tweet' });
    expect(api.get).toHaveBeenLastCalledWith(R10_TWEET);
  });

  it('pedir manda o payload certo com a observação, diz que o bot foi avisado, recarrega e não decide o roteiro', async () => {
    let requested = false;
    const requestDerivative = vi.fn(async () => {
      requested = true;
      return { ok: true, created: true, notified: true, request: tweetRequest };
    });
    const get = vi.fn(async () => roteiroDetail(requested ? 'requested' : 'free'));
    const api = fakeApi({ list: vi.fn(async () => ({ ...LIST, items: [roteiroCard] })), get, requestDerivative });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);
    expect(within(block).getByLabelText(/Observação para o bot/)).toHaveAttribute('placeholder', expect.stringMatching(/post tweet/));
    fireEvent.change(within(block).getByLabelText(/Observação para o bot/), { target: { value: '  Só a frase do gancho ' } });
    fireEvent.click(within(block).getByRole('button', { name: 'Pedir post tweet' }));

    await waitFor(() => expect(requestDerivative).toHaveBeenCalledWith({ item_id: R10, target_kind: 'post_tweet', comment: 'Só a frase do gancho', reviewer: 'Victor' }));
    expect(await within(block).findByRole('status')).toHaveTextContent('Pedido de post tweet enviado e o Carrossel Twitter foi avisado.');
    await waitFor(() => expect(within(block).getByTestId('derivative-post_tweet')).toHaveTextContent(/Pedido enviado em .* para Carrossel Twitter · aguardando/));
    expect(within(block).queryByLabelText(/Observação para o bot/)).toBeNull(); // nada mais livre
    expect(api.review).not.toHaveBeenCalled();
    expect(within(dialog).getByRole('button', { name: /Aprovar/ })).toBeDisabled(); // o roteiro segue Aprovado
  });

  it('pedido gravado sem conseguir avisar o bot: diz que ele vai ver na próxima consulta', async () => {
    const requestDerivative = vi.fn(async () => ({ ok: true, created: true, notified: false, request: tweetRequest }));
    setup('Victor', { requestDerivative });
    const dialog = await openCard('R10 roteiro');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pedir post tweet' }));
    expect(await within(blockOf(dialog)).findByRole('status'))
      .toHaveTextContent('Pedido de post tweet enviado. O Carrossel Twitter vai ver na próxima consulta.');
  });

  it('pedido repetido (outra aba) não é erro: avisa que já existia', async () => {
    const requestDerivative = vi.fn(async () => ({ ok: true, created: false, notified: false, request: { ...tweetRequest, id: 'q9', requested_by: 'Felipe', created_at: '2026-12-04T08:00:00Z' } }));
    setup('Victor', { requestDerivative });
    const dialog = await openCard('R10 roteiro');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pedir post tweet' }));
    expect(await within(dialog).findByText(/Post tweet já tinha sido pedido em .*\. Nada mudou\./)).toBeInTheDocument();
  });

  it('"Avisar o bot de novo" chama notify_request com o pedido e diz "Bot avisado."', async () => {
    const notifyRequest = vi.fn(async () => ({ ok: true, notified: true }));
    const api = setup('Felipe', { notifyRequest });
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);
    fireEvent.click(within(within(block).getByTestId('derivative-reels_avatar')).getByRole('button', { name: 'Avisar o bot de novo' }));
    await waitFor(() => expect(notifyRequest).toHaveBeenCalledWith({ request_id: 'q2', reviewer: 'Felipe' }));
    expect(await within(block).findByRole('status')).toHaveTextContent('Bot avisado.');
    expect(api.requestDerivative).toBeUndefined();
  });

  it('"Avisar o bot de novo" sem conseguir avisar: diz que o bot vê na próxima consulta', async () => {
    const notifyRequest = vi.fn(async () => ({ ok: true, notified: false }));
    setup('Victor', { notifyRequest });
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);
    fireEvent.click(within(block).getByRole('button', { name: 'Avisar o bot de novo' }));
    expect(await within(block).findByRole('alert'))
      .toHaveTextContent('Não consegui avisar o bot agora; ele vai ver o pedido na próxima consulta.');
  });

  it('"Avisar o bot de novo" de pedido que acabou de ser entregue: mostra o erro e recarrega', async () => {
    let delivered = false;
    const notifyRequest = vi.fn(async () => {
      delivered = true;
      throw new RoomApiError('Este pedido já foi entregue; não precisa avisar o bot.', { status: 409, code: 'delivered' });
    });
    const get = vi.fn(async () => roteiroDetail(delivered ? 'delivered' : 'requested'));
    const api = fakeApi({ list: vi.fn(async () => ({ ...LIST, items: [roteiroCard] })), get, notifyRequest });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);
    fireEvent.click(within(within(block).getByTestId('derivative-post_tweet')).getByRole('button', { name: 'Avisar o bot de novo' }));
    expect(await within(block).findByRole('alert')).toHaveTextContent('Este pedido já foi entregue');
    await waitFor(() => expect(within(block).getByTestId('derivative-post_tweet')).toHaveTextContent(/Já criado/));
  });

  it('erro da função aparece no bloco e a observação continua', async () => {
    const requestDerivative = vi.fn(async () => { throw new RoomApiError('só dá para pedir a partir de um roteiro', { status: 400, code: 'invalid' }); });
    setup('Victor', { requestDerivative });
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);
    fireEvent.change(within(block).getByLabelText(/Observação para o bot/), { target: { value: 'nota' } });
    fireEvent.click(within(block).getByRole('button', { name: 'Pedir post tweet' }));
    expect(await within(block).findByRole('alert')).toHaveTextContent('só dá para pedir a partir de um roteiro');
    expect(within(block).getByLabelText(/Observação para o bot/)).toHaveValue('nota');
  });

  it('quem não decide vê os estados, mas não pede nem avisa', async () => {
    const api = setup('Junior', { requestDerivative: vi.fn(), notifyRequest: vi.fn() });
    const dialog = await openCard('R10 roteiro');
    const block = blockOf(dialog);
    expect(within(block).getByRole('button', { name: 'Pedir post tweet' })).toBeDisabled();
    expect(within(block).getByRole('button', { name: 'Avisar o bot de novo' })).toBeDisabled();
    expect(within(block).getByText(/Só Victor ou Felipe pedem\. Você está como Junior\./)).toBeInTheDocument();
    expect(within(block).queryByLabelText(/Observação para o bot/)).toBeNull();
    expect(api.requestDerivative).not.toHaveBeenCalled();
    expect(api.notifyRequest).not.toHaveBeenCalled();
  });

  it('quem não decide ainda abre o que já foi entregue', async () => {
    setup('Junior', {}, 'delivered');
    const dialog = await openCard('R10 roteiro');
    expect(within(blockOf(dialog)).getByRole('button', { name: /Já criado/ })).toBeEnabled();
  });

  it('fora de roteiro, ou sem derivatives (função antiga), o bloco não aparece', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    expect(within(dialog).queryByRole('region', { name: 'Criar a partir deste roteiro' })).toBeNull();
    cleanup();
    const old = fakeApi({ list: vi.fn(async () => ({ ...LIST, items: [roteiroCard] })), get: vi.fn(async () => detail(roteiroCard)) });
    render(<BotReviewQueue api={old} currentUser="Victor" />);
    const d2 = await openCard('R10 roteiro');
    expect(within(d2).queryByRole('region', { name: 'Criar a partir deste roteiro' })).toBeNull();
  });
});

describe('Gravação do Victor: sobe o vídeo no hub e o Reels Editor edita', () => {
  const MB = 1024 * 1024;
  const R12 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const R12_REELS = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const PATH = `recordings/${R12}/8c1f3e2a-5b4d-4c6e-9f70-1a2b3c4d5e6f.mov`;
  const roteiroCard = card({ id: R12, code: 'R12', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R12 roteiro', status: 'Aprovado', version: 1, media_kind: 'none', media_count: 0 });
  const reelsCard = card({ id: R12_REELS, code: 'R12', title: 'R12 reels', status: 'Aguardando Victor' });
  const pedido = { id: 'q7', target_kind: 'reels_editado', target_bot: 'Reels Editor', comment: 'Corta o começo', requested_by: 'Victor', created_at: '2026-12-07T10:00:00Z', recording_path: PATH };
  const rows = (state) => [
    { target_kind: 'post_tweet', target_bot: 'Carrossel Twitter', request: null, delivered: null },
    { target_kind: 'reels_avatar', target_bot: 'Reels Avatar', request: null, delivered: null },
    {
      target_kind: 'reels_editado', target_bot: 'Reels Editor',
      request: state === 'free' ? null : pedido,
      delivered: state === 'delivered' ? reelsCard : null,
      recording: state === 'free' ? null : { path: PATH, url: 'https://signed/gravacao.mov' },
    },
  ];
  const roteiroDetail = (state, progress = null) => detail({ ...roteiroCard, script: 'GANCHO: texto', progress }, { derivatives: rows(state) });
  const video = (name = 'gravacao.mov', size = 30 * MB, type = '') => {
    const file = new File(['x'], name, { type });
    Object.defineProperty(file, 'size', { value: size });
    return file;
  };
  const LINK = { ok: true, path: PATH, upload_url: 'https://storage/upload', token: 't', method: 'PUT', headers: { 'content-type': 'video/quicktime' } };
  const setup = (user = 'Victor', over = {}, state = 'free', progress = null) => {
    const api = fakeApi({
      list: vi.fn(async () => ({ ...LIST, items: [roteiroCard] })),
      get: vi.fn(async () => roteiroDetail(state, progress)),
      recordingUpload: vi.fn(async () => LINK),
      upload: vi.fn(async () => {}),
      requestRecording: vi.fn(async () => ({ ok: true, created: true, notified: true, request: pedido })),
      requestRecordingLink: vi.fn(async () => ({ ok: true, created: true, notified: true, request: pedido })),
      ...over,
    });
    render(<BotReviewQueue api={api} currentUser={user} />);
    return api;
  };
  const rowOf = async () => {
    const dialog = await openCard('R12 roteiro');
    const block = within(dialog).getByRole('region', { name: 'Criar a partir deste roteiro' });
    return { block, row: within(block).getByTestId('derivative-reels_editado') };
  };
  const pick = (row, file) => fireEvent.change(within(row).getByLabelText('Escolher o vídeo gravado'), { target: { files: [file] } });

  it('roteiro sem vídeo: a linha do Reels editado pede a gravação, MP4 ou MOV até 50 MB', async () => {
    setup();
    const { block, row } = await rowOf();
    expect(within(block).getAllByRole('listitem').map((li) => li.dataset.testid))
      .toEqual(['derivative-post_tweet', 'derivative-reels_avatar', 'derivative-reels_editado']);
    expect(row).toHaveTextContent('Reels editado');
    expect(row).toHaveTextContent(/MP4 ou MOV, até 50 MB/);
    expect(within(row).getByRole('button', { name: 'Enviar vídeo gravado' })).toBeEnabled();
    expect(within(row).getByLabelText('Escolher o vídeo gravado')).toHaveAttribute('accept', expect.stringContaining('video/quicktime'));
  });

  it('vídeo acima de 50 MB ou de outro formato: diz o que fazer e não sobe nada', async () => {
    const api = setup();
    const { block, row } = await rowOf();
    pick(row, video('gravacao.mp4', 63 * MB, 'video/mp4'));
    expect(await within(block).findByRole('alert'))
      .toHaveTextContent('O vídeo tem 63 MB e o limite de envio é 50 MB. Suba no Google Drive e cole o link abaixo.');
    // Já abre o campo do link para ele colar.
    expect(within(row).getByLabelText('Link do vídeo no Google Drive')).toBeInTheDocument();
    pick(row, video('gravacao.webm', 10 * MB, 'video/webm'));
    expect(await within(block).findByRole('alert')).toHaveTextContent('O vídeo precisa ser MP4 ou MOV.');
    expect(api.recordingUpload).not.toHaveBeenCalled();
  });

  it('envia: pede o link, sobe mostrando o progresso, grava o pedido com a observação e avisa o Reels Editor', async () => {
    let finish;
    let sent = false;
    const upload = vi.fn((link, file, onProgress) => new Promise((resolve) => {
      onProgress(40);
      finish = () => { sent = true; resolve(); };
    }));
    const api = setup('Victor', { upload, get: vi.fn(async () => roteiroDetail(sent ? 'requested' : 'free')) });
    const { block, row } = await rowOf();
    fireEvent.change(within(block).getByLabelText(/Observação para o bot/), { target: { value: ' Corta o começo ' } });
    const file = video();
    pick(row, file);

    await waitFor(() => expect(api.recordingUpload).toHaveBeenCalledWith({ item_id: R12, mime: 'video/quicktime', size: 30 * MB, reviewer: 'Victor' }));
    const bar = await within(row).findByRole('progressbar', { name: 'Envio do vídeo' });
    expect(bar).toHaveAttribute('value', '40');
    expect(row).toHaveTextContent('Enviando o vídeo… 40%');
    expect(upload).toHaveBeenCalledWith(LINK, file, expect.any(Function), expect.any(AbortSignal));
    expect(api.requestRecording).not.toHaveBeenCalled();

    finish();
    await waitFor(() => expect(api.requestRecording).toHaveBeenCalledWith({ item_id: R12, recording_path: PATH, comment: 'Corta o começo', reviewer: 'Victor' }));
    expect(await within(block).findByRole('status')).toHaveTextContent('Vídeo enviado e o Reels Editor foi avisado.');
    await waitFor(() => expect(within(block).getByTestId('derivative-reels_editado')).toHaveTextContent(/Vídeo enviado em .* · aguardando o Reels Editor/));
    expect(within(block).getByRole('link', { name: /Ver o vídeo enviado/ })).toHaveAttribute('href', 'https://signed/gravacao.mov');
    expect(api.review).not.toHaveBeenCalled();
    // A lista recarrega: o roteiro sai da aba Gravação e o contador baixa.
    const listCalls = api.list.mock.calls.length;
    await waitFor(() => expect(api.list.mock.calls.length).toBeGreaterThan(1));
    expect(listCalls).toBeGreaterThan(1);
  });

  it('cancelar no meio do envio para o upload e não grava pedido', async () => {
    const upload = vi.fn((link, file, onProgress, signal) => new Promise((resolve, reject) => {
      onProgress(10);
      signal.addEventListener('abort', () => reject(new RoomApiError('Envio cancelado.', { code: 'upload_aborted' })));
    }));
    const api = setup('Victor', { upload });
    const { block, row } = await rowOf();
    pick(row, video());
    fireEvent.click(await within(row).findByRole('button', { name: 'Cancelar envio' }));
    expect(await within(block).findByRole('alert')).toHaveTextContent('Envio cancelado.');
    expect(api.requestRecording).not.toHaveBeenCalled();
    expect(within(row).getByRole('button', { name: 'Enviar vídeo gravado' })).toBeEnabled();
  });

  it('upload recusado pelo Storage: mostra o erro e não grava pedido', async () => {
    const upload = vi.fn(async () => { throw new RoomApiError('O Storage recusou o vídeo (HTTP 400).', { status: 400, code: 'upload_failed' }); });
    const api = setup('Victor', { upload });
    const { block, row } = await rowOf();
    pick(row, video());
    expect(await within(block).findByRole('alert')).toHaveTextContent('O Storage recusou o vídeo (HTTP 400).');
    expect(api.requestRecording).not.toHaveBeenCalled();
  });

  it('pedido aberto: mostra o vídeo enviado, o andamento do Reels Editor no roteiro e "Avisar o bot de novo"', async () => {
    const progress = { bot: 'Reels Editor', status: 'em_producao', message: 'Cortando as tomadas', version: 1, created_at: '2026-12-07T10:30:00Z' };
    const notifyRequest = vi.fn(async () => ({ ok: true, notified: true }));
    setup('Felipe', { notifyRequest }, 'requested', progress);
    const { row } = await rowOf();
    expect(row).toHaveTextContent(/Vídeo enviado em .* · aguardando o Reels Editor/);
    expect(row).toHaveTextContent('“Corta o começo”');
    expect(row).toHaveTextContent('Reels Editor: Em produção · Cortando as tomadas');
    expect(within(row).queryByRole('button', { name: 'Enviar vídeo gravado' })).toBeNull();
    fireEvent.click(within(row).getByRole('button', { name: 'Avisar o bot de novo' }));
    await waitFor(() => expect(notifyRequest).toHaveBeenCalledWith({ request_id: 'q7', reviewer: 'Felipe' }));
  });

  describe('vídeo grande: link do Drive', () => {
    const DRIVE = 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQr/view';
    const pedidoDrive = { ...pedido, recording_path: undefined, recording_url: DRIVE };

    it('cola o link, grava o pedido com a observação e mostra "Ver o vídeo no Drive"', async () => {
      let sent = false;
      const requestRecordingLink = vi.fn(async () => { sent = true; return { ok: true, created: true, notified: true, request: pedidoDrive }; });
      const driveRows = () => rows('free').map((d) => (d.target_kind === 'reels_editado' && sent
        ? { ...d, request: pedidoDrive, recording: { url: DRIVE, drive: true } } : d));
      const api = setup('Victor', {
        requestRecordingLink,
        get: vi.fn(async () => detail({ ...roteiroCard, script: 'GANCHO: texto' }, { derivatives: driveRows() })),
      });
      const { block, row } = await rowOf();
      expect(row).toHaveTextContent(/ou cole o link do Google Drive/);
      fireEvent.change(within(block).getByLabelText(/Observação para o bot/), { target: { value: ' Corta o começo ' } });
      fireEvent.click(within(row).getByRole('button', { name: 'Colar link do Drive' }));
      const input = within(row).getByLabelText('Link do vídeo no Google Drive');
      expect(row).toHaveTextContent('Qualquer pessoa com o link');
      fireEvent.change(input, { target: { value: `${DRIVE}?usp=sharing` } });
      fireEvent.click(within(row).getByRole('button', { name: 'Enviar link' }));

      await waitFor(() => expect(requestRecordingLink).toHaveBeenCalledWith({ item_id: R12, recording_url: DRIVE, comment: 'Corta o começo', reviewer: 'Victor' }));
      expect(api.recordingUpload).not.toHaveBeenCalled();
      expect(await within(block).findByRole('status')).toHaveTextContent('Link enviado e o Reels Editor foi avisado.');
      await waitFor(() => expect(within(block).getByTestId('derivative-reels_editado')).toHaveTextContent(/Vídeo enviado em .* · aguardando o Reels Editor/));
      expect(within(block).getByRole('link', { name: /Ver o vídeo no Drive/ })).toHaveAttribute('href', DRIVE);
    });

    it('link que não é de arquivo do Drive: diz o que fazer e não grava nada', async () => {
      const requestRecordingLink = vi.fn();
      setup('Victor', { requestRecordingLink });
      const { block, row } = await rowOf();
      fireEvent.click(within(row).getByRole('button', { name: 'Colar link do Drive' }));
      fireEvent.change(within(row).getByLabelText('Link do vídeo no Google Drive'), { target: { value: 'https://drive.google.com/drive/folders/1AbCdEfGhIjKlMnOpQr' } });
      fireEvent.click(within(row).getByRole('button', { name: 'Enviar link' }));
      expect(await within(block).findByRole('alert')).toHaveTextContent('Cole o link de um arquivo do Google Drive');
      expect(requestRecordingLink).not.toHaveBeenCalled();
    });
  });

  it('entregue: abre o Reels editado; quem não decide não envia vídeo', async () => {
    setup('Victor', {}, 'delivered');
    const { row } = await rowOf();
    expect(within(row).getByRole('button', { name: /Já criado: R12 · Reels editado · Aguardando Victor/ })).toBeEnabled();
    cleanup();
    const api = setup('Junior');
    const { row: r2 } = await rowOf();
    expect(within(r2).getByRole('button', { name: 'Enviar vídeo gravado' })).toBeDisabled();
    expect(api.recordingUpload).not.toHaveBeenCalled();
  });
});

describe('Andamento dos bots e novidades', () => {
  afterEach(() => localStorage.clear());

  const blocked = { status: 'bloqueado', message: 'Falta o vídeo bruto', bot: 'Reels Editor', version: 2, created_at: '2026-12-02T15:00:00Z' };
  const timeline = [
    { kind: 'entregue', at: '2026-12-01T10:00:00Z', version: 1, by: 'Reels Editor' },
    { kind: 'decisao', at: '2026-12-01T12:00:00Z', version: 1, by: 'Victor', decision: 'adjust', text: 'Corta os 3 primeiros segundos' },
    { kind: 'andamento', at: '2026-12-01T12:30:00Z', version: 1, by: 'Reels Editor', status: 'recebido', text: null },
    { kind: 'andamento', at: '2026-12-01T13:00:00Z', version: 1, by: 'Reels Editor', status: 'em_producao', text: 'cortando' },
    { kind: 'entregue', at: '2026-12-02T10:00:00Z', version: 2, by: 'Reels Editor' },
  ];

  it('mostra a linha do tempo, o próximo passo e o bloqueio em destaque', async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({ ...LIST, items: [{ ...LIST.items[0], progress: blocked }, ...LIST.items.slice(1)] })),
      get: vi.fn(async (id) => (id === REELS
        ? { ...DETAILS[REELS], item: { ...DETAILS[REELS].item, progress: null }, timeline }
        : DETAILS[id])),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const rail = await screen.findByRole('button', { name: /R03 reels/ });
    expect(within(rail).getByText(/Reels Editor travou/)).toBeInTheDocument();
    const article = await openCard('R03 reels');
    const steps = within(article).getByText('Linha do tempo').closest('section');
    expect([...steps.querySelectorAll('li strong')].map((n) => n.textContent)).toEqual([
      'Entregue (v1)', 'Ajuste pedido (v1)', 'Bot recebeu', 'Em produção', 'Nova versão pronta (v2)', 'Esperando sua decisão',
    ]);
    expect(within(steps).getByText('Victor: Corta os 3 primeiros segundos')).toBeInTheDocument();
    expect(within(article).queryByRole('alert')).not.toBeInTheDocument();
  });

  it('item bloqueado abre com o motivo em destaque', async () => {
    const api = fakeApi({ get: vi.fn(async (id) => ({ ...DETAILS[id], item: { ...DETAILS[id].item, progress: blocked }, timeline: [] })) });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const article = await openCard('R03 reels');
    const alert = within(article).getByRole('alert');
    expect(alert).toHaveTextContent('Reels Editor travou na v2');
    expect(alert).toHaveTextContent('Falta o vídeo bruto');
  });

  it('o sino conta as novidades desde a última visita, abre o item e marca como visto', async () => {
    localStorage.setItem('brq-news-seen:Victor', '2026-12-01T00:00:00.000Z');
    const news = vi.fn(async () => ({
      ok: true,
      items: [
        { item_id: CARROSSEL, code: 'C12', content_kind: 'carrossel', origin_bot: 'Carrossel Twitter', title: 'C12 carrossel', kind: 'bloqueado', version: 1, at: '2026-12-02T15:00:00Z', detail: 'Sem a logo' },
        { item_id: REELS, code: 'R03', content_kind: 'reels_editado', origin_bot: 'Reels Editor', title: 'R03 reels', kind: 'nova_versao', version: 2, at: '2026-12-02T10:00:00Z', detail: null },
      ],
    }));
    const api = fakeApi({ news });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    expect(await screen.findByTestId('news-count')).toHaveTextContent('2');
    expect(news).toHaveBeenCalledWith('2026-12-01T00:00:00.000Z');

    fireEvent.click(screen.getByRole('button', { name: /Novidades/ }));
    const panel = screen.getByRole('dialog', { name: 'Novidades' });
    expect(within(panel).getByText('Carrossel Twitter: Sem a logo')).toBeInTheDocument();
    expect(within(panel).getByText(/Versão 2 pronta para revisar/).closest('button')).toHaveClass('is-revision');
    expect(within(panel).getByRole('button', { name: /C12 carrossel/ })).not.toHaveClass('is-revision');
    fireEvent.click(within(panel).getByRole('button', { name: /C12 carrossel/ }));
    const article = await screen.findByRole('article', { name: 'Detalhe do conteúdo' });
    expect(await within(article).findByRole('heading', { name: 'C12 carrossel' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Novidades/ }));
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Novidades' })).getByRole('button', { name: 'Marcar como visto' }));
    expect(Date.parse(localStorage.getItem('brq-news-seen:Victor'))).toBeGreaterThan(Date.parse('2026-12-02T15:00:00Z'));
    await waitFor(() => expect(news).toHaveBeenCalledTimes(2));
  });
});

describe('Versões: aguardando a próxima e comparar com a anterior', () => {
  const AJUSTAR = '88888888-8888-4888-8888-888888888888';
  const ajustarCard = card({ id: AJUSTAR, code: 'R03', content_kind: 'reels_avatar', origin_bot: 'Reels Avatar', title: 'R03 avatar', status: 'Ajustar', version: 1 });

  it('em Ajustar: diz que espera a v2, o ajuste pedido e que a prévia ainda é a v1', async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({ ...LIST, items: [ajustarCard] })),
      get: vi.fn(async () => detail({
        ...ajustarCard,
        progress: { bot: 'Reels Avatar', status: 'em_producao', message: 'Baixando a música', version: 1, created_at: '2026-12-07T09:31:00Z' },
        attachments: [{ kind: 'video', provider: 'storage', path: 'items/r03/v1.mp4', order: 0, signed_url: 'https://signed/v1.mp4' }],
      }, { reviews: [{ id: 'r1', version: 1, decision: 'adjust', comment: 'Música tá muito alta', reviewer: 'Victor', created_at: '2026-12-04T15:41:00Z' }] })),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dialog = await openCard('R03 avatar');
    const note = within(dialog).getByTestId('waiting-note');
    expect(note).toHaveTextContent('Aguardando a v2 do Reels Avatar');
    expect(note).toHaveTextContent('“Música tá muito alta”');
    expect(note).toHaveTextContent(/O Reels Avatar começou a v2 em .* e ainda não entregou/);
    expect(note).toHaveTextContent('A prévia abaixo ainda é a v1, a que recebeu o ajuste.');
    expect(within(dialog).getByRole('region', { name: 'Prévia' })).toHaveTextContent('Versão 1');
  });

  it('com v2: alterna a prévia para a v1 e abre as duas lado a lado', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" />);
    const dialog = await openCard('R03 reels');
    const preview = within(dialog).getByRole('region', { name: 'Prévia' });
    const tabs = within(preview).getByRole('group', { name: 'Versão da prévia' });
    expect(within(tabs).getByRole('button', { name: 'v2 · atual' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(preview).getByTestId('bot-video')).toHaveAttribute('src', 'https://signed/final.mp4');

    fireEvent.click(within(tabs).getByRole('button', { name: 'v1' }));
    expect(within(preview).getByTestId('bot-video')).toHaveAttribute('src', 'https://signed/velho.mp4');
    expect(preview).toHaveTextContent('Você está vendo a v1 (anterior)');

    fireEvent.click(within(preview).getByRole('button', { name: /Lado a lado/ }));
    const compare = await screen.findByRole('dialog', { name: 'Comparar versões' });
    expect(within(compare).getAllByTestId('bot-video').map((v) => v.getAttribute('src')))
      .toEqual(['https://signed/velho.mp4', 'https://signed/final.mp4']);
    fireEvent.click(within(compare).getByRole('button', { name: 'Fechar' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Comparar versões' })).toBeNull());
  });
});

describe('PDF e GIF na entrega do bot', () => {
  const LM = '55555555-5555-4555-8555-555555555555';
  const lmList = { ...LIST, items: [card({ id: LM, code: 'LM-0A1B2C3D', content_kind: 'roteiro', origin_bot: 'Lead Magnet', title: 'LM guia de SDR', version: 1, media_kind: 'document', media_count: 2 })] };
  const lmDetail = detail({
    ...lmList.items[0],
    script: 'Material do lead magnet',
    attachments: [
      { kind: 'document', provider: 'storage', path: 'items/l/v1/guia.pdf', mime: 'application/pdf', size: 2_400_000, order: 0, signed_url: 'https://signed/guia.pdf' },
      { kind: 'image', provider: 'storage', path: 'items/l/v1/demo.gif', mime: 'image/gif', order: 1, signed_url: 'https://signed/demo.gif' },
    ],
  });

  it('o PDF aparece com prévia e link para abrir; o GIF aparece como imagem', async () => {
    render(<BotReviewQueue api={fakeApi({ list: vi.fn(async () => lmList), get: vi.fn(async () => lmDetail) })} currentUser="Victor" />);
    expect(await screen.findByText('PDF', {}, { timeout: 3000 })).toBeInTheDocument();
    const dialog = await openCard('LM guia de SDR');
    const pdf = within(dialog).getByRole('region', { name: 'PDF entregue pelo bot' });
    expect(within(pdf).getByRole('link', { name: /Abrir o PDF/ })).toHaveAttribute('href', 'https://signed/guia.pdf');
    expect(within(pdf).getByTitle('PDF 1')).toHaveAttribute('src', 'https://signed/guia.pdf');
    expect(within(pdf).getByText('2,3 MB')).toBeInTheDocument();
    expect(within(dialog).getByAltText(/Imagem 1 de 1/)).toHaveAttribute('src', 'https://signed/demo.gif');
    expect(within(dialog).queryByText(/sem mídia/)).not.toBeInTheDocument();
  });
});

describe('Mandar referência pela Revisão dos bots', () => {
  const refApi = () => ({
    list: vi.fn(async () => []),
    send: vi.fn(async (input) => ({ notified: true, reference: { id: 'n1', code: 'RF-AAAAAAAA', url: input.url, platform: 'youtube', target_format: input.format, requested_by: input.reviewer, delivered: null } })),
  });

  it('referências do Instagram ficam numa aba da própria página, sem botão solto no topo', async () => {
    const renderReferences = vi.fn(() => <p>Painel de referências do Instagram</p>);
    render(<BotReviewQueue api={fakeApi()} referenceApi={refApi()} renderReferences={renderReferences} currentUser="Victor" />);
    const tab = await screen.findByRole('button', { name: /^Referências$/ });
    expect(screen.queryByRole('button', { name: /Mandar referência/ })).not.toBeInTheDocument();
    fireEvent.click(tab);
    expect(tab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Painel de referências do Instagram')).toBeInTheDocument();
    expect(renderReferences).toHaveBeenCalledWith(expect.any(Function));
  });

  it('sem as referências (modo demonstração), a aba não aparece', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" />);
    await screen.findByRole('button', { name: /C12 carrossel/ }, { timeout: 3000 });
    expect(screen.queryByRole('button', { name: /^Referências$/ })).not.toBeInTheDocument();
  });

  it('o atalho da página Referências abre o roteiro direto, em Todos', async () => {
    const api = fakeApi();
    render(<BotReviewQueue api={api} currentUser="Victor" focusId={VIDEO} />);
    const detail = await screen.findByRole('article', { name: 'Detalhe do conteúdo' }, { timeout: 3000 });
    await within(detail).findByRole('heading', { name: 'V01 vídeo longo' }, { timeout: 3000 });
    expect(statusTab(/Todos/)).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Roteiro e vídeo editado como um conteúdo só', () => {
  const ROT = '11111111-1111-4111-8111-111111111111';
  const steps = (el) => within(within(el).getByRole('list', { name: 'Etapas do conteúdo' })).getAllByRole('listitem');

  it('o card mostra em que etapa o conteúdo está', async () => {
    const list = { ...LIST, items: [card({ id: REELS, journey: 'video' }), card({ id: VIDEO, code: 'R20', content_kind: 'roteiro', title: 'R20 roteiro', status: 'Aprovado', journey: 'gravacao' })] };
    render(<BotReviewQueue api={fakeApi({ list: vi.fn(async () => list) })} currentUser="Victor" />);
    const video = steps(await screen.findByRole('button', { name: /R03 reels/ }, { timeout: 3000 }));
    expect(video.map((s) => s.textContent)).toEqual(['Roteiro', 'Gravado', 'Vídeo editado']);
    expect(video[2]).toHaveAttribute('aria-current', 'step');
    const roteiro = steps(screen.getByRole('button', { name: /R20 roteiro/ }));
    expect(roteiro.map((s) => s.textContent)).toEqual(['Roteiro', 'Gravação', 'Edição']);
    expect(roteiro[1]).toHaveAttribute('aria-current', 'step');
  });

  it('o detalhe do vídeo traz o roteiro aprovado de onde ele veio', async () => {
    const parent = card({ id: ROT, content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R03 roteiro', status: 'Aprovado', version: 2, script: 'Gancho: o Cursor 3 parou de ler um arquivo por vez.' });
    const api = fakeApi({
      get: vi.fn(async (id) => (id === ROT
        ? detail(parent)
        : { ...DETAILS[REELS], item: { ...DETAILS[REELS].item, journey: 'video' }, parent })),
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Roteiro aprovado' });
    expect(block).toHaveTextContent('Gancho: o Cursor 3 parou de ler um arquivo por vez.');
    fireEvent.click(within(block).getByRole('button', { name: /Abrir o roteiro/ }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(ROT));
  });
});

describe('Voltar para Gravação', () => {
  const ROT = '11111111-1111-4111-8111-111111111111';
  const roteiroEmEdicao = card({ id: ROT, code: 'R08', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R08 roteiro', status: 'Aprovado', journey: 'edicao', parent_id: null });
  const apiWith = (over = {}) => fakeApi({
    list: vi.fn(async () => ({ ...LIST, items: [roteiroEmEdicao, card({ id: REELS, journey: 'video' })] })),
    get: vi.fn(async (id) => (id === ROT
      ? detail(roteiroEmEdicao)
      : { ...DETAILS[REELS], item: { ...DETAILS[REELS].item, journey: 'video' }, parent: { ...roteiroEmEdicao, script: 'Gancho' } })),
    resetRecording: vi.fn(async () => ({ ok: true, notified: true, reset: { code: 'R08', request_id: 'req-1' } })),
    ...over,
  });

  it('no roteiro gravado: pede confirmação, volta e avisa que o Reels Editor parou', async () => {
    const api = apiWith();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const det = await openCard('R08 roteiro');
    fireEvent.click(within(det).getByRole('button', { name: 'Voltar para Gravação' }));
    expect(api.resetRecording).not.toHaveBeenCalled();
    fireEvent.click(within(det).getByRole('button', { name: 'Sim, voltar para Gravação' }));
    await waitFor(() => expect(api.resetRecording).toHaveBeenCalledWith({ item_id: ROT, reviewer: 'Victor' }));
    expect(await within(det).findByText(/R08 voltou para a Gravação/)).toHaveTextContent(/Reels Editor foi avisado/);
  });

  it('no vídeo editado o botão volta o roteiro de onde ele veio', async () => {
    const api = apiWith();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    fireEvent.click(within(det).getByRole('button', { name: 'Voltar para Gravação' }));
    fireEvent.click(within(det).getByRole('button', { name: 'Sim, voltar para Gravação' }));
    await waitFor(() => expect(api.resetRecording).toHaveBeenCalledWith({ item_id: ROT, reviewer: 'Victor' }));
  });

  it('quem não revisa não vê o botão', async () => {
    render(<BotReviewQueue api={apiWith()} currentUser="Junior" />);
    const det = await openCard('R08 roteiro');
    expect(within(det).queryByRole('button', { name: 'Voltar para Gravação' })).not.toBeInTheDocument();
  });
});

describe('Aba Edição e ajustes de edição', () => {
  const NOTES = [
    { id: 'n1', version: 2, at_seconds: 4, at: '0:04', comment: 'Corta o respiro antes do gancho', author: 'Victor', created_at: '2026-12-09T12:00:00Z', image_url: 'https://signed/print.png' },
    { id: 'n2', version: 2, at_seconds: null, at: null, comment: 'Música alta no final', author: 'Felipe', created_at: '2026-12-09T12:01:00Z', image_url: null },
  ];
  const notesApi = (notes = NOTES, over = {}) => fakeApi({
    list: vi.fn(async () => ({ ...LIST, facets: { ...LIST.facets, in_edit: 4 } })),
    get: vi.fn(async (id) => (id === REELS ? { ...DETAILS[REELS], edit_notes: notes } : DETAILS[id])),
    addEditNote: vi.fn(async () => ({ ok: true })),
    deleteEditNote: vi.fn(async () => ({ ok: true })),
    editNoteUpload: vi.fn(async () => ({ path: `edit-notes/${REELS}/p.png`, upload_url: 'https://up', method: 'PUT', headers: {} })),
    upload: vi.fn(async () => {}),
    sendEditNotes: vi.fn(async () => ({ ok: true, item: { status: 'Ajustar' }, notified: { Showrunner: true }, sent: 2 })),
    ...over,
  });

  it('a aba Edição aparece depois da Gravação, com a contagem, e pede a fila edicao', async () => {
    const api = notesApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const tab = await screen.findByRole('button', { name: /Edição\s*4/ });
    const names = within(screen.getByRole('navigation', { name: 'Status' })).getAllByRole('button').map((b) => b.textContent.replace(/\d+/g, '').trim());
    expect(names.indexOf('Edição')).toBe(names.indexOf('Gravação') + 1);
    fireEvent.click(tab);
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ queue: 'edicao' }));
  });

  it('mostra os ajustes da versão, com minuto, autor e print', async () => {
    render(<BotReviewQueue api={notesApi()} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Ajustes da edição' });
    expect(within(block).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/0:04.*Corta o respiro antes do gancho.*Victor/),
      expect.stringMatching(/Música alta no final.*Felipe/),
    ]);
    expect(within(block).getByRole('img', { name: 'Print do ajuste em 0:04' })).toHaveAttribute('src', 'https://signed/print.png');
  });

  it('adiciona um ajuste com minuto e print colado: sobe o print e grava', async () => {
    const api = notesApi([]);
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Ajustes da edição' });
    fireEvent.change(within(block).getByLabelText('Ajuste'), { target: { value: 'Sobe a legenda' } });
    fireEvent.change(within(block).getByLabelText('Minuto'), { target: { value: '1:05' } });
    const print = new File(['x'], 'print.png', { type: 'image/png' });
    fireEvent.paste(within(block).getByLabelText('Ajuste'), { clipboardData: { files: [print], items: [] } });
    expect(await within(block).findByRole('img', { name: 'Print colado' })).toBeInTheDocument();
    fireEvent.click(within(block).getByRole('button', { name: 'Adicionar ajuste' }));
    await waitFor(() => expect(api.addEditNote).toHaveBeenCalledWith({
      item_id: REELS, version: 2, at_seconds: 65, comment: 'Sobe a legenda', image_path: `edit-notes/${REELS}/p.png`, reviewer: 'Felipe',
    }));
    expect(api.editNoteUpload).toHaveBeenCalledWith({ item_id: REELS, mime: 'image/png', size: 1, reviewer: 'Felipe' });
    expect(api.upload).toHaveBeenCalled();
  });

  it('print colado em qualquer ponto da tela do vídeo entra no ajuste, sem clicar em anexar', async () => {
    render(<BotReviewQueue api={notesApi([])} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Ajustes da edição' });
    const print = new File(['x'], 'print.png', { type: 'image/png' });
    fireEvent.paste(document.body, { clipboardData: { files: [print], items: [] } });
    expect(await within(block).findByRole('img', { name: 'Print colado' })).toBeInTheDocument();
    // Colar texto em outro campo não mexe no print nem no ajuste.
    fireEvent.click(within(block).getByRole('button', { name: 'Tirar o print' }));
    expect(within(block).queryByRole('img', { name: 'Print colado' })).not.toBeInTheDocument();
  });

  it('minuto inválido não grava', async () => {
    const api = notesApi([]);
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Ajustes da edição' });
    fireEvent.change(within(block).getByLabelText('Ajuste'), { target: { value: 'x' } });
    fireEvent.change(within(block).getByLabelText('Minuto'), { target: { value: '1:75' } });
    fireEvent.click(within(block).getByRole('button', { name: 'Adicionar ajuste' }));
    expect(await within(block).findByRole('alert')).toHaveTextContent(/minuto/i);
    expect(api.addEditNote).not.toHaveBeenCalled();
  });

  it('apaga um ajuste e manda todos juntos ao Reels Editor', async () => {
    const api = notesApi();
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Ajustes da edição' });
    fireEvent.click(within(block).getAllByRole('button', { name: 'Apagar ajuste' })[1]);
    await waitFor(() => expect(api.deleteEditNote).toHaveBeenCalledWith({ note_id: 'n2', reviewer: 'Victor' }));
    fireEvent.click(within(det).getByRole('button', { name: /Mandar 2 ajustes/ }));
    const gets = api.get.mock.calls.length;
    await waitFor(() => expect(api.sendEditNotes).toHaveBeenCalledWith({ id: REELS, version: 2, reviewer: 'Victor' }));
    expect(await screen.findByRole('status')).toHaveTextContent(/R03/);
    // Recarrega o vídeo: os ajustes mandados saem da lista.
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(gets));
  });

  it('sem ajuste na lista, mandar fica desligado', async () => {
    render(<BotReviewQueue api={notesApi([])} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    expect(within(det).getByRole('button', { name: /Mandar 0 ajustes|Mandar ajustes/ })).toBeDisabled();
  });
});

describe('Edição: vídeo gravado no topo e Voltar para Edição', () => {
  const ROT = '11111111-1111-4111-8111-111111111111';
  const gravado = card({ id: ROT, code: 'R10', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R10 roteiro', status: 'Aprovado', journey: 'edicao', parent_id: null });
  const recRow = (recording) => ({
    target_kind: 'reels_editado', target_bot: 'Reels Editor', delivered: null, recording,
    request: { id: 'req-1', requested_by: 'Victor', created_at: '2026-12-09T03:58:00Z', recording_path: recording?.path ?? null, recording_url: recording?.drive ? recording.url : null },
  });
  const apiWith = (recording, over = {}) => fakeApi({
    list: vi.fn(async () => ({ ...LIST, items: [gravado, card({ id: REELS, status: 'Aprovado', journey: 'video' })] })),
    get: vi.fn(async (id) => (id === ROT
      ? detail(gravado, { derivatives: [recRow(recording)] })
      : { ...DETAILS[REELS], item: { ...DETAILS[REELS].item, status: 'Aprovado', journey: 'video' } })),
    reopenEdit: vi.fn(async () => ({ ok: true, notified: true, item: { id: REELS, status: 'Aguardando Victor' } })),
    ...over,
  });

  it('roteiro gravado mostra o vídeo do Victor no topo e diz que está com o Reels Editor', async () => {
    render(<BotReviewQueue api={apiWith({ path: 'recordings/r10.mp4', url: 'https://signed/r10.mp4' })} currentUser="Victor" />);
    const det = await openCard('R10 roteiro');
    const block = within(det).getByRole('region', { name: 'Vídeo gravado' });
    expect(block.querySelector('video')).toHaveAttribute('src', 'https://signed/r10.mp4');
    expect(block).toHaveTextContent(/Reels Editor está editando/);
    // Vem antes do roteiro.
    const regions = within(det).getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(regions.indexOf('Vídeo gravado')).toBe(0);
  });

  it('gravação pelo Drive: mostra o link', async () => {
    render(<BotReviewQueue api={apiWith({ url: 'https://drive.google.com/file/d/x/view', drive: true })} currentUser="Victor" />);
    const det = await openCard('R10 roteiro');
    const block = within(det).getByRole('region', { name: 'Vídeo gravado' });
    expect(within(block).getByRole('link', { name: /Drive/ })).toHaveAttribute('href', 'https://drive.google.com/file/d/x/view');
  });

  it('vídeo aprovado: pede confirmação e volta para a Edição', async () => {
    const api = apiWith(null);
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const det = await openCard('R03 reels');
    fireEvent.click(within(det).getByRole('button', { name: 'Voltar para Edição' }));
    expect(api.reopenEdit).not.toHaveBeenCalled();
    fireEvent.click(within(det).getByRole('button', { name: 'Sim, voltar para Edição' }));
    await waitFor(() => expect(api.reopenEdit).toHaveBeenCalledWith({ id: REELS, reviewer: 'Felipe' }));
    expect(await screen.findByText(/R03 voltou para a Edição/)).toHaveTextContent(/Social Media foi avisado/);
  });

  it('vídeo em revisão ou agendado e quem não revisa não veem Voltar para Edição', async () => {
    const emRevisao = apiWith(null, { get: vi.fn(async () => DETAILS[REELS]) });
    const { unmount } = render(<BotReviewQueue api={emRevisao} currentUser="Victor" />);
    let det = await openCard('R03 reels');
    expect(within(det).queryByRole('button', { name: 'Voltar para Edição' })).not.toBeInTheDocument();
    unmount();
    render(<BotReviewQueue api={apiWith(null)} currentUser="Junior" />);
    det = await openCard('R03 reels');
    expect(within(det).queryByRole('button', { name: 'Voltar para Edição' })).not.toBeInTheDocument();
  });
});

describe('Fase Material (Instagram Magnet)', () => {
  const aprovado = (material, extra = {}) => fakeApi({
    list: vi.fn(async () => ({ ...LIST, items: [card({ id: REELS, status: 'Aprovado', journey: 'video', material_ready: Boolean(material) })], facets: { ...LIST.facets, in_material: 3 } })),
    get: vi.fn(async () => ({ ...DETAILS[REELS], item: { ...DETAILS[REELS].item, status: 'Aprovado', journey: 'video', material, material_events: [], material_progress: [], ...extra } })),
    requestMaterial: vi.fn(async () => ({ ok: true, notified: true })),
    adjustMaterial: vi.fn(async () => ({ ok: true, notified: true })),
    editMaterial: vi.fn(async () => ({ ok: true, notified: true })),
    requestSchedule: vi.fn(async () => ({ ok: true, notified: true })),
    approveDm: vi.fn(async () => ({ ok: true, notified: true })),
    adjustDm: vi.fn(async () => ({ ok: true, notified: true })),
  });
  // Entregue há 1 min: o Social Media acabou de ser avisado.
  const MAT = { notion_url: 'https://playbook.notion.site/r03', keyword: 'CURSOR', version: 2, delivered_at: new Date(Date.now() - 60_000).toISOString(), delivered_by: 'Instagram Magnet' };
  const openFold = (block, name) => fireEvent.click(within(block).getByText(name, { selector: 'summary' }));

  it('a aba Material vem depois de Aprovado, com a contagem, e pede a fila material', async () => {
    const api = aprovado(null);
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const tab = await screen.findByRole('button', { name: /Material\s*3/ });
    const names = within(screen.getByRole('navigation', { name: 'Status' })).getAllByRole('button').map((b) => b.textContent.replace(/\d+/g, '').trim());
    expect(names.indexOf('Material')).toBe(names.indexOf('Aprovado') + 1);
    fireEvent.click(tab);
    await waitFor(() => expect(api.list).toHaveBeenLastCalledWith({ queue: 'material' }));
  });

  it('sem material: botão com o bot manda o Instagram Magnet fazer, e diz que ele devolve para o hub', async () => {
    const api = aprovado(null);
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Material do Reels' });
    expect(within(block).getAllByTitle('Instagram Magnet').length).toBeGreaterThan(0);
    expect(block).toHaveTextContent(/Ainda não foi pedido ao Instagram Magnet/);
    expect(within(det).getByRole('list', { name: 'Etapas do conteúdo' })).toHaveTextContent(/Material/);
    fireEvent.click(within(block).getByRole('button', { name: 'Mandar o Instagram Magnet fazer o material' }));
    await waitFor(() => expect(api.requestMaterial).toHaveBeenCalledWith({ id: REELS, reviewer: 'Felipe' }));
    expect(await within(block).findByText(/Mandado às \d\d:\d\d\. Ele monta no Notion e devolve o link para cá/)).toBeInTheDocument();
  });

  it('bot que não responde: o aviso diz para conferir a rotina', async () => {
    const api = aprovado(null);
    api.requestMaterial = vi.fn(async () => ({ ok: true, notified: false }));
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    fireEvent.click(within(block).getByRole('button', { name: 'Mandar o Instagram Magnet fazer o material' }));
    expect(await within(block).findByText(/não respondeu/)).toBeInTheDocument();
  });

  it('fase Material: só material, vídeo e legenda; a edição fica recolhida no fim', async () => {
    const api = aprovado(MAT);
    api.reopenEdit = vi.fn(async () => ({ ok: true }));
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const fold = det.querySelector('details.brq-edit-fold');
    expect(fold).not.toBeNull();
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')).toHaveTextContent('Edição deste vídeo');
    expect(within(fold).getByRole('button', { name: /Voltar para Edição/, hidden: true })).toBeInTheDocument();
    const outside = [...det.querySelectorAll('button')].filter((b) => !fold.contains(b)).map((b) => b.textContent);
    expect(outside.some((t) => /Voltar para Edição|Voltar para Gravação|Lado a lado|Ver o que mudou/.test(t))).toBe(false);
    expect([...det.querySelectorAll('section')].filter((sec) => !fold.contains(sec)).some((sec) => /Linha do tempo/.test(sec.textContent))).toBe(false);    expect(within(det).queryByRole('button', { name: 'Aprovar' })).not.toBeInTheDocument();
    expect(within(det).queryByRole('button', { name: 'Pedir ajuste' })).not.toBeInTheDocument();
  });

  it('aviso que não chegou: mostra o motivo na hora e no histórico', async () => {
    const api = aprovado(null, {
      material_events: [{ kind: 'pedido', actor: 'Victor', comment: null, notion_url: null, keyword: null, notified: false, notify_error: 'HTTP 409: Rotina ocupada', created_at: '2026-12-09T14:00:00Z' }],
    });
    api.requestMaterial = vi.fn(async () => ({ ok: true, notified: false, notify_error: 'O bot não respondeu em 20 s' }));
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    openFold(block, 'Histórico do material');
    expect(within(block).getByRole('list', { name: 'Histórico do material' })).toHaveTextContent('o bot não respondeu (HTTP 409: Rotina ocupada)');
    fireEvent.click(within(block).getByRole('button', { name: /Mandar de novo/ }));
    expect(await within(block).findByText(/Motivo: O bot não respondeu em 20 s/)).toBeInTheDocument();
  });

  it('com material: link do Notion e palavra-chave, sem botão de pedir', async () => {
    render(<BotReviewQueue api={aprovado(MAT)} currentUser="Victor" />);
    const det = await openCard('R03 reels');
    const block = within(det).getByRole('region', { name: 'Material do Reels' });
    expect(within(block).getByRole('link', { name: /Abrir o material no Notion/ })).toHaveAttribute('href', 'https://playbook.notion.site/r03');
    expect(notionTitle('https://playbooklab.notion.site/Claude-Wrapped-a-sua-retrospectiva-do-ano-no-Claude-431f8d62b79a81e2bc9ccc322f9c4ad0'))
      .toBe('Claude Wrapped a sua retrospectiva do ano no Claude');
    expect(block).toHaveTextContent(/CURSOR/);
    expect(within(block).getByRole('region', { name: 'Próximo passo' })).toHaveTextContent(/O Social Media está montando a DM no Gaio\./);
    expect(within(block).queryByRole('button', { name: 'Mandar o Instagram Magnet fazer o material' })).not.toBeInTheDocument();
    const check = within(block).getByRole('list', { name: 'Antes de postar' });
    expect(within(check).getAllByRole('listitem').map((li) => li.querySelector('strong').textContent)).toEqual(['Material no Notion', 'Dia e hora', 'DM no Gaio', 'Agendado no Zernio']);
    expect(within(check).getAllByRole('listitem').map((li) => li.dataset.state)).toEqual(['done', 'done', 'now', 'todo']);
  });

  const REGRA = {
    tool: 'Gaio', workflow_id: 'wf-1', keyword: 'CURSOR', dm_text: 'Oi, {{first_name}}! Aqui está o material.', button_label: 'Abrir material',
    button_url: 'https://playbook.notion.site/r03', comment_reply: 'Te mandei no direct!', scope: 'qualquer_post', status: 'rascunho',
    reported_by: 'Social Media', updated_at: '2026-12-09T16:00:00Z',
  };

  it('DM no Gaio: recém-entregue, o topo diz que o Social Media está montando e não tem botão para mandar de novo', async () => {
    render(<BotReviewQueue api={aprovado(MAT)} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    const next = within(block).getByRole('region', { name: 'Próximo passo' });
    expect(next).toHaveTextContent('Social Media');
    expect(within(block).queryByRole('button', { name: /Cobrar o Social Media/ })).not.toBeInTheDocument();
    expect(within(block).queryByRole('region', { name: 'Resposta automática no Gaio' })).not.toBeInTheDocument();
  });

  it('DM no Gaio: Social Media parado há 10 min, cobra pelo topo e o aviso aparece ali', async () => {
    const api = aprovado({ ...MAT, delivered_at: new Date(Date.now() - 11 * 60_000).toISOString() });
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    const next = within(block).getByRole('region', { name: 'Próximo passo' });
    expect(next).toHaveTextContent(/O Social Media ainda não respondeu\. Cobre de novo\./);
    fireEvent.click(within(next).getByRole('button', { name: 'Cobrar o Social Media' }));
    await waitFor(() => expect(api.requestSchedule).toHaveBeenCalledWith({ id: REELS, reviewer: 'Felipe' }));
    expect(await within(next).findByText(/Social Media avisado às \d\d:\d\d/)).toBeInTheDocument();
  });

  it('DM no Gaio: prévia com o comentário, a resposta e a DM com o nome; avisos; aprovar e pedir mudança', async () => {
    const api = aprovado(MAT, { automation: REGRA });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(within(block).getByRole('region', { name: 'Próximo passo' })).toHaveTextContent(/Sua vez: confira a DM do Gaio e aprove\./);
    const dm = within(block).getByRole('region', { name: 'Resposta automática no Gaio' });
    const phone = within(dm).getByLabelText('Prévia da DM no Instagram');
    expect(phone).toHaveTextContent('maria.silva CURSOR');
    expect(phone).toHaveTextContent('victor.baggio.ai Te mandei no direct!');
    expect(phone).toHaveTextContent('Oi, Maria! Aqui está o material.');
    expect(within(phone).getByRole('link', { name: /Abrir material/ })).toHaveAttribute('href', 'https://playbook.notion.site/r03');
    expect(within(dm).getByRole('list', { name: 'Pontos de atenção da DM' })).toHaveTextContent(/qualquer post/);
    fireEvent.click(within(dm).getByRole('button', { name: 'Aprovar a DM e ligar no Gaio' }));
    await waitFor(() => expect(api.approveDm).toHaveBeenCalledWith({ id: REELS, reviewer: 'Victor' }));
    fireEvent.click(within(dm).getByRole('button', { name: 'Pedir mudança ao Social Media' }));
    fireEvent.change(within(dm).getByRole('textbox', { name: 'O que mudar na DM?' }), { target: { value: 'Fala do prompt pronto' } });
    fireEvent.click(within(dm).getByRole('button', { name: 'Mandar o pedido ao Social Media' }));
    await waitFor(() => expect(api.adjustDm).toHaveBeenCalledWith({ id: REELS, reviewer: 'Victor', comment: 'Fala do prompt pronto' }));
  });

  it('DM no Gaio: o Victor edita o texto, vê a prévia mudar e salva já ligando', async () => {
    const api = aprovado(MAT, { automation: REGRA });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dm = within(await openCard('R03 reels')).getByRole('region', { name: 'Resposta automática no Gaio' });
    fireEvent.click(within(dm).getByRole('button', { name: 'Editar o texto' }));
    const texto = within(dm).getByRole('textbox', { name: 'Texto da DM' });
    expect(texto).toHaveValue('Oi, {{first_name}}! Aqui está o material.');
    fireEvent.change(texto, { target: { value: 'Oi, {{first_name}}! Tá aqui o que eu mostrei no vídeo.' } });
    fireEvent.change(within(dm).getByRole('textbox', { name: 'Resposta no comentário' }), { target: { value: 'Te mandei no Direct!' } });
    expect(within(dm).getByLabelText('Prévia da DM no Instagram')).toHaveTextContent('Oi, Maria! Tá aqui o que eu mostrei no vídeo.');
    fireEvent.click(within(dm).getByRole('button', { name: 'Salvar e ligar no Gaio' }));
    await waitFor(() => expect(api.approveDm).toHaveBeenCalledWith({
      id: REELS, reviewer: 'Victor', dm_text: 'Oi, {{first_name}}! Tá aqui o que eu mostrei no vídeo.', comment_reply: 'Te mandei no Direct!',
    }));
  });

  it('DM no Gaio com o hub: aprova, vê que o hub está ligando e desliga a automação', async () => {
    const api = aprovado(MAT, { automation: REGRA, dm_autopilot: { enabled: true } });
    api.approveDm = vi.fn(async () => ({ ok: true, notified: false, hub_liga_regra: true }));
    api.setDmAutopilot = vi.fn(async () => ({ ok: true, dm_autopilot: { enabled: false }, returned: ['R03'], notified: true }));
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    const dm = within(block).getByRole('region', { name: 'Resposta automática no Gaio' });
    expect(dm).toHaveTextContent(/o hub limita a regra a este post sozinho/);
    fireEvent.click(within(dm).getByRole('button', { name: 'Aprovar a DM e ligar no Gaio' }));
    expect(await within(block).findByText(/O hub está ligando no Gaio\./)).toBeInTheDocument();
    fireEvent.click(within(dm).getByRole('button', { name: 'Desligar em todos os vídeos' }));
    await waitFor(() => expect(api.setDmAutopilot).toHaveBeenCalledWith({ enabled: false, reviewer: 'Victor' }));
    expect(await within(block).findByText(/Devolvido a ele: R03\./)).toBeInTheDocument();
  });

  it('DM no Gaio: sem a chave do Gaio o controle do hub não aparece', async () => {
    render(<BotReviewQueue api={aprovado(MAT, { automation: REGRA, dm_autopilot: null })} currentUser="Victor" />);
    const dm = within(await openCard('R03 reels')).getByRole('region', { name: 'Resposta automática no Gaio' });
    expect(dm).not.toHaveTextContent(/hub/);
  });

  it('DM no Gaio: texto editado sem o nome da pessoa avisa antes de salvar', async () => {
    render(<BotReviewQueue api={aprovado(MAT, { automation: REGRA })} currentUser="Victor" />);
    const dm = within(await openCard('R03 reels')).getByRole('region', { name: 'Resposta automática no Gaio' });
    fireEvent.click(within(dm).getByRole('button', { name: 'Editar o texto' }));
    fireEvent.change(within(dm).getByRole('textbox', { name: 'Texto da DM' }), { target: { value: 'Aqui está.' } });
    expect(within(dm).getByRole('list', { name: 'Pontos de atenção da DM' })).toHaveTextContent(/não chama a pessoa pelo nome/);
    fireEvent.change(within(dm).getByRole('textbox', { name: 'Texto da DM' }), { target: { value: '  ' } });
    expect(within(dm).getByRole('button', { name: 'Salvar e ligar no Gaio' })).toBeDisabled();
  });

  it('DM no Gaio: avisa quando o link ou a palavra não batem com o material e quando falta o nome', async () => {
    const api = aprovado(MAT, { automation: { ...REGRA, scope: 'post', status: 'ligado', keyword: 'OUTRA', button_url: 'https://x.com/y', dm_text: 'Aqui está.' } });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const dm = within(await openCard('R03 reels')).getByRole('region', { name: 'Resposta automática no Gaio' });
    const avisos = within(dm).getByRole('list', { name: 'Pontos de atenção da DM' });
    expect(avisos).toHaveTextContent(/link do botão não é o mesmo/);
    expect(avisos).toHaveTextContent(/OUTRA/);
    expect(avisos).toHaveTextContent(/não chama a pessoa pelo nome/);
    expect(avisos).not.toHaveTextContent(/qualquer post/);
    expect(within(dm).queryByRole('button', { name: 'Aprovar a DM e ligar no Gaio' })).not.toBeInTheDocument();
    expect(dm).toHaveTextContent('Ligada');
  });

  it('montando: as etapas mostram Preparando agora e a frase do bot', async () => {
    const api = aprovado(null, {
      material_events: [{ kind: 'pedido', actor: 'Victor', comment: null, notion_url: null, keyword: null, notified: true, created_at: '2026-12-09T14:00:00Z' }],
      material_progress: [{ status: 'em_producao', message: null, created_at: '2026-12-09T14:01:00Z' }],
    });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(block).toHaveTextContent(/O Instagram Magnet está montando o material\./);
    const now = within(block).getByRole('list', { name: 'Antes de postar' }).querySelector('[aria-current="step"]');
    expect(now).toHaveTextContent(/Material no Notion.*O Instagram Magnet está montando/);
  });

  it('pedir correção: fica em "Mudar o material"; escreve, manda ao bot e recarrega', async () => {
    const api = aprovado(MAT);
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(block.querySelector('details.brq-mat-change').open).toBe(false);
    openFold(block, 'Mudar o material');
    const box = within(block).getByRole('textbox', { name: 'O que corrigir no material?' });
    expect(within(block).getByRole('button', { name: 'Pedir correção ao bot' })).toBeDisabled();
    fireEvent.change(box, { target: { value: 'Troca o prompt por um mais curto' } });
    const gets = api.get.mock.calls.length;
    fireEvent.click(within(block).getByRole('button', { name: 'Pedir correção ao bot' }));
    await waitFor(() => expect(api.adjustMaterial).toHaveBeenCalledWith({ id: REELS, reviewer: 'Victor', comment: 'Troca o prompt por um mais curto' }));
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(gets));
  });

  it('editar: troca o link do Notion e a palavra-chave direto no hub', async () => {
    const api = aprovado(MAT);
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    openFold(block, 'Mudar o material');
    fireEvent.click(within(block).getByRole('button', { name: 'Editar link ou palavra-chave' }));
    const link = within(block).getByRole('textbox', { name: 'Link do Notion' });
    expect(link).toHaveValue('https://playbook.notion.site/r03');
    fireEvent.change(within(block).getByRole('textbox', { name: 'Palavra-chave' }), { target: { value: 'retro' } });
    fireEvent.click(within(block).getByRole('button', { name: 'Salvar material' }));
    await waitFor(() => expect(api.editMaterial).toHaveBeenCalledWith({ id: REELS, reviewer: 'Victor', notion_url: 'https://playbook.notion.site/r03', keyword: 'retro' }));
  });

  it('histórico: cada passo do material, do mais novo ao mais antigo', async () => {
    const api = aprovado(MAT, { material_events: [
      { kind: 'pedido', actor: 'Victor', comment: null, notion_url: null, keyword: null, notified: true, created_at: '2026-12-09T14:00:00Z' },
      { kind: 'entregue', actor: 'Instagram Magnet', comment: null, notion_url: MAT.notion_url, keyword: 'CURSOR', notified: null, created_at: '2026-12-09T15:00:00Z' },
      { kind: 'ajuste', actor: 'Felipe', comment: 'Troca o prompt', notion_url: null, keyword: null, notified: true, created_at: '2026-12-09T16:00:00Z' },
    ] });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(block.querySelector('details.brq-mat-history').open).toBe(false);
    openFold(block, 'Histórico do material');
    const hist = within(block).getByRole('list', { name: 'Histórico do material' });
    expect(within(hist).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      expect.stringMatching(/Felipe pediu correção.*Troca o prompt/),
      expect.stringMatching(/Instagram Magnet entregou.*CURSOR/),
      expect.stringMatching(/Victor pediu o material/),
    ]);
  });

  it('histórico: cliques repetidos viram uma linha só', async () => {
    const agendar = (actor, at) => ({ kind: 'agendar', actor, comment: null, notion_url: null, keyword: null, notified: true, created_at: at });
    const api = aprovado(MAT, { material_events: [
      agendar('Victor', '2026-12-09T15:39:33Z'), agendar('Felipe', '2026-12-09T15:39:53Z'),
      agendar('Victor', '2026-12-09T16:09:50Z'), agendar('Victor', '2026-12-09T16:10:02Z'),
    ] });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    openFold(block, 'Histórico do material');
    const rows = within(within(block).getByRole('list', { name: 'Histórico do material' })).getAllByRole('listitem').map((li) => li.textContent);
    expect(rows).toEqual([
      expect.stringMatching(/Victor mandou o Social Media agendar · 2 vezes/),
      expect.stringMatching(/Felipe mandou o Social Media agendar$/),
      expect.stringMatching(/Victor mandou o Social Media agendar$/),
    ]);
  });

  it('DM ligada e sem dia: escolher o dia e a hora e clicar em Agendar avisa o Social Media', async () => {
    const api = aprovado(MAT, { automation: { ...REGRA, status: 'ligado' }, publish_date: null, publish_time: null,
      schedule_progress: [{ status: 'bloqueado', message: 'Falta o dia: escolha o dia de publicação no cartão do Material.', created_at: new Date().toISOString() }] });
    api.setPublishSlot = vi.fn(async () => ({ ok: true, notified: true, publish_date: '2099-01-15', publish_time: '11:00' }));
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(within(block).getByText('Sua vez: escolha o dia e a hora do Reels.')).toBeInTheDocument();
    expect(within(block).queryByRole('button', { name: /Resolvido, mandar de novo/ })).not.toBeInTheDocument();
    const slot = within(block).getByRole('group', { name: 'Dia e hora do Reels' });
    expect(within(slot).getByLabelText('Hora')).toHaveValue('11:00');
    const agendar = within(slot).getByRole('button', { name: 'Agendar' });
    expect(agendar).toBeDisabled();
    expect(within(slot).getByLabelText('Hora').tagName).toBe('SELECT');
    fireEvent.change(within(slot).getByLabelText('Dia'), { target: { value: '2099-01-15' } });
    fireEvent.change(within(slot).getByLabelText('Hora'), { target: { value: '18:30' } });
    fireEvent.click(agendar);
    await waitFor(() => expect(api.setPublishSlot).toHaveBeenCalledWith({ id: REELS, reviewer: 'Felipe', publish_date: '2099-01-15', publish_time: '18:30' }));
    expect(await within(block).findByText(/Dia salvo\. Social Media avisado/)).toBeInTheDocument();
  });

  it('agendado com a regra desligada no Gaio: avisa no topo; com a regra certa, diz quando conferiu', async () => {
    const agendado = { status: 'Agendado', scheduled_at: '2099-01-15T14:00:00Z', automation: { ...REGRA, status: 'ligado' } };
    const ruim = aprovado(MAT, { ...agendado, rule_check: { problem: 'A regra está desligada no Gaio.', checked_at: '2026-12-18T13:00:00Z' } });
    const { unmount } = render(<BotReviewQueue api={ruim} currentUser="Felipe" />);
    let block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(within(block).getByRole('region', { name: 'Próximo passo' })).toHaveTextContent(/Quem comentar CURSOR pode ficar sem o Direct\. A regra está desligada no Gaio\./);
    expect(within(block).getByRole('region', { name: 'Resposta automática no Gaio' })).toHaveTextContent('Com problema');
    expect(block).toHaveTextContent('Com problema, veja acima');
    unmount();
    render(<BotReviewQueue api={aprovado(MAT, { ...agendado, rule_check: { problem: null, checked_at: '2026-12-18T13:00:00Z' } })} currentUser="Felipe" />);
    block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(block).toHaveTextContent(/conferida no Gaio/);
    expect(block).not.toHaveTextContent(/pode ficar sem o Direct/);
  });

  it('Reels já agendado pelo bot: mostra o dia do agendamento e deixa trocar pelo hub', async () => {
    const api = aprovado(MAT, { status: 'Agendado', scheduled_at: '2099-01-15T14:00:00Z', publish_date: null, publish_time: null, automation: { ...REGRA, status: 'ligado' } });
    api.setPublishSlot = vi.fn(async () => ({ ok: true, notified: true }));
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    const slot = within(block).getByRole('group', { name: 'Dia e hora do Reels' });
    expect(slot).toHaveTextContent(/Agendado para qui, 15\/01 às 11:00/);
    fireEvent.click(within(slot).getByRole('button', { name: 'Trocar' }));
    expect(within(slot).getByLabelText('Dia')).toHaveValue('2099-01-15');
    fireEvent.change(within(slot).getByLabelText('Dia'), { target: { value: '2099-01-20' } });
    fireEvent.click(within(slot).getByRole('button', { name: 'Agendar' }));
    await waitFor(() => expect(api.setPublishSlot).toHaveBeenCalledWith({ id: REELS, reviewer: 'Felipe', publish_date: '2099-01-20', publish_time: '11:00' }));
    expect(await within(block).findByText(/tira o agendamento antigo do Zernio/)).toBeInTheDocument();
  });

  it('cancelar o agendamento: pede confirmação e manda o Social Media apagar no Zernio', async () => {
    const api = aprovado(MAT, { status: 'Agendado', scheduled_at: '2099-01-15T14:00:00Z', publish_date: '2099-01-15', publish_time: '11:00', automation: { ...REGRA, status: 'ligado' } });
    api.setPublishSlot = vi.fn();
    api.cancelPublishSlot = vi.fn(async () => ({ ok: true, notified: true, publish_date: null }));
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    const slot = within(block).getByRole('group', { name: 'Dia e hora do Reels' });
    fireEvent.click(within(slot).getByRole('button', { name: 'Cancelar agendamento' }));
    expect(api.cancelPublishSlot).not.toHaveBeenCalled();
    fireEvent.click(within(slot).getByRole('button', { name: 'Sim, cancelar' }));
    await waitFor(() => expect(api.cancelPublishSlot).toHaveBeenCalledWith({ id: REELS, reviewer: 'Felipe' }));
    expect(await within(block).findByText(/Agendamento cancelado\. O Social Media apaga o post do Zernio/)).toBeInTheDocument();
  });

  it('Social Media travou: o motivo aparece no topo e na linha "Agendado no Zernio"', async () => {
    const api = aprovado(MAT, { automation: { ...REGRA, status: 'ligado' }, publish_date: '2099-01-15', publish_time: '11:00',
      schedule_progress: [{ status: 'bloqueado', message: 'O Zernio recusou o vídeo.', created_at: new Date().toISOString() }] });
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    expect(within(block).getByRole('region', { name: 'Próximo passo' })).toHaveTextContent(/Social Media travou: O Zernio recusou o vídeo\./);
    const row = within(within(block).getByRole('list', { name: 'Antes de postar' })).getAllByRole('listitem')[3];
    expect(row.dataset.state).toBe('blocked');
    expect(row).toHaveTextContent(/O Zernio recusou o vídeo\./);
  });

  it('dia já escolhido: mostra o dia e a hora, com Trocar; no histórico aparece quem marcou', async () => {
    const api = aprovado(MAT, { automation: { ...REGRA, status: 'ligado' }, publish_date: '2099-01-15', publish_time: '09:30',
      material_events: [{ kind: 'agendar', actor: 'Felipe', comment: '2099-01-15 09:30', notion_url: null, keyword: null, notified: true, created_at: new Date().toISOString() }] });
    api.setPublishSlot = vi.fn(async () => ({ ok: true, notified: true }));
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    const slot = within(block).getByRole('group', { name: 'Dia e hora do Reels' });
    expect(slot).toHaveTextContent(/qui, 15\/01 às 09:30/);
    expect(within(slot).queryByLabelText('Dia')).not.toBeInTheDocument();
    fireEvent.click(within(slot).getByRole('button', { name: 'Trocar' }));
    expect(within(slot).getByLabelText('Dia')).toHaveValue('2099-01-15');
    openFold(block, 'Histórico do material');
    expect(within(block).getByRole('list', { name: 'Histórico do material' })).toHaveTextContent(/Felipe marcou o Reels para 15 de jan de 2099 às 09:30/);
  });

  it('histórico: cancelamento pelo hub aparece como "cancelou o agendamento"', async () => {
    const api = aprovado(MAT, { publish_date: null, material_events: [{ kind: 'agendar', actor: 'Felipe', comment: 'cancelado', notion_url: null, keyword: null, notified: true, created_at: new Date().toISOString() }] });
    render(<BotReviewQueue api={api} currentUser="Felipe" />);
    const block = within(await openCard('R03 reels')).getByRole('region', { name: 'Material do Reels' });
    openFold(block, 'Histórico do material');
    expect(within(block).getByRole('list', { name: 'Histórico do material' })).toHaveTextContent(/Felipe cancelou o agendamento/);
  });
});

describe('Material: enquanto prepara, a tela confere sozinha', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('recarrega a cada 15 s só enquanto o bot está preparando', async () => {
    const api = fakeApi({
      list: vi.fn(async () => ({ ...LIST, items: [card({ id: REELS, status: 'Aprovado', journey: 'video' })] })),
      get: vi.fn(async () => ({ ...DETAILS[REELS], item: { ...DETAILS[REELS].item, status: 'Aprovado', journey: 'video', material: null,
        material_events: [{ kind: 'pedido', actor: 'Victor', comment: null, notion_url: null, keyword: null, notified: true, created_at: new Date().toISOString() }], material_progress: [] } })),
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<BotReviewQueue api={api} currentUser="Victor" />);
    await openCard('R03 reels');
    const before = api.get.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
    expect(api.get.mock.calls.length).toBe(before + 1);
  });
});

describe('criador de referência', () => {
  const NICK = { handle: 'nick_saraev', nome: 'Nick Saraev', foto_url: 'https://cdn/nick.jpg' };
  const R22 = '12121212-1212-4121-8121-121212121212';
  const roteiro = card({ id: R22, code: 'R22', content_kind: 'roteiro', origin_bot: 'Showrunner', title: 'R22 roteiro', version: 1, media_kind: 'none', media_count: 0, excerpt: 'Agora o Claude e o ChatGPT conseguem trabalhar juntos no mesmo projeto. Resto.', creator: NICK });
  const list = { ...LIST, items: [roteiro, { ...LIST.items[0], creator: { handle: 'outro.perfil', nome: null, foto_url: null } }] };
  const insp = { url: 'https://www.instagram.com/reel/Dgnj4B8SVER/', platform: 'Instagram', posted_at: '2026-08-03', views: 663000, creator: 'nick_saraev', creator_nome: 'Nick Saraev', creator_foto: 'https://cdn/nick.jpg' };
  const api = () => fakeApi({
    list: vi.fn(async () => list),
    get: vi.fn(async (id) => (id === R22 ? detail({ ...roteiro, inspiration: [insp] }) : DETAILS[id])),
  });

  it('grade e lista: foto pequena e nome do criador de onde veio a ideia', async () => {
    render(<BotReviewQueue api={api()} currentUser="Victor" />);
    const rail = await screen.findByRole('button', { name: /R22 roteiro/ });
    expect(within(rail).getByRole('img', { name: 'Referência: Nick Saraev' })).toHaveAttribute('src', 'https://cdn/nick.jpg');
    fireEvent.click(screen.getByRole('button', { name: 'Grade' }));
    const grid = await screen.findByRole('list', { name: 'Conteúdos em grade' });
    const r22 = within(grid).getByRole('button', { name: /R22 roteiro/ });
    expect(within(r22).getByRole('img', { name: 'Referência: Nick Saraev' })).toBeInTheDocument();
    expect(r22).toHaveTextContent('Nick Saraev');
    // Sem foto cadastrada: a inicial e o @.
    expect(within(within(grid).getByRole('button', { name: /R03 reels/ })).getByText('@outro.perfil')).toBeInTheDocument();
  });

  it('cartão da referência do Instagram mostra o criador com a foto, não um quadrado vazio', async () => {
    render(<BotReviewQueue api={api()} currentUser="Victor" />);
    const article = await openCard('R22 roteiro');
    const ref = within(article).getByRole('region', { name: 'Vídeo de referência' });
    expect(within(ref).getByRole('img', { name: 'Nick Saraev' })).toHaveAttribute('src', 'https://cdn/nick.jpg');
    expect(ref).toHaveTextContent(/Nick Saraev.*Instagram.*663 mil views/);
  });
});

it('o detalhe do vídeo diz o que tira ele da fase atual', async () => {
  const api = fakeApi({ get: vi.fn(async (id) => ({ ...DETAILS[id], item: { ...DETAILS[id].item, journey: id === REELS ? 'video' : DETAILS[id].item.journey } })) });
  render(<BotReviewQueue api={api} currentUser="Victor" />);
  const article = await openCard('R03 reels');
  expect(within(article).getByText(/Aprovar leva para o Material\. Pedir ajuste manda de volta ao Reels Editor/)).toBeInTheDocument();
});

describe('página Transacional (post do LinkedIn)', () => {
  const POST = '55555555-5555-4555-8555-555555555555';
  const COPY = 'Essas são as 10 ferramentas que mais usamos aqui na Playbook Lab.\nCom elas mantemos a agência enxuta.\n\n↳ Claude\nÉ o cérebro da operação.';
  const post = card({
    id: POST, code: 'T01', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'As 10 ferramentas da Playbook',
    platform: 'LinkedIn', version: 1, media_kind: 'image', media_count: 1, cover_url: 'https://signed/t01.gif', review_count: 0,
  });
  const api = (over = {}) => fakeApi({
    list: vi.fn(async () => ({ ok: true, items: [post], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['Post LinkedIn'], platforms: ['LinkedIn'], content_kinds: ['post_linkedin'] } })),
    get: vi.fn(async () => detail({ ...post, caption: COPY, attachments: [{ kind: 'image', provider: 'storage', path: 'items/t01/v1/gif.gif', order: 0, signed_url: 'https://signed/t01.gif' }] })),
    ...over,
  });

  it('página Fundo de funil: pede só o tipo dela, mesma tela do post, sem a aba Referências', async () => {
    const fundo = { ...post, code: 'F01', content_kind: 'post_linkedin_fundo', origin_bot: 'LinkedIn Fundo de Funil', title: 'Seu time perde 2 horas no CRM' };
    const a = api({
      list: vi.fn(async () => ({ ok: true, items: [fundo], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['LinkedIn Fundo de Funil'], platforms: ['LinkedIn'], content_kinds: ['post_linkedin_fundo'] } })),
      get: vi.fn(async () => detail({ ...fundo, caption: COPY, attachments: [{ kind: 'image', provider: 'storage', path: 'items/f01/v1/post.png', order: 0, signed_url: 'https://signed/f01.png' }] })),
    });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin-fundo" />);
    expect(await screen.findByRole('heading', { name: 'Fundo de funil' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', content_kind: 'post_linkedin_fundo' }));
    const tabs = within(screen.getByRole('navigation', { name: 'Status' }));
    expect(tabs.queryByRole('button', { name: /Gravação|Edição|Material/ })).not.toBeInTheDocument();
    // O hub agenda o fundo de funil: o agendado e o publicado têm aba própria.
    expect(tabs.getByRole('button', { name: /Agendado/ })).toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Publicado/ })).toBeInTheDocument();
    expect(tabs.queryByRole('button', { name: 'Referências' })).not.toBeInTheDocument();
    const article = await openCard('Seu time perde 2 horas no CRM');
    expect(within(article).getByRole('region', { name: 'Como fica no LinkedIn' })).toBeInTheDocument();
    expect(within(article).getByRole('button', { name: /Copiar a copy/ })).toBeInTheDocument();
  });

  it('página Repositórios da Semana: pede só o vídeo do bot dela, sem as abas do Reels e sem filtros', async () => {
    const rs = card({ id: VIDEO, code: 'RS-2026-12-09', content_kind: 'video_longo', origin_bot: 'Repositórios da Semana', title: 'Repositórios da Semana #02', media_kind: 'link', platform: 'YouTube' });
    const a = api({
      list: vi.fn(async () => ({ ok: true, items: [rs], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['Repositórios da Semana'], platforms: ['YouTube'], content_kinds: ['video_longo'] } })),
      get: vi.fn(async () => detail(rs)),
    });
    render(<BotReviewQueue api={a} currentUser="Victor" page="repositorios" />);
    expect(await screen.findByRole('heading', { name: 'Repositórios da Semana' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', origin_bot: 'Repositórios da Semana' }));
    expect(screen.getByTestId('queue-count').parentElement).toHaveTextContent('1 vídeo aguarda o Victor. O bot publica na comunidade toda sexta.');
    expect(screen.getByText('Comunidade')).toBeInTheDocument();
    const tabs = within(screen.getByRole('navigation', { name: 'Status' }));
    expect(tabs.queryByRole('button', { name: /Gravação|Edição|Material|Referências/ })).not.toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Aprovado/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Tipo')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mandar referência/ })).not.toBeInTheDocument();
    expect(await screen.findByText('Repositórios da Semana #02')).toBeInTheDocument();

    // Grade: o vídeo é horizontal, então o cartão e a capa também.
    fireEvent.click(screen.getByRole('button', { name: 'Grade' }));
    const grid = await screen.findByRole('list', { name: 'Conteúdos em grade' });
    expect(grid).toHaveClass('is-wide');
    expect(within(grid).getByRole('button', { name: /Repositórios da Semana #02/ }).querySelector('.brq-grid-cover')).toHaveClass('is-wide');
  });

  it('página Segundo Cérebro: pede só o bot dela, mostra a etapa no cartão e filtra por etapa', async () => {
    const sc = card({ id: VIDEO, code: 'SC02', content_kind: 'carrossel', origin_bot: 'Segundo Cérebro', title: 'Pare de reexplicar seu contexto', funnel_stage: 'meio' });
    const a = api({
      list: vi.fn(async () => ({ ok: true, items: [sc], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['Segundo Cérebro'], platforms: ['Instagram'], content_kinds: ['carrossel'] } })),
      get: vi.fn(async () => detail(sc)),
    });
    render(<BotReviewQueue api={a} currentUser="Victor" page="segundo-cerebro" />);
    expect(await screen.findByRole('heading', { name: 'Segundo Cérebro' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', origin_bot: 'Segundo Cérebro' }));
    expect(screen.getByTestId('queue-count').parentElement).toHaveTextContent('1 conteúdo aguarda o Victor.');
    expect(await screen.findByText('Meio de funil')).toBeInTheDocument();
    expect(screen.queryByLabelText('Tipo')).not.toBeInTheDocument();
    const etapas = within(screen.getByRole('group', { name: 'Etapa do funil' }));
    fireEvent.click(etapas.getByRole('button', { name: 'Fundo' }));
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith({ status: 'Aguardando Victor', origin_bot: 'Segundo Cérebro', funnel_stage: 'fundo' }));
    expect(etapas.getByRole('button', { name: 'Fundo' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Já publiquei: postou direto no LinkedIn, cola o link e o post vai para Publicado', async () => {
    const markPublished = vi.fn(async () => ({ ok: true, status: 'Published', published_url: 'https://www.linkedin.com/feed/update/x' }));
    const a = api({ markPublished });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const box = within(article).getByRole('region', { name: 'Já publicou por fora?' });
    fireEvent.click(within(box).getByRole('button', { name: 'Já publiquei' }));
    const confirmar = within(box).getByRole('button', { name: 'Marcar como publicado' });
    expect(confirmar).toBeDisabled();
    fireEvent.change(within(box).getByLabelText('Link do post publicado'), { target: { value: ' https://www.linkedin.com/feed/update/x ' } });
    fireEvent.click(confirmar);
    await waitFor(() => expect(markPublished).toHaveBeenCalledWith({ id: POST, reviewer: 'Victor', published_url: 'https://www.linkedin.com/feed/update/x' }));
    expect(await within(box).findByRole('status')).toHaveTextContent('Marcado como publicado');
  });

  it('Desfazer: post marcado à mão por engano volta para a etapa de antes, depois de confirmar', async () => {
    const publicado = { ...post, status: 'Published' };
    const unmarkPublished = vi.fn(async () => ({ ok: true, status: 'Aguardando Victor' }));
    const a = api({ unmarkPublished, markPublished: vi.fn(),
      list: vi.fn(async () => ({ ok: true, items: [publicado], facets: { counts: { Published: 1 }, total: 1, origin_bots: [], platforms: [], content_kinds: [] } })),
      get: vi.fn(async () => detail({ ...publicado, caption: COPY, published_url: 'https://lnkd.in/x', published_by_hand: true })) });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const box = within(article).getByRole('region', { name: 'Marcado como publicado no hub' });
    fireEvent.click(within(box).getByRole('button', { name: 'Desfazer' }));
    expect(unmarkPublished).not.toHaveBeenCalled();
    fireEvent.click(within(box).getByRole('button', { name: 'Sim, desfazer' }));
    await waitFor(() => expect(unmarkPublished).toHaveBeenCalledWith({ id: POST, reviewer: 'Victor' }));
  });

  it('Desfazer não aparece em post publicado pelo agendador ou pelo bot', async () => {
    const publicado = { ...post, status: 'Published' };
    const a = api({ unmarkPublished: vi.fn(), markPublished: vi.fn(),
      list: vi.fn(async () => ({ ok: true, items: [publicado], facets: { counts: { Published: 1 }, total: 1, origin_bots: [], platforms: [], content_kinds: [] } })),
      get: vi.fn(async () => detail({ ...publicado, caption: COPY, published_url: 'https://lnkd.in/x', published_by_hand: false })) });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    expect(within(article).queryByRole('button', { name: 'Desfazer' })).not.toBeInTheDocument();
  });

  it('Já publiquei: link sem https não vai; post publicado não mostra o botão', async () => {
    const markPublished = vi.fn();
    render(<BotReviewQueue api={api({ markPublished })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const box = within(article).getByRole('region', { name: 'Já publicou por fora?' });
    fireEvent.click(within(box).getByRole('button', { name: 'Já publiquei' }));
    fireEvent.change(within(box).getByLabelText('Link do post publicado'), { target: { value: 'linkedin.com/x' } });
    expect(within(box).getByRole('button', { name: 'Marcar como publicado' })).toBeDisabled();
    expect(markPublished).not.toHaveBeenCalled();
    cleanup();
    const publicado = { ...post, status: 'Published' };
    const b = api({ markPublished, list: vi.fn(async () => ({ ok: true, items: [publicado], facets: { counts: { Published: 1 }, total: 1, origin_bots: [], platforms: [], content_kinds: [] } })), get: vi.fn(async () => detail({ ...publicado, caption: COPY })) });
    render(<BotReviewQueue api={b} currentUser="Victor" page="linkedin" />);
    const art = await openCard('As 10 ferramentas da Playbook');
    expect(within(art).queryByRole('region', { name: 'Já publicou por fora?' })).not.toBeInTheDocument();
  });

  it('pede só os posts do LinkedIn, sem as abas do Reels e sem os filtros de tipo', async () => {
    const a = api();
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin" />);
    expect(await screen.findByRole('heading', { name: 'Transacional' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', content_kind: 'post_linkedin' }));
    const tabs = within(screen.getByRole('navigation', { name: 'Status' }));
    expect(tabs.queryByRole('button', { name: /Gravação|Edição|Material/ })).not.toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Aprovado/ })).toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Agendado/ })).toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Publicado/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Tipo')).not.toBeInTheDocument();
    // Ajuste feito: aba própria logo depois de Com o bot, com a contagem do servidor.
    const names = tabs.getAllByRole('button').map((b) => b.textContent);
    expect(names.findIndex((n) => /Ajuste feito/.test(n))).toBe(names.findIndex((n) => /Com o bot/.test(n)) + 1);
    fireEvent.click(tabs.getByRole('button', { name: /Ajuste feito/ }));
    await waitFor(() => expect(a.list).toHaveBeenLastCalledWith({ queue: 'ajuste_feito', content_kind: 'post_linkedin' }));
    expect(screen.queryByRole('button', { name: /Mandar referência/ })).not.toBeInTheDocument();
  });

  it('Nova ideia: o botão do topo abre a aba, e a ideia vai para o Post LinkedIn', async () => {
    const a = api({
      listNewIdeasAndDrafts: vi.fn(async () => ({ items: [], drafts: [] })),
      sendNewIdea: vi.fn(async () => ({ notified: true, request: { id: 'n1', code: 'NI-00000001' } })),
    });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin" />);
    const tabs = within(await screen.findByRole('navigation', { name: 'Status' }));
    expect(tabs.getByRole('button', { name: /Com o bot/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Nova ideia' }));
    expect(screen.getByRole('button', { name: 'Nova ideia' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText('Qual é a ideia?'), { target: { value: 'Post sobre o Second Brain' } });
    fireEvent.click(screen.getByRole('button', { name: /Mandar para o Post LinkedIn/ }));
    await waitFor(() => expect(a.sendNewIdea).toHaveBeenCalledWith({ targetKind: 'post_linkedin', idea: 'Post sobre o Second Brain', reviewer: 'Victor' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Ideia mandada ao Post LinkedIn');
  });

  it('Salvas: o que o Victor salvou fica à vista numa aba com contador, e Continuar abre na caixa', async () => {
    const draft = { id: 'd1', code: 'NI-0000000D', target_kind: 'post_linkedin_fundo', idea: 'O custo de não ter CRM', requested_by: 'Victor', created_at: '2026-12-14T19:05:00Z', delivered: null };
    const a = api({ listNewIdeasAndDrafts: vi.fn(async () => ({ items: [], drafts: [draft] })) });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin-fundo" />);
    const tabs = within(await screen.findByRole('navigation', { name: 'Status' }));
    const salvas = await tabs.findByRole('button', { name: /Salvas\s*1/ });
    fireEvent.click(salvas);
    expect(salvas).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('O custo de não ter CRM')).toBeInTheDocument();
    expect(screen.queryByLabelText('Qual é a ideia?')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continuar' }));
    expect(screen.getByLabelText('Qual é a ideia?')).toHaveValue('O custo de não ter CRM');
    expect(screen.getByRole('button', { name: 'Nova ideia' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('Nova ideia não aparece para quem só vê', async () => {
    render(<BotReviewQueue api={api()} currentUser="Junior" page="linkedin" />);
    await screen.findByRole('heading', { name: 'Transacional' });
    expect(screen.queryByRole('button', { name: 'Nova ideia' })).not.toBeInTheDocument();
  });

  it('o detalhe mostra o post como fica no feed, cortado no …mais, com copiar e baixar ao lado', async () => {
    const writeText = vi.fn(async () => {});
    Object.assign(navigator, { clipboard: { writeText } });
    render(<BotReviewQueue api={api()} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const feed = within(article).getByRole('region', { name: 'Como fica no LinkedIn' });
    expect(within(feed).getByText('Victor Baggio')).toBeInTheDocument();
    expect(within(feed).getByText(/Essas são as 10 ferramentas/)).toBeInTheDocument();
    expect(within(feed).queryByText(/É o cérebro/)).not.toBeInTheDocument();
    fireEvent.click(within(feed).getByRole('button', { name: '…mais' }));
    expect(within(feed).getByText(/É o cérebro/)).toBeInTheDocument();
    expect(within(feed).getByRole('img', { name: 'GIF do post' })).toHaveAttribute('src', 'https://signed/t01.gif');
    expect(within(article).queryByText('Roteiro')).not.toBeInTheDocument();
    expect(within(article).queryByText(/sem data sugerida/)).not.toBeInTheDocument();
    fireEvent.click(within(article).getByRole('button', { name: 'Copiar a copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(COPY));
    expect(await within(article).findByRole('button', { name: 'Copiado' })).toBeInTheDocument();
    expect(within(article).getByRole('link', { name: /Baixar o GIF/ })).toHaveAttribute('href', 'https://signed/t01.gif');
  });

  it('com versão anterior, "Lado a lado" abre a V1 e a V2 inteiras, cada uma com a legenda e o GIF', async () => {
    const get = vi.fn(async () => detail(
      { ...post, version: 2, caption: COPY, attachments: [{ kind: 'image', provider: 'storage', path: 'items/t01/v2/gif.gif', order: 0, signed_url: 'https://signed/t01-v2.gif' }] },
      { versions: [{ version: 1, created_by: 'Post LinkedIn', created_at: '2026-12-10T10:00:00Z', snapshot: { caption: 'Legenda da primeira versão.', attachments: [{ kind: 'image', provider: 'storage', path: 'items/t01/v1/gif.gif', order: 0, signed_url: 'https://signed/t01-v1.gif' }] } }] },
    ));
    render(<BotReviewQueue api={api({ get })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    fireEvent.click(within(article).getByRole('button', { name: /Lado a lado/ }));
    const dialog = screen.getByRole('dialog', { name: 'Comparar versões' });
    const v1 = within(dialog).getByRole('region', { name: 'Versão 1' });
    const v2 = within(dialog).getByRole('region', { name: 'Versão 2' });
    expect(within(v1).getByText('Legenda da primeira versão.')).toBeInTheDocument();
    expect(within(v1).getByRole('img', { name: 'GIF do post' })).toHaveAttribute('src', 'https://signed/t01-v1.gif');
    expect(within(v2).getByText(/É o cérebro da operação/)).toBeInTheDocument();
    expect(within(v2).getByRole('img', { name: 'GIF do post' })).toHaveAttribute('src', 'https://signed/t01-v2.gif');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog', { name: 'Comparar versões' })).not.toBeInTheDocument();
  });

  it('a legenda tem "Lado a lado": V1 inteira numa coluna e V2 na outra, com o que saiu e o que entrou marcado', async () => {
    const get = vi.fn(async () => detail(
      { ...post, version: 2, caption: 'A reunião acabou.\nO Claude extrai o contexto.' },
      { versions: [{ version: 1, created_by: 'Post LinkedIn', created_at: '2026-12-10T10:00:00Z', snapshot: { caption: 'A reunião acabou.\nA IA extrai o contexto.' } }] },
    ));
    render(<BotReviewQueue api={api({ get })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const diff = within(article).getByRole('region', { name: 'O que mudou' });
    fireEvent.click(within(diff).getByRole('button', { name: 'Ver Legenda lado a lado' }));
    const dialog = screen.getByRole('dialog', { name: 'Legenda lado a lado' });
    const before = within(dialog).getByRole('region', { name: 'Antes · v1' });
    const after = within(dialog).getByRole('region', { name: 'Agora · v2' });
    expect(before).toHaveTextContent('A reunião acabou. A IA extrai o contexto.');
    expect(after).toHaveTextContent('A reunião acabou. O Claude extrai o contexto.');
    expect(within(before).getByText('A IA', { selector: 'del' })).toBeInTheDocument();
    expect(within(before).queryByText(/Claude/)).not.toBeInTheDocument();
    expect(within(after).getByText('O Claude', { selector: 'ins' })).toBeInTheDocument();
    expect(within(after).queryByText('A IA', { selector: 'del' })).not.toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fechar' }));
    expect(screen.queryByRole('dialog', { name: 'Legenda lado a lado' })).not.toBeInTheDocument();
  });

  it('4 estilos do bot: escolhe um, a prévia troca, e o ajuste leva o estilo escolhido', async () => {
    const styles = [1, 2, 3, 4].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/t01/v1/estilo${n}.png`, order: n, signed_url: `https://signed/estilo${n}.png` }));
    const review = vi.fn(async () => ({ ok: true, notified: { 'Post LinkedIn': true } }));
    const get = vi.fn(async () => detail({ ...post, caption: COPY, attachments: styles }));
    render(<BotReviewQueue api={api({ get, review })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const picker = within(article).getByRole('region', { name: 'Estilo do post' });
    expect(within(picker).getAllByRole('button', { name: /Usar a opção \d como estilo/ })).toHaveLength(4);
    expect(within(article).getByText(/Escolha o estilo para aprovar/)).toBeInTheDocument();
    expect(within(article).getByRole('button', { name: /Aprovar/ })).toBeDisabled();
    fireEvent.click(within(picker).getByRole('button', { name: 'Usar a opção 3 como estilo' }));
    const feed = within(article).getByRole('region', { name: 'Como fica no LinkedIn' });
    expect(within(feed).getByRole('img', { name: 'GIF do post' })).toHaveAttribute('src', 'https://signed/estilo3.png');
    fireEvent.change(within(article).getByLabelText('Comentário para o bot'), { target: { value: 'Faz o GIF nesse, com os logos maiores' } });
    fireEvent.click(within(article).getByRole('button', { name: /Pedir ajuste/ }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({
      decision: 'adjust', comment: 'Faz o GIF nesse, com os logos maiores', cover_path: 'items/t01/v1/estilo3.png',
    })));
  });

  it('post que já chegou com o GIF e as 4 opções: abre no GIF, clicar numa opção mostra a opção e "Ver o GIF" volta', async () => {
    const styles = [1, 2, 3, 4].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/t01/v1/estilo${n}.png`, order: n, signed_url: `https://signed/estilo${n}.png` }));
    const gif = { kind: 'image', provider: 'storage', path: 'items/t01/v1/post.gif', order: 9, signed_url: 'https://signed/post.gif' };
    const review = vi.fn(async () => ({ ok: true, notified: { 'Post LinkedIn': true } }));
    const get = vi.fn(async () => detail({ ...post, caption: COPY, attachments: [...styles, gif] }));
    render(<BotReviewQueue api={api({ get, review })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const feed = within(article).getByRole('region', { name: 'Como fica no LinkedIn' });
    const picker = within(article).getByRole('region', { name: 'Estilo do post' });
    const shown = () => within(feed).getByRole('img', { name: 'GIF do post' });
    expect(shown()).toHaveAttribute('src', 'https://signed/post.gif');
    expect(within(picker).queryByRole('button', { name: 'Refazer o GIF neste estilo' })).not.toBeInTheDocument();

    fireEvent.click(within(picker).getByRole('button', { name: 'Usar a opção 3 como estilo' }));
    expect(shown()).toHaveAttribute('src', 'https://signed/estilo3.png');
    fireEvent.click(within(picker).getByRole('button', { name: 'Usar a opção 1 como estilo' }));
    expect(shown()).toHaveAttribute('src', 'https://signed/estilo1.png');
    // olhando um estilo, dá para pedir o GIF nele
    expect(within(picker).getByRole('button', { name: 'Refazer o GIF neste estilo' })).toBeEnabled();

    fireEvent.click(within(picker).getByRole('button', { name: 'Ver o GIF' }));
    expect(shown()).toHaveAttribute('src', 'https://signed/post.gif');
    expect(within(picker).queryByRole('button', { name: 'Ver o GIF' })).not.toBeInTheDocument();
    expect(within(picker).getByRole('button', { name: 'Usar a opção 1 como estilo' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('com GIF já enviado, clicar num estilo mostra o estilo e o botão diz Refazer o GIF', async () => {
    const styles = [1, 2, 3].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/t03/v1/estilo${n}.png`, order: n, signed_url: `https://signed/estilo${n}.png` }));
    const gif = { kind: 'image', provider: 'storage', path: 'items/t03/v1/anim.gif', order: 0, signed_url: 'https://signed/anim.gif' };
    const review = vi.fn(async () => ({ ok: true, notified: { 'Post LinkedIn': true } }));
    const get = vi.fn(async () => detail({ ...post, caption: COPY, attachments: [...styles, gif] }));
    render(<BotReviewQueue api={api({ get, review })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    const feed = within(article).getByRole('region', { name: 'Como fica no LinkedIn' });
    expect(within(feed).getAllByRole('img').some((i) => i.getAttribute('src') === 'https://signed/anim.gif')).toBe(true);
    fireEvent.click(within(article).getByRole('button', { name: /Usar a opção 2 como/ }));
    expect(within(feed).getAllByRole('img').some((i) => i.getAttribute('src') === 'https://signed/estilo2.png')).toBe(true);
    fireEvent.click(within(article).getByRole('button', { name: 'Refazer o GIF neste estilo' }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({ decision: 'adjust', comment: expect.stringContaining('Faça o GIF animado no estilo 2.') })));
  });

  describe('estilos: pedidos prontos e pontos na imagem', () => {
    const styles = [1, 2, 3, 4].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/t01/v1/estilo${n}.png`, order: n, signed_url: `https://signed/estilo${n}.png` }));
    const open = async () => {
      const review = vi.fn(async () => ({ ok: true, notified: { 'Post LinkedIn': true } }));
      const get = vi.fn(async () => detail({ ...post, caption: COPY, attachments: styles }));
      render(<BotReviewQueue api={api({ get, review })} currentUser="Victor" page="linkedin" />);
      const article = await openCard('As 10 ferramentas da Playbook');
      return { article, review };
    };

    it('"Fazer o GIF neste estilo" só libera com estilo escolhido e manda o pedido pronto', async () => {
      const { article, review } = await open();
      const make = within(article).getByRole('button', { name: /Fazer o GIF neste estilo/ });
      expect(make).toBeDisabled();
      fireEvent.click(within(article).getByRole('button', { name: 'Usar a opção 2 como estilo' }));
      fireEvent.click(make);
      await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({
        decision: 'adjust', comment: 'Faça o GIF animado no estilo 2.', cover_path: 'items/t01/v1/estilo2.png',
      })));
    });

    it('"Pedir outras variações" manda o ajuste sem estilo, com o que foi escrito junto', async () => {
      const { article, review } = await open();
      fireEvent.change(within(article).getByLabelText('Comentário para o bot'), { target: { value: 'Mais claro' } });
      fireEvent.click(within(article).getByRole('button', { name: /Pedir outras variações/ }));
      await waitFor(() => expect(review).toHaveBeenCalled());
      const sent = review.mock.calls[0][0];
      expect(sent.decision).toBe('adjust');
      expect(sent.cover_path).toBeUndefined();
      expect(sent.comment).toMatch(/^Não gostei de nenhum estilo\. Faça outras variações para este mesmo post/);
      expect(sent.comment).toMatch(/Mais claro$/);
    });

    it('marcar na imagem: o clique vira um ponto numerado e vai no ajuste com a posição e o comentário', async () => {
      const { article, review } = await open();
      fireEvent.click(within(article).getByRole('button', { name: 'Usar a opção 3 como estilo' }));
      fireEvent.click(within(article).getByRole('button', { name: /Marcar na imagem/ }));
      const target = within(article).getByRole('button', { name: 'Marcar um ponto na imagem' });
      target.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 400, right: 200, bottom: 400 });
      fireEvent.click(target, { clientX: 50, clientY: 300 });
      const pins = within(article).getByRole('region', { name: 'Pontos marcados' });
      fireEvent.change(within(pins).getByLabelText('O que mudar no ponto 1'), { target: { value: 'Logo maior aqui' } });
      const adjust = within(article).getByRole('button', { name: /Pedir ajuste/ });
      expect(adjust).not.toBeDisabled();
      fireEvent.click(adjust);
      await waitFor(() => expect(review).toHaveBeenCalled());
      const sent = review.mock.calls[0][0];
      expect(sent.cover_path).toBe('items/t01/v1/estilo3.png');
      expect(sent.comment).toMatch(/Pontos marcados na imagem \(no estilo 3\)/);
      expect(sent.comment).toMatch(/1\. x 25%, y 75%: Logo maior aqui/);
    });

    it('tirar o ponto some com ele', async () => {
      const { article } = await open();
      fireEvent.click(within(article).getByRole('button', { name: /Marcar na imagem/ }));
      fireEvent.click(within(article).getByRole('button', { name: 'Marcar um ponto na imagem' }), { clientX: 1, clientY: 1 });
      fireEvent.click(within(article).getByRole('button', { name: 'Tirar o ponto 1' }));
      expect(within(article).queryByRole('region', { name: 'Pontos marcados' })).not.toBeInTheDocument();
    });
  });

  it('na primeira versão não há botão de lado a lado', async () => {
    render(<BotReviewQueue api={api()} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    expect(within(article).queryByRole('button', { name: /Lado a lado/ })).not.toBeInTheDocument();
  });

  it('editar a copy abre o editor e salva como nos outros conteúdos', async () => {
    const edit = vi.fn(async () => ({ ok: true, item: { ...post, caption: 'Nova copy', version: 2 } }));
    render(<BotReviewQueue api={api({ edit })} currentUser="Victor" page="linkedin" />);
    const article = await openCard('As 10 ferramentas da Playbook');
    fireEvent.click(within(article).getByRole('button', { name: 'Editar a copy' }));
    const box = within(article).getByRole('textbox', { name: /Copy do post/ });
    expect(box).toHaveValue(COPY);
  });
});

describe('página Transacional: referências do LinkedIn', () => {
  it('a aba Referências, no fim das abas, abre a página das referências salvas no lugar da fila', async () => {
    const refs = { list: vi.fn(async () => [{ id: '1', url: 'https://www.linkedin.com/in/zane-czepek/', tipo: 'perfil', nome: 'Zane Czepek', observacao: null, ativo: true, adicionado_por: 'Felipe', created_at: '2026-12-09T10:00:00Z' }]), add: vi.fn(), update: vi.fn() };
    const api = fakeApi({ list: vi.fn(async () => ({ ok: true, items: [], facets: { counts: {}, total: 0, origin_bots: [], platforms: [], content_kinds: [] } })) });
    render(<BotReviewQueue api={api} currentUser="Victor" page="linkedin" linkedinRefsApi={refs} />);
    const tabs = within(await screen.findByRole('navigation', { name: 'Status' }));
    const buttons = tabs.getAllByRole('button');
    expect(buttons.at(-1)).toHaveTextContent('Referências');
    fireEvent.click(buttons.at(-1));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    const page = await screen.findByRole('region', { name: 'Referências do LinkedIn' });
    expect(await within(page).findByText('Zane Czepek')).toBeInTheDocument();
    expect(within(page).getByLabelText('Link do LinkedIn')).toBeInTheDocument();
    expect(buttons.at(-1)).toHaveAttribute('aria-pressed', 'true');
    // voltar para um status fecha a página e mostra a fila de novo
    fireEvent.click(tabs.getByRole('button', { name: /Aguardando Victor/ }));
    expect(screen.queryByRole('region', { name: 'Referências do LinkedIn' })).not.toBeInTheDocument();
  });

  it('a Revisão dos bots não tem esse botão', async () => {
    render(<BotReviewQueue api={fakeApi()} currentUser="Victor" linkedinRefsApi={{ list: vi.fn(async () => []) }} />);
    await screen.findByText('R03 reels');
    expect(within(screen.getByRole('navigation', { name: 'Status' })).queryByRole('button', { name: /Referências/ })).not.toBeInTheDocument();
  });
});

describe('página Fundo de funil: copy primeiro, referência como post, resultado', () => {
  const ID = '66666666-6666-4666-8666-666666666666';
  const OPTS = [
    'Seu time perde 2 horas por dia no CRM.\nOpção um.',
    'Fechamos o mês com 3 reuniões a mais.\nOpção dois.',
    'Quanto custa um vendedor preenchendo planilha?\nOpção três.',
  ];
  const fundo = card({
    id: ID, code: 'F01', content_kind: 'post_linkedin_fundo', origin_bot: 'LinkedIn Fundo de Funil', title: 'Seu time perde 2 horas no CRM',
    platform: 'LinkedIn', version: 1, media_kind: null, media_count: 0, cover_url: null, review_count: 0,
  });
  const REF = {
    url: 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000000/', platform: 'LinkedIn', creator: 'gteijeira',
    author: 'Gabriel Teijeira', posted_at: '2026-11-20', model: 'Caso + resultado + convite', excerpt: 'Um cliente perdia 2 horas por dia no CRM.',
  };
  const META = { angulo: 'Dor operacional', modelo: 'Caso + resultado + convite', pedido: 'DM' };
  const open = async (item = {}, over = {}) => {
    const a = fakeApi({
      list: vi.fn(async () => ({ ok: true, items: [fundo], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['LinkedIn Fundo de Funil'], platforms: ['LinkedIn'], content_kinds: ['post_linkedin_fundo'] } })),
      get: vi.fn(async () => detail({ ...fundo, caption: OPTS[1], caption_options: OPTS, inspiration: [REF], meta: META, ...item })),
      ...over,
    });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin-fundo" />);
    const article = await openCard('Seu time perde 2 horas no CRM');
    return { a, article };
  };

  it('mostra as variações de copy em abas e "Escolher esta" salva a opção como a copy (versão nova)', async () => {
    const edit = vi.fn(async () => ({ ok: true }));
    const { article } = await open({}, { edit });
    const copy = within(article).getByRole('region', { name: 'Variações de copy' });
    expect(within(copy).getByText('Copy · 3 variações')).toBeInTheDocument();
    expect(within(copy).getByText('No post: opção 2')).toBeInTheDocument();
    expect(within(copy).getAllByRole('tab')).toHaveLength(3);
    // abre na opção que está no post, e nela o botão é editar
    expect(within(copy).getByRole('tabpanel')).toHaveTextContent('Fechamos o mês com 3 reuniões a mais.');
    expect(within(copy).getByRole('button', { name: /Editar esta/ })).toBeInTheDocument();
    fireEvent.click(within(copy).getByRole('tab', { name: 'Opção 3' }));
    expect(within(copy).getByRole('tabpanel')).toHaveTextContent('Quanto custa um vendedor');
    fireEvent.click(within(copy).getByRole('button', { name: /Escolher esta/ }));
    await waitFor(() => expect(edit).toHaveBeenCalledWith({ id: ID, version: 1, script: null, caption: OPTS[2], editor: 'Victor' }));
    expect(await within(article).findByText(/Opção 3 escolhida/)).toBeInTheDocument();
  });

  it('a referência aparece como post de LinkedIn: autor, data, modelo, trecho e link', async () => {
    const { article } = await open();
    const ref = within(article).getByRole('region', { name: 'Referência' });
    expect(within(ref).getByText(/Post de LinkedIn/)).toBeInTheDocument();
    expect(within(ref).getByText('Gabriel Teijeira')).toBeInTheDocument();
    expect(within(ref).getByText(/@gteijeira · postado em/)).toBeInTheDocument();
    expect(within(ref).getByText('Modelo: Caso + resultado + convite')).toBeInTheDocument();
    expect(within(ref).getByText('Um cliente perdia 2 horas por dia no CRM.')).toBeInTheDocument();
    expect(within(ref).getByRole('link', { name: /Abrir o post no LinkedIn/ })).toHaveAttribute('href', REF.url);
  });

  it('post só de texto: prévia do feed normal, sem o aviso do GIF e com os chips do post', async () => {
    const { article } = await open();
    const feed = within(article).getByRole('region', { name: 'Como fica no LinkedIn' });
    expect(within(feed).getByText('Victor Baggio')).toBeInTheDocument();
    expect(within(feed).getByText(/Fechamos o mês/)).toBeInTheDocument();
    expect(within(article).queryByText(/ainda não enviou o GIF/)).not.toBeInTheDocument();
    expect(within(article).queryByRole('region', { name: /Imagem do post|Estilo do post/ })).not.toBeInTheDocument();
    const chips = within(article).getByRole('list', { name: 'Sobre o post' });
    expect(chips).toHaveTextContent('ÂnguloDor operacional');
    expect(chips).toHaveTextContent('Modelo de copyCaso + resultado + convite');
    expect(chips).toHaveTextContent('PedidoDM');
    // Resultado só depois de aprovado
    expect(within(article).queryByRole('region', { name: 'Resultado' })).not.toBeInTheDocument();
  });

  it('post só de texto: "Pedir imagens" manda o ajuste pronto, com o comentário junto', async () => {
    const review = vi.fn(async () => ({ ok: true, notified: { 'LinkedIn Fundo de Funil': true } }));
    const { article } = await open({}, { review });
    const ask = within(article).getByRole('region', { name: 'Pedir imagem' });
    expect(ask).toHaveTextContent('Este post foi só texto');
    fireEvent.change(within(article).getByLabelText('Comentário para o bot'), { target: { value: 'Algo com o painel' } });
    fireEvent.click(within(ask).getByRole('button', { name: /Pedir imagens/ }));
    await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
    const sent = review.mock.calls[0][0];
    expect(sent.decision).toBe('adjust');
    expect(sent.comment).toMatch(/^Quero imagem neste post, com as suas opções de sempre/);
    expect(sent.comment).toMatch(/Algo com o painel$/);
  });

  it('post só de texto: o Victor escolhe quem faz (Segundo Cérebro) e o pedido diz o estilo', async () => {
    const review = vi.fn(async () => ({ ok: true, notified: { 'LinkedIn Fundo de Funil': true } }));
    const { article } = await open({}, { review });
    const ask = within(article).getByRole('region', { name: 'Pedir imagem' });
    const makers = within(ask).getByRole('group', { name: 'Quem faz' });
    expect(within(makers).getAllByRole('button').map((b) => b.textContent)).toEqual(['Fundo de Funil', 'Transacional', 'Jonas Castro', 'Impeccable', 'Segundo Cérebro']);
    expect(within(makers).getByRole('button', { name: 'Fundo de Funil' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(makers).getByRole('button', { name: 'Segundo Cérebro' }));
    expect(within(makers).getByRole('button', { name: 'Segundo Cérebro' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(ask).getByRole('button', { name: /Pedir GIF/ }));
    await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
    expect(review.mock.calls[0][0].comment).toMatch(/^Quero este post com GIF animado, no visual do Segundo Cérebro/);
  });

  it('post só de texto: "Pedir GIF" manda o pedido do GIF animado', async () => {
    const review = vi.fn(async () => ({ ok: true, notified: { 'LinkedIn Fundo de Funil': true } }));
    const { article } = await open({}, { review });
    fireEvent.click(within(within(article).getByRole('region', { name: 'Pedir imagem' })).getByRole('button', { name: /Pedir GIF/ }));
    await waitFor(() => expect(review).toHaveBeenCalledTimes(1));
    expect(review.mock.calls[0][0]).toEqual(expect.objectContaining({ decision: 'adjust', comment: expect.stringMatching(/^Quero este post com GIF animado, com as suas opções de sempre/) }));
  });

  it('com imagens do bot, a escolha de imagem fica abaixo da copy, e "Fazer o GIF" pede o GIF da imagem escolhida', async () => {
    const imgs = [1, 2].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/f01/v1/img${n}.png`, order: n, signed_url: `https://signed/img${n}.png` }));
    const review = vi.fn(async () => ({ ok: true, notified: { 'LinkedIn Fundo de Funil': true } }));
    const { article } = await open({ attachments: imgs }, { review });
    const picker = within(article).getByRole('region', { name: 'Imagem do post' });
    const copy = within(article).getByRole('region', { name: 'Variações de copy' });
    expect(copy.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const make = within(picker).getByRole('button', { name: 'Fazer o GIF neste estilo' });
    expect(make).toBeDisabled();
    fireEvent.click(within(picker).getByRole('button', { name: /Usar a opção 2/ }));
    const feed = within(article).getByRole('region', { name: 'Como fica no LinkedIn' });
    expect(within(feed).getByRole('img', { name: 'Imagem do post' })).toHaveAttribute('src', 'https://signed/img2.png');
    fireEvent.click(make);
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({
      decision: 'adjust', comment: 'Faça o GIF animado no estilo 2.', cover_path: 'items/f01/v1/img2.png',
    })));
  });

  it('com o GIF pronto, abre no GIF; olhar uma imagem libera pedir outro GIF e "Ver o GIF" volta', async () => {
    const imgs = [1, 2].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/f01/v1/img${n}.png`, order: n, signed_url: `https://signed/img${n}.png` }));
    const gif = { kind: 'image', provider: 'storage', path: 'items/f01/v2/post.gif', order: 0, signed_url: 'https://signed/post.gif' };
    const { article } = await open({ attachments: [gif, ...imgs] });
    const picker = within(article).getByRole('region', { name: 'Imagem do post' });
    const shown = () => within(within(article).getByRole('region', { name: 'Como fica no LinkedIn' })).getByRole('img');
    expect(shown()).toHaveAttribute('src', 'https://signed/post.gif');
    expect(within(picker).queryByRole('button', { name: 'Refazer o GIF neste estilo' })).not.toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('button', { name: /Usar a opção 1/ }));
    expect(shown()).toHaveAttribute('src', 'https://signed/img1.png');
    expect(within(picker).getByRole('button', { name: 'Refazer o GIF neste estilo' })).toBeEnabled();
    fireEvent.click(within(picker).getByRole('button', { name: 'Ver o GIF' }));
    expect(shown()).toHaveAttribute('src', 'https://signed/post.gif');
  });

  it('depois de aprovado, Resultado guarda as conversas abertas e o link publicado', async () => {
    const setResult = vi.fn(async () => ({ ok: true, conversations_opened: 4, published_url: 'https://www.linkedin.com/feed/update/x/' }));
    const { article } = await open({ status: 'Aprovado' }, { setResult });
    const box = within(article).getByRole('region', { name: 'Resultado' });
    fireEvent.change(within(box).getByLabelText(/Conversas abertas/), { target: { value: '-1' } });
    fireEvent.click(within(box).getByRole('button', { name: /Salvar resultado/ }));
    expect(await within(box).findByRole('alert')).toHaveTextContent(/número inteiro de 0 a/);
    expect(setResult).not.toHaveBeenCalled();
    fireEvent.change(within(box).getByLabelText(/Conversas abertas/), { target: { value: '4' } });
    fireEvent.change(within(box).getByLabelText(/Link do post publicado/), { target: { value: 'http://inseguro.com' } });
    fireEvent.click(within(box).getByRole('button', { name: /Salvar resultado/ }));
    expect(await within(box).findByRole('alert')).toHaveTextContent(/https:\/\//);
    fireEvent.change(within(box).getByLabelText(/Link do post publicado/), { target: { value: 'https://www.linkedin.com/feed/update/x/' } });
    fireEvent.click(within(box).getByRole('button', { name: /Salvar resultado/ }));
    await waitFor(() => expect(setResult).toHaveBeenCalledWith({ id: ID, reviewer: 'Victor', conversations_opened: 4, published_url: 'https://www.linkedin.com/feed/update/x/' }));
    expect(await within(box).findByRole('status')).toHaveTextContent('Resultado salvo.');
  });

  it('sem setResult na API (só leitura), mostra o número salvo', async () => {
    const { article } = await open({ status: 'Published', conversations_opened: 7 });
    const box = within(article).getByRole('region', { name: 'Resultado' });
    expect(box).toHaveTextContent('Conversas abertas7');
    expect(within(box).queryByRole('button', { name: /Salvar resultado/ })).not.toBeInTheDocument();
  });

  it('a página Transacional continua com o aviso do GIF quando falta a mídia', async () => {
    const post = card({ id: ID, code: 'T09', content_kind: 'post_linkedin', origin_bot: 'Post LinkedIn', title: 'Post sem GIF', platform: 'LinkedIn', version: 1 });
    const a = fakeApi({
      list: vi.fn(async () => ({ ok: true, items: [post], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['Post LinkedIn'], platforms: ['LinkedIn'], content_kinds: ['post_linkedin'] } })),
      get: vi.fn(async () => detail({ ...post, caption: 'Texto', caption_options: OPTS, meta: META })),
    });
    render(<BotReviewQueue api={a} currentUser="Victor" page="linkedin" />);
    const article = await openCard('Post sem GIF');
    expect(within(article).getByText('O bot ainda não enviou o GIF.')).toBeInTheDocument();
    expect(within(article).queryByRole('region', { name: 'Variações de copy' })).not.toBeInTheDocument();
  });
});
describe('página Cheat sheet: one-pager de vendas para imprimir e rabiscar', () => {
  const ID = '77777777-7777-4777-8777-777777777777';
  const signed = (p) => `https://x.supabase.co/storage/v1/object/sign/bot-deliveries/${p}?token=t`;
  const sheet = card({
    id: ID, code: 'CS01', content_kind: 'cheat_sheet', origin_bot: 'Cheat Sheet', title: 'One-on-one com o time de vendas',
    platform: 'LinkedIn', version: 1, media_kind: 'document', media_count: 2, cover_url: null, review_count: 0,
  });
  const FILES = [
    { kind: 'document', provider: 'storage', path: 'items/cs01/v1/one-on-one.pdf', order: 0, size: 1_200_000, signed_url: signed('items/cs01/v1/one-on-one.pdf') },
    { kind: 'image', provider: 'storage', path: 'items/cs01/v1/one-on-one.png', order: 1, signed_url: signed('items/cs01/v1/one-on-one.png') },
  ];
  const api = (item = {}, over = {}) => fakeApi({
    list: vi.fn(async () => ({ ok: true, items: [sheet], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['Cheat Sheet'], platforms: ['LinkedIn'], content_kinds: ['cheat_sheet'] } })),
    get: vi.fn(async () => detail({ ...sheet, caption: 'Texto do post que acompanha o one-pager.', attachments: FILES, ...item })),
    ...over,
  });

  it('pede só o cheat sheet, sem as abas do Reels e sem filtros', async () => {
    const a = api();
    render(<BotReviewQueue api={a} currentUser="Victor" page="cheat-sheet" />);
    expect(await screen.findByRole('heading', { name: 'Cheat sheet' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', content_kind: 'cheat_sheet' }));
    expect(screen.getByTestId('queue-count').parentElement).toHaveTextContent('1 cheat sheet aguarda o Victor.');
    const tabs = within(screen.getByRole('navigation', { name: 'Status' }));
    expect(tabs.queryByRole('button', { name: /Gravação|Edição|Material/ })).not.toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Aprovado/ })).toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Reprovado/ })).toBeInTheDocument();
  });

  it('com PDF e imagem, mostra só a imagem e o PDF vira link de baixar', async () => {
    render(<BotReviewQueue api={api()} currentUser="Victor" page="cheat-sheet" />);
    const article = await openCard('One-on-one com o time de vendas');
    const preview = within(article).getByRole('region', { name: 'One-pager' });
    expect(within(preview).queryByTitle('PDF do one-pager')).not.toBeInTheDocument();
    expect(within(preview).getByRole('img', { name: 'Imagem do one-pager' })).toHaveAttribute('src', signed('items/cs01/v1/one-on-one.png'));
    expect(within(preview).getByRole('link', { name: /Baixar o PDF/ })).toHaveAttribute('href', `${signed('items/cs01/v1/one-on-one.pdf')}&download=CS01-one-on-one.pdf`);
    expect(within(preview).getByRole('link', { name: /Baixar a imagem/ })).toHaveAttribute('href', `${signed('items/cs01/v1/one-on-one.png')}&download=CS01-one-on-one.png`);
    expect(within(article).getByText('Texto do post que acompanha o one-pager.')).toBeInTheDocument();
    expect(within(article).queryByRole('region', { name: 'Como fica no LinkedIn' })).not.toBeInTheDocument();
  });

  it('sem arquivo ainda, avisa em vez de prévia vazia', async () => {
    render(<BotReviewQueue api={api({ attachments: [] })} currentUser="Victor" page="cheat-sheet" />);
    const article = await openCard('One-on-one com o time de vendas');
    expect(within(article).getByText('O bot ainda não enviou o arquivo.')).toBeInTheDocument();
  });

  it('aprovar manda a decisão com a versão e avisa para baixar', async () => {
    const review = vi.fn(async () => ({ ok: true, item: { ...sheet, status: 'Aprovado' }, notified: { 'Cheat Sheet': true } }));
    render(<BotReviewQueue api={api({}, { review })} currentUser="Victor" page="cheat-sheet" />);
    const article = await openCard('One-on-one com o time de vendas');
    fireEvent.click(within(article).getByRole('button', { name: /^Aprovar/ }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({ id: ID, version: 1, decision: 'approve', reviewer: 'Victor' })));
    expect(await screen.findByText(/Baixe o arquivo aqui mesmo/)).toBeInTheDocument();
  });

  it('só com PDF, a prévia continua mostrando o PDF', async () => {
    render(<BotReviewQueue api={api({ attachments: [FILES[0]] })} currentUser="Victor" page="cheat-sheet" />);
    const article = await openCard('One-on-one com o time de vendas');
    expect(within(article).getByTitle('PDF do one-pager')).toHaveAttribute('src', `${signed('items/cs01/v1/one-on-one.pdf')}#view=FitH&navpanes=0`);
  });

  describe('várias opções de layout lado a lado', () => {
    const OPTS = ['a', 'b', 'c', 'd', 'e'].map((x, i) => ({ kind: 'image', provider: 'storage', path: `items/cs03/v1/${x}.png`, order: i, signed_url: signed(`items/cs03/v1/${x}.png`) }));
    const many = (over = {}) => api({ attachments: OPTS }, over);

    it('mostra as 5 opções em grade, com letra A a E', async () => {
      render(<BotReviewQueue api={many()} currentUser="Victor" page="cheat-sheet" />);
      const article = await openCard('One-on-one com o time de vendas');
      const grid = within(article).getByRole('list', { name: 'Opções de layout' });
      expect(within(grid).getAllByRole('listitem')).toHaveLength(5);
      ['A', 'B', 'C', 'D', 'E'].forEach((l) => expect(within(grid).getByRole('img', { name: `Opção ${l}` })).toBeInTheDocument());
      expect(within(article).getByText('5 opções de layout')).toBeInTheDocument();
    });

    it('clicar numa opção abre grande e dá para escolher ali', async () => {
      render(<BotReviewQueue api={many()} currentUser="Victor" page="cheat-sheet" />);
      const article = await openCard('One-on-one com o time de vendas');
      fireEvent.click(within(article).getByRole('button', { name: 'Ver a opção C grande' }));
      const dialog = await screen.findByRole('dialog', { name: 'Opção C de 5' });
      fireEvent.click(within(dialog).getByRole('button', { name: 'Escolher a opção C' }));
      expect(within(dialog).getByText('Opção C de 5 · escolhida')).toBeInTheDocument();
      const grid = within(article).getByRole('list', { name: 'Opções de layout' });
      expect(within(grid).getByRole('button', { name: 'Desmarcar a opção C' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('sem opção marcada não aprova; marcada, a letra vai no comentário', async () => {
      const review = vi.fn(async () => ({ ok: true, item: { ...sheet, status: 'Aprovado' }, notified: { 'Cheat Sheet': true } }));
      render(<BotReviewQueue api={many({ review })} currentUser="Victor" page="cheat-sheet" />);
      const article = await openCard('One-on-one com o time de vendas');
      expect(within(article).getByTestId('pick-hint')).toHaveTextContent('Marque a opção de layout para aprovar.');
      expect(within(article).getByRole('button', { name: /^Aprovar/ })).toBeDisabled();
      fireEvent.click(within(article).getByRole('button', { name: 'Escolher a opção B' }));
      expect(within(article).getByTestId('pick-note')).toHaveTextContent('Opção escolhida: B (de 5).');
      fireEvent.click(within(article).getByRole('button', { name: /^Aprovar/ }));
      await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({ decision: 'approve', comment: expect.stringContaining('Opção escolhida: B (de 5).') })));
    });
  });
});

describe('página YouTube: 5 capas e 5 títulos do vídeo longo', () => {
  const ID = '99999999-9999-4999-8999-999999999999';
  const signed = (p) => `https://x.supabase.co/storage/v1/object/sign/bot-deliveries/${p}?token=t`;
  const capa = card({
    id: ID, code: 'NI-0A1B2C3D', content_kind: 'capa_youtube', origin_bot: 'YouTube', title: 'Claude Cowork para vendas',
    platform: 'YouTube', version: 1, media_kind: 'image', media_count: 0, cover_url: null, review_count: 0,
  });
  const COVERS = [1, 2, 3, 4, 5].map((n) => ({ kind: 'image', provider: 'storage', role: 'cover_option', path: `items/yt/v1/capa-${n}.jpg`, order: n, width: 1280, height: 720, signed_url: signed(`items/yt/v1/capa-${n}.jpg`) }));
  const TITLES = ['Claude Cowork ACABOU com o trabalho manual em vendas', 'Título dois', 'Título três', 'Título quatro', 'Título cinco'];
  const api = (over = {}) => fakeApi({
    list: vi.fn(async () => ({ ok: true, items: [capa], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['YouTube'], platforms: ['YouTube'], content_kinds: ['capa_youtube'] } })),
    get: vi.fn(async () => detail({ ...capa, caption: TITLES[0], caption_options: TITLES, attachments: COVERS, source_links: [{ url: 'https://youtu.be/QWpNXBMeG00', label: 'Vídeo' }] })),
    ...over,
  });

  it('pede só as capas do YouTube', async () => {
    const a = api();
    render(<BotReviewQueue api={a} currentUser="Victor" page="youtube" />);
    expect(await screen.findByRole('heading', { name: 'YouTube' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', content_kind: 'capa_youtube' }));
  });

  it('mostra as 5 capas com os títulos e só aprova depois de escolher', async () => {
    const review = vi.fn(async () => ({ ok: true, item: { ...capa, status: 'Aprovado' }, notified: { YouTube: true } }));
    render(<BotReviewQueue api={api({ review })} currentUser="Victor" page="youtube" />);
    const article = await openCard('Claude Cowork para vendas');
    const block = within(article).getByRole('region', { name: 'Capas e títulos' });
    expect(within(block).getAllByRole('button', { name: /Escolher a capa/ })).toHaveLength(5);
    expect(within(block).getByText(TITLES[0])).toBeInTheDocument();
    expect(within(article).getByRole('button', { name: /^Aprovar/ })).toBeDisabled();

    fireEvent.click(within(block).getByRole('button', { name: 'Escolher a capa 2' }));
    fireEvent.click(within(article).getByRole('button', { name: /^Aprovar/ }));
    await waitFor(() => expect(review).toHaveBeenCalledWith(expect.objectContaining({
      id: ID, decision: 'approve', cover_path: 'items/yt/v1/capa-2.jpg', comment: 'Capa 2 com o título 2: "Título dois"',
    })));
    expect(await screen.findByText(/Baixe a capa e copie o título/)).toBeInTheDocument();
  });
});
describe('página PlaybookLab: Reels Diagrama e Carrossel Noticia, para o Instagram da Playbook Lab', () => {
  const ID = '88888888-8888-4888-8888-888888888888';
  const signed = (p) => `https://x.supabase.co/storage/v1/object/sign/bot-deliveries/${p}?token=t`;
  const noticia = card({
    id: ID, code: 'CN-2026-12-22', content_kind: 'carrossel', origin_bot: 'Carrossel Noticia', title: 'Notícia da semana em 6 slides',
    platform: 'Instagram', version: 1, media_kind: 'image', media_count: 6, review_count: 0,
  });
  const SLIDES = Array.from({ length: 6 }, (_, i) => ({ kind: 'image', provider: 'storage', path: `items/cn/v1/${i + 1}.png`, order: i, signed_url: signed(`items/cn/v1/${i + 1}.png`) }));
  const api = (item = {}, over = {}) => fakeApi({
    list: vi.fn(async () => ({ ok: true, items: [noticia], facets: { counts: { 'Aguardando Victor': 1 }, total: 1, origin_bots: ['Carrossel Noticia'], platforms: ['Instagram'], content_kinds: ['carrossel'] } })),
    get: vi.fn(async () => detail({ ...noticia, caption: 'Legenda da notícia', attachments: SLIDES, source_links: [{ url: 'https://exemplo.com/noticia', label: 'Fonte oficial' }], ...item })),
    schedulePublication: vi.fn(),
    ...over,
  });

  it('pede a página pelo nome, sem as abas Agendado e Publicado', async () => {
    const a = api();
    render(<BotReviewQueue api={a} currentUser="Victor" page="playbooklab" />);
    expect(await screen.findByRole('heading', { name: 'PlaybookLab' })).toBeInTheDocument();
    await waitFor(() => expect(a.list).toHaveBeenCalledWith({ status: 'Aguardando Victor', page: 'playbooklab' }));
    const tabs = within(screen.getByRole('navigation', { name: 'Status' }));
    expect(tabs.queryByRole('button', { name: /Agendado/ })).not.toBeInTheDocument();
    expect(tabs.getByRole('button', { name: /Aprovado/ })).toBeInTheDocument();
  });

  it('mostra slides, legenda e fonte; aprovado não oferece agendar', async () => {
    render(<BotReviewQueue api={api({ status: 'Aprovado' })} currentUser="Victor" page="playbooklab" />);
    const article = await openCard('Notícia da semana em 6 slides');
    expect(within(article).getByText('Legenda da notícia')).toBeInTheDocument();
    expect(within(article).getByRole('link', { name: /Fonte oficial/ })).toHaveAttribute('href', 'https://exemplo.com/noticia');
    expect(within(article).getAllByRole('img').length).toBeGreaterThanOrEqual(1);
    expect(within(article).queryByRole('region', { name: 'Agendar publicação' })).not.toBeInTheDocument();
  });
});
