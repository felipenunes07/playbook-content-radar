// Cliente da Edge Function production-room (chave anon, como o
// notion-development-board). A tela só fala com o banco por aqui; a decisão é
// gravada pela função, nunca direto do navegador.

export class RoomApiError extends Error {
  constructor(message, { status = 0, code = null } = {}) {
    super(message);
    this.name = 'RoomApiError';
    this.status = status;
    this.code = code;
  }
}

export async function readError(error) {
  // supabase-js põe a Response em error.context quando a função responde != 2xx.
  const response = error?.context;
  let body = null;
  if (response && typeof response.json === 'function') {
    try {
      body = await response.clone().json();
    } catch {
      body = null;
    }
  }
  return new RoomApiError(body?.error || error?.message || 'Não consegui falar com a Sala de Produção.', {
    status: response?.status ?? 0,
    code: body?.code ?? null,
  });
}

export function createProductionRoomApi(client) {
  const call = async (body) => {
    const { data, error } = await client.functions.invoke('production-room', { body });
    if (error) throw await readError(error);
    if (!data?.ok) throw new RoomApiError(data?.error || 'A operação não foi concluída.', { code: data?.code ?? null });
    return data;
  };
  return {
    list: (filters = {}) => call({ action: 'list', ...filters }),
    get: (id) => call({ action: 'get', id }),
    review: (payload) => call({ action: 'review', ...payload }),
    requestDerivative: (payload) => call({ action: 'request_derivative', ...payload }),
    notifyRequest: (payload) => call({ action: 'notify_request', ...payload }),
    news: (since) => call({ action: 'news', since }),
    edit: (payload) => call({ action: 'edit', ...payload }),
  };
}
