import { describe, expect, it } from 'vitest';
import {
  aiExtraSources, aiRequestBody, approvalOf, blankWorkspace, deliveryCount, initialStatus, newVersion, notesOf,
  selectedCopy, selectedCreative, studioStage, supportCount, toPayload,
} from './studioWorkspace.js';

const IDEA = {
  id: 'idea-1', title: 'Post de referência', summary: 'Texto do post original', linkedinUrl: 'https://www.linkedin.com/posts/a',
  imageUrl: 'https://cdn.test/original.png', playbookAngle: 'Nosso ângulo',
};

const workspace = (extra = {}) => ({
  ...blankWorkspace(IDEA, 'Felipe'),
  copy_variants: [
    { id: 'v1', title: 'Versão principal', text: 'Primeira versão' },
    { id: 'v2', title: 'IA • PAS', text: 'Versão da IA', ai: { framework: 'PAS' } },
  ],
  ...extra,
});

describe('o post do estúdio', () => {
  it('nasce com uma versão só, com o texto que a pauta já tinha', () => {
    const blank = blankWorkspace({ ...IDEA, finalPostText: 'Rascunho antigo' }, 'Felipe');
    expect(blank.copy_variants).toHaveLength(1);
    expect(blank.copy_variants[0]).toMatchObject({ title: 'Versão principal', text: 'Rascunho antigo', updatedBy: 'Felipe' });
  });

  it('a versão do post é a escolhida; sem escolha, a primeira', () => {
    expect(selectedCopy(workspace({ selected_copy_id: 'v2' })).id).toBe('v2');
    expect(selectedCopy(workspace({ selected_copy_id: null })).id).toBe('v1');
    expect(selectedCopy(workspace({ selected_copy_id: 'sumiu' })).id).toBe('v1');
  });

  it('sem imagem escolhida o post é só texto, mesmo havendo imagens', () => {
    const creative_variants = [{ id: 'c1', imageUrl: 'https://cdn.test/1.png' }, { id: 'c2', imageUrl: 'https://cdn.test/2.png' }];
    expect(selectedCreative(workspace({ creative_variants, selected_creative_id: 'c2' })).id).toBe('c2');
    expect(selectedCreative(workspace({ creative_variants, selected_creative_id: null }))).toBeNull();
  });

  it('versão nova parte do texto que está na tela', () => {
    const version = newVersion(workspace({ selected_copy_id: 'v2' }), 'Victor');
    expect(version).toMatchObject({ title: 'Versão 3', text: 'Versão da IA', updatedBy: 'Victor' });
    expect(version.ai).toBeUndefined();
  });
});

describe('etapa da pauta no estúdio', () => {
  it('abre na revisão só a pauta que já está para revisar', () => {
    expect(initialStatus({ ...IDEA, manualStatus: 'aprovado', computedStatus: 'aprovado', finalPostText: 'pronto' })).toBe('aprovado');
    // 'aprovado' sem material é ideia aprovada na fila, não material para revisar.
    expect(initialStatus({ ...IDEA, manualStatus: 'aprovado', computedStatus: 'aprovado' })).toBe('em_producao');
    expect(initialStatus({ ...IDEA, manualStatus: 'em_producao', computedStatus: 'em_producao', finalPostText: 'rascunho' })).toBe('em_producao');
  });

  it('mostra produção, revisão, aprovado e programado', () => {
    const cheio = workspace();
    const vazio = workspace({ copy_variants: [{ id: 'v1', title: 'Versão principal', text: '  ' }] });
    expect(studioStage(IDEA, cheio, 'em_producao')).toBe('production');
    expect(studioStage(IDEA, cheio, 'aprovado')).toBe('review');
    expect(studioStage(IDEA, vazio, 'aprovado')).toBe('production');
    expect(studioStage(IDEA, workspace({ approvals: [{ id: 'a', decision: 'approved', approver: 'Victor' }] }), 'aprovado')).toBe('approved');
    expect(studioStage({ ...IDEA, scheduledAt: '2026-12-10' }, cheio, 'em_producao')).toBe('scheduled');
  });

  it('a aprovação que vale é a última; sugestão não aprova', () => {
    const approvals = [
      { id: 'a1', decision: 'approved', approver: 'Victor' },
      { id: 'a2', decision: 'suggested', approver: 'Junior' },
    ];
    expect(approvalOf(workspace({ approvals })).id).toBe('a1');
    expect(approvalOf(workspace({ approvals: [approvals[1]] }))).toBeNull();
  });
});

describe('gravação do estúdio', () => {
  it('grava todos os campos, inclusive os que a tela não edita', () => {
    const full = workspace({
      selected_copy_id: 'v2',
      canvas_blocks: [{ id: 'b1', type: 'note', content: 'Lembrar do CTA', x: 10, y: 20 }],
      feedback: [{ id: 'f1', author: 'Victor', message: 'Bom' }],
      approvals: [{ id: 'a1', decision: 'approved' }],
      brief: { objective: 'Gerar leads', delivery: { notionMaterialUrl: 'https://notion.so/kit' } },
      creative_variants: [{ id: 'c1', imageUrl: 'https://cdn.test/1.png' }],
      selected_creative_id: 'c1',
    });
    const payload = toPayload(IDEA, full, 'Felipe', '2026-12-07T12:00:00.000Z');
    expect(payload).toMatchObject({
      idea_id: 'idea-1', selected_copy_id: 'v2', selected_creative_id: 'c1', updated_by: 'Felipe', updated_at: '2026-12-07T12:00:00.000Z',
    });
    expect(payload.canvas_blocks).toEqual(full.canvas_blocks);
    expect(payload.feedback).toEqual(full.feedback);
    expect(payload.approvals).toEqual(full.approvals);
    expect(payload.brief).toEqual(full.brief);
    expect(payload.copy_variants).toHaveLength(2);
  });

  it('sem versão escolhida grava a primeira como a do post', () => {
    expect(toPayload(IDEA, workspace({ selected_copy_id: null }), 'Felipe').selected_copy_id).toBe('v1');
  });
});

describe('o que a IA lê', () => {
  const rich = workspace({
    attachments: [{ id: 'a1', name: 'print.png', url: 'https://cdn.test/print.png' }],
    source_materials: [{ id: 's1', name: 'guia.pdf', url: 'https://cdn.test/guia.pdf' }],
    reference_links: [{ id: 'l1', url: 'https://exemplo.com/artigo' }, 'https://exemplo.com/outro'],
    canvas_blocks: [{ id: 'b1', type: 'note', content: 'Lembrar do CTA' }, { id: 'b2', type: 'image', url: 'https://cdn.test/x.png', content: 'x.png' }],
    creative_variants: [{ id: 'c1', title: 'Capa azul', description: 'Headline grande', imageUrl: 'https://cdn.test/1.png' }],
    brief: { notes: 'Tom direto', delivery: { tallyUrl: 'https://tally.so/', notionMaterialUrl: 'https://notion.so/kit', coverUrl: 'https://cdn.test/capa.png', materials: [{ id: 'm1', name: 'kit.pdf', url: 'https://cdn.test/kit.pdf' }] } },
  });

  it('manda a referência, os arquivos, os links de verdade e as anotações', () => {
    const body = aiRequestBody(IDEA, rich);
    expect(body.idea).toMatchObject({ title: 'Post de referência', summary: 'Texto do post original', playbookAngle: 'Nosso ângulo' });
    expect(body.sourceMaterials.map((m) => m.name)).toEqual(['guia.pdf', 'print.png', 'kit.pdf', 'Imagem do post original', 'Capa da entrega', 'Capa azul']);
    // O Tally genérico não é link de verdade: fica de fora.
    expect(body.contextUrls).toEqual(['https://notion.so/kit', 'https://exemplo.com/artigo', 'https://exemplo.com/outro']);
    expect(body.workspaceContext).toContain('Tom direto');
    expect(body.workspaceContext).toContain('Lembrar do CTA');
    expect(body.workspaceContext).toContain('Capa azul: Headline grande');
  });

  it('conta o material e o apoio, sem contar o Tally genérico', () => {
    expect(deliveryCount(rich)).toBe(3);
    expect(notesOf(rich).map((n) => n.content)).toEqual(['Lembrar do CTA']);
    expect(supportCount(rich)).toBe(5);
    expect(aiExtraSources(rich)).toBe(9);
    expect(aiExtraSources(workspace())).toBe(0);
  });
});
