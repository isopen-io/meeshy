import type { PrismaClient } from '@meeshy/shared/prisma/client';
import {
  ONCE_PER_CALL_ACTIONS,
  callActionNoticeClientMessageId,
  callActionNoticeFallbackText,
  callActionNoticeMetadata,
  type CallAction,
} from '@meeshy/shared/utils/call-action-notice';
import type { CallScreenCaptureKind } from '@meeshy/shared/types/call-capture';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';

import { postSystemNotice, type SystemNoticeDeps } from '../conversations/conversationNotice';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { CallCaptureJournal } from './callCaptureJournal';

const logger = enhancedLogger.child({ module: 'CallActionNotice' });

/**
 * CE QUI SE FAIT PENDANT UN APPEL S'INSCRIT DANS SA CONVERSATION (#24124).
 *
 * Une capture d'écran, un enregistrement d'écran, un partage d'écran, le début
 * et la fin de l'enregistrement consenti deviennent un avis système `call-action`
 * (`packages/shared/utils/call-action-notice.ts`), attribué à l'acteur que la
 * passerelle a RÉSOLU — jamais à un identifiant cru du client.
 *
 *  - Le partage et les captures d'écran ne s'écrivent qu'une fois par personne
 *    et par appel : le journal de l'appel garde le détail, la conversation la
 *    trace. Une lecture écarte le cas courant, l'index `(conversationId,
 *    clientMessageId)` tranche la course.
 *  - L'avis est une ligne SILENCIEUSE : il ne fait pas remonter la conversation,
 *    dont la bulle d'appel reste le dernier geste.
 *  - Il ne rejette jamais : c'est l'accessoire du geste, pas sa condition.
 */

export type CallActionActor = { readonly participantId: string } | { readonly userId: string };

export type CallActionInput = {
  readonly callId: string;
  readonly actor: CallActionActor;
  readonly action: CallAction;
};

export type CallActionNotifier = (input: CallActionInput) => Promise<void>;

type CallActionPrisma = Pick<PrismaClient, 'callSession' | 'participant'> & SystemNoticeDeps['prisma'];

export type CallActionNotifierDeps = {
  readonly prisma: CallActionPrisma;
  /** Lue à chaque avis : le diffuseur de messages se pose après la construction du gestionnaire d'appels. */
  readonly broadcast: () => SystemNoticeDeps['broadcast'] | null;
};

const ACTOR_SELECT = { id: true, displayName: true } as const;

/** L'acteur se lit sous la participation VIVANTE : une personne bannie ne signe aucun avis dans le fil dont elle est exclue. */
const findActor = (prisma: CallActionPrisma, actor: CallActionActor, conversationId: string) =>
  'participantId' in actor
    ? prisma.participant.findFirst({ where: { id: actor.participantId, conversationId, ...PARTICIPATION_VIVANTE }, select: ACTOR_SELECT })
    : prisma.participant.findFirst({ where: { userId: actor.userId, conversationId, ...PARTICIPATION_VIVANTE }, select: ACTOR_SELECT });

export function callActionNotifier(deps: CallActionNotifierDeps): CallActionNotifier {
  const write = async ({ callId, actor, action }: CallActionInput): Promise<void> => {
    const call = await deps.prisma.callSession.findUnique({ where: { id: callId }, select: { conversationId: true } });
    if (!call) return;
    const participant = await findActor(deps.prisma, actor, call.conversationId);
    if (!participant) return;
    const clientMessageId = ONCE_PER_CALL_ACTIONS.has(action)
      ? callActionNoticeClientMessageId({ callId, participantId: participant.id, action })
      : undefined;
    if (clientMessageId) {
      const existing = await deps.prisma.message.findFirst({
        where: { conversationId: call.conversationId, clientMessageId },
        select: { id: true },
      });
      if (existing) return;
    }
    const notice = callActionNoticeMetadata({ actor: { participantId: participant.id, displayName: participant.displayName }, action, callId });
    await postSystemNotice(
      { prisma: deps.prisma, broadcast: deps.broadcast() ?? undefined },
      {
        conversationId: call.conversationId,
        senderParticipantId: participant.id,
        content: callActionNoticeFallbackText(notice),
        metadata: notice,
        advanceConversationClock: false,
        ...(clientMessageId ? { clientMessageId } : {}),
      },
    );
  };

  return (input) =>
    write(input).catch((error: unknown) => {
      logger.warn('call action notice not written', {
        callId: input.callId,
        action: input.action,
        error: error instanceof Error ? error.message : String(error),
      });
    });
}

const SCREEN_CAPTURE_ACTION: Readonly<Record<CallScreenCaptureKind, CallAction>> = {
  screenshot: 'screenshot',
  recording: 'screen-recording',
};

export type NoticingCallCaptureJournal = CallCaptureJournal & {
  /** Le début d'un partage d'écran : il n'a pas de ligne au journal de l'appel, seulement un avis. */
  readonly screenShareStarted: (input: { readonly callId: string; readonly participantId: string }) => Promise<void>;
};

/**
 * Le journal de l'appel, doublé de sa trace dans la conversation : ce que le
 * journal ÉCRIT (sa fenêtre de 5 s a déjà écarté la rafale) s'annonce, et rien
 * d'autre. Un arrêt d'enregistrement sans auteur (fin d'appel, délai) ne
 * s'annonce pas : la bulle de l'appel dit déjà qu'il s'est terminé.
 */
export function noticingCaptureJournal(journal: CallCaptureJournal, notify: CallActionNotifier): NoticingCallCaptureJournal {
  const announce = (input: CallActionInput): void => {
    notify(input).catch(() => undefined);
  };
  return {
    list: (callId) => journal.list(callId),
    screenCaptureStarted: async (input) => {
      const written = await journal.screenCaptureStarted(input);
      if (written) announce({ callId: input.callId, actor: { participantId: input.participantId }, action: SCREEN_CAPTURE_ACTION[input.kind] });
      return written;
    },
    callRecording: async (input) => {
      const written = await journal.callRecording(input);
      if (written && input.userId !== null) announce({ callId: input.callId, actor: { userId: input.userId }, action: input.kind });
      return written;
    },
    screenShareStarted: (input) => notify({ callId: input.callId, actor: { participantId: input.participantId }, action: 'screen-share' }),
  };
}
