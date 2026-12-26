/**
 * Surface SONDAGE DANS UN MESSAGE (#12638) :
 *   - `POST   /conversations/:id/polls`                          — crée le message `poll` et son sondage
 *   - `GET    /conversations/:id/messages/:messageId/poll`       — les résultats, vus par ce membre
 *   - `PUT    /conversations/:id/messages/:messageId/poll/vote`  — pose ou remplace SON vote
 *   - `DELETE /conversations/:id/messages/:messageId/poll/vote`  — retire son vote
 *   - `POST   /conversations/:id/messages/:messageId/poll/close` — l'auteur ferme le sondage
 *
 * Un membre VIVANT seulement (actif et non banni, `PARTICIPATION_VIVANTE`), inscrit ou invité ; un autre appelant reçoit 403
 * sans rien apprendre du sondage. Dans une conversation chiffrée de bout en
 * bout, tout geste est refusé `409 POLL_E2EE_UNSUPPORTED`, APRÈS le contrôle
 * d'accès (décision `services/gateway/decisions/2026-11-27-un-sondage-ne-se-cree-pas-dans-une-conversation-chiffree-de-bout-en-bout-12638.md`).
 *
 * Le message passe par `MessagingService.handleMessage` (droits d'écriture,
 * traduction de la question, notifications) ; le sondage s'écrit AVANT la
 * diffusion `message:new`, si bien qu'aucun client ne voit une bulle `poll`
 * dont le sondage n'existe pas encore.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ErrorCode } from '@meeshy/shared/types';
import { ErrorMessages } from '@meeshy/shared/types/errors';
import {
  pollCreateRequestSchema,
  pollResultsForViewer,
  pollVoteRequestSchema,
  POLL_ERROR_CODES,
  type PollErrorCode,
  type PollRecord,
} from '@meeshy/shared/types/poll';
import type { UnifiedAuthContext, UnifiedAuthRequest } from '../../middleware/auth';
import type { MessagingService } from '../../services/messaging/MessagingService';
import { isE2eePlaintextRefusal, isEndToEndMode } from '../../services/messaging/e2eePlaintextAdmission';
import { ConversationErasedWhileWritingError, eraseWrittenMessage, refusalAfterSideWrite, type SettlementPrisma } from '../../services/messaging/writtenRegimeSettlement';
import { isRetryableMessageWrite } from '../../services/messaging/retryableWrite';
import { GLOBAL_ADULTS_ONLY_CODE, describeConversationWriteRefusal } from '../../services/messaging/conversationWriteAdmission';
import {
  castPollVote,
  closePoll,
  createPoll,
  loadPoll,
  pollEmitterFromIO,
  type PollAudiencePrisma,
  PollClosesAtPastError,
  pollClosesAtIsPast,
  readPollResults,
  retractPollVote,
  isUniqueConflict,
  type PollDeps,
  type PollOutcome,
} from '../../services/polls/pollService';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { resolveConversationId } from '../../utils/conversation-id-cache';
import { PARTICIPATION_VIVANTE } from './utils/access-control';
import { isBlockedBetween } from '../../utils/blocking';
import {
  sendBadRequest,
  sendConflict,
  sendError,
  sendForbidden,
  sendInternalError,
  sendNotFound,
  sendSuccess,
  sendUnauthorized,
} from '../../utils/response';
import { logger } from './messages-shared';
import { CLIENT_MESSAGE_ID_TAKEN } from '../../services/messaging/clientMessageIdOwnership';
import { historyReaderFromAuthContext } from '../../services/historyFloor';
import { messageOpenedByHistory } from '../../services/messaging/messageReadAccess';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';

export type PollSocketHandler = {
  broadcastMessage(message: never, conversationId: string): Promise<unknown>;
  getManager(): { getIO(): ServerEmitIO | null | undefined } | null | undefined;
};

type PollPrismaClient = Pick<PrismaClient, 'poll' | 'pollVote' | 'conversation'> & PollAudiencePrisma;

type ConversationParams = { Params: { id: string } };
type PollParams = { Params: { id: string; messageId: string } };

const E2EE_REFUSAL = 'Les sondages ne sont pas disponibles dans une conversation chiffrée de bout en bout';
const FORBIDDEN = 'You are not a participant of this conversation';

const STATUS_OF: Readonly<Record<PollErrorCode, number>> = {
  [POLL_ERROR_CODES.E2EE_UNSUPPORTED]: 409,
  [POLL_ERROR_CODES.NOT_FOUND]: 404,
  [POLL_ERROR_CODES.CLOSED]: 409,
  [POLL_ERROR_CODES.INVALID_CHOICE]: 400,
  [POLL_ERROR_CODES.NOT_CREATOR]: 403,
  [POLL_ERROR_CODES.CLOSES_AT_PAST]: 400,
};

const sendOutcome = (reply: FastifyReply, outcome: PollOutcome): void =>
  'code' in outcome
    ? sendError(reply, STATUS_OF[outcome.code], outcome.code, { code: outcome.code })
    : sendSuccess(reply, outcome.results);

const sendClosesAtPast = (reply: FastifyReply): void =>
  sendBadRequest(reply, POLL_ERROR_CODES.CLOSES_AT_PAST, { code: POLL_ERROR_CODES.CLOSES_AT_PAST });

const sendE2eeRefusal = (reply: FastifyReply): void =>
  sendConflict(reply, E2EE_REFUSAL, { code: POLL_ERROR_CODES.E2EE_UNSUPPORTED });

async function activeParticipantId(prisma: PollPrismaClient, auth: UnifiedAuthContext, conversationId: string): Promise<string | null> {
  const owner = auth.isAnonymous ? { id: auth.participantId } : { userId: auth.userId };
  if (!owner.id && !owner.userId) return null;
  const participant = await prisma.participant.findFirst({
    where: { ...owner, conversationId, ...PARTICIPATION_VIVANTE },
    select: { id: true },
  });
  return participant?.id ?? null;
}

type ConversationRegime = { readonly type: string; readonly encryptionMode: string | null; readonly memberUserIds: readonly string[] };

const isDirect = (type: string): boolean => type === 'direct' || type === 'dm';

/**
 * Le régime, et les membres d'un tête-à-tête seulement : ils ne servent qu'au
 * blocage d'une conversation directe. Les relire partout chargeait l'effectif
 * entier du salon global à chaque geste de sondage.
 *
 * Une liste de REFUS lit la loi la plus LARGE (`isActive` nu, comme
 * `messages-send.ts`) et SANS borne : une ligne sans compte ou une ligne de trop
 * rangée avant la contrepartie bloquée la ferait manquer, et le blocage
 * tomberait en silence.
 */
async function conversationRegime(prisma: PollPrismaClient, conversationId: string): Promise<ConversationRegime | null> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { type: true, encryptionMode: true },
  });
  if (!conversation) return null;
  const direct = isDirect(conversation.type)
    ? await prisma.conversation.findUnique({
        where: { id: conversationId },
        select: { participants: { where: { isActive: true, userId: { not: null } }, select: { userId: true } } },
      })
    : null;
  return {
    type: conversation.type,
    encryptionMode: conversation.encryptionMode ?? null,
    memberUserIds: (direct?.participants ?? []).map((participant) => participant.userId).filter((id): id is string => typeof id === 'string'),
  };
}

/** Même règle que l'envoi d'un message : en direct, un blocage dans un sens ou dans l'autre ferme l'écriture. */
async function directIsBlocked(prisma: PollPrismaClient, regime: ConversationRegime, userId: string | undefined): Promise<boolean> {
  if (!userId || !isDirect(regime.type)) return false;
  const others = regime.memberUserIds.filter((id) => id !== userId);
  const verdicts = await Promise.all(others.map((otherId) => isBlockedBetween(prisma as PrismaClient, userId, otherId)));
  return verdicts.some(Boolean);
}

type SendRefusal = { readonly error?: string; readonly code?: string };

function sendMessageRefusal(reply: FastifyReply, refusal: SendRefusal): void {
  const error = refusal.error || 'Invalid message request';
  if (refusal.code === 'WRITE_NOT_PERMITTED' || refusal.code === GLOBAL_ADULTS_ONLY_CODE) {
    return sendForbidden(reply, error, { code: refusal.code });
  }
  if (refusal.code === ErrorCode.NEWCOMER_SLOW_MODE || refusal.code === ErrorCode.MESSAGE_SEND_RETRYABLE) {
    return sendError(reply, refusal.code === ErrorCode.NEWCOMER_SLOW_MODE ? 429 : 503, error, { code: refusal.code });
  }
  return sendBadRequest(reply, error, refusal.code ? { code: refusal.code } : undefined);
}

export function registerPollRoutes(
  fastify: FastifyInstance,
  prisma: PollPrismaClient,
  participantAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>,
  getMessagingService: () => Pick<MessagingService, 'handleMessage'>,
  socketIOHandler: PollSocketHandler | null | undefined,
): void {
  const deps = (): PollDeps => ({
    prisma: prisma as unknown as PollDeps['prisma'],
    emit: pollEmitterFromIO(prisma, socketIOHandler?.getManager()?.getIO(), (error) => logger.error('poll broadcast failed', error)),
    now: () => new Date(),
  });

  type Admitted = { readonly conversationId: string; readonly participantId: string; readonly regime: ConversationRegime };

  /** Authentifié, conversation connue, membre ACTIF — dans cet ordre ; le régime se lit ensuite. */
  async function admit(request: FastifyRequest<ConversationParams>, reply: FastifyReply): Promise<Admitted | null> {
    const auth = (request as UnifiedAuthRequest).authContext;
    if (!auth?.isAuthenticated) {
      sendUnauthorized(reply, 'Authentification requise', { code: AUTH_ERROR_CODES.UNAUTHORIZED });
      return null;
    }
    const conversationId = await resolveConversationId(prisma as PrismaClient, request.params.id);
    const participantId = conversationId ? await activeParticipantId(prisma, auth, conversationId) : null;
    const regime = conversationId && participantId ? await conversationRegime(prisma, conversationId) : null;
    if (!conversationId || !participantId || !regime) {
      sendForbidden(reply, FORBIDDEN);
      return null;
    }
    return { conversationId, participantId, regime };
  }

  async function admitPoll(request: FastifyRequest<PollParams>, reply: FastifyReply): Promise<(Admitted & { readonly poll: PollRecord }) | null> {
    const admitted = await admit(request, reply);
    if (!admitted) return null;
    const reader = historyReaderFromAuthContext((request as UnifiedAuthRequest).authContext);
    const opened = await messageOpenedByHistory(prisma, reader, request.params.messageId);
    const poll = opened && (await loadPoll(deps().prisma, { conversationId: admitted.conversationId, messageId: request.params.messageId }));
    if (!poll) {
      sendNotFound(reply, 'Poll not found', { code: POLL_ERROR_CODES.NOT_FOUND });
      return null;
    }
    return { ...admitted, poll };
  }

  fastify.post<ConversationParams>('/conversations/:id/polls', { preValidation: [participantAuth] }, async (request, reply) => {
    try {
      const body = pollCreateRequestSchema.safeParse(request.body);
      if (!body.success) return sendBadRequest(reply, 'Validation error', { message: body.error.message });
      const admitted = await admit(request, reply);
      if (!admitted) return;
      if (isEndToEndMode(admitted.regime.encryptionMode)) return sendE2eeRefusal(reply);
      if (pollClosesAtIsPast(body.data.closesAt, new Date())) return sendClosesAtPast(reply);
      const auth = (request as UnifiedAuthRequest).authContext;
      if (!auth.isAnonymous && (await directIsBlocked(prisma, admitted.regime, auth.userId))) {
        return sendForbidden(reply, 'User blocked', { code: ErrorCode.USER_BLOCKED });
      }
      const sent = await getMessagingService().handleMessage(
        {
          conversationId: admitted.conversationId,
          content: body.data.question,
          clientMessageId: body.data.clientMessageId,
          originalLanguage: body.data.originalLanguage,
          messageType: 'poll',
          metadata: { source: 'rest', requestId: request.id },
        },
        admitted.participantId,
      );
      if (!sent.success || !sent.data) return sendMessageRefusal(reply, { error: sent.error, code: sent.code });
      const message = sent.data;
      if ((message as { messageType?: string }).messageType !== 'poll') {
        return sendConflict(reply, 'clientMessageId already used by a message that is not a poll', { code: CLIENT_MESSAGE_ID_TAKEN });
      }
      const isDuplicate = (message as { isDuplicate?: boolean }).isDuplicate === true;
      const pollDeps = deps();
      const existing = await loadPoll(pollDeps.prisma, { conversationId: admitted.conversationId, messageId: message.id });
      // Un sondage dont la création a échoué a vu son message RETIRÉ : rejouer
      // sa clé y grefferait un sondage que personne ne voit, sous un 201.
      if (!existing && isDuplicate && (await messageIsWithdrawn(message.id))) {
        return sendConflict(reply, 'clientMessageId already used by a withdrawn poll', { code: CLIENT_MESSAGE_ID_TAKEN });
      }
      const created = existing ? null : await createPollOrWithdrawMessage(pollDeps, admitted, message.id, body.data, isDuplicate);
      const poll = existing ?? created.poll;
      const isNew = !existing && created.won;
      if (isNew && socketIOHandler && !isDuplicate) {
        setImmediate(() => {
          socketIOHandler.broadcastMessage(message as never, admitted.conversationId).catch((error: unknown) => {
            logger.error('poll message broadcast failed', error);
          });
        });
      }
      return sendSuccess(
        reply,
        { message, poll: pollResultsForViewer(poll, [], admitted.participantId) },
        { statusCode: isNew ? 201 : 200 },
      );
    } catch (error) {
      if (error instanceof PollClosesAtPastError) return sendClosesAtPast(reply);
      if (isE2eePlaintextRefusal(error)) return sendE2eeRefusal(reply);
      if (error instanceof ConversationErasedWhileWritingError) {
        return sendMessageRefusal(reply, { error: describeConversationWriteRefusal({ admitted: false, reason: 'conversation-closed' }) });
      }
      if (isRetryableMessageWrite(error)) {
        return sendMessageRefusal(reply, { error: ErrorMessages[ErrorCode.MESSAGE_SEND_RETRYABLE].fr, code: ErrorCode.MESSAGE_SEND_RETRYABLE });
      }
      logger.error('Error creating poll', error);
      return sendInternalError(reply, 'Erreur interne lors de la création du sondage');
    }
  });

  async function messageIsWithdrawn(messageId: string): Promise<boolean> {
    const row = await prisma.message.findUnique({ where: { id: messageId }, select: { deletedAt: true } });
    return !row || row.deletedAt != null;
  }

  /**
   * Un message `poll` NEUF sans sondage ne reste pas dans le fil : il est retiré
   * avant toute diffusion. Deux exceptions, toutes deux un message que d'autres
   * voient peut-être déjà : la requête concurrente a créé le sondage la
   * première (P2002 sur `Poll.messageId` — on rend le sien), ou le message est
   * un DOUBLON rendu par la clé d'idempotence (il n'est pas à cette requête).
   */
  async function createPollOrWithdrawMessage(
    pollDeps: PollDeps,
    admitted: Admitted,
    messageId: string,
    request: Parameters<typeof createPoll>[1]['request'],
    isDuplicate: boolean,
  ): Promise<{ readonly poll: PollRecord; readonly won: boolean }> {
    try {
      const poll = await createPoll(pollDeps, { conversationId: admitted.conversationId, messageId, creatorParticipantId: admitted.participantId, request });
      // #26064 — la question et les options s'écrivent APRÈS le message : si la conversation est passée au bout en
      // bout ou s'est effacée entre-temps, elles partent, et le message avec elles.
      const refusal = await refusalAfterSideWrite(prisma, admitted.conversationId);
      if (refusal !== null) {
        await prisma.poll.deleteMany({ where: { messageId } });
        throw refusal;
      }
      return { poll, won: true };
    } catch (error) {
      if (isUniqueConflict(error)) {
        const winner = await loadPoll(pollDeps.prisma, { conversationId: admitted.conversationId, messageId });
        if (winner) return { poll: winner, won: false };
      }
      // La question est du CLAIR, et une panne rejouable doit rendre sa clé d'idempotence : la ligne entière s'efface.
      if (!isDuplicate && (isE2eePlaintextRefusal(error) || isRetryableMessageWrite(error) || error instanceof ConversationErasedWhileWritingError)) {
        await eraseWrittenMessage(prisma as unknown as SettlementPrisma, { conversationId: admitted.conversationId, messageId }, 'kept');
      } else if (!isDuplicate) {
        await prisma.message.update({ where: { id: messageId }, data: { deletedAt: new Date() } }).catch((withdrawError: unknown) => {
          logger.error('poll message withdrawal failed', withdrawError);
        });
      }
      throw error;
    }
  }

  fastify.get<PollParams>('/conversations/:id/messages/:messageId/poll', { preValidation: [participantAuth] }, async (request, reply) => {
    try {
      const admitted = await admitPoll(request, reply);
      if (!admitted) return;
      return sendSuccess(reply, await readPollResults(deps(), { poll: admitted.poll, participantId: admitted.participantId }));
    } catch (error) {
      logger.error('Error reading poll', error);
      return sendInternalError(reply, 'Erreur interne lors de la lecture du sondage');
    }
  });

  fastify.put<PollParams>('/conversations/:id/messages/:messageId/poll/vote', { preValidation: [participantAuth] }, async (request, reply) => {
    try {
      const body = pollVoteRequestSchema.safeParse(request.body);
      if (!body.success) return sendBadRequest(reply, 'Validation error', { message: body.error.message });
      const admitted = await admitPoll(request, reply);
      if (!admitted) return;
      if (isEndToEndMode(admitted.regime.encryptionMode)) return sendE2eeRefusal(reply);
      return sendOutcome(reply, await castPollVote(deps(), { poll: admitted.poll, participantId: admitted.participantId, optionIds: body.data.optionIds }));
    } catch (error) {
      logger.error('Error voting on poll', error);
      return sendInternalError(reply, 'Erreur interne lors du vote');
    }
  });

  fastify.delete<PollParams>('/conversations/:id/messages/:messageId/poll/vote', { preValidation: [participantAuth] }, async (request, reply) => {
    try {
      const admitted = await admitPoll(request, reply);
      if (!admitted) return;
      if (isEndToEndMode(admitted.regime.encryptionMode)) return sendE2eeRefusal(reply);
      return sendOutcome(reply, await retractPollVote(deps(), { poll: admitted.poll, participantId: admitted.participantId }));
    } catch (error) {
      logger.error('Error retracting poll vote', error);
      return sendInternalError(reply, 'Erreur interne lors du retrait du vote');
    }
  });

  fastify.post<PollParams>('/conversations/:id/messages/:messageId/poll/close', { preValidation: [participantAuth] }, async (request, reply) => {
    try {
      const admitted = await admitPoll(request, reply);
      if (!admitted) return;
      return sendOutcome(reply, await closePoll(deps(), { poll: admitted.poll, participantId: admitted.participantId }));
    } catch (error) {
      logger.error('Error closing poll', error);
      return sendInternalError(reply, 'Erreur interne lors de la fermeture du sondage');
    }
  });
}
