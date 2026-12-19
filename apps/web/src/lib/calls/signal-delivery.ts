import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { decodeAck } from './call-decode';
import type { CallTransport } from './call-transport';
import type { SignalDelivery } from './peer-link';

/** L'attente de l'accusé d'une description SDP (iOS `emitCallSignalWithAck`, 3 s) : au-delà, le lien la renvoie. */
export const SIGNAL_ACK_TIMEOUT_MS = 3_000;

/**
 * Émet une offre ou une réponse sur `call:signal` et rend ce que la passerelle en a dit (#24461).
 * Seul `success: true` vaut livraison, comme `MessageSocketManager.ackSucceeded` : la passerelle
 * répond `success: false` quand le pair n'a plus de socket (le signal part en tampon) précisément
 * pour que l'émetteur renvoie. Délai dépassé, accusé illisible ou connexion absente : `lost`.
 */
export async function deliverDescription(transport: CallTransport | null, payload: unknown): Promise<SignalDelivery> {
  if (transport === null) return 'lost';
  try {
    return decodeAck(await transport.request(CLIENT_EVENTS.CALL_SIGNAL, payload, SIGNAL_ACK_TIMEOUT_MS)).ok ? 'acked' : 'lost';
  } catch {
    return 'lost';
  }
}
