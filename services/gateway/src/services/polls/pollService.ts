/**
 * #12638 — le SONDAGE dans un message, côté passerelle : site unique de
 * l'écriture d'un sondage, d'un vote et d'une fermeture, et de leurs annonces.
 *
 * - UN vote par membre : `PollVote` est unique sur `(pollId, participantId)`,
 *   revoter remplace le choix, retirer supprime la ligne ;
 * - un sondage fermé (échéance passée ou geste de l'auteur) refuse tout geste ;
 *   l'échéance se CONSTATE au premier geste ou à la première lecture qui la
 *   trouve passée, et la fermeture ne s'annonce qu'une fois (`updateMany` borné
 *   à `closedAt: null`, une seule écriture gagne) ;
 * - `poll:voted` / `poll:closed` partent à la room de la conversation, moins ceux
 *   à qui le message est caché, avec les
 *   décomptes de `tallyPoll`, qui ne nomme jamais les votants d'un sondage anonyme.
 *
 * L'appartenance du votant et le régime de chiffrement se jugent dans la route,
 * avant ce service : il reçoit un participant ACTIF d'une conversation qui
 * n'est pas chiffrée de bout en bout.
 */
import { messageLifetimeOpen, type MessageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import {
  admitPollChoice,
  pollIsClosed,
  pollOptionsFrom,
  pollResultsForViewer,
  tallyPoll,
  POLL_ERROR_CODES,
  type PollClosedEventData,
  type PollCreateRequest,
  type PollErrorCode,
  type PollOption,
  type PollRecord,
  type PollViewerResults,
  type PollVotedEventData,
  type PollVoteRecord,
} from '@meeshy/shared/types/poll';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { flooredAudience, flooredTarget } from '../../socketio/flooredAudience';
import type { ServerEmitIO } from '../../socketio/serverEmit';

type PollRow = {
  readonly id: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly creatorParticipantId: string;
  readonly question: string;
  readonly options: readonly PollOption[];
  readonly multipleChoice: boolean;
  readonly anonymous: boolean;
  readonly closesAt: Date | null;
  readonly closedAt: Date | null;
};

type PollCreateData = {
  conversationId: string;
  messageId: string;
  creatorParticipantId: string;
  question: string;
  options: PollOption[];
  multipleChoice: boolean;
  anonymous: boolean;
  closesAt: Date | null;
};

type PollVoteKey = { pollId: string; participantId: string };

export type PollPrisma = {
  readonly poll: {
    create(args: { data: PollCreateData }): Promise<PollRow>;
    findUnique(args: { where: { messageId: string } }): Promise<PollRow | null>;
    updateMany(args: { where: { id: string; closedAt: null }; data: { closedAt: Date } }): Promise<{ count: number }>;
  };
  readonly pollVote: {
    findMany(args: { where: { pollId: string }; select: { participantId: true; optionIds: true } }): Promise<PollVoteRecord[]>;
    upsert(args: {
      where: { poll_vote_unique: PollVoteKey };
      create: PollVoteKey & { optionIds: string[] };
      update: { optionIds: string[] };
    }): Promise<unknown>;
    deleteMany(args: { where: PollVoteKey }): Promise<{ count: number }>;
  };
  readonly message: {
    findFirst(args: {
      where: { id: string; conversationId: string; deletedAt: null; AND: MessageLifetimeOpen[] };
      select: { id: true };
    }): Promise<{ id: string } | null>;
  };
};

/** Où vit le sondage annoncé. Ses décomptes se lisent APRÈS l'audience, juste avant l'émission : lus avant, deux votes proches s'annonceraient dans le désordre. */
type PollPlace = Pick<PollRecord, 'conversationId' | 'messageId'>;

export type PollEmitter = {
  voted(poll: PollPlace, results: () => Promise<PollVotedEventData | null>): void | Promise<void>;
  closed(poll: PollPlace, results: () => Promise<PollClosedEventData>): void | Promise<void>;
};

export type PollDeps = {
  readonly prisma: PollPrisma;
  readonly emit: PollEmitter;
  readonly now: () => Date;
};

export type PollOutcome =
  | { readonly ok: true; readonly results: PollViewerResults }
  | { readonly ok: false; readonly code: PollErrorCode };

export class PollClosesAtPastError extends Error {
  constructor() {
    super(POLL_ERROR_CODES.CLOSES_AT_PAST);
  }
}

export type PollAudiencePrisma = Parameters<typeof flooredAudience>[0];

/**
 * La room de la conversation, MOINS ceux à qui ce message est caché : les décomptes portent la question et les options
 * (#26215). Best-effort : une diffusion manquée ne défait jamais un vote écrit, et une audience illisible se tait.
 */
export function pollEmitterFromIO(prisma: PollAudiencePrisma, io: ServerEmitIO | null | undefined, onError?: (error: unknown) => void): PollEmitter {
  const emitToReaders = async <Results>(
    { conversationId, messageId }: PollPlace,
    results: () => Promise<Results | null>,
    send: (readers: ReturnType<ServerEmitIO['to']>, data: Results) => unknown,
  ): Promise<void> => {
    if (!io) return;
    try {
      const audience = await flooredAudience(prisma, conversationId, messageId, onError);
      const readers = flooredTarget((rooms) => io.to(rooms), audience);
      const data = readers && (await results());
      if (readers && data) send(readers, data);
    } catch (error) {
      onError?.(error);
    }
  };
  return {
    voted: (poll, results) => emitToReaders(poll, results, (readers, data) => readers.emit(SERVER_EVENTS.POLL_VOTED, data)),
    closed: (poll, results) => emitToReaders(poll, results, (readers, data) => readers.emit(SERVER_EVENTS.POLL_CLOSED, data)),
  };
}

const recordOf = (row: PollRow): PollRecord => ({
  id: row.id,
  conversationId: row.conversationId,
  messageId: row.messageId,
  creatorParticipantId: row.creatorParticipantId,
  question: row.question,
  options: row.options.map((option) => ({ id: option.id, text: option.text })),
  multipleChoice: row.multipleChoice,
  anonymous: row.anonymous,
  closesAt: row.closesAt ?? null,
  closedAt: row.closedAt ?? null,
});

/** Une échéance déjà passée se refuse avant tout envoi : le message du sondage ne part pas. */
export const pollClosesAtIsPast = (closesAt: string | undefined, now: Date): boolean =>
  closesAt !== undefined && new Date(closesAt).getTime() <= now.getTime();

export async function createPoll(
  deps: PollDeps,
  input: { readonly conversationId: string; readonly messageId: string; readonly creatorParticipantId: string; readonly request: PollCreateRequest },
): Promise<PollRecord> {
  if (pollClosesAtIsPast(input.request.closesAt, deps.now())) throw new PollClosesAtPastError();
  const closesAt = input.request.closesAt ? new Date(input.request.closesAt) : null;
  const row = await deps.prisma.poll.create({
    data: {
      conversationId: input.conversationId,
      messageId: input.messageId,
      creatorParticipantId: input.creatorParticipantId,
      question: input.request.question.trim(),
      options: [...pollOptionsFrom(input.request.options)],
      multipleChoice: input.request.multipleChoice,
      anonymous: input.request.anonymous,
      closesAt,
    },
  });
  return recordOf(row);
}

/** Le sondage d'un message VIVANT de cette conversation ; sinon rien, sans dire pourquoi. */
export async function loadPoll(
  prisma: PollPrisma,
  key: { readonly conversationId: string; readonly messageId: string },
): Promise<PollRecord | null> {
  const row = await prisma.poll.findUnique({ where: { messageId: key.messageId } });
  if (!row || row.conversationId !== key.conversationId) return null;
  const message = await prisma.message.findFirst({
    where: { id: key.messageId, conversationId: key.conversationId, deletedAt: null, AND: [messageLifetimeOpen()] },
    select: { id: true },
  });
  return message ? recordOf(row) : null;
}

const votesOf = (deps: PollDeps, poll: PollRecord): Promise<PollVoteRecord[]> =>
  deps.prisma.pollVote.findMany({ where: { pollId: poll.id }, select: { participantId: true, optionIds: true } });

/** Pose `closedAt` si personne ne l'a posé avant ; seule l'écriture gagnante annonce la fermeture. */
async function closeOnce(deps: PollDeps, poll: PollRecord, closedAt: Date): Promise<PollRecord> {
  const { count } = await deps.prisma.poll.updateMany({ where: { id: poll.id, closedAt: null }, data: { closedAt } });
  const closed = { ...poll, closedAt: poll.closedAt ?? closedAt };
  if (count === 1) await deps.emit.closed(closed, async () => tallyPoll(closed, await votesOf(deps, closed)));
  return closed;
}

async function settled(deps: PollDeps, poll: PollRecord): Promise<PollRecord> {
  if (poll.closedAt !== null || poll.closesAt === null || !pollIsClosed(poll, deps.now())) return poll;
  return closeOnce(deps, poll, poll.closesAt);
}

/** Le décompte à annoncer après un vote ; rien si le sondage s'est fermé entre-temps : `poll:closed` a le dernier mot. */
async function openTally(deps: PollDeps, poll: PollRecord): Promise<PollVotedEventData | null> {
  const votes = await votesOf(deps, poll);
  const current = await loadPoll(deps.prisma, poll);
  return current && current.closedAt === null ? tallyPoll(current, votes) : null;
}

async function announceVote(deps: PollDeps, poll: PollRecord, participantId: string): Promise<PollOutcome> {
  const [votes] = await Promise.all([votesOf(deps, poll), deps.emit.voted(poll, () => openTally(deps, poll))]);
  return { ok: true, results: pollResultsForViewer(poll, votes, participantId) };
}

export const isUniqueConflict = (error: unknown): boolean =>
  typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'P2002';

/**
 * L'upsert de Prisma sur MongoDB n'est pas atomique : deux votes simultanés du
 * même membre peuvent créer tous les deux, et l'index unique refuse le second
 * (P2002). Le rejouer UNE fois trouve la ligne du premier et la met à jour.
 */
async function upsertVote(deps: PollDeps, key: PollVoteKey, optionIds: readonly string[]): Promise<void> {
  const write = () =>
    deps.prisma.pollVote.upsert({
      where: { poll_vote_unique: key },
      create: { ...key, optionIds: [...optionIds] },
      update: { optionIds: [...optionIds] },
    });
  try {
    await write();
  } catch (error) {
    if (!isUniqueConflict(error)) throw error;
    await write();
  }
}

export async function readPollResults(
  deps: PollDeps,
  input: { readonly poll: PollRecord; readonly participantId: string },
): Promise<PollViewerResults> {
  const poll = await settled(deps, input.poll);
  return pollResultsForViewer(poll, await votesOf(deps, poll), input.participantId);
}

export async function castPollVote(
  deps: PollDeps,
  input: { readonly poll: PollRecord; readonly participantId: string; readonly optionIds: readonly string[] },
): Promise<PollOutcome> {
  const poll = await settled(deps, input.poll);
  if (pollIsClosed(poll, deps.now())) return { ok: false, code: POLL_ERROR_CODES.CLOSED };
  const choice = admitPollChoice(poll, input.optionIds);
  if (!choice.ok) return { ok: false, code: POLL_ERROR_CODES.INVALID_CHOICE };
  await upsertVote(deps, { pollId: poll.id, participantId: input.participantId }, choice.optionIds);
  return announceVote(deps, poll, input.participantId);
}

export async function retractPollVote(
  deps: PollDeps,
  input: { readonly poll: PollRecord; readonly participantId: string },
): Promise<PollOutcome> {
  const poll = await settled(deps, input.poll);
  if (pollIsClosed(poll, deps.now())) return { ok: false, code: POLL_ERROR_CODES.CLOSED };
  const { count } = await deps.prisma.pollVote.deleteMany({ where: { pollId: poll.id, participantId: input.participantId } });
  if (count === 0) return { ok: true, results: pollResultsForViewer(poll, await votesOf(deps, poll), input.participantId) };
  return announceVote(deps, poll, input.participantId);
}

export async function closePoll(
  deps: PollDeps,
  input: { readonly poll: PollRecord; readonly participantId: string },
): Promise<PollOutcome> {
  if (input.poll.creatorParticipantId !== input.participantId) return { ok: false, code: POLL_ERROR_CODES.NOT_CREATOR };
  const poll = pollIsClosed(input.poll, deps.now()) ? await settled(deps, input.poll) : await closeOnce(deps, input.poll, deps.now());
  return { ok: true, results: pollResultsForViewer(poll, await votesOf(deps, poll), input.participantId) };
}
