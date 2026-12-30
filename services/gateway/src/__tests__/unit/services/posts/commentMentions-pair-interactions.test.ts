/**
 * #14034 — mentionner quelqu'un dans un commentaire compte pour la paire :
 * une `mention` par id admis (`admitCommentMentions` + audience `mayReceive`),
 * jamais pour un id refusé par l'un ou l'autre filtre. Le témoin lit l'état
 * de l'agrégat après `notifyCommentAdded`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import { pairInteractionStore } from '../../../helpers/pair-interaction-store';

const reach = jest.fn<(prisma: unknown, params: { postId: string; authorId: string; candidateIds: readonly string[] }) => Promise<ReadonlySet<string>>>();

jest.mock('../../../../services/posts/postMentionReach', () => ({
  reachablePostMentions: (prisma: unknown, params: { postId: string; authorId: string; candidateIds: readonly string[] }) =>
    reach(prisma, params),
}));

import { notifyCommentAdded } from '../../../../routes/posts/commentAddedNotifications';

const COMMENTER = '5f0000000000000000000001';
const FRIEND = '5f0000000000000000000002';
const BLOCKER = '5f0000000000000000000003';
const POST_ID = 'post-1';

const settle = async () => {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
};

beforeEach(() => {
  reach.mockReset();
});

function onlyReachable(...ids: string[]) {
  reach.mockImplementation(async (_prisma, params) =>
    new Set(params.candidateIds.filter((id) => ids.includes(id))));
}

function build() {
  const store = pairInteractionStore();
  const notificationService = {
    createCommentMentionNotificationsBatch: jest.fn(async () => undefined),
    createPostCommentNotification: jest.fn(async () => null),
    createCommentReplyNotification: jest.fn(async () => null),
    createStoryCommentNotificationsBatch: jest.fn(async () => undefined),
  };
  const mentionService = {
    extractMentions: jest.fn(() => ['ami', 'bloqueur']),
    resolveUsernames: jest.fn(async () =>
      new Map([['ami', { id: FRIEND }], ['bloqueur', { id: BLOCKER }]])),
    createCommentMentions: jest.fn(async () => undefined),
  };
  const fastify = { prisma: store.prisma, notificationService } as never;
  const post = {
    authorId: '5f0000000000000000000004', type: 'POST', createdAt: new Date(), expiresAt: null,
    visibility: 'PUBLIC', visibilityUserIds: [], communityId: null,
  } as never;
  return { store, fastify, mentionService, post };
}

describe('mentions de commentaire — agrégat des paires (#14034)', () => {
  it('une mention admise compte envers le mentionné', async () => {
    onlyReachable(FRIEND);
    const { store, fastify, mentionService, post } = build();

    await notifyCommentAdded({
      fastify, mentionService, commenterId: COMMENTER, commentId: 'c-1', postId: POST_ID, post,
      content: '@ami @bloqueur', parentId: undefined,
    });
    await settle();

    expect(mentionService.createCommentMentions).toHaveBeenCalledWith('c-1', [FRIEND]);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userLowId: COMMENTER, userHighId: FRIEND, byLowMention: 1 });
  });

  it('un id écarté par l’audience ne compte pas, l’admis oui', async () => {
    onlyReachable(FRIEND, BLOCKER);
    const { store, fastify, mentionService, post } = build();

    await notifyCommentAdded({
      fastify, mentionService, commenterId: COMMENTER, commentId: 'c-1', postId: POST_ID, post,
      content: '@ami @bloqueur', parentId: undefined,
      audience: async (recipientId: string) => recipientId === FRIEND,
    });
    await settle();

    expect(mentionService.createCommentMentions).toHaveBeenCalledWith('c-1', [FRIEND]);
    expect(store.days()).toHaveLength(1);
    expect(store.days()[0]).toMatchObject({ userHighId: FRIEND, byLowMention: 1 });
  });

  it('aucune mention admise : aucun comptage', async () => {
    onlyReachable();
    const { store, fastify, mentionService, post } = build();

    await notifyCommentAdded({
      fastify, mentionService, commenterId: COMMENTER, commentId: 'c-1', postId: POST_ID, post,
      content: '@ami @bloqueur', parentId: undefined,
    });
    await settle();

    expect(mentionService.createCommentMentions).not.toHaveBeenCalled();
    expect(store.days()).toHaveLength(0);
  });
});
