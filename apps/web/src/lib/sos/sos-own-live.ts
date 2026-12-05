import type { QueryClient } from '@tanstack/react-query';

import type { SosAck, SosAckKind, SosOwnState } from '@meeshy/shared/types/sos';
import { SOS_SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/sos-event-names';

import type { ApiResult } from '@/lib/api/http';
import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';
import { decodeSosAckReceived, decodeSosEmergencyNumberDue } from '@/lib/api/sos';
import type { SocketClient } from '@/lib/net/socket';

/**
 * **MON PROPRE SOS, SUR CET ONGLET** (#14148, SEC-01 ; accusé et escalade #21115, VIE-02) — le côté de la personne en
 * SOS : qui a vu, qui arrive, et quand le numéro d'urgence du pays est à proposer (jamais composé à sa place).
 *
 * UNE source : le cache de requêtes, sous {@link OWN_SOS_QUERY_KEY}, HORS DISQUE (#16984) : les accusés nomment mes
 * proches. `GET /me/sos` rattrape à chaque socket accrochée ; un rattrapage parti avant un événement ne l'efface pas.
 *
 * - `sos:ack-received` range l'accusé (« J'arrive » l'emporte sur « Je l'ai vu », même règle que la passerelle) et
 *   retire la proposition du numéro : quelqu'un a répondu ;
 * - `sos:emergency-number-due` dit qu'il est temps de la faire. L'instant servi, une fois passé, le dit aussi.
 *
 * Un événement sans SOS gardé ne fabrique rien : il attend le rattrapage. Le déclenchement depuis le web n'existe pas
 * encore : ce module ne fait que tenir l'état à jour pour l'onglet qui le lira.
 */
export const OWN_SOS_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'me', 'sos'] as const;

export type OwnSos = SosOwnState & { readonly emergencyNumberDue: boolean };

type Kept = { readonly state: SosOwnState; readonly emergencyNumberAnnounced: boolean } | null;

const keptOf = (client: QueryClient): Kept => client.getQueryData<Kept>(OWN_SOS_QUERY_KEY) ?? null;

const write = (client: QueryClient, next: Kept): void => {
  client.setQueryData<Kept>(OWN_SOS_QUERY_KEY, next);
};

export function ownSosOf(client: QueryClient, now: number): OwnSos | null {
  const kept = keptOf(client);
  if (kept === null || Date.parse(kept.state.expiresAt) <= now) return null;
  const dueAt = kept.state.emergencyNumberDueAt;
  const due = dueAt !== null && (kept.emergencyNumberAnnounced || Date.parse(dueAt) <= now);
  return { ...kept.state, emergencyNumberDue: due };
}

export function receiveOwnSos(client: QueryClient, state: SosOwnState | null): void {
  write(client, state === null ? null : { state, emergencyNumberAnnounced: false });
}

const ACK_RANK: Readonly<Record<SosAckKind, number>> = { seen: 0, coming: 1 };

const withAck = (acks: readonly SosAck[], ack: SosAck): readonly SosAck[] => {
  const previous = acks.find((entry) => entry.userId === ack.userId);
  if (previous !== undefined && ACK_RANK[previous.kind] >= ACK_RANK[ack.kind]) return acks;
  return [...acks.filter((entry) => entry.userId !== ack.userId), ack];
};

export function bindOwnSosLive({
  socket,
  client,
  snapshot,
  now = Date.now,
}: {
  readonly socket: SocketClient;
  readonly client: QueryClient;
  readonly snapshot: () => Promise<ApiResult<SosOwnState | null>>;
  readonly now?: () => number;
}): () => void {
  let live = true;
  let moved = false;
  const onAck = (payload: unknown): void => {
    const ack = decodeSosAckReceived(payload);
    const kept = keptOf(client);
    if (ack === null || kept === null) return;
    moved = true;
    write(client, { state: { ...kept.state, acks: withAck(kept.state.acks, ack), emergencyNumberDueAt: null }, emergencyNumberAnnounced: false });
  };
  const onEmergencyNumberDue = (payload: unknown): void => {
    const data = decodeSosEmergencyNumberDue(payload);
    const kept = keptOf(client);
    if (data === null || kept === null || kept.state.emergencyNumberDueAt === null) return;
    moved = true;
    write(client, { ...kept, emergencyNumberAnnounced: true });
  };
  socket.on(SOS_SERVER_EVENTS.SOS_ACK_RECEIVED, onAck);
  socket.on(SOS_SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE, onEmergencyNumberDue);
  snapshot().then(
    (result) => {
      if (!live || !result.ok || moved) return;
      receiveOwnSos(client, result.data !== null && Date.parse(result.data.expiresAt) > now() ? result.data : null);
    },
    () => undefined,
  );
  return () => {
    live = false;
    socket.off(SOS_SERVER_EVENTS.SOS_ACK_RECEIVED, onAck);
    socket.off(SOS_SERVER_EVENTS.SOS_EMERGENCY_NUMBER_DUE, onEmergencyNumberDue);
  };
}
