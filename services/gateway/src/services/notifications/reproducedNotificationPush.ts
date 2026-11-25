import {
  REPLACES_ACTOR_SUBJECT_FIELD,
  REPLACES_ACTOR_SUBJECT_VALUE,
  REPLACES_NOTIFICATION_FIELD,
  REPRODUCED_PUSH_FIELD,
  REPRODUCED_PUSH_VALUE,
} from '@meeshy/shared/types/reproduced-notification-push';
import { retractedNotificationOf, type RetractedNotification } from './retractedNotifications';
import { ephemeralPushFields } from './ephemeralPushFields';
import { pushActorOfRow, senderIdentityPushFields } from './senderIdentityPushFields';

/**
 * La carte `data` du push NOMINAL d'une notification réécrite
 * (`NotificationService.pushReproducedNotification`).
 *
 * Les clés de routage sont celles du push de création, relues sur la ligne
 * RELUE — seule source du texte d'après. Deux de plus :
 *
 *  - `REPRODUCED_PUSH_FIELD` (#7342) : le push se DÉCLARE correction. Le web ne
 *    reçoit pas la révocation (`NOTIFICATION_REVOCATION_PUSH_PLATFORMS`), et
 *    sans cette déclaration son service worker prenait la version d'après pour
 *    un doublon de la bannière encore affichée — et l'écartait.
 *  - `REPLACES_NOTIFICATION_FIELD` : la bannière qu'il ANNULE, nommée par
 *    l'identité de la ligne. L'extension iOS la retire avant d'afficher ; c'est
 *    ce qui remplace la révocation silencieuse, dont APNs ne garantit ni
 *    l'ordre ni la livraison.
 *
 * Posés sans condition sur ce chemin : ce qu'ils affirment — « cette
 * notification existait déjà, voici son texte corrigé » — y est toujours vrai.
 * Décider s'il y a une bannière à remplacer appartient au client, le seul qui
 * voit sa barre de notifications.
 *
 * Et ce qui QUALIFIE le corps voyage comme au push de création (#19094) :
 * `notificationLocKey` déclare un placeholder (un client qui ne la reçoit pas
 * ne sait pas qu'il doit masquer), l'expéditeur sous `showSenderName`, l'horloge
 * serveur et le type de la bulle, la durée d'un éphémère. Aucun texte du
 * message ne s'y ajoute : ni l'original pré-enregistré, ni sa traduction, ni
 * l'enveloppe chiffrée.
 */
export function reproducedPushData(params: {
  readonly row: Readonly<Record<string, unknown>>;
  readonly showSenderName: boolean;
  readonly unreadBadge?: number;
  readonly conversationUnread?: number;
}): Readonly<Record<string, string>> & { readonly conversationId: string; readonly messageId: string } {
  const { row, showSenderName, unreadBadge, conversationUnread } = params;
  const context = row.context !== null && typeof row.context === 'object' ? (row.context as Record<string, unknown>) : {};
  const read = (key: string): string => {
    const value = context[key];
    return typeof value === 'string' ? value : '';
  };
  const readNumber = (key: string): number | null => {
    const value = context[key];
    return typeof value === 'number' ? value : null;
  };
  const actor = row.actor !== null && typeof row.actor === 'object' ? (row.actor as Record<string, unknown>) : {};
  const notificationId = typeof row.id === 'string' ? row.id : '';
  const createdAt = read('messageCreatedAt');
  const messageType = read('messageType');
  return {
    notificationId,
    ...(unreadBadge !== undefined ? { unreadCount: String(unreadBadge) } : {}),
    ...(conversationUnread !== undefined ? { conversationUnread: String(conversationUnread) } : {}),
    type: String(row.type ?? ''),
    conversationId: read('conversationId'),
    messageId: read('messageId'),
    postId: read('postId'),
    commentId: read('commentId'),
    parentCommentId: read('parentCommentId'),
    senderId: typeof actor.id === 'string' ? actor.id : '',
    ...senderIdentityPushFields({ actor: pushActorOfRow(row.actor), showSenderName }),
    notificationLocKey: read('notificationLocKey'),
    ...(createdAt ? { createdAt } : {}),
    ...(messageType ? { messageType } : {}),
    ...ephemeralPushFields({ ephemeralDuration: readNumber('ephemeralDuration'), effectFlags: readNumber('effectFlags') }),
    [REPRODUCED_PUSH_FIELD]: REPRODUCED_PUSH_VALUE,
    [REPLACES_NOTIFICATION_FIELD]: notificationId,
  };
}

/** Le transport rend un résultat par jeton : au moins un succès = une bannière posée. */
export function pushReachedADevice(results: unknown): boolean {
  return Array.isArray(results) && results.some((result) => (result as { success?: boolean } | null)?.success === true);
}

/**
 * La bannière PÉRIMÉE d'une ligne reproduite, telle que la révocation la lit.
 *
 * Ligne disparue entre la réécriture et l'annonce : on ne sait plus si un push
 * était parti, et la révocation est un signal silencieux sans effet là où rien
 * n'est affiché — on la croit livrée. Ligne présente : son propre
 * `delivery.pushSent` décide, et la révocation n'est qu'un REPLI, envoyé
 * seulement quand le remplacement n'a atteint aucun appareil.
 */
export function staleBannerOf(
  id: string,
  userId: string,
  row: Readonly<Record<string, unknown>> | null
): RetractedNotification {
  if (!row) return { id, userId, pushSent: true };
  return retractedNotificationOf({ id, userId, type: row.type, context: row.context, delivery: row.delivery });
}

/**
 * Les types dont le push REMPLACE la bannière du même acteur sur le même sujet
 * (`REPLACES_ACTOR_SUBJECT_FIELD`). Changer sa réaction retire une ligne et en
 * crée une autre : aucune identité commune à nommer, donc c'est le triplet
 * type · acteur · sujet qui désigne la bannière d'avant.
 */
const ACTOR_SUBJECT_REPLACING_TYPES: ReadonlySet<string> = new Set([
  'message_reaction',
  'post_like',
  'story_reaction',
  'status_reaction',
  'comment_like',
  'comment_reaction',
]);

export function actorSubjectReplacementPushField(type: string): Readonly<Record<string, string>> {
  return ACTOR_SUBJECT_REPLACING_TYPES.has(type) ? { [REPLACES_ACTOR_SUBJECT_FIELD]: REPLACES_ACTOR_SUBJECT_VALUE } : {};
}
