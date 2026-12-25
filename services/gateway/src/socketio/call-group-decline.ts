import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { MeeshyIOServer } from './typed-socket';
import type { PushNotificationService } from '../services/PushNotificationService';
import { buildCallSilentPush } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';
import { clusterRoomSockets } from './call-room-sockets';

/**
 * UN REFUS QUI LAISSE L'APPEL VIVRE (#25563). Refuser un appel de GROUPE — en
 * membre ou en invitée — ne termine pas l'appel : ni `call:ended` ni
 * `call_cancel` ne partent par le chemin terminal, et un autre appareil du
 * MÊME compte sonnerait jusqu'à son délai. Le refus ne parle donc qu'à ce
 * compte : `call_cancel` vers son seul compte (socket jamais montée ou montée,
 * iOS et Android coupent la sonnerie sur cette push), la push disant « refusé
 * ailleurs » dans un champ additif que l'ancien client ignore (#9223).
 *
 * Sur la SOCKET, `call:ended` ne part que vers les appareils du compte qui
 * SONNENT dans la room de l'appel (iOS et le web la rejoignent dès la
 * sonnerie, #24453) — jamais vers toute la room `user:<id>`. Pour un client
 * livré, `call:ended` veut dire « fini » : l'en-tête iOS d'une conversation de
 * groupe efface sa pastille « Rejoindre » dès qu'il le reçoit
 * (`ConversationHeaderCallButton`), alors que l'appel continue pour les autres.
 * `call:already-answered` n'est pas un substitut : Android le replie en
 * raccroché distant sans regarder son `callId`, et couperait l'appel qu'il
 * tient (#9223). Best-effort : rien ne casse l'acquittement du refus.
 */
export async function silenceDecliningAccountDevices(
  deps: { readonly io: MeeshyIOServer; readonly pushService: () => Pick<PushNotificationService, 'sendToUser'> | null },
  call: { readonly callId: string; readonly userId: string }
): Promise<void> {
  const { callId, userId } = call;
  try {
    const ringing = (await clusterRoomSockets(deps.io, ROOMS.user(userId))).sockets
      .filter((accountSocket) => accountSocket.rooms.has(ROOMS.call(callId)))
      .map((accountSocket) => accountSocket.id);
    if (ringing.length > 0) deps.io.to(ringing).emit(CALL_EVENTS.ENDED, { callId, duration: 0, reason: 'rejected' });
  } catch (error) {
    logger.error('ringing sockets lookup failed for a decline — push still sent', { callId, userId, error });
  }
  // Détachée : l'accusé du refus n'attend pas le fournisseur de push.
  void (async () => deps.pushService()?.sendToUser(
    buildCallSilentPush({ userId, type: 'call_cancel', callId, reason: 'declined_elsewhere' })
  ))().catch((error: unknown) => {
    logger.error('call_cancel push failed for a decline — acknowledgement unaffected', { callId, userId, error });
  });
}

/**
 * Un départ de groupe est un REFUS quand le client le dit (`rejected`) depuis
 * une ligne qui n'a jamais décroché : iOS et le web rejoignent la room dès la
 * SONNERIE (#24453, #24484), donc leur refus passe par le départ et non par le
 * refus avant jointure. Même lecture que l'appelé qui refuse un appel à deux
 * (`calleeWhoRefused`, #25502) : une ligne qui porte `answeredAt` a décroché,
 * et l'initiateur ne refuse pas son propre appel.
 */
export const leaveIsRefusal = (
  reason: string | undefined,
  leaverLine: { readonly role?: string | null; readonly answeredAt?: Date | null } | null | undefined
): boolean => reason === 'rejected' && !!leaverLine && leaverLine.role !== 'initiator' && !leaverLine.answeredAt;
