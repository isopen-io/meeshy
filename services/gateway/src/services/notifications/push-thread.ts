/**
 * LE FIL D'UNE BANNIÈRE (#10267, § 5.16.4) — deux fils, parce que les plateformes ne font pas la même chose d'un fil :
 *
 * - `threadId` : le fil d'une CONVERSATION, lu partout. iOS empile (`aps.thread-id`) ; Android et le web en font
 *   le `tag` de la bannière, et la plus récente REMPLACE la précédente (`android-push-config.ts`, `web-push-config.ts`).
 * - `apnsThreadId` : le fil « jeu », lu par iOS SEUL, qui regroupe sans remplacer. Sur Android et sur le web, un
 *   fil commun deviendrait un tag commun : l'invitation de duo de Bob effacerait celle d'Alice, et la révocation
 *   de la coque, qui annule par `notificationId`, ne retrouverait plus la bannière. Ils gardent donc le tag
 *   propre de chaque notification.
 *
 * Le reste n'a pas de fil. `groupNotifications: false` retire les deux au chokepoint (`push-delivery-preferences.ts`).
 */
import { SAFETY_ALERT_CLEARED_PUSH_TYPE, SAFETY_ALERT_PUSH_TYPE } from '@meeshy/shared/types/fall-detection';
import { CIRCLE_SIGNAL_CLEARED_PUSH_TYPE, CIRCLE_SIGNAL_PUSH_TYPE } from '@meeshy/shared/types/unwell';
import { isGameNotificationType } from '@meeshy/shared/utils/game/notifications';

export const GAME_PUSH_THREAD_ID = 'game';

export type PushThreadFields = { readonly threadId?: string; readonly apnsThreadId?: string };

export function pushThreadFields(params: {
  readonly type: string;
  readonly conversationId: string | null | undefined;
}): PushThreadFields {
  if (params.conversationId) return { threadId: params.conversationId };
  return isGameNotificationType(params.type) ? { apnsThreadId: GAME_PUSH_THREAD_ID } : {};
}

/** Le `thread-id` APNs d'une charge : le fil de sa conversation, sinon son fil iOS seul. */
export function apnsThreadIdOf(payload: PushThreadFields): string | undefined {
  return payload.threadId ?? payload.apnsThreadId;
}

const UNLOGGED_COLLAPSE_TYPES: ReadonlySet<string> = new Set([SAFETY_ALERT_PUSH_TYPE, SAFETY_ALERT_CLEARED_PUSH_TYPE, CIRCLE_SIGNAL_PUSH_TYPE, CIRCLE_SIGNAL_CLEARED_PUSH_TYPE]);

/**
 * Le `collapseId` qu'un journal du transport peut porter : celui d'une alerte de sécurité ou d'un signal de cercle, même
 * opaque, ne s'écrit jamais — il relierait les journaux d'un même émetteur d'un épisode à l'autre.
 */
export function loggableCollapseId(payload: { readonly collapseId?: string | null; readonly data?: Readonly<Record<string, string>> }): string | undefined {
  if (!payload.collapseId) return undefined;
  return UNLOGGED_COLLAPSE_TYPES.has(payload.data?.type ?? '') ? undefined : payload.collapseId;
}
