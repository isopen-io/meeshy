/**
 * #12638 — une base en mémoire qui tient les promesses que la vraie tient :
 * `PollVote` unique sur `(pollId, participantId)`, `updateMany` borné, un
 * message vivant ou supprimé. Partagée par les témoins du service et de la route.
 */
import type { PollPrisma } from '../../../../services/polls/pollService';

/** `closedAt` est ABSENT d'un sondage ouvert, comme en base : seule la branche `isSet: false` l'apparie. */
type StoredPoll = Record<string, unknown> & { id: string; messageId: string; closedAt?: Date | null };
type StoredVote = { pollId: string; participantId: string; optionIds: string[] };

export function memoryPollPrisma(options: { readonly messageAlive?: boolean; readonly upsertConflictsOnce?: boolean } = {}) {
  const polls: StoredPoll[] = [];
  const votes: StoredVote[] = [];
  const conflict = { pending: options.upsertConflictsOnce === true };
  const prisma: PollPrisma = {
    poll: {
      create: async ({ data }) => {
        const row = { id: `507f1f77bcf86cd7994390a${polls.length}`, ...data } as StoredPoll;
        polls.push(row);
        return row as never;
      },
      findUnique: async ({ where }) => (polls.find((poll) => poll.messageId === where.messageId) ?? null) as never,
      updateMany: async ({ where, data }) => {
        const matching = polls.filter((poll) => poll.id === where.id && where.OR.some(({ closedAt }) => (closedAt === null ? poll.closedAt === null : !('closedAt' in poll))));
        matching.forEach((poll) => Object.assign(poll, data));
        return { count: matching.length };
      },
    },
    pollVote: {
      findMany: async ({ where }) => votes.filter((vote) => vote.pollId === where.pollId) as never,
      upsert: async ({ where, create, update }) => {
        const key = where.poll_vote_unique;
        const existing = votes.find((vote) => vote.pollId === key.pollId && vote.participantId === key.participantId);
        if (conflict.pending) {
          conflict.pending = false;
          votes.push({ ...create, optionIds: [] });
          throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        }
        if (existing) {
          existing.optionIds = [...update.optionIds];
          return existing;
        }
        const row = { ...create, optionIds: [...create.optionIds] };
        votes.push(row);
        return row;
      },
      deleteMany: async ({ where }) => {
        const before = votes.length;
        const kept = votes.filter((vote) => !(vote.pollId === where.pollId && vote.participantId === where.participantId));
        votes.splice(0, votes.length, ...kept);
        return { count: before - kept.length };
      },
    },
    message: {
      findFirst: async ({ where }) => (options.messageAlive === false ? null : { id: where.id }),
    },
  };
  return { prisma, polls, votes };
}
