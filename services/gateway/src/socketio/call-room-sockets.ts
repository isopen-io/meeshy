/**
 * LES SALLES D'APPEL SE LISENT ET SE VIDENT SANS ATTENDRE REDIS (#26465).
 *
 * `io.in(salle).fetchSockets()` interroge toute la grappe : l'adaptateur attend
 * une réponse de Redis avant de rendre même les sockets de CE nœud. Redis muet,
 * chaque candidat ICE, chaque raccroché et chaque fin d'appel attendaient
 * jusqu'à son retour, alors que les personnes concernées sont connectées ici.
 *
 * Trois questions, trois réponses :
 *  - « quelles sockets de CE nœud ? » : la lecture locale, sans réseau. C'est la
 *    bonne dès que le résultat passe par `getUserId`, qui ne connaît que les
 *    sockets de ce nœud : une socket distante lue était aussitôt écartée ;
 *  - « quelles sockets, où qu'elles soient ? » : la lecture de grappe, bornée,
 *    qui se replie sur ce nœud et DIT qu'elle n'a rien prouvé ;
 *  - « que cette salle se vide » : un ordre, jamais une lecture.
 */
import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { logger } from '../utils/logger';
import { readRoomSockets, type RoomReadIO } from './boundedRoomRead';

/** Au-delà, un raccroché paraît perdu à qui l'attend (les clients patientent 3 s). */
export const CALL_ROOM_READ_DEADLINE_MS = 1_000;

/** La surface d'`io` que ces lectures exigent : la grappe, et ce nœud seul. */
export type CallRoomReadIO<S> = RoomReadIO<S> & { readonly local: RoomReadIO<S> };

type RoomLeaveIO = { in(room: string): { socketsLeave(room: string): unknown } };
export type CallRoomLeaveIO = RoomLeaveIO & { readonly local: RoomLeaveIO };

export type ClusterRoomRead<S> = {
  readonly sockets: readonly S[];
  /** Faux : la grappe n'a pas répondu, `sockets` ne dit que ce nœud. */
  readonly proven: boolean;
};

export async function clusterRoomSockets<S>(io: CallRoomReadIO<S>, room: string): Promise<ClusterRoomRead<S>> {
  const outcome = await readRoomSockets({
    io,
    room,
    deadlineMs: CALL_ROOM_READ_DEADLINE_MS,
    onError: (error) => logger.warn('📞 Cluster room read failed — this node only', { room, error }),
    onDeadline: () => logger.warn('📞 Cluster room read timed out — this node only', { room })
  });
  if (outcome.kind === 'read') return { sockets: outcome.sockets, proven: true };
  return { sockets: await io.local.in(room).fetchSockets(), proven: false };
}

/** Les sockets de `userId` dans la salle de l'appel, telles que ce nœud les connaît. */
export async function callSocketIdsOf<S extends { readonly id: string }>(input: {
  readonly io: { readonly local: RoomReadIO<S> };
  readonly callId: string;
  readonly userId: string;
  readonly getUserId: (socketId: string) => string | undefined;
}): Promise<readonly string[]> {
  const { io, callId, userId, getUserId } = input;
  const here = await io.local.in(ROOMS.call(callId)).fetchSockets();
  return here.map((s) => s.id).filter((id) => getUserId(id) === userId);
}

/**
 * Fait sortir de la salle de l'appel toutes les sockets de `audience` : l'ordre
 * local agit tout de suite, l'ordre de grappe atteint les autres nœuds (et part
 * au retour de Redis quand il est muet). Avec l'adaptateur Redis, l'ordre de
 * grappe seul ne ferait sortir personne tant que Redis ne l'a pas relayé.
 */
const leaveCallRoom = (io: CallRoomLeaveIO, audience: string, callId: string): void => {
  io.local.in(audience).socketsLeave(ROOMS.call(callId));
  io.in(audience).socketsLeave(ROOMS.call(callId));
};

/** L'appel est fini : plus personne dans sa salle. */
export const emptyCallRoom = (io: CallRoomLeaveIO, callId: string): void =>
  leaveCallRoom(io, ROOMS.call(callId), callId);

/** Une personne quitte l'appel : ses seuls appareils sortent de la salle. */
export const evictAccountFromCallRoom = (io: CallRoomLeaveIO, callId: string, personalRoomKey: string): void =>
  leaveCallRoom(io, ROOMS.user(personalRoomKey), callId);
