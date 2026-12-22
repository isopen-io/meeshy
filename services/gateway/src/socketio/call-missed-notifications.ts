/**
 * Les notifications « appel manqué » d'un appel qui n'a pas été décroché —
 * extrait de `CallEventsHandler.ts` (budget de taille).
 *
 * Seuls ceux que l'appel avait le droit de faire SONNER reçoivent un appel
 * manqué (#8073) : un membre qui a coupé « Appels hors contacts » n'a pas sonné,
 * et lui annoncer après coup qu'un inconnu l'a appelé rouvrirait la porte qu'il
 * a fermée.
 */
import { PARTICIPATION_VIVANTE } from '../routes/conversations/utils/access-control';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CallService } from '../services/CallService';
import type { NotificationService } from '../services/notifications/NotificationService';
import type { PushNotificationService } from '../services/PushNotificationService';
import { buildCallSilentPush } from '../services/call-push-mirroring';
import { ringableCallees } from '../services/calls/callRingPolicy';
import { isRingJoinOnly } from '../services/calls/ringJoin';
import { withoutDepartedAccounts } from '../services/notifications/departedRecipients';
import { logger } from '../utils/logger';

export type MissedCallNotificationDeps = {
  readonly prisma: PrismaClient;
  readonly callService: Pick<CallService, 'getUnrespondedParticipants'>;
  readonly notificationService: Pick<NotificationService, 'createMissedCallNotification'>;
};

export async function sendMissedCallNotifications(
  deps: MissedCallNotificationDeps,
  callId: string
): Promise<void> {
  const callSession = await deps.prisma.callSession.findUnique({
    where: { id: callId },
    select: { id: true, initiatorId: true, conversationId: true, metadata: true },
  });

  if (!callSession) {
    logger.warn('⚠️ Call session not found for missed call notifications', { callId });
    return;
  }

  const unresponded = await deps.callService.getUnrespondedParticipants(callId);
  // #19224 — un compte supprimé ou désactivé reste participant après la purge : il ne reçoit pas « appel manqué ».
  const recipients = await withoutDepartedAccounts(deps.prisma, await ringableCallees(deps.prisma, {
    callerUserId: callSession.initiatorId,
    calleeUserIds: unresponded,
  }));

  if (recipients.length === 0) {
    logger.info('📢 No unresponded participants for missed call notifications', { callId });
    return;
  }

  const callType: 'audio' | 'video' =
    (callSession.metadata as { type?: string } | null)?.type === 'video' ? 'video' : 'audio';
  for (const recipientUserId of recipients) {
    await deps.notificationService.createMissedCallNotification({
      recipientUserId,
      callerId: callSession.initiatorId,
      conversationId: callSession.conversationId,
      callSessionId: callSession.id,
      callType,
    });
  }

  logger.info('📢 Missed call notifications created', { callId, recipientCount: recipients.length });
}

type CancellationLine = {
  readonly role?: string | null;
  readonly ringJoinedAt?: Date | null;
  readonly answeredAt?: Date | null;
  readonly participant?: { readonly userId?: string | null } | null;
};

/**
 * Raisons de fin qui PEUVENT clore un appel jamais décroché : le manque, le
 * refus, et le décroché qui échoue (#25890). `failed` vit aussi après la
 * réponse : `sendNeverJoinedCancellationPushes` le départage sur
 * `CallSession.answeredAt`.
 */
const PRE_PICKUP_END_REASONS: ReadonlySet<string> = new Set(['missed', 'rejected', 'failed']);

export const mayEndBeforePickup = (reason: string | undefined): boolean =>
  reason !== undefined && PRE_PICKUP_END_REASONS.has(reason);

/** L'appelé qui s'efface lui-même de l'appel : il refuse, ou son décroché échoue. */
const isCalleeEndReason = (reason: string | undefined): boolean => reason === 'rejected' || reason === 'failed';

/**
 * Un `failed` ne vaut annulation que si personne n'a décroché : après la
 * réponse, l'appel a existé et l'échec n'a rien d'une sonnerie à éteindre
 * (#25890). Inconnu ⇒ doute ⇒ silence.
 */
const failedAfterAnswer = async (
  prisma: Pick<PrismaClient, 'callSession'>,
  callId: string
): Promise<boolean> => {
  const session = await prisma.callSession.findUnique({ where: { id: callId }, select: { answeredAt: true } });
  return !session || !!session.answeredAt;
};

/**
 * L'appelé qui REFUSE sur l'appareil A est `endedBy` : l'exclure laissait son
 * appareil B, réveillé par la seule push et sans socket, sonner jusqu'à son
 * délai (#25502). Il en va de même de l'appelé dont le DÉCROCHÉ ÉCHOUE sur A
 * (`failed`, #25890) — mais lui n'a rien refusé : son annulation ne porte pas
 * « refusé ailleurs ». Seul l'INITIATEUR qui raccroche reste exclu. L'initiateur se
 * lit sur le rôle de sa ligne, la source que `reporterIsCallInitiator` consulte
 * déjà pour graver `rejected` ; inconnu ⇒ doute ⇒ `endedBy` reste exclu.
 */
const calleeWhoRefused = (
  lines: ReadonlyArray<CancellationLine>,
  call: { readonly endedBy?: string; readonly reason?: string }
): string | undefined => {
  if (!isCalleeEndReason(call.reason) || !call.endedBy) return undefined;
  const initiator = lines.find((line) => line.role === 'initiator')?.participant?.userId;
  return initiator && initiator !== call.endedBy ? call.endedBy : undefined;
};

/**
 * Une ligne tient son titulaire hors de l'annulation quand elle prouve le
 * décroché. Celle de l'appelé qui refuse ne le prouve que si elle porte
 * `answeredAt` : un refus n'est pas un décroché, même depuis une ligne sans
 * marqueur (iOS rejoint à la sonnerie sans `onRing`, #24484).
 */
const lineKeepsHolderOut = (line: CancellationLine, refuser: string | undefined): boolean =>
  !isRingJoinOnly(line) && (line.participant?.userId !== refuser || !!line.answeredAt);

/**
 * Sonnerie fantôme (app suspendue) — le fanout socket `call:ended` n'atteint
 * pas un appelé dont le socket n'est JAMAIS monté (réseau pauvre : la push
 * VoIP passe par APNs mais le WebSocket ne s'établit pas ; le freshness
 * check REST a déjà validé l'appel au moment du push). Quand l'appel se
 * termine SANS avoir été décroché (missed/rejected, ou failed avant toute
 * réponse — #25890), on envoie aux membres
 * n'ayant jamais rejoint la call room une push **background** `call_cancel`
 * qui coupe CallKit. Rejoindre pour SONNER n'est pas rejoindre (#24486) : un
 * compte dont les lignes ne sont que des sonneries (`isRingJoinOnly`) reçoit
 * l'annulation, car son appareil A a rejoint la room mais son appareil B,
 * réveillé par la seule push VoIP, sonne encore ; A l'ignore par garde FSM.
 * Une ligne sans marqueur (ancien client, décroché) garde le sens d'avant,
 * sauf celle de l'appelé qui REFUSE (#25502, `calleeWhoRefused`) : son
 * compte reçoit l'annulation marquée « refusé ailleurs » (#25563).
 * JAMAIS en type voip : chaque push VoIP exige un
 * reportNewIncomingCall (sinon kill) — c'est précisément pourquoi la
 * cancellation passe par une push standard silencieuse. Best-effort : aucun
 * échec ne doit casser le chemin terminal. Les personnes INVITÉES non membres
 * ont leur propre annulation (`call-invite-lifecycle.ts`, #8467).
 */
export async function sendNeverJoinedCancellationPushes(
  deps: {
    readonly prisma: Pick<PrismaClient, 'participant' | 'callParticipant' | 'callSession'>;
    readonly pushService: Pick<PushNotificationService, 'sendToUser'>;
  },
  call: { readonly callId: string; readonly conversationId: string; readonly endedBy?: string; readonly reason?: string }
): Promise<void> {
  const { callId, conversationId } = call;
  try {
    if (call.reason === 'failed' && (await failedAfterAnswer(deps.prisma, callId))) return;
    const [members, joined] = await Promise.all([
      deps.prisma.participant.findMany({
        where: { conversationId, ...PARTICIPATION_VIVANTE, userId: { not: null } },
        select: { userId: true },
      }),
      deps.prisma.callParticipant.findMany({
        where: { callSessionId: callId },
        select: { role: true, ringJoinedAt: true, answeredAt: true, participant: { select: { userId: true } } },
      }),
    ]);

    const refuser = calleeWhoRefused(joined, call);
    const excluded = new Set<string>(
      joined
        .filter((line) => lineKeepsHolderOut(line, refuser))
        .map((line) => line.participant?.userId)
        .filter((uid): uid is string => !!uid)
    );
    if (call.endedBy && call.endedBy !== refuser) excluded.add(call.endedBy);

    const targets = members
      .map((m) => m.userId)
      .filter((uid): uid is string => !!uid && !excluded.has(uid));
    if (targets.length === 0) return;

    // Cross-platform mobile (audit 2026-07-11 #2) — le hardcode apns/ios
    // laissait un Android backgrounded (socket mort) sonner dans le vide.
    await Promise.all(
      targets.map((uid) =>
        deps.pushService.sendToUser(buildCallSilentPush({ userId: uid, type: 'call_cancel', callId, ...(uid === refuser && call.reason === 'rejected' ? { reason: 'declined_elsewhere' as const } : {}) })).catch((error) => {
          logger.error('call_cancel push failed', { callId, userId: uid, error });
        })
      )
    );

    logger.info('📲 call_cancel background push sent to never-joined members', { callId, targets });
  } catch (error) {
    logger.error('call_cancel push fanout failed — terminal path unaffected', { callId, error });
  }
}
