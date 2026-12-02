import { describe, expect, it } from 'vitest';
import { pollResultsForViewer, tallyPoll, type PollRecord, type PollVoteRecord } from '../../types/poll';

const poll = (over: Partial<PollRecord> = {}): PollRecord => ({
  id: 'p1',
  conversationId: 'c1',
  messageId: 'm1',
  creatorParticipantId: 'alice',
  question: 'On mange où ?',
  options: [
    { id: 'a', text: 'Ici' },
    { id: 'b', text: 'Là-bas' },
  ],
  multipleChoice: false,
  anonymous: false,
  closesAt: null,
  closedAt: null,
  ...over,
});

const vote = (participantId: string, ...optionIds: string[]): PollVoteRecord => ({ participantId, optionIds });

describe('tallyPoll', () => {
  it('compte une voix par option choisie', () => {
    const results = tallyPoll(poll(), [vote('alice', 'a'), vote('bob', 'b'), vote('chloe', 'a')]);

    expect(results.totalVoters).toBe(3);
    expect(results.options.map((option) => option.votes)).toEqual([2, 1]);
  });

  it('ne compte qu’une fois un membre dont deux lignes de vote existent : la dernière ligne gagne', () => {
    const results = tallyPoll(poll(), [vote('alice', 'a'), vote('bob', 'a'), vote('alice', 'b')]);

    expect(results.totalVoters).toBe(2);
    expect(results.options.map((option) => option.votes)).toEqual([1, 1]);
    expect(results.options.map((option) => option.voterParticipantIds)).toEqual([['bob'], ['alice']]);
  });

  it('ne compte pas deux fois deux lignes identiques d’un même membre', () => {
    const results = tallyPoll(poll(), [vote('alice', 'a'), vote('alice', 'a')]);

    expect(results.totalVoters).toBe(1);
    expect(results.options[0]?.votes).toBe(1);
  });
});

describe('pollResultsForViewer', () => {
  it('rend au lecteur le choix que le décompte lui attribue', () => {
    const results = pollResultsForViewer(poll(), [vote('alice', 'a'), vote('alice', 'b')], 'alice');

    expect(results.myOptionIds).toEqual(['b']);
    expect(results.options.map((option) => option.votes)).toEqual([0, 1]);
  });
});
