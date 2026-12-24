import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { CallParticipantJoinedEvent } from '@meeshy/shared/types/video-call';
import { logger } from '../utils/logger';
import type { ServerEmitSocket } from './serverEmit';

/**
 * La charge `call:participant-joined` : ce que le serveur sait de l'arrivant, plus
 * ce que l'arrivant DÉCLARE de sa connexion média (#19792). La passerelle ne peut
 * pas le déduire : après un rechargement, la ligne de participant peut être la même.
 * Mais elle peut le RÉFUTER : sur une ligne NEUVE (`rejoined` faux), le pair a déjà
 * reçu le départ et fermé sa connexion — il n'y a rien à garder, on reconstruit.
 * Aucune déclaration booléenne ⇒ charge inchangée.
 */
export function joinedEventFor(
  event: CallParticipantJoinedEvent,
  declared: { readonly mediaConnectionKept?: unknown },
  row: { readonly rejoined?: boolean }
): CallParticipantJoinedEvent {
  const { mediaConnectionKept } = declared;
  if (typeof mediaConnectionKept !== 'boolean') return event;
  return { ...event, mediaConnectionKept: mediaConnectionKept && row.rejoined === true };
}

/**
 * Diffuse l'arrivée à chaque AUTRE socket de la salle, avec des identifiants TURN
 * propres à son utilisateur (§3.4). `getUserId` résout via la connectionMap :
 * les `RemoteSocket` de `fetchSockets()` ne portent aucune propriété serveur, et
 * une config STUN seule ne traverse pas un NAT symétrique — on saute alors.
 */
export function announceParticipantJoined(args: {
  readonly sockets: ReadonlyArray<ServerEmitSocket & { readonly id: string }>;
  readonly joinerSocketId: string;
  readonly getUserId: (socketId: string) => string | undefined;
  readonly generateIceServers: (userId: string) => RTCIceServer[];
  readonly event: CallParticipantJoinedEvent;
}): void {
  for (const remoteSocket of args.sockets) {
    if (remoteSocket.id === args.joinerSocketId) continue;
    const remoteUserId = args.getUserId(remoteSocket.id);
    if (!remoteUserId) {
      logger.warn('⚠️ Skipping participant-joined push — remote socket has no userId in connectionMap', { socketId: remoteSocket.id });
      continue;
    }
    remoteSocket.emit(CALL_EVENTS.PARTICIPANT_JOINED, {
      ...args.event,
      iceServers: args.generateIceServers(remoteUserId)
    });
  }
}
