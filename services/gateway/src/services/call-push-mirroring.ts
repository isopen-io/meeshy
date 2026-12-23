/**
 * Politique PURE des pushes silencieux d'appel (stop-ring multi-device).
 *
 * Deux pushes background partagent cette politique :
 * - `call_cancel` — l'appel s'est terminé missed/rejected : les membres
 *   jamais joints doivent cesser de sonner même socket mort (backgrounded).
 * - `call_answered_elsewhere` — un device du callee a répondu : ses AUTRES
 *   devices doivent cesser de sonner même si leur WebSocket n'est jamais
 *   monté (réveil VoIP push sans socket).
 *
 * Cross-platform par construction (audit appels 2026-07-11 #2) :
 * apns+fcm / ios+android+web — le hardcode `['ios']` historique laissait un
 * Android backgrounded sonner dans le vide. Le web y est depuis #8043 : un
 * onglet fermé montre la notification d'appel du service worker
 * (`apps/web/public/sw-push.js`), que ces deux pushes retirent.
 */

export type CallSilentPushType = 'call_cancel' | 'call_answered_elsewhere';

/** Champ ADDITIF de `call_cancel` (#25563) : un ancien client l'ignore et coupe la sonnerie comme avant. */
export type CallCancelReason = 'declined_elsewhere';

export const CALL_SILENT_PUSH_TYPES: ReadonlyArray<'apns' | 'fcm'> = ['apns', 'fcm'];
export const CALL_SILENT_PUSH_PLATFORMS: ReadonlyArray<'ios' | 'android' | 'web'> = ['ios', 'android', 'web'];

export type CallSilentPush = {
  userId: string;
  payload: {
    title: '';
    body: '';
    silent: true;
    data: { type: CallSilentPushType; callId: string; reason?: CallCancelReason };
  };
  types: Array<'apns' | 'fcm'>;
  platforms: Array<'ios' | 'android' | 'web'>;
  bypassDnd: true;
};

export function buildCallSilentPush(params: {
  userId: string;
  type: CallSilentPushType;
  callId: string;
  reason?: CallCancelReason;
}): CallSilentPush {
  return {
    userId: params.userId,
    payload: {
      title: '',
      body: '',
      silent: true,
      data: params.reason
        ? { type: params.type, callId: params.callId, reason: params.reason }
        : { type: params.type, callId: params.callId },
    },
    types: [...CALL_SILENT_PUSH_TYPES],
    platforms: [...CALL_SILENT_PUSH_PLATFORMS],
    bypassDnd: true,
  };
}

/**
 * Prédicat du mirror `call_answered_elsewhere` : uniquement la PREMIÈRE
 * answer d'un callee (jamais l'answer de renégociation de l'initiateur ni
 * un upgrade vidéo ultérieur). Fonction pure pour être appliquée à
 * l'IDENTIQUE dans les deux branches du relais d'answer — sockets de
 * l'appelant présents OU absents (audit #3 : l'early return
 * TARGET_NOT_FOUND sautait le push et laissait les autres devices sonner).
 */
export function shouldMirrorAnsweredElsewhere(params: {
  signalType: string;
  answererUserId: string;
  initiatorId: string;
  alreadyAnswered: boolean;
}): boolean {
  return (
    params.signalType === 'answer' &&
    params.answererUserId !== params.initiatorId &&
    !params.alreadyAnswered
  );
}

type AnsweredSession = {
  readonly answeredAt?: Date | null;
  readonly invitedUserIds?: readonly string[] | null;
  readonly conversation?: { readonly type: string | null } | null;
  readonly participants: ReadonlyArray<{
    readonly participantId: string;
    readonly answeredAt?: Date | null;
    readonly participant?: { readonly userId?: string | null } | null;
  }>;
};

/**
 * #25742 — ce COMPTE a-t-il déjà décroché ? En duo, la date de l'appel le dit.
 * À plusieurs elle ne date que la PREMIÈRE réponse : seules les lignes du
 * répondant le disent, parties comprises (#18242 B1).
 */
export function hasUserAlreadyAnswered(session: AnsweredSession, userId: string): boolean {
  const several = !!session.conversation
    && (session.conversation.type !== 'direct' || (session.invitedUserIds ?? []).length > 0);
  if (!several) return !!session.answeredAt;
  return session.participants.some(
    (line) => (line.participant?.userId || line.participantId) === userId && !!line.answeredAt
  );
}
