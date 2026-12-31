/**
 * Les préférences de l'utilisateur, appliquées au chokepoint de `PushNotificationService.sendToUser` — extraites
 * de ce service (#10267) pour qu'il repasse sous le seuil de taille avant d'y ajouter le filtre de routage.
 * Comportement inchangé : `PushNotificationService.test.ts` (§ isPushAllowed, GW6, GW8) les garde par l'API
 * publique.
 *
 * @module services/push-delivery-preferences
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  NOTIFICATION_PREFERENCE_DEFAULTS,
  type NotificationPreference as NotifPrefs,
} from '@meeshy/shared/types/preferences';
import { isInDndNow } from './notifications/dndClock';
import { isBadgeSyncPush } from './notifications/badgeSyncPush';
import { isNotificationRevocationPush } from './notifications/notificationRevocationPush';
import { LOCATION_SHARE_ENDED_PUSH_TYPE } from '@meeshy/shared/types/shared-location-live-activity';
import type { PushNotificationPayload, SendPushOptions } from './PushNotificationService';

/** Ce qu'un push emprunte au non-lu : conversations non lues, et messages non lus de la conversation poussée. */
export type PushUnread = { readonly badge?: number; readonly conversationUnread?: number };

/**
 * Les types de données des pushes d'APPEL : la sonnerie et ses deux stop-ring.
 * C'est le TYPE qui classe un push en appel — pas `silent`, qu'un second
 * producteur (`notification_revoked`) pose désormais aussi, et qui n'a ni la
 * fenêtre de sonnerie ni sa préférence `callsEnabled`.
 */
const CALL_PUSH_DATA_TYPES: ReadonlySet<string> = new Set(['call', 'call_cancel', 'call_answered_elsewhere']);

export function isCallPushDataType(type: string | undefined): boolean {
  return type !== undefined && CALL_PUSH_DATA_TYPES.has(type);
}

/**
 * Le BRING (#13936, D-3, #14472) — un son FORCÉ pour l'urgence extrême, et son
 * arrêt. Il contourne les préférences, mais par le drapeau interne
 * `bypassDeliveryPreferences` posé par ses deux builders seulement, jamais par
 * son type de données : une ligne `Notification` typée `bring`, repoussée sans
 * drapeau, reste soumise aux préférences. Sa seule gouvernance est la
 * préférence de RÉCEPTION du destinataire (globale `bringEnabled`, et par
 * personne), appliquée EN AMONT par `services/bring/bringService.ts` : un push
 * qui arrive ici a déjà été autorisé.
 */

/**
 * Le SOS (#14148, #21115) sonne comme le Bring et suit sa catégorie de livraison : son alerte, sa fin,
 * l'accusé et le numéro d'urgence chez la personne en SOS. Aucune préférence ne retient un SOS — la loi
 * des cercles (`services/sos/sosAccess.ts`) l'a déjà jugé en amont. Le SOS n'est
 * jamais une ligne `Notification`, donc sa porte par type ne peut pas être
 * héritée par reproduction.
 */
const SOS_PUSH_DATA_TYPES: ReadonlySet<string> = new Set(['sos_alert', 'sos_ended', 'sos_ack', 'sos_emergency_number']);

export function isSosPushDataType(type: string | undefined): boolean {
  return type !== undefined && SOS_PUSH_DATA_TYPES.has(type);
}

/**
 * GW6 — a call push is any send targeting a `voip` token OR carrying a
 * call-management data type (`call` ring, `call_cancel` / `call_answered_elsewhere`
 * stop-ring). `missed_call` is deliberately NOT in this set: it is a regular
 * notification governed by missedCallEnabled/pushEnabled.
 */
function isCallRelatedPush(options: SendPushOptions): boolean {
  if (options.types?.includes('voip')) return true;
  return isCallPushDataType(options.payload.data?.type);
}

/**
 * Charge UserPreferences.notification fusionnées avec les défauts.
 * Fail open : sur erreur DB, tout est considéré activé (défauts).
 */
async function loadNotifPrefs(prisma: PrismaClient, userId: string): Promise<NotifPrefs> {
  try {
    const userPrefs = await prisma.userPreferences.findUnique({
      where: { userId },
      select: { notification: true },
    });
    const raw = (userPrefs?.notification ?? {}) as Record<string, unknown>;
    return { ...NOTIFICATION_PREFERENCE_DEFAULTS, ...raw };
  } catch {
    return { ...NOTIFICATION_PREFERENCE_DEFAULTS };
  }
}

/**
 * Vérifie si les push sont autorisés selon UserPreferences.notification
 */
async function isPushAllowed(
  inDndNow: () => Promise<boolean>,
  prefs: NotifPrefs,
  { bypassDnd = false, isCallPush = false }: { readonly bypassDnd?: boolean; readonly isCallPush?: boolean },
): Promise<boolean> {
  // GW6 — call pushes are a dedicated category: only `callsEnabled`
  // governs them. Neither pushEnabled:false nor the DND window applies
  // (calls ring through DND — producers also set bypassDnd:true).
  if (isCallPush) return prefs.callsEnabled ?? true;

  if (!prefs.pushEnabled) return false;

  // Vérifier DND — la règle même de NotificationService (`isInDndNow`), dans
  // l'heure locale que l'appareil rapporte (#26131).
  if (!bypassDnd && (await inDndNow())) return false;

  return true;
}

/**
 * GW8 — applique les préférences de LIVRAISON au chokepoint transport,
 * pour couvrir tous les producteurs sans exception :
 *   - `soundEnabled:false`   → bannière sans son (`muted`)
 *   - `notificationBadgeEnabled:false` → `aps.badge` forcé à 0 (miroir du
 *     gate icône de NotificationCoordinator iOS ; `data.unreadCount` reste
 *     intact pour le widget, qui garde le vrai total)
 *   - `groupNotifications:false` → `threadId` et `apnsThreadId` retirés
 *     (plus d'empilement, ni par conversation ni dans le fil « jeu »)
 * Jamais appliqué aux pushes d'appel (data-only, sonnerie à part entière).
 */
function applyDeliveryPreferences(payload: PushNotificationPayload, prefs: NotifPrefs): PushNotificationPayload {
  const out: PushNotificationPayload = { ...payload };
  if (prefs.soundEnabled === false) out.muted = true;
  if (prefs.notificationBadgeEnabled === false && out.badge !== undefined) out.badge = 0;
  if (prefs.groupNotifications === false) {
    delete out.threadId;
    delete out.apnsThreadId;
  }
  return out;
}

/**
 * Le non-lu rejoint la charge ICI, quand un appareil et les préférences ont déjà
 * dit oui : le calculer coûte plusieurs lectures par conversation du destinataire
 * (#26453). Avant `applyDeliveryPreferences`, qui met la pastille à 0 pour qui
 * l'a refusée. Une panne laisse partir le push sans pastille, jamais avec un 0
 * qui effacerait l'icône.
 */
export async function withUnread({ payload, unread }: Pick<SendPushOptions, 'payload' | 'unread'>): Promise<PushNotificationPayload> {
  if (!unread) return payload;
  const { badge, conversationUnread } = await unread().catch((): PushUnread => ({}));
  return {
    ...payload,
    ...(badge !== undefined ? { badge } : {}),
    data: {
      ...payload.data,
      ...(badge !== undefined ? { unreadCount: String(badge) } : {}),
      // #18910 — le non-lu de CETTE conversation, que le registre Android indexe par conversation.
      ...(conversationUnread !== undefined ? { conversationUnread: String(conversationUnread) } : {}),
    },
  };
}

/**
 * Les préférences de l'utilisateur, appliquées au chokepoint : `null` quand
 * elles bloquent l'envoi, sinon la charge à livrer (GW8 : sons, badge,
 * regroupement).
 *
 * Un push de RÉVOCATION (`notification_revoked`) n'est gouverné par AUCUNE
 * préférence — DND et `pushEnabled` compris — et n'en lit même pas. C'est un
 * signal de contrôle qui RETIRE une bannière, jamais un contenu : le bloquer
 * laisserait sur l'écran verrouillé une notification que le serveur a
 * supprimée, y compris quand l'opt-out a été posé APRÈS sa livraison.
 */
export async function applyUserPreferences(
  prisma: PrismaClient,
  options: SendPushOptions,
): Promise<PushNotificationPayload | null> {
  const { userId, payload, bypassDnd } = options;
  if (isNotificationRevocationPush(payload)) return payload;
  // #19463 — la fin d'un partage de position retire un compte à rebours déjà affiché : un contrôle, comme la révocation.
  if (payload.data?.type === LOCATION_SHARE_ENDED_PUSH_TYPE) return payload;
  // #14472 — le contournement Bring tient au drapeau serveur, pas au type de données.
  if (options.bypassDeliveryPreferences) return payload;
  if (isSosPushDataType(payload.data?.type)) return payload;
  if (isBadgeSyncPush(payload)) {
    // #18910 — une pastille ne montre rien : Ne pas déranger ne la concerne pas. `pushEnabled` et
    // `notificationBadgeEnabled` restent les deux interrupteurs de qui ne veut pas de pastille.
    const prefs = await loadNotifPrefs(prisma, userId);
    return prefs.pushEnabled && prefs.notificationBadgeEnabled !== false ? payload : null;
  }

  const isCallPush = isCallRelatedPush(options);
  const notifPrefs = options.preferences ?? (await loadNotifPrefs(prisma, userId));
  const inDndNow = () => isInDndNow(prisma, userId, notifPrefs);
  if (!(await isPushAllowed(inDndNow, notifPrefs, { bypassDnd, isCallPush }))) return null;

  return isCallPush ? payload : applyDeliveryPreferences(await withUnread(options), notifPrefs);
}
