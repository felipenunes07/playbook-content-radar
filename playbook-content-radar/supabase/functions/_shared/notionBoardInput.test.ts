import { describe, expect, it } from 'vitest';
import { BoardInputError, MAX_UPLOAD_BASE64_CHARS, parseBoardRequest } from './notionBoardInput.ts';

const ID = '3ea01014-39a4-4def-997f-77b76b069fcd';
const FILE_ID = '9b1d2c3e-4f5a-4b6c-8d7e-0f1a2b3c4d5e';
const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

const rejects = (payload: unknown, message: RegExp) => {
  expect(() => parseBoardRequest(payload)).toThrow(BoardInputError);
  expect(() => parseBoardRequest(payload)).toThrow(message);
};

describe('notionBoardInput: ação', () => {
  it('sem action é a listagem (é o que o front manda ao abrir a tela)', () => {
    expect(parseBoardRequest({ owner: 'victor' })).toEqual({ action: 'list', owner: 'victor', fields: {} });
    expect(parseBoardRequest({}).action).toBe('list');
  });

  it('recusa ação desconhecida', () => {
    rejects({ owner: 'victor', action: 'drop_everything' }, /Ação desconhecida/);
    rejects({ action: 'toString' }, /Ação desconhecida/);
    rejects({ action: 42 }, /action deve ser texto/);
  });

  it('recusa corpo que não é objeto', () => {
    rejects(null, /objeto JSON/);
    rejects([], /objeto JSON/);
    rejects('create_item', /objeto JSON/);
  });

  it('recusa outro owner', () => {
    rejects({ owner: 'outro' }, /apenas ao calendario do Victor/);
  });

  it('recusa campo que a ação não usa', () => {
    rejects({ action: 'promote_item', id: ID, owner_name: 'Outro' }, /Campo não permitido em promote_item: owner_name/);
    rejects({ action: 'list', id: ID }, /Campo não permitido/);
  });
});

describe('notionBoardInput: create_item e update_item', () => {
  it('aceita o create_item que o front manda', () => {
    const request = parseBoardRequest({ owner: 'victor', action: 'create_item', templateKey: 'linkedin_post', title: 'Post', assignedToFelipe: true });
    expect(request.fields).toEqual({ templateKey: 'linkedin_post', title: 'Post', assignedToFelipe: true });
  });

  it('create_item exige templateKey', () => {
    rejects({ action: 'create_item', title: 'Post' }, /templateKey obrigatório/);
  });

  it('aceita o update_item completo do editor', () => {
    const payload = {
      owner: 'victor', action: 'update_item', id: ID, title: 'T', status: 'In progress', templateKey: 'youtube_video',
      description: 'briefing', sections: [{ title: 'Script', prompt: '', note: '', done: false }],
      attachments: [{ url: 'https://x/y.png', name: 'y.png', type: 'image/png' }],
      assignee: 'Felipe', priority: 'Media', folder: 'YouTube', deadline: null, publishDate: '2026-12-01', contentType: 'Video',
    };
    const { owner, action, ...fields } = payload;
    expect(parseBoardRequest(payload)).toEqual({ action, owner, fields });
  });

  it('id precisa ser uuid', () => {
    rejects({ action: 'update_item', id: 'abc' }, /id deve ser um uuid/);
    rejects({ action: 'update_item', id: `${ID}' or 1=1` }, /uuid/);
    rejects({ action: 'update_item' }, /id obrigatório/);
    rejects({ action: 'promote_item', id: 123 }, /uuid/);
  });

  it('valida tipo e tamanho dos campos', () => {
    rejects({ action: 'update_item', id: ID, title: 'x'.repeat(501) }, /title passa de 500/);
    rejects({ action: 'update_item', id: ID, status: { $ne: 1 } }, /status deve ser texto/);
    rejects({ action: 'update_item', id: ID, deadline: '01/12/2026' }, /deadline deve ser uma data/);
    rejects({ action: 'update_item', id: ID, sections: 'x' }, /sections deve ser uma lista/);
    rejects({ action: 'update_item', id: ID, sections: ['x'] }, /só objetos/);
    rejects({ action: 'update_item', id: ID, attachments: Array.from({ length: 101 }, () => ({})) }, /passa de 100 itens/);
    rejects({ action: 'create_item', templateKey: 'linkedin_post', assignedToFelipe: 'sim' }, /true ou false/);
  });
});

describe('notionBoardInput: anexos', () => {
  it('aceita upload de imagem permitida', () => {
    const request = parseBoardRequest({ owner: 'victor', action: 'upload_attachment', id: ID, name: 'a.png', mimeType: 'image/png', base64: PNG_1PX });
    expect(request.fields.base64).toBe(PNG_1PX);
  });

  it('recusa mime fora da lista', () => {
    rejects({ action: 'upload_attachment', id: ID, mimeType: 'image/svg+xml', base64: PNG_1PX }, /mimeType deve ser/);
    rejects({ action: 'upload_attachment', id: ID, mimeType: 'text/html', base64: PNG_1PX }, /mimeType/);
  });

  it('recusa base64 acima de 25 MB sem decodificar', () => {
    const big = 'A'.repeat(MAX_UPLOAD_BASE64_CHARS + 4);
    rejects({ action: 'upload_attachment', id: ID, mimeType: 'image/png', base64: big }, /25 MB/);
  });

  it('recusa base64 malformado ou vazio', () => {
    rejects({ action: 'upload_attachment', id: ID, mimeType: 'image/png', base64: 'não é base64' }, /base64 inválido/);
    rejects({ action: 'upload_attachment', id: ID, mimeType: 'image/png', base64: '' }, /base64 obrigatório/);
  });

  it('delete_attachment só aceita caminho gerado pelo próprio upload', () => {
    const path = `victor-baggio/${ID}/${FILE_ID}.png`;
    expect(parseBoardRequest({ action: 'delete_attachment', path }).fields).toEqual({ path });
    rejects({ action: 'delete_attachment', path: 'victor-baggio/' }, /Caminho de anexo inválido/);
    rejects({ action: 'delete_attachment', path: `victor-baggio/../${ID}/${FILE_ID}.png` }, /inválido/);
    rejects({ action: 'delete_attachment', path: `${ID}/arquivo.pdf` }, /inválido/);
  });
});
