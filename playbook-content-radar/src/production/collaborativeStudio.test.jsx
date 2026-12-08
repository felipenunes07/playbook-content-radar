/* @vitest-environment jsdom */
import '@testing-library/jest-dom/vitest';
import React, { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CollaborativeStudioModal from './CollaborativeStudioModal.jsx';

afterEach(cleanup);

const IDEA = {
  id: 'idea-1', title: 'We are a 20-person AI-native services company', category: 'IA', sourceAuthor: 'Dan Rosenthal',
  authorHeadline: 'Founder', linkedinUrl: 'https://www.linkedin.com/posts/a', summary: 'Texto do post original',
  imageUrl: 'https://cdn.test/original.png', manualStatus: 'em_producao', computedStatus: 'em_producao',
};

// Linha de idea_development_workspaces como o banco devolve.
const linha = (extra = {}) => ({
  idea_id: 'idea-1',
  copy_variants: [
    { id: 'v1', title: 'Versão principal', text: 'Nosso post, primeira versão.', updatedBy: 'Felipe', updatedAt: '2026-12-07T12:00:00Z' },
    { id: 'v2', title: 'IA • PAS', text: 'Versão que a IA escreveu.', ai: { outcome: 'Gerar leads', framework: 'PAS', hook: 'Você ainda faz isso à mão?' } },
  ],
  selected_copy_id: 'v1',
  creative_variants: [
    { id: 'c1', title: 'Criativo 1', imageUrl: 'https://cdn.test/criativo-1.png', path: 'idea-1/criativo-1.png' },
    { id: 'c2', title: 'Criativo 2', imageUrl: 'https://cdn.test/criativo-2.png', path: 'idea-1/criativo-2.png' },
  ],
  selected_creative_id: 'c1',
  attachments: [], source_materials: [], reference_links: [], feedback: [], approvals: [],
  canvas_blocks: [{ id: 'b1', type: 'note', content: 'Lembrar do CTA', x: 10, y: 20 }],
  brief: { notes: 'Tom direto', delivery: { tallyUrl: 'https://tally.so/', notionMaterialUrl: '', coverUrl: '', coverPath: '', materials: [] } },
  updated_by: 'Felipe',
  ...extra,
});

// Supabase falso: uma linha no banco, o Storage e a função de IA.
function fakeClient({ row = linha(), ai = null, saveError = null } = {}) {
  const table = {
    select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: row, error: null }) }) }),
    upsert: vi.fn(async () => ({ error: saveError })),
  };
  const channel = { on: () => channel, subscribe: () => channel };
  const bucket = {
    upload: vi.fn(async () => ({ error: null })),
    getPublicUrl: (path) => ({ data: { publicUrl: `https://cdn.test/${path}` } }),
    remove: vi.fn(async () => ({ error: null })),
  };
  return {
    from: () => table,
    channel: () => channel,
    removeChannel: vi.fn(),
    functions: { invoke: vi.fn(async () => ai || { data: null, error: new Error('IA fora do ar') }) },
    storage: { from: () => bucket },
    table,
    bucket,
  };
}

function Studio({ client, idea = IDEA, currentUser = 'Felipe', onClose = () => {}, onSchedule = () => {}, addToast = () => {}, onState = () => {} }) {
  const [state, setState] = useState({ ideas: [idea] });
  const updateState = (updater) => setState((previous) => {
    const next = typeof updater === 'function' ? updater(previous) : updater;
    onState(next.ideas[0]);
    return next;
  });
  return (
    <CollaborativeStudioModal
      idea={state.ideas[0]}
      currentUser={currentUser}
      client={client}
      onClose={onClose}
      onSchedule={onSchedule}
      updateState={updateState}
      addToast={addToast}
    />
  );
}

const nossoPost = () => screen.findByRole('region', { name: 'Nosso post' });
const texto = async () => within(await nossoPost()).getByRole('textbox', { name: 'Texto do post' });
const ultimaGravacao = (client) => client.table.upsert.mock.calls.at(-1)[0];

describe('estúdio numa tela só', () => {
  it('mostra o post de referência e o nosso post lado a lado, sem abas', async () => {
    render(<Studio client={fakeClient()} />);
    const nosso = await nossoPost();
    expect(within(nosso).getByRole('textbox', { name: 'Texto do post' })).toHaveValue('Nosso post, primeira versão.');
    // A imagem escolhida aparece dentro do post, como vai sair.
    expect(within(nosso).getByRole('img', { name: 'Criativo 1' })).toHaveAttribute('src', 'https://cdn.test/criativo-1.png');

    const referencia = screen.getByRole('complementary', { name: 'Post de referência' });
    expect(within(referencia).getByText('Dan Rosenthal')).toBeInTheDocument();
    expect(within(referencia).getByText('Texto do post original')).toBeInTheDocument();
    expect(within(referencia).getByRole('link', { name: /Ver original/ })).toHaveAttribute('href', IDEA.linkedinUrl);

    for (const aba of ['Visão geral', 'Copies', 'Criativos', 'Preview e aprovação', 'Canvas']) {
      expect(screen.queryByRole('button', { name: aba })).not.toBeInTheDocument();
    }
  });

  it('pauta nova abre com o post em branco e o convite para subir a imagem', async () => {
    render(<Studio client={fakeClient({ row: null })} />);
    expect(await texto()).toHaveValue('');
    expect(within(await nossoPost()).getByLabelText('Adicionar imagem')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Enviar para revisão' })).toBeDisabled();
  });
});

describe('texto do post', () => {
  it('editar e salvar grava o texto novo e não apaga o que a tela não mostra', async () => {
    const client = fakeClient();
    const onState = vi.fn();
    render(<Studio client={client} onState={onState} />);
    fireEvent.change(await texto(), { target: { value: 'Texto revisado pelo Felipe.' } });
    expect(screen.getByRole('status')).toHaveTextContent('Alterações não salvas');

    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalledTimes(1));
    const gravado = ultimaGravacao(client);
    expect(gravado.copy_variants[0]).toMatchObject({ id: 'v1', text: 'Texto revisado pelo Felipe.', updatedBy: 'Felipe' });
    expect(gravado.canvas_blocks).toEqual([{ id: 'b1', type: 'note', content: 'Lembrar do CTA', x: 10, y: 20 }]);
    expect(gravado.brief.notes).toBe('Tom direto');
    expect(gravado.selected_creative_id).toBe('c1');
    expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ finalPostText: 'Texto revisado pelo Felipe.', manualStatus: 'em_producao' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Tudo salvo'));
  });

  it('trocar de versão mostra o texto dela e o raciocínio da IA', async () => {
    render(<Studio client={fakeClient()} />);
    const nosso = await nossoPost();
    fireEvent.click(within(nosso).getByRole('button', { name: 'IA • PAS' }));
    expect(within(nosso).getByRole('textbox', { name: 'Texto do post' })).toHaveValue('Versão que a IA escreveu.');
    expect(within(nosso).getByText('Você ainda faz isso à mão?')).toBeInTheDocument();
  });

  it('versão nova parte do texto atual e vira a do post', async () => {
    const client = fakeClient();
    render(<Studio client={client} />);
    const nosso = await nossoPost();
    fireEvent.click(within(nosso).getByRole('button', { name: 'Nova versão' }));
    expect(within(nosso).getByRole('textbox', { name: 'Nome da versão' })).toHaveValue('Versão 3');
    expect(within(nosso).getByRole('textbox', { name: 'Texto do post' })).toHaveValue('Nosso post, primeira versão.');
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    const gravado = ultimaGravacao(client);
    expect(gravado.copy_variants).toHaveLength(3);
    expect(gravado.selected_copy_id).toBe(gravado.copy_variants[2].id);
  });

  it('escrever com IA cria uma versão com o texto da IA e já salva', async () => {
    const client = fakeClient({ ai: { data: { success: true, result: { post: 'Post escrito pela IA.', framework: 'AIDA', outcome: 'Gerar leads', hook: 'Pare de adivinhar.' } }, error: null } });
    render(<Studio client={client} />);
    const nosso = await nossoPost();
    fireEvent.click(within(nosso).getByRole('button', { name: 'Escrever com IA' }));
    await waitFor(() => expect(within(nosso).getByRole('textbox', { name: 'Texto do post' })).toHaveValue('Post escrito pela IA.'));
    expect(client.functions.invoke).toHaveBeenCalledWith('generate-linkedin-copy', {
      body: expect.objectContaining({ idea: expect.objectContaining({ summary: 'Texto do post original' }), workspaceContext: expect.stringContaining('Lembrar do CTA') }),
    });
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    expect(ultimaGravacao(client).copy_variants.at(-1)).toMatchObject({ text: 'Post escrito pela IA.', ai: expect.objectContaining({ framework: 'AIDA' }) });
  });

  it('se a IA falha, avisa e deixa o texto como estava', async () => {
    const addToast = vi.fn();
    render(<Studio client={fakeClient()} addToast={addToast} />);
    const nosso = await nossoPost();
    fireEvent.click(within(nosso).getByRole('button', { name: 'Escrever com IA' }));
    await waitFor(() => expect(addToast).toHaveBeenCalledWith(expect.stringContaining('IA fora do ar'), 'error'));
    expect(within(nosso).getByRole('textbox', { name: 'Texto do post' })).toHaveValue('Nosso post, primeira versão.');
  });
});

describe('imagem do post', () => {
  it('escolher outra imagem troca a do post', async () => {
    const client = fakeClient();
    render(<Studio client={client} />);
    const nosso = await nossoPost();
    fireEvent.click(screen.getByRole('button', { name: 'Usar Criativo 2' }));
    expect(within(nosso).getByRole('img', { name: 'Criativo 2' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    expect(ultimaGravacao(client).selected_creative_id).toBe('c2');
  });

  it('tirar a imagem deixa o post só com texto', async () => {
    const client = fakeClient();
    render(<Studio client={client} />);
    const nosso = await nossoPost();
    fireEvent.click(within(nosso).getByRole('button', { name: 'Tirar a imagem do post' }));
    expect(within(nosso).queryByRole('img', { name: 'Criativo 1' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    expect(ultimaGravacao(client).selected_creative_id).toBeNull();
    expect(ultimaGravacao(client).creative_variants).toHaveLength(2);
  });

  it('subir uma imagem manda para o Storage e ela entra no post', async () => {
    const client = fakeClient({ row: null });
    render(<Studio client={client} />);
    const nosso = await nossoPost();
    const arquivo = new File(['png'], 'Capa nova.png', { type: 'image/png' });
    fireEvent.change(within(nosso).getByLabelText('Adicionar imagem'), { target: { files: [arquivo] } });
    await waitFor(() => expect(client.bucket.upload).toHaveBeenCalledTimes(1));
    expect(client.bucket.upload.mock.calls[0][0]).toMatch(/^idea-1\/.*creative-Capa-nova\.png$/);
    expect(await within(nosso).findByRole('img', { name: 'Imagem 1' })).toBeInTheDocument();
  });
});

describe('andamento da pauta', () => {
  it('enviar para revisão grava a pauta como pronta para o Victor', async () => {
    const client = fakeClient();
    const onState = vi.fn();
    render(<Studio client={client} onState={onState} />);
    await nossoPost();
    fireEvent.click(screen.getByRole('button', { name: 'Enviar para revisão' }));
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ manualStatus: 'aprovado' })));
    expect(await screen.findByText('Para revisar')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Enviar para revisão' })).not.toBeInTheDocument();
  });

  it('na revisão, salvar um ajuste não tira a pauta da revisão', async () => {
    const client = fakeClient();
    const onState = vi.fn();
    const idea = { ...IDEA, manualStatus: 'aprovado', computedStatus: 'aprovado', finalPostText: 'Nosso post, primeira versão.' };
    render(<Studio client={client} idea={idea} currentUser="Victor" onState={onState} />);
    fireEvent.change(await texto(), { target: { value: 'Ajuste do Victor.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(onState).toHaveBeenLastCalledWith(expect.objectContaining({ manualStatus: 'aprovado', finalPostText: 'Ajuste do Victor.' })));
  });

  it('o Victor aprova e daí programa a publicação', async () => {
    const client = fakeClient();
    const onSchedule = vi.fn();
    const idea = { ...IDEA, manualStatus: 'aprovado', computedStatus: 'aprovado', finalPostText: 'Nosso post, primeira versão.' };
    render(<Studio client={client} idea={idea} currentUser="Victor" onSchedule={onSchedule} />);
    await nossoPost();
    fireEvent.click(screen.getByRole('button', { name: 'Aprovar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    expect(ultimaGravacao(client).approvals.at(-1)).toMatchObject({ decision: 'approved', approver: 'Victor', copyId: 'v1', creativeId: 'c1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Programar publicação' }));
    await waitFor(() => expect(onSchedule).toHaveBeenCalledWith(expect.objectContaining({ id: 'idea-1' })));
  });

  it('quem não revisa não vê o botão de aprovar', async () => {
    const idea = { ...IDEA, manualStatus: 'aprovado', computedStatus: 'aprovado', finalPostText: 'Nosso post, primeira versão.' };
    render(<Studio client={fakeClient()} idea={idea} currentUser="Junior" />);
    await nossoPost();
    expect(screen.queryByRole('button', { name: 'Aprovar' })).not.toBeInTheDocument();
    expect(screen.getByText('Só Victor ou Felipe aprovam.')).toBeInTheDocument();
  });
});

describe('fechar o estúdio', () => {
  it('fechar com alteração salva antes de sair', async () => {
    const client = fakeClient();
    const onClose = vi.fn();
    render(<Studio client={client} onClose={onClose} />);
    fireEvent.change(await texto(), { target: { value: 'Mudei e fechei sem salvar.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(ultimaGravacao(client).copy_variants[0].text).toBe('Mudei e fechei sem salvar.');
  });

  it('se não conseguir salvar, não fecha e avisa', async () => {
    const client = fakeClient({ saveError: { message: 'offline' } });
    const onClose = vi.fn();
    render(<Studio client={client} onClose={onClose} />);
    fireEvent.change(await texto(), { target: { value: 'Mudança que não grava.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Não consegui salvar');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('sem alteração fecha direto, sem gravar', async () => {
    const client = fakeClient();
    const onClose = vi.fn();
    render(<Studio client={client} onClose={onClose} />);
    await nossoPost();
    fireEvent.click(screen.getByRole('button', { name: 'Voltar' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(client.table.upsert).not.toHaveBeenCalled();
  });
});

describe('teclado', () => {
  it('Tab no último botão volta para o primeiro: o foco não sai do estúdio', async () => {
    render(<Studio client={fakeClient()} />);
    await nossoPost();
    const primeiro = screen.getByRole('button', { name: 'Voltar' });
    const ultimo = screen.getByRole('button', { name: 'Enviar para revisão' });
    ultimo.focus();
    fireEvent.keyDown(ultimo, { key: 'Tab' });
    expect(primeiro).toHaveFocus();
    fireEvent.keyDown(primeiro, { key: 'Tab', shiftKey: true });
    expect(ultimo).toHaveFocus();
  });
});

describe('passos do lead magnet', () => {
  it('material, post do LinkedIn e capa aparecem abertos, numerados, nessa ordem', async () => {
    render(<Studio client={fakeClient()} />);
    await nossoPost();
    const passos = screen.getAllByRole('region', { name: /^Passo \d/ });
    expect(passos.map((p) => p.getAttribute('aria-label')))
      .toEqual(['Passo 1: Material do lead magnet', 'Passo 2: Post do LinkedIn', 'Passo 3: Capa e imagens']);
    expect(within(passos[0]).getByLabelText('Link do material (Notion)')).toBeInTheDocument();
    expect(within(passos[0]).getByLabelText('Formulário de entrega (Tally)')).toBeInTheDocument();
    expect(within(passos[1]).getByRole('textbox', { name: 'Texto do post' })).toBeInTheDocument();
    expect(within(passos[1]).getByRole('button', { name: /Escrever com IA/ })).toBeInTheDocument();
    expect(within(passos[2]).getByLabelText(/Subir a capa/)).toBeInTheDocument();
    expect(within(passos[2]).getByLabelText(/Subir imagem do post/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Material do lead magnet/ })).not.toBeInTheDocument();
  });
});

describe('material, apoio e comentários', () => {
  it('apoio e comentários ficam recolhidos e dizem quanto têm', async () => {
    render(<Studio client={fakeClient()} />);
    await nossoPost();
    // A anotação do canvas antigo conta como apoio e continua visível ao abrir.
    const apoio = screen.getByRole('button', { name: /Apoio para a IA/ });
    expect(apoio).toHaveTextContent('1');
    fireEvent.click(apoio);
    expect(screen.getByText('Lembrar do CTA')).toBeInTheDocument();
  });

  it('o link do material no Notion é gravado na entrega', async () => {
    const client = fakeClient();
    render(<Studio client={client} />);
    await nossoPost();
    fireEvent.change(screen.getByLabelText('Link do material (Notion)'), { target: { value: 'https://www.notion.so/kit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    expect(ultimaGravacao(client).brief).toMatchObject({ notes: 'Tom direto', delivery: { notionMaterialUrl: 'https://www.notion.so/kit' } });
  });

  it('link de apoio inválido não entra', async () => {
    const client = fakeClient();
    render(<Studio client={client} />);
    await nossoPost();
    fireEvent.click(screen.getByRole('button', { name: /Apoio para a IA/ }));
    fireEvent.change(screen.getByLabelText('Link de apoio'), { target: { value: 'não é link' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar link' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Cole um link que comece com http');
    fireEvent.change(screen.getByLabelText('Link de apoio'), { target: { value: 'https://exemplo.com/artigo' } });
    fireEvent.click(screen.getByRole('button', { name: 'Adicionar link' }));
    expect(screen.getByRole('link', { name: /exemplo\.com/ })).toHaveAttribute('href', 'https://exemplo.com/artigo');
  });

  it('comentar guarda quem escreveu', async () => {
    const client = fakeClient();
    render(<Studio client={client} currentUser="Victor" />);
    await nossoPost();
    fireEvent.click(screen.getByRole('button', { name: /Comentários/ }));
    fireEvent.change(screen.getByLabelText('Novo comentário'), { target: { value: 'Troca o gancho.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Comentar' }));
    expect(screen.getByText('Troca o gancho.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Salvar' }));
    await waitFor(() => expect(client.table.upsert).toHaveBeenCalled());
    expect(ultimaGravacao(client).feedback.at(-1)).toMatchObject({ author: 'Victor', message: 'Troca o gancho.' });
  });
});
