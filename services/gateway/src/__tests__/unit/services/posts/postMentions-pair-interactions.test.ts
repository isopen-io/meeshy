/**
 * #14034 — mentionner quelqu'un dans un post compte pour la paire : une
 * `mention` par mentionné persisté à la création, et à l'édition une par
 * ENTRANT seulement, jamais pour un mentionné conservé ni hors de portée.
 * Le témoin lit l'état de l'agrégat après la résolution.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const reach = jest.fn<(prisma: unknown, params: { postId: string; authorId: string; candidateIds: readonly string[] }) => Promise<ReadonlySet<string>>>();

jest.mock('../../../../services/posts/postMentionReach', () => ({
  reachablePostMentions: (prisma: unknown, params: { postId: string; authorId: string; candidateIds: readonly string[] }) =>
    reach(prisma, params),
}));

import { resolvePostMentions, reconcilePostMentions } from '../../../../services/posts/postMentions';

const AUTHOR = '5f0000000000000000000001';
const ALICE = '5f0000000000000000000002';
const BOB = '5f0000000000000000000003';
const CAROL = '5f0000000000000000000004';
const POST = { id: 'post-1', authorId: AUTHOR, type: 'POST' as const, visibility: 'PUBLIC' };

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

function makePrisma(previous: ReadonlyArray<{ mentionedUserId: string; display?: string | null }> = []) {
  const store = pairInteractionStore();
  const prisma = {
    ...store.prisma,
    postMention: {
      findMany: jest.fn(async () => previous),
      deleteMany: jest.fn(async () => ({ count: 0 })),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    notification: {
      findRaw: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
    user: {
      findMany: jest.fn(async (args: { where?: { id?: { in?: readonly string[] } } }) =>
        (args?.where?.id?.in ?? []).map((id) => ({ id }))),
    },
  };
  return { store, prisma };
}

function makeMentionService(usernames: ReadonlyArray<readonly [string, string]>) {
  return {
    extractMentions: jest.fn(() => usernames.map(([name]) => name)),
    resolveUsernames: jest.fn(async () =>
      new Map(usernames.map(([name, id]) => [name, { id, username: name }]))),
    createPostMentions: jest.fn(async () => undefined),
  };
}

const notifier = () => ({
  createPostMentionNotificationsBatch: jest.fn(async () => undefined),
});

describe('mentions de post — agrégat des paires (#14034)', () => {
  it('à la création, une mention par mentionné persisté', async () => {
    reach.mockImplementation(async (_prisma, params) => new Set(params.candidateIds));
    const { store, prisma } = makePrisma();
    const mentionService = makeMentionService([['alice', ALICE], ['bob', BOB]]);

    const result = await resolvePostMentions({
      prisma, mentionService, notificationService: notifier(), post: POST, content: 'salut @alice @bob',
    });
    await settle();

    expect(result.mentionedUserIds).toEqual([ALICE, BOB]);
    expect(store.days()).toHaveLength(2);
    expect(store.days().map((d) => [d.userHighId, d.byLowMention])).toEqual([[ALICE, 1], [BOB, 1]]);
  });

  it('à l’édition, seul l’entrant compte — le conservé et le partant ne comptent pas', async () => {
    reach.mockImplementation(async (_prisma, params) => new Set(params.candidateIds));
    const { store, prisma } = makePrisma([
      { mentionedUserId: ALICE, display: 'INLINE' },
      { mentionedUserId: CAROL, display: 'INLINE' },
    ]);
    const mentionService = makeMentionService([['alice', ALICE], ['bob', BOB]]);

    const result = await reconcilePostMentions({
      prisma, mentionService, notificationService: notifier(), post: POST, content: 'salut @alice @bob',
    });
    await settle();

    expect(result.newlyMentionedUserIds).toEqual([BOB]);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: AUTHOR, userHighId: BOB, byLowMention: 1 });
  });

  it('un candidat hors de portée ne compte pas', async () => {
    reach.mockImplementation(async () => new Set<string>());
    const { store, prisma } = makePrisma();
    const mentionService = makeMentionService([['alice', ALICE]]);

    const result = await resolvePostMentions({
      prisma, mentionService, notificationService: notifier(), post: POST, content: 'salut @alice',
    });
    await settle();

    expect(result.mentionedUserIds).toEqual([]);
    expect(mentionService.createPostMentions).not.toHaveBeenCalled();
    expect(store.days()).toHaveLength(0);
  });

  it('une résolution en échec ne compte rien', async () => {
    reach.mockImplementation(async (_prisma, params) => new Set(params.candidateIds));
    const { store, prisma } = makePrisma();
    const mentionService = makeMentionService([['alice', ALICE]]);
    mentionService.resolveUsernames.mockRejectedValue(new Error('mongo down'));

    const result = await resolvePostMentions({
      prisma, mentionService, notificationService: notifier(), post: POST, content: 'salut @alice',
    });
    await settle();

    expect(result.reconciled).toBe(false);
    expect(store.days()).toHaveLength(0);
  });
});
