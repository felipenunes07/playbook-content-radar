// Validação da entrada da Edge Function notion-development-board.
//
// A função usa a service key e ainda não exige login (o login por PIN vem numa
// fase própria). Enquanto isso, ela só aceita as ações que o front usa, com os
// campos que cada ação usa, nos tipos e tamanhos esperados. Qualquer outra coisa
// é recusada com 400 antes de tocar no banco ou no Storage.

export class BoardInputError extends Error {}

export const MAX_UPLOAD_BASE64_CHARS = 25 * 1024 * 1024;
export const ALLOWED_UPLOAD_MIME = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export const ATTACHMENT_PREFIX = 'victor-baggio/';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;
const ATTACHMENT_PATH = /^victor-baggio\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|png|webp|gif)$/i;
const MAX_LIST_ITEMS = 100;
const MAX_LIST_JSON_CHARS = 200_000;

// Campos aceitos por ação. `owner` e `action` valem para todas.
const FIELDS: Record<string, string[]> = {
  list: [],
  create_item: ['templateKey', 'title', 'assignedToFelipe', 'priority', 'deadline', 'folder', 'assignee'],
  update_item: ['id', 'title', 'status', 'templateKey', 'description', 'sections', 'attachments', 'assignee', 'priority', 'folder', 'deadline', 'publishDate', 'contentType'],
  promote_item: ['id'],
  upload_attachment: ['id', 'name', 'mimeType', 'base64'],
  delete_attachment: ['path'],
};

export type BoardAction = keyof typeof FIELDS;
export type BoardRequest = { action: BoardAction; owner: string; fields: Record<string, any> };

function fail(message: string): never {
  throw new BoardInputError(message);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown, field: string, max: number) {
  if (typeof value !== 'string') fail(`${field} deve ser texto`);
  if (value.length > max) fail(`${field} passa de ${max} caracteres`);
  return value;
}

function uuid(value: unknown, field = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) fail(`${field} deve ser um uuid`);
  return value;
}

function optionalDate(value: unknown, field: string) {
  if (value === null || value === '') return value;
  if (typeof value !== 'string' || !ISO_DATE.test(value)) fail(`${field} deve ser uma data AAAA-MM-DD`);
  return value;
}

function objectList(value: unknown, field: string) {
  if (!Array.isArray(value)) fail(`${field} deve ser uma lista`);
  if (value.length > MAX_LIST_ITEMS) fail(`${field} passa de ${MAX_LIST_ITEMS} itens`);
  if (!value.every(isPlainObject)) fail(`${field} deve conter só objetos`);
  if (JSON.stringify(value).length > MAX_LIST_JSON_CHARS) fail(`${field} é grande demais`);
  return value;
}

const CHECKS: Record<string, (value: unknown) => unknown> = {
  id: (value) => uuid(value),
  templateKey: (value) => text(value, 'templateKey', 64),
  title: (value) => text(value, 'title', 500),
  status: (value) => text(value, 'status', 64),
  description: (value) => text(value, 'description', 50_000),
  sections: (value) => objectList(value, 'sections'),
  attachments: (value) => objectList(value, 'attachments'),
  assignee: (value) => text(value, 'assignee', 120),
  folder: (value) => text(value, 'folder', 120),
  contentType: (value) => text(value, 'contentType', 64),
  // Texto livre curto: linhas antigas podem ter prioridade fora de Alta/Media/Baixa
  // e reabrir/salvar o card não pode quebrar por isso.
  priority: (value) => text(value, 'priority', 32),
  deadline: (value) => optionalDate(value, 'deadline'),
  publishDate: (value) => optionalDate(value, 'publishDate'),
  assignedToFelipe: (value) => {
    if (typeof value !== 'boolean') fail('assignedToFelipe deve ser true ou false');
    return value;
  },
  name: (value) => text(value, 'name', 255),
  mimeType: (value) => {
    if (!ALLOWED_UPLOAD_MIME.includes(value as typeof ALLOWED_UPLOAD_MIME[number])) {
      fail(`mimeType deve ser ${ALLOWED_UPLOAD_MIME.join(', ')}`);
    }
    return value;
  },
  base64: (value) => {
    if (typeof value !== 'string' || !value) fail('base64 obrigatório');
    if (value.length > MAX_UPLOAD_BASE64_CHARS) fail('O arquivo passa de 25 MB');
    if (value.length % 4 !== 0 || !BASE64.test(value)) fail('base64 inválido');
    return value;
  },
  path: (value) => {
    if (typeof value !== 'string' || !ATTACHMENT_PATH.test(value)) fail('Caminho de anexo inválido');
    return value;
  },
};

const REQUIRED: Record<string, string[]> = {
  create_item: ['templateKey'],
  update_item: ['id'],
  promote_item: ['id'],
  upload_attachment: ['id', 'mimeType', 'base64'],
  delete_attachment: ['path'],
};

export function parseBoardRequest(payload: unknown): BoardRequest {
  if (!isPlainObject(payload)) fail('Corpo da requisição deve ser um objeto JSON');

  const rawAction = payload.action;
  if (rawAction !== undefined && typeof rawAction !== 'string') fail('action deve ser texto');
  const action = (rawAction || 'list') as BoardAction;
  if (!Object.hasOwn(FIELDS, action)) fail(`Ação desconhecida: ${String(rawAction).slice(0, 64)}`);

  const owner = payload.owner === undefined ? 'victor' : payload.owner;
  if (owner !== 'victor') fail('Por enquanto a aba esta conectada apenas ao calendario do Victor');

  const allowed = FIELDS[action];
  const fields: Record<string, any> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === 'action' || key === 'owner') continue;
    if (!allowed.includes(key)) fail(`Campo não permitido em ${action}: ${key.slice(0, 64)}`);
    fields[key] = CHECKS[key](value);
  }
  for (const key of REQUIRED[action] || []) {
    if (fields[key] === undefined) fail(`${key} obrigatório em ${action}`);
  }

  return { action, owner, fields };
}
