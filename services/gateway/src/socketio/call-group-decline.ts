import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { MeeshyIOServer } from './typed-socket';
import type { PushNotificationService } from '../services/PushNotificationService';
import { buildCallSilentPush } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';

/**
 * UN REFUS QUI LAISSE L'APPEL VIVRE (#25563). Refuser un appel de GROUPE — en
 * membre ou en invitée — ne termine pas l'appel : ni `call:ended` ni
 * `call_cancel` ne partent par le chemin terminal, et un autre appareil du
 * MÊME compte sonnerait jusqu'à son délai. Le refus ne parle donc qu'à ce
 * compte : `call:ended` vers sa room `user:<id>` (socket montée) et
 * `call_cancel` vers son seul compte (socket jamais montée), la push disant
 * « refusé ailleurs » dans un champ additif que l'ancien client ignore (#9223).
 * Best-effort : rien ne casse l'acquittement du refus.
 */
export async function silenceDecliningAccountDevices(
  deps: { readonly io: MeeshyIOServer; readonly pushService: () => Pick<PushNotificationService, 'sendToUser'> | null },
  call: { readonly callId: string; readonly userId: string }
): Promise<void> {
  const { callId, userId } = call;
  deps.io.to(ROOMS.user(userId)).emit(CALL_EVENTS.ENDED, { callId, duration: 0, reason: 'rejected' });
  try {
    await deps.pushService()?.sendToUser(
      buildCallSilentPush({ userId, type: 'call_cancel', callId, reason: 'declined_elsewhere' })
    );
  } catch (error) {
    logger.error('call_cancel push failed for a decline — acknowledgement unaffected', { callId, userId, error });
  }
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
