// O kanban do Desenvolvimento (notion-development-board) não lista os itens dos
// bots: eles são revisados na Sala de Produção (production-room).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const source = readFileSync(fileURLToPath(new URL('../notion-development-board/index.ts', import.meta.url)), 'utf8');

describe('notion-development-board ignora itens dos bots', () => {
  it('a listagem de content_production_items filtra origin_bot vazio', () => {
    const fn = source.slice(source.indexOf('async function listProductionRows'), source.indexOf('async function createProductionItem'));
    expect(fn).toContain(".from('content_production_items')");
    expect(fn).toContain(".is('origin_bot', null)");
  });
});
