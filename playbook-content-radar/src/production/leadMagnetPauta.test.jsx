/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import IdeaProductionWorkspace from './IdeaProductionWorkspace.jsx';
import { RoomApiError } from './productionRoomApi.js';

afterEach(cleanup);

const IDEA = {
  id: 'a', title: 'BYE BYE SDR agencies', victorVote: 'like', category: 'Vendas', sourceAuthor: 'Zane Czepek',
  linkedinUrl: 'https://www.linkedin.com/posts/a', summary: 'Texto do post original',
};

const pedido = (status = 'Aguardando Victor') => ({
  id: 'req-a', idea_id: 'a', target_kind: 'lead_magnet', target_bot: 'Lead Magnet', code: 'LM-0A1B2C3D',
  comment: 'Foco em SDR B2B', requested_by: 'Victor', created_at: '2026-12-06T20:00:00Z',
  delivered: { id: 'item-1', status, title: 'A nossa versão' },
});

const capa = (n) => ({ kind: 'image', role: 'cover_option', order: n, path: `items/lm/v1/capa-${n}.png`, signed_url: `https://cdn.test/capa-${n}.png` });

// O que a production-room devolve em `get` para a entrega do bot.
const resposta = (item = {}) => ({
  ok: true,
  item: {
    id: 'item-1', code: 'LM-0A1B2C3D', content_kind: 'roteiro', origin_bot: 'Lead Magnet', title: 'Kit de outbound: a nossa versão',
    status: 'Aguardando Victor', version: 1, created_at: '2026-12-07T12:00:00Z', updated_at: '2026-12-07T12:00:00Z',
    script: 'Passo 1: liste 20 contas.\nPasso 2: escreva a primeira mensagem.',
    caption: 'Montei um kit de outbound. Comenta KIT que eu te mando.',
    source_links: [{ url: 'https://www.notion.so/kit', label: 'Página no Notion' }],
    attachments: [], cover_path: null, progress: null,
    ...item,
  },
  timeline: [{ kind: 'entregue', at: '2026-12-07T12:00:00Z', version: 1, by: 'Lead Magnet' }],
  versions: [],
  reviews: [],
});

const STATUS_AFTER = { approve: 'Aprovado', adjust: 'Ajustar', reject: 'Reprovado' };

// Sala falsa: get devolve a entrega; review grava a decisão e muda o status.
function fakeRoom(initial = resposta()) {
  let current = initial;
  return {
    get: vi.fn(async () => current),
    review: vi.fn(async ({ decision }) => {
      current = { ...current, item: { ...current.item, status: STATUS_AFTER[decision] } };
      return { ok: true, item: current.item };
    }),
    edit: vi.fn(async ({ script, caption, editor }) => {
      current = { ...current, item: { ...current.item, script, caption, edited_by: editor, version: current.item.version + 1 } };
      return { ok: true, item: current.item };
    }),
  };
}

function Board({ roomApi, request = pedido(), currentUser = 'Victor', onSchedule = () => {} }) {
  const [state, setState] = useState({ ideas: [IDEA] });
  const updateState = (updater) => setState((previous) => (typeof updater === 'function' ? updater(previous) : updater));
  const [ideaApi] = useState(() => ({ list: vi.fn().mockResolvedValue({ ok: true, items: [request] }), request: vi.fn() }));
  return (
    <IdeaProductionWorkspace
      ideas={state.ideas.map((idea) => ({ ...idea, computedStatus: idea.manualStatus || 'aprovado' }))}
      currentUser={currentUser}
      updateState={updateState}
      onSchedule={onSchedule}
      ideaApi={ideaApi}
      roomApi={roomApi}
    />
  );
}

const column = (name) => screen.getByRole('region', { name: new RegExp(`^${name}`) });

async function openDelivery() {
  fireEvent.click(await screen.findByRole('button', { name: 'Ver entrega' }));
  const pauta = screen.getByRole('region', { name: IDEA.title });
  await within(pauta).findByRole('heading', { name: 'Post' });
  return pauta;
}

describe('Entrega do bot Lead Magnet', () => {
  it('"Ver entrega" mostra numa tela só o post, o material, os links, o pedido e a referência', async () => {
    const room = fakeRoom();
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();

    expect(room.get).toHaveBeenCalledWith('item-1');
    expect(within(pauta).getByText('Montei um kit de outbound. Comenta KIT que eu te mando.')).toBeInTheDocument();
    expect(within(pauta).getByText(/Passo 1: liste 20 contas/)).toBeInTheDocument();
    expect(within(pauta).getByRole('link', { name: /Página no Notion/ })).toHaveAttribute('href', 'https://www.notion.so/kit');
    expect(within(pauta).getByText(/Foco em SDR B2B/)).toBeInTheDocument();
    expect(within(pauta).getByText('Texto do post original')).toBeInTheDocument();
    expect(within(pauta).getByText(/LM-0A1B2C3D/)).toBeInTheDocument();
    expect(within(pauta).getByText('Entregue (v1)')).toBeInTheDocument();
  });

  it('o PDF do material aparece na própria pauta, com prévia e link para abrir', async () => {
    const pdf = { kind: 'document', provider: 'storage', path: 'items/lm/v1/kit.pdf', mime: 'application/pdf', size: 3_145_728, order: 0, signed_url: 'https://cdn.test/kit.pdf' };
    render(<Board roomApi={fakeRoom(resposta({ attachments: [pdf] }))} />);
    const pauta = await openDelivery();
    const bloco = within(pauta).getByRole('region', { name: 'PDF do material' });
    expect(within(bloco).getByTitle('PDF do material 1')).toHaveAttribute('src', 'https://cdn.test/kit.pdf');
    expect(within(bloco).getByRole('link', { name: /Abrir o PDF/ })).toHaveAttribute('href', 'https://cdn.test/kit.pdf');
    expect(within(bloco).getByText('3 MB')).toBeInTheDocument();
  });

  it('editar o texto: o post e o material viram campos, e salvar grava uma versão nova com o nome de quem editou', async () => {
    const room = fakeRoom();
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();
    fireEvent.click(within(pauta).getByRole('button', { name: 'Editar texto' }));
    const post = within(pauta).getByRole('textbox', { name: 'Post' });
    expect(post).toHaveValue('Montei um kit de outbound. Comenta KIT que eu te mando.');
    expect(within(pauta).getByRole('textbox', { name: 'Material do lead magnet' })).toHaveValue('Passo 1: liste 20 contas.\nPasso 2: escreva a primeira mensagem.');
    // Editando, não dá para decidir: a decisão seria sobre o texto antigo.
    expect(within(pauta).queryByRole('button', { name: /Aprovar/ })).not.toBeInTheDocument();

    fireEvent.change(post, { target: { value: 'Post com as palavras do Victor.' } });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Salvar texto' }));
    expect(room.edit).toHaveBeenCalledWith({
      id: 'item-1', version: 1, caption: 'Post com as palavras do Victor.',
      script: 'Passo 1: liste 20 contas.\nPasso 2: escreva a primeira mensagem.', editor: 'Victor',
    });
    // Depois de salvar, a entrega é relida: confere na tela de agora, não num nó da leitura anterior.
    const atual = () => screen.getByRole('region', { name: IDEA.title });
    await waitFor(() => expect(within(atual()).getByRole('button', { name: /Aprovar/ })).toBeInTheDocument());
    expect(within(atual()).getByText('Post com as palavras do Victor.')).toBeInTheDocument();
    expect(within(atual()).getByText(/versão 2/)).toBeInTheDocument();
    expect(within(atual()).queryByRole('textbox', { name: 'Post' })).not.toBeInTheDocument();
  });

  it('com opções de post, mostra cada uma, marca a escolhida e "Usar esta opção" troca o post', async () => {
    const room = fakeRoom(resposta({ caption: 'Post A', caption_options: ['Post A', 'Post B', 'Post C'] }));
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();
    const opcoes = within(pauta).getByRole('region', { name: 'Opções de post' });
    expect(within(opcoes).getByRole('button', { name: /Opção 1/ })).toHaveAttribute('aria-pressed', 'true');
    expect(within(opcoes).getByText('Post A')).toBeInTheDocument();
    expect(within(opcoes).getByText('Escolhida')).toBeInTheDocument();
    expect(within(opcoes).queryByRole('button', { name: 'Usar esta opção' })).not.toBeInTheDocument();

    fireEvent.click(within(opcoes).getByRole('button', { name: /Opção 2/ }));
    expect(within(opcoes).getByText('Post B')).toBeInTheDocument();
    fireEvent.click(within(opcoes).getByRole('button', { name: 'Usar esta opção' }));
    expect(room.edit).toHaveBeenCalledWith({
      id: 'item-1', version: 1, caption: 'Post B', script: 'Passo 1: liste 20 contas.\nPasso 2: escreva a primeira mensagem.', editor: 'Victor',
    });
    const atual = () => within(screen.getByRole('region', { name: IDEA.title })).getByRole('region', { name: 'Opções de post' });
    await waitFor(() => expect(within(atual()).getByRole('button', { name: /Opção 2/ })).toHaveAttribute('aria-pressed', 'true'));
    expect(within(atual()).getByText('Escolhida')).toBeInTheDocument();
  });

  it('quem não revisa vê as opções, mas não escolhe', async () => {
    render(<Board roomApi={fakeRoom(resposta({ caption: 'Post A', caption_options: ['Post A', 'Post B'] }))} currentUser="Junior" />);
    const pauta = await openDelivery();
    const opcoes = within(pauta).getByRole('region', { name: 'Opções de post' });
    fireEvent.click(within(opcoes).getByRole('button', { name: /Opção 2/ }));
    expect(within(opcoes).queryByRole('button', { name: 'Usar esta opção' })).not.toBeInTheDocument();
  });

  it('cancelar a edição volta ao texto do bot sem gravar', async () => {
    const room = fakeRoom();
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();
    fireEvent.click(within(pauta).getByRole('button', { name: 'Editar texto' }));
    fireEvent.change(within(pauta).getByRole('textbox', { name: 'Post' }), { target: { value: 'Rascunho' } });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Cancelar edição' }));
    expect(room.edit).not.toHaveBeenCalled();
    expect(within(pauta).getByText('Montei um kit de outbound. Comenta KIT que eu te mando.')).toBeInTheDocument();
  });

  it('aprovar grava a decisão e a pauta vai para Aprovadas', async () => {
    const room = fakeRoom();
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();
    fireEvent.click(within(pauta).getByRole('button', { name: 'Aprovar' }));

    const aviso = await within(pauta).findByRole('status');
    expect(aviso).toHaveTextContent(/Entrega aprovada\./);
    // A barra da decisão fica presa no rodapé da tela: o aviso tem que aparecer nela, à vista de quem clicou.
    expect(aviso.closest('.lmp-decision')).not.toBeNull();
    expect(room.review).toHaveBeenCalledWith({ id: 'item-1', version: 1, decision: 'approve', comment: null, reviewer: 'Victor' });
    expect(within(pauta).queryByRole('button', { name: 'Aprovar' })).not.toBeInTheDocument();

    fireEvent.click(within(pauta).getByRole('button', { name: 'Voltar ao quadro' }));
    expect(within(column('Aprovadas')).getByRole('article', { name: IDEA.title })).toHaveTextContent('Entrega aprovada');
  });

  it('pedir ajuste exige dizer o que mudar, manda o comentário e devolve a pauta ao bot', async () => {
    const room = fakeRoom();
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();

    fireEvent.click(within(pauta).getByRole('button', { name: 'Pedir ajuste' }));
    fireEvent.click(within(pauta).getByRole('button', { name: 'Enviar ajuste' }));
    expect(within(pauta).getByRole('alert')).toHaveTextContent('Escreva o comentário.');
    expect(room.review).not.toHaveBeenCalled();

    fireEvent.change(within(pauta).getByRole('textbox', { name: 'O que o bot deve ajustar?' }), { target: { value: 'Menos jargão no passo 2' } });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Enviar ajuste' }));
    expect(await within(pauta).findByText(/Ajuste enviado ao bot/)).toBeInTheDocument();
    expect(room.review).toHaveBeenCalledWith({ id: 'item-1', version: 1, decision: 'adjust', comment: 'Menos jargão no passo 2', reviewer: 'Victor' });

    fireEvent.click(within(pauta).getByRole('button', { name: 'Voltar ao quadro' }));
    expect(within(column('Em produção')).getByRole('article', { name: IDEA.title })).toHaveTextContent('Bot ajustando');
  });

  it('um segundo ajuste, com o bot ainda ajustando, fecha o formulário depois de gravar', async () => {
    const room = fakeRoom(resposta({ status: 'Ajustar' }));
    render(<Board roomApi={room} request={pedido('Ajustar')} />);
    fireEvent.click(await within(column('Em produção')).findByRole('button', { name: new RegExp(IDEA.title) }));
    const pauta = screen.getByRole('region', { name: IDEA.title });

    fireEvent.click(await within(pauta).findByRole('button', { name: 'Pedir ajuste' }));
    fireEvent.change(within(pauta).getByRole('textbox', { name: 'O que o bot deve ajustar?' }), { target: { value: 'Faltou o exemplo de PME' } });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Enviar ajuste' }));

    expect(await within(pauta).findByText(/Ajuste enviado ao bot/)).toBeInTheDocument();
    expect(within(pauta).queryByRole('textbox', { name: 'O que o bot deve ajustar?' })).not.toBeInTheDocument();
  });

  it('reprovar também exige o motivo, e a pauta volta para Curtidas', async () => {
    const room = fakeRoom();
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();

    fireEvent.click(within(pauta).getByRole('button', { name: 'Reprovar' }));
    fireEvent.change(within(pauta).getByRole('textbox', { name: 'Por que reprovar?' }), { target: { value: 'Fora do nosso público' } });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Confirmar reprovação' }));

    expect(await within(pauta).findByText(/Entrega reprovada\./)).toBeInTheDocument();
    expect(room.review).toHaveBeenCalledWith({ id: 'item-1', version: 1, decision: 'reject', comment: 'Fora do nosso público', reviewer: 'Victor' });
    fireEvent.click(within(pauta).getByRole('button', { name: 'Voltar ao quadro' }));
    expect(within(column('Curtidas')).getByRole('article', { name: IDEA.title })).toHaveTextContent('Entrega reprovada');
  });

  it('com opções de capa, só aprova depois de escolher uma, e a escolha vai junto', async () => {
    const room = fakeRoom(resposta({ attachments: [capa(0), capa(1)] }));
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();

    fireEvent.click(within(pauta).getByRole('button', { name: 'Aprovar' }));
    expect(within(pauta).getByRole('alert')).toHaveTextContent('Escolha a capa antes de aprovar.');
    expect(room.review).not.toHaveBeenCalled();

    fireEvent.click(within(pauta).getByRole('button', { name: 'Capa 2' }));
    fireEvent.click(within(pauta).getByRole('button', { name: 'Aprovar' }));
    await within(pauta).findByText(/Entrega aprovada\./);
    expect(room.review).toHaveBeenCalledWith(expect.objectContaining({ decision: 'approve', cover_path: 'items/lm/v1/capa-1.png' }));
  });

  it('se o bot mandou versão nova no meio, avisa e mostra a versão atual', async () => {
    const room = fakeRoom();
    room.review.mockRejectedValueOnce(new RoomApiError('versão desatualizada: você viu a versão 1, a atual é a 2', { status: 409, code: 'version_conflict' }));
    render(<Board roomApi={room} />);
    const pauta = await openDelivery();

    room.get.mockResolvedValueOnce(resposta({ version: 2, caption: 'Post novo da versão 2' }));
    fireEvent.click(within(pauta).getByRole('button', { name: 'Aprovar' }));

    expect(await within(pauta).findByRole('alert')).toHaveTextContent(/O bot mandou uma versão nova/);
    expect(await within(pauta).findByText('Post novo da versão 2')).toBeInTheDocument();
  });

  it('quem não revisa os bots lê a entrega, mas não decide', async () => {
    render(<Board roomApi={fakeRoom()} currentUser="Junior" />);
    const pauta = await openDelivery();
    expect(within(pauta).getByText('Só Victor ou Felipe decidem.')).toBeInTheDocument();
    expect(within(pauta).queryByRole('button', { name: 'Aprovar' })).not.toBeInTheDocument();
    expect(within(pauta).queryByRole('button', { name: 'Editar texto' })).not.toBeInTheDocument();
  });

  it('se a entrega não carregar, avisa e deixa tentar de novo', async () => {
    const room = fakeRoom();
    room.get.mockRejectedValueOnce(new RoomApiError('Não consegui falar com a Sala de Produção.'));
    render(<Board roomApi={room} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Ver entrega' }));
    const pauta = screen.getByRole('region', { name: IDEA.title });

    expect(await within(pauta).findByRole('alert')).toHaveTextContent('Não consegui falar com a Sala de Produção.');
    fireEvent.click(within(pauta).getByRole('button', { name: 'Tentar de novo' }));
    expect(await within(pauta).findByRole('heading', { name: 'Post' })).toBeInTheDocument();
  });

  it('entrega aprovada oferece programar a pauta', async () => {
    const onSchedule = vi.fn();
    render(<Board roomApi={fakeRoom(resposta({ status: 'Aprovado' }))} request={pedido('Aprovado')} onSchedule={onSchedule} />);
    // Espera o card chegar em Aprovadas: antes disso ele ainda vai trocar de coluna.
    const aprovada = await within(column('Aprovadas')).findByRole('article', { name: IDEA.title });
    fireEvent.click(within(aprovada).getByRole('button', { name: /BYE BYE SDR agencies/ }));
    const pauta = screen.getByRole('region', { name: IDEA.title });
    await within(pauta).findByRole('heading', { name: 'Post' });

    fireEvent.click(within(pauta).getByRole('button', { name: 'Programar' }));
    expect(onSchedule).toHaveBeenCalledWith(expect.objectContaining({ id: 'a' }));
  });
});
