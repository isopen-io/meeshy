import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import type { MeeshyIOServer } from './typed-socket';
import type { PushNotificationService } from '../services/PushNotificationService';
import { buildCallSilentPush } from '../services/call-push-mirroring';
import { logger } from '../utils/logger';

/**
 * Refuser un appel de GROUPE avant de l'avoir rejoint laisse l'appel vivre
 * pour les autres : ni `call:ended` ni `call_cancel` ne partent (#25563), et un
 * autre appareil du MÊME compte sonnerait jusqu'à son délai. Le refus ne parle
 * qu'à ce compte : `call:ended` vers sa room `user:<id>` (socket montée) et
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
    logger.error('call_cancel push failed for a group decline — acknowledgement unaffected', { callId, userId, error });
  }
}
