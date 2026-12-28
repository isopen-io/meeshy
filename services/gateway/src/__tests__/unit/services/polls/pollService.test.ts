/**
 * #12638 — le sondage dans un message : un vote par membre, retirable, des
 * résultats qui ne nomment pas les votants d'un sondage anonyme, une échéance
 * qui ferme et s'annonce une fois.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import {
  castPollVote,
  closePoll,
  createPoll,
  loadPoll,
  readPollResults,
  retractPollVote,
  type PollDeps,
} from '../../../../services/polls/pollService';
import { memoryPollPrisma } from './pollMemoryPrisma';
import { pollCreateRequestSchema, type PollClosedEventData, type PollVotedEventData } from '@meeshy/shared/types/poll';

const CONVERSATION_ID = '507f1f77bcf86cd799439077';
const MESSAGE_ID = '507f1f77bcf86cd799439088';
const ALICE = '507f1f77bcf86cd799439001';
const BOB = '507f1f77bcf86cd799439002';
const NOW = new Date('2026-11-27T10:00:00.000Z');

function makeDeps(options: { readonly now?: Date; readonly messageAlive?: boolean; readonly upsertConflictsOnce?: boolean } = {}) {
  const store = memoryPollPrisma(options);
  const voted: PollVotedEventData[] = [];
  const closed: PollClosedEventData[] = [];
  const deps: PollDeps = {
    prisma: store.prisma,
    emit: {
      voted: async ({ conversationId }, results) => { expect(conversationId).toBe(CONVERSATION_ID); const data = await results(); if (data) voted.push(data); },
      closed: async ({ conversationId }, results) => { expect(conversationId).toBe(CONVERSATION_ID); closed.push(await results()); },
    },
    now: () => options.now ?? NOW,
  };
  return { deps, store, voted, closed };
}

const request = (overrides: Record<string, unknown> = {}) =>
  pollCreateRequestSchema.parse({ question: 'On mange où ?', options: ['Pizza', 'Sushi', 'Tacos'], ...overrides });

async function aPoll(deps: PollDeps, overrides: Record<string, unknown> = {}) {
  await createPoll(deps, { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID, creatorParticipantId: ALICE, request: request(overrides) });
  const poll = await loadPoll(deps.prisma, { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID });
  if (!poll) throw new Error('poll not created');
  return poll;
}

describe('le schéma de création', () => {
  it('accepte de 2 à 10 options et refuse au-delà', () => {
    expect(pollCreateRequestSchema.safeParse({ question: 'Q', options: ['a'] }).success).toBe(false);
    expect(pollCreateRequestSchema.safeParse({ question: 'Q', options: ['a', 'b'] }).success).toBe(true);
    const eleven = Array.from({ length: 11 }, (_, index) => `option ${index}`);
    expect(pollCreateRequestSchema.safeParse({ question: 'Q', options: eleven.slice(0, 10) }).success).toBe(true);
    expect(pollCreateRequestSchema.safeParse({ question: 'Q', options: eleven }).success).toBe(false);
  });

  it('refuse deux options identiques et une question vide', () => {
    expect(pollCreateRequestSchema.safeParse({ question: 'Q', options: ['Oui', ' oui '] }).success).toBe(false);
    expect(pollCreateRequestSchema.safeParse({ question: '   ', options: ['a', 'b'] }).success).toBe(false);
  });
});

describe('createPoll', () => {
  it('garde la question, des options à rangs stables et ses réglages', async () => {
    const { deps } = makeDeps();
    const poll = await aPoll(deps, { multipleChoice: true, anonymous: true, closesAt: '2026-11-28T10:00:00.000Z' });
    expect(poll.options).toEqual([{ id: 'o1', text: 'Pizza' }, { id: 'o2', text: 'Sushi' }, { id: 'o3', text: 'Tacos' }]);
    expect(poll.multipleChoice).toBe(true);
    expect(poll.anonymous).toBe(true);
    expect(poll.closesAt?.toISOString()).toBe('2026-11-28T10:00:00.000Z');
    expect(poll.creatorParticipantId).toBe(ALICE);
  });

  it("refuse une échéance déjà passée", async () => {
    const { deps } = makeDeps();
    await expect(
      createPoll(deps, { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID, creatorParticipantId: ALICE, request: request({ closesAt: '2026-11-27T09:00:00.000Z' }) }),
    ).rejects.toThrow('POLL_CLOSES_AT_PAST');
  });
});

describe('castPollVote', () => {
  it("n'accepte qu'un vote par membre : revoter remplace le choix", async () => {
    const { deps, store } = makeDeps();
    const poll = await aPoll(deps);
    await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o1'] });
    const outcome = await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o2'] });
    expect(store.votes).toHaveLength(1);
    expect(outcome.ok && outcome.results.myOptionIds).toEqual(['o2']);
    expect(outcome.ok && outcome.results.totalVoters).toBe(1);
    expect(outcome.ok && outcome.results.options.map((option) => option.votes)).toEqual([0, 1, 0]);
  });

  it('refuse deux options sur un sondage à choix unique, et une option inconnue', async () => {
    const { deps, store } = makeDeps();
    const poll = await aPoll(deps);
    expect(await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o1', 'o2'] })).toEqual({ ok: false, code: 'POLL_INVALID_CHOICE' });
    expect(await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o9'] })).toEqual({ ok: false, code: 'POLL_INVALID_CHOICE' });
    expect(store.votes).toHaveLength(0);
  });

  it('accepte plusieurs options sur un sondage à choix multiple', async () => {
    const { deps } = makeDeps();
    const poll = await aPoll(deps, { multipleChoice: true });
    const outcome = await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o3', 'o1'] });
    expect(outcome.ok && outcome.results.myOptionIds).toEqual(['o1', 'o3']);
  });

  it('émet poll:voted à la room de la conversation avec les décomptes', async () => {
    const { deps, voted } = makeDeps();
    const poll = await aPoll(deps);
    await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o1'] });
    expect(voted).toHaveLength(1);
    expect(voted[0].messageId).toBe(MESSAGE_ID);
    expect(voted[0].options[0]).toEqual({ id: 'o1', text: 'Pizza', votes: 1, voterParticipantIds: [BOB] });
    expect(voted[0]).not.toHaveProperty('myOptionIds');
  });

  it("ne nomme aucun votant d'un sondage anonyme, ni dans l'événement ni dans les résultats", async () => {
    const { deps, voted } = makeDeps();
    const poll = await aPoll(deps, { anonymous: true });
    await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o2'] });
    const results = await readPollResults(deps, { poll, participantId: ALICE });
    expect(voted[0].options[1]).toEqual({ id: 'o2', text: 'Sushi', votes: 1 });
    expect(results.options.every((option) => !('voterParticipantIds' in option))).toBe(true);
    expect(JSON.stringify(results)).not.toContain(BOB);
  });

  it("refuse un vote sur un sondage dont l'échéance est passée, le ferme et émet poll:closed une seule fois", async () => {
    const { deps, voted, closed, store } = makeDeps();
    const poll = await aPoll(deps, { closesAt: '2026-11-27T11:00:00.000Z' });
    const later = { ...deps, now: () => new Date('2026-11-27T12:00:00.000Z') };
    expect(await castPollVote(later, { poll, participantId: BOB, optionIds: ['o1'] })).toEqual({ ok: false, code: 'POLL_CLOSED' });
    await readPollResults(later, { poll, participantId: BOB });
    expect(store.votes).toHaveLength(0);
    expect(voted).toHaveLength(0);
    expect(closed).toHaveLength(1);
    expect(closed[0].closedAt).toBe('2026-11-27T11:00:00.000Z');
  });
});

describe('deux votes simultanés du même membre', () => {
  it("convergent sur UNE ligne quand l'index unique refuse le second", async () => {
    const { deps, store } = makeDeps({ upsertConflictsOnce: true });
    const poll = await aPoll(deps);
    const outcome = await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o3'] });
    expect(outcome.ok && outcome.results.myOptionIds).toEqual(['o3']);
    expect(store.votes).toHaveLength(1);
  });
});

describe('retractPollVote', () => {
  it('retire le vote du membre et seulement le sien', async () => {
    const { deps, voted } = makeDeps();
    const poll = await aPoll(deps);
    await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o1'] });
    await castPollVote(deps, { poll, participantId: ALICE, optionIds: ['o1'] });
    const outcome = await retractPollVote(deps, { poll, participantId: BOB });
    expect(outcome.ok && outcome.results.myOptionIds).toEqual([]);
    expect(outcome.ok && outcome.results.options[0]).toEqual({ id: 'o1', text: 'Pizza', votes: 1, voterParticipantIds: [ALICE] });
    expect(voted).toHaveLength(3);
  });

  it('refuse sur un sondage fermé', async () => {
    const { deps } = makeDeps();
    const poll = await aPoll(deps);
    await castPollVote(deps, { poll, participantId: BOB, optionIds: ['o1'] });
    await closePoll(deps, { poll, participantId: ALICE });
    const closedPoll = await loadPoll(deps.prisma, { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID });
    expect(await retractPollVote(deps, { poll: closedPoll!, participantId: BOB })).toEqual({ ok: false, code: 'POLL_CLOSED' });
  });
});

describe('closePoll', () => {
  it("n'est permis qu'à l'auteur, et émet poll:closed", async () => {
    const { deps, closed } = makeDeps();
    const poll = await aPoll(deps);
    expect(await closePoll(deps, { poll, participantId: BOB })).toEqual({ ok: false, code: 'POLL_NOT_CREATOR' });
    const outcome = await closePoll(deps, { poll, participantId: ALICE });
    expect(outcome.ok && outcome.results.closedAt).toBe(NOW.toISOString());
    expect(closed).toHaveLength(1);
  });
});

describe('loadPoll', () => {
  it("ne rend pas le sondage d'une autre conversation ni celui d'un message supprimé", async () => {
    const { deps } = makeDeps();
    await aPoll(deps);
    expect(await loadPoll(deps.prisma, { conversationId: '507f1f77bcf86cd799439099', messageId: MESSAGE_ID })).toBeNull();
    const gone = makeDeps({ messageAlive: false });
    await createPoll(gone.deps, { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID, creatorParticipantId: ALICE, request: request() });
    expect(await loadPoll(gone.deps.prisma, { conversationId: CONVERSATION_ID, messageId: MESSAGE_ID })).toBeNull();
  });
});
