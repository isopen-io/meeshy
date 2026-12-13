/**
 * Les pushes d'APPEL ENTRANT d'un callee hors premier plan — politique PURE.
 *
 * Deux pushes par callee, un par famille d'appareils :
 * - Apple — `voip` (CallKit) ; `apns` alerte pour un appareil chinois
 *   (Guideline 5, MIIT : CallKit interdit) ou sans jeton voip actif (GW6(b)).
 * - FCM — `android` et `web` (#8043). Android le reçoit DATA-ONLY (sonnerie
 *   plein écran côté client, TTL = fenêtre de sonnerie : `sendViaFCM`) ; le
 *   service worker web en fait une notification d'appel avec Répondre /
 *   Refuser. Les deux libellés voyagent DANS `data`, localisés à la langue du
 *   callee (Prisme) : un service worker ne peut charger aucun catalogue.
 *
 * Même `data` pour les deux familles, aux libellés près : un client qui
 * reçoit l'un ou l'autre parle du MÊME appel avec les mêmes clés.
 */

import { notificationString } from '@meeshy/shared/utils/notification-strings';

import type { SendPushOptions } from './PushNotificationService';

export type IncomingCallPushInput = {
  readonly calleeUserId: string;
  readonly callId: string;
  readonly conversationId: string;
  readonly callerUserId: string;
  readonly callerName: string;
  readonly callerAvatar: string | undefined;
  readonly isVideo: boolean;
  readonly language: string | undefined;
  /** JSON des serveurs ICE du callee — `data` APNs/FCM est `Record<string, string>`. */
  readonly iceServersJson: string;
  readonly isChinaDevice: boolean;
  readonly voipCapable: boolean;
  /** `Conversation.type` de l'appel (`'direct' | 'group'`). */
  readonly conversationType: string;
  /**
   * L'appel réunit-il plus de deux personnes ? Vrai pour un groupe ET pour un
   * duo dans lequel on invite quelqu'un : un appelé réveillé par ce push ne
   * reçoit pas `call:initiated`, c'est donc ce champ qui l'envoie au maillage.
   */
  readonly isGroup: boolean;
  /** L'utilisateur qui invite dans un appel déjà en cours — absent pour un appel ordinaire. */
  readonly invitedByUserId?: string;
  /**
   * `Conversation.title`. Ne voyage que pour un appel déclaré de groupe
   * (`conversationType` ≠ `'direct'`), trimé et non vide — la règle de
   * `call:initiated`, que l'appelé réveillé par ce push ne reçoit pas.
   */
  readonly conversationTitle?: string | null;
};

/**
 * Aucun titre n'est borné en amont, et le push porte déjà `iceServers` sous la
 * limite de 4 Ko d'APNs et de FCM : un titre géant ferait échouer l'envoi, donc
 * la sonnerie. On coupe par points de code pour ne jamais séparer une paire de
 * substitution.
 */
const SERVED_TITLE_MAX_CODE_POINTS = 80;

function servedConversationTitle(input: IncomingCallPushInput): string | undefined {
  if (input.conversationType === 'direct') return undefined;
  const title = input.conversationTitle?.trim();
  if (!title) return undefined;
  const codePoints = Array.from(title);
  if (codePoints.length <= SERVED_TITLE_MAX_CODE_POINTS) return title;
  return `${codePoints.slice(0, SERVED_TITLE_MAX_CODE_POINTS).join('')}…`;
}

export function buildIncomingCallPushes(input: IncomingCallPushInput): SendPushOptions[] {
  const title = notificationString(input.language, 'call.incoming.title', { actor: input.callerName });
  const body = notificationString(input.language, 'call.incoming.body', { callType: input.isVideo ? 'video' : 'audio' });
  const conversationTitle = servedConversationTitle(input);
  const data = {
    type: 'call',
    callId: input.callId,
    conversationId: input.conversationId,
    callerName: input.callerName,
    callerUserId: input.callerUserId,
    callerAvatar: input.callerAvatar || '',
    isVideo: String(input.isVideo),
    iceServers: input.iceServersJson,
    conversationType: input.conversationType,
    isGroup: String(input.isGroup),
    ...(input.invitedByUserId ? { invitedBy: input.invitedByUserId } : {}),
    ...(conversationTitle ? { conversationTitle } : {}),
  };
  const common = {
    userId: input.calleeUserId,
    bypassDnd: true,
  } as const;

  return [
    {
      ...common,
      payload: {
        title,
        body,
        callId: input.callId,
        callerName: input.callerName,
        callerAvatar: input.callerAvatar,
        data,
      },
      types: input.isChinaDevice || !input.voipCapable ? ['apns'] : ['voip'],
    },
    {
      ...common,
      payload: {
        title,
        body,
        callId: input.callId,
        callerName: input.callerName,
        callerAvatar: input.callerAvatar,
        data: {
          ...data,
          answerLabel: notificationString(input.language, 'call.action.answer'),
          declineLabel: notificationString(input.language, 'call.action.decline'),
        },
      },
      types: ['fcm'],
      platforms: ['android', 'web'],
    },
  ];
}
