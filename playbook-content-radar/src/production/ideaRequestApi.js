// Pedido ao bot Lead Magnet a partir de uma pauta curtida (quadro Lead Magnet).
// Vai pela mesma Edge Function production-room, em ações próprias
// (request_idea e idea_requests); a regra fica em
// supabase/functions/_shared/ideaRequests.ts.
import { readError, RoomApiError } from './productionRoomApi.js';

export function createIdeaRequestApi(client) {
  const call = async (body) => {
    const { data, error } = await client.functions.invoke('production-room', { body });
    if (error) throw await readError(error);
    if (!data?.ok) throw new RoomApiError(data?.error || 'O pedido não foi concluído.', { code: data?.code ?? null });
    return data;
  };
  return {
    /** Pedidos já feitos, com a entrega do bot quando houver. */
    list: () => call({ action: 'idea_requests' }),
    /** Pede ao bot Lead Magnet a nossa versão da ideia. Pedir de novo devolve o mesmo pedido. */
    request: ({ ideaId, comment = null, reviewer }) =>
      call({ action: 'request_idea', idea_id: ideaId, target_kind: 'lead_magnet', comment, reviewer }),
  };
}
