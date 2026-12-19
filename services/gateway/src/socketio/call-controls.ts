import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MeeshyIOServer, MeeshySocket } from './typed-socket';
import type { CallService } from '../services/CallService';
import type { PushNotificationService } from '../services/PushNotificationService';
import type { NotificationService } from '../services/notifications/NotificationService';
import type { SocketRateLimiter } from '../utils/socket-rate-limiter';
import { recordCallReaction } from '../services/calls/callReactions';
import { reflectCallReactionOnBubble } from '../services/calls/callReactionOnBubble';
import { callReactionMessenger } from '../services/calls/callReactionMessage';
import type { ReactionService } from '../services/ReactionService';
import { resolveActiveCallParticipant, resolveActiveCallParticipantDetailed } from './call-participants';
import { callInviteDependencies, registerCallInviteEvents } from './call-invite-events';
import type { CallInvitationLifecycle } from './call-invite-lifecycle';
import { registerCallModerationEvents } from './call-moderation-events';
import { registerCallReactionEvents } from './call-reaction-events';
import { callRoomRecipients, registerCallLiveFrameEvents } from './call-live-frame-events';
import { callPreviewDependencies, registerCallPreviewEvents } from './call-preview-events';
import type { ReactionMutationManager } from './broadcastReactionMutation';

/**
 * Les contrôles d'un appel EN COURS — inviter (#8433), couper un micro
 * (#8438), réagir (#8439), choisir le cadre en direct (#9214, en groupe #11279) — et l'aperçu d'un appel qui SONNE (#8480), branchés d'un seul appel depuis
 * `CallEventsHandler`, qui est hors budget de taille et ne reçoit plus de
 * verbe neuf.
 */
export type CallControlDeps = {
  readonly io: MeeshyIOServer;
  readonly prisma: PrismaClient;
  readonly callService: CallService;
  readonly rateLimiter: Pick<SocketRateLimiter, 'checkLimit'>;
  readonly pushService: () => PushNotificationService | null;
  readonly invitations: CallInvitationLifecycle;
  /** #19650 — le diffuseur `message:new` des messages d'appel, pour la bulle « en cours » d'un groupe et l'avis d'arrivée. */
  readonly broadcastMessage?: () => ((message: unknown, conversationId: string) => Promise<void>) | null;
  /** #19650 — l'éventail d'arrivée d'un membre ajouté par l'appel. */
  readonly notificationService?: () => NotificationService | null;
  /**
   * #20982 — le transport des TROIS audiences d'une réaction (room, file hors
   * ligne, remontée de liste), pour l'emoji posé pendant l'appel. Le manager le
   * satisfait structurellement, sans que ce fichier importe sa classe.
   *
   * Le CHAMP est requis, la VALEUR peut manquer : c'est ici que vit la garde du
   * compilateur que `setupCallEvents` ne pouvait pas porter (son paramètre
   * optionnel y est justifié par une mesure). Un montage qui oublie le
   * transport ne compile pas ; un gestionnaire monté sans manager — ce que font
   * 44 suites — rend `undefined`, et `broadcastReactionMutation` le traite par
   * un retour silencieux.
   */
  readonly reactionMutations: ReactionMutationManager | undefined;
};

export function registerCallControlEvents(
  deps: CallControlDeps,
  socket: MeeshySocket,
  getUserId: (socketId: string) => string | undefined
): void {
  const { io, prisma, callService, rateLimiter } = deps;
  let bubbleReactions: Promise<ReactionService> | null = null;
  const postReactionMessage = callReactionMessenger({ prisma, broadcast: () => deps.broadcastMessage?.() ?? null });
  registerCallInviteEvents(callInviteDependencies(deps), socket, getUserId);
  registerCallModerationEvents({ io, rateLimiter, callService }, socket, getUserId);
  registerCallReactionEvents(
    {
      rateLimiter,
      resolveActiveCallParticipant: (userId, callId) => resolveActiveCallParticipant({ prisma, callService }, userId, callId),
      recordReaction: (callId, emoji) => recordCallReaction(prisma, callId, emoji),
      reflectOnBubble: async (callId, userId, emoji) => {
        bubbleReactions ??= import('../services/ReactionService').then(({ ReactionService }) => new ReactionService(prisma, null));
        return reflectCallReactionOnBubble({ prisma, reactions: await bubbleReactions, reactionMutations: deps.reactionMutations }, { callId, userId, emoji });
      },
      postReactionMessage,
    },
    socket,
    getUserId
  );
  registerCallLiveFrameEvents(
    {
      rateLimiter,
      resolveSender: async (userId, callId) => {
        const sender = await resolveActiveCallParticipantDetailed({ prisma, callService }, userId, callId);
        if (!sender) return null;
        return { userId: sender.userId, activeParticipants: sender.session.participants.filter((p) => !p.leftAt).length };
      },
      groupRecipients: callRoomRecipients(io),
    },
    socket,
    getUserId
  );
  registerCallPreviewEvents(callPreviewDependencies({ io, prisma, callService, rateLimiter }), socket, getUserId);
}
