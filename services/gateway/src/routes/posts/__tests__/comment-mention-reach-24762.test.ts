/**
 * #24762 — une mention dans un commentaire suit la loi de portée des posts.
 *
 * Le commentaire relisait son texte brut : « @pseudo » d'un compte qui m'a
 * bloqué, ou d'un compte caché, écrivait une ligne `CommentMention`, poussait
 * une notification et servait son nom et son avatar. La loi existe pour les
 * posts (`reachablePostMentions`, #24657) ; le commentaire la consulte
 * désormais, avec l'auteur du COMMENTAIRE pour auteur.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import type { FastifyInstance } from 'fastify';
import type { MentionService } from '../../../services/MentionService';
import { notifyCommentAdded } from '../commentAddedNotifications';

const COMMENTER = '507f1f77bcf86cd799424762';
const POST_AUTHOR = '507f1f77bcf86cd799424763';
const FRIEND = '507f1f77bcf86cd799424764';
const BLOCKER = '507f1f77bcf86cd799424765';
const POST_ID = '507f1f77bcf86cd799424766';
const COMMENT_ID = '507f1f77bcf86cd799424767';

const USERS: Record<string, { id: string; username: string }> = {
  ami: { id: FRIEND, username: 'Ami' },
  bloqueur: { id: BLOCKER, username: 'bloqueur' },
};

function harness(reach: (candidateIds: readonly string[]) => Promise<ReadonlySet<string>>) {
  const createCommentMentions = jest.fn<(commentId: string, ids: string[]) => Promise<void>>().mockResolvedValue(undefined);
  const mentionBatch = jest.fn<(params: { mentionedUserIds: string[] }) => Promise<void>>().mockResolvedValue(undefined);
  const mentionService = {
    extractMentions: (content: string) => [...content.matchAll(/@(\w+)/g)].map((m) => m[1] ?? ''),
    resolveUsernames: async (names: string[]) =>
      new Map(names.filter((name) => USERS[name.toLowerCase()]).map((name) => [name, USERS[name.toLowerCase()]!])),
    createCommentMentions,
  } as unknown as MentionService;
  const fastify = {
    prisma: { postComment: { findUnique: async () => null } },
    notificationService: {
      createCommentMentionNotificationsBatch: mentionBatch,
      createPostCommentNotification: jest.fn<() => Promise<null>>().mockResolvedValue(null),
      createCommentReplyNotification: jest.fn<() => Promise<null>>().mockResolvedValue(null),
      createStoryCommentNotificationsBatch: jest.fn<() => Promise<void>>().mockResolvedValue(undefined),
    },
  } as unknown as FastifyInstance;

  const run = (content: string) =>
    notifyCommentAdded({
      fastify,
      mentionService,
      mentionReach: reach,
      commenterId: COMMENTER,
      commentId: COMMENT_ID,
      postId: POST_ID,
      post: {
        authorId: POST_AUTHOR,
        type: 'POST',
        createdAt: new Date('2026-12-19T10:00:00Z'),
        expiresAt: null,
        visibility: 'PUBLIC',
        visibilityUserIds: [],
        communityId: null,
      } as never,
      content,
      parentId: undefined,
    });

  return { run, createCommentMentions, mentionBatch };
}

describe('mentions d’un commentaire sous la loi de portée des posts (#24762)', () => {
  it('@pseudo d’un compte qui m’a bloqué ⇒ ni mention, ni notification, ni nom servi', async () => {
    const { run, createCommentMentions, mentionBatch } = harness(async (ids) => new Set(ids.filter((id) => id !== BLOCKER)));

    const outcome = await run('salut @bloqueur');

    expect(createCommentMentions).not.toHaveBeenCalled();
    expect(mentionBatch).not.toHaveBeenCalled();
    expect(outcome.mentionedUsernames).toEqual([]);
  });

  it('une mention admise s’écrit, se notifie et se sert', async () => {
    const { run, createCommentMentions, mentionBatch } = harness(async (ids) => new Set(ids.filter((id) => id !== BLOCKER)));

    const outcome = await run('salut @Ami et @bloqueur');

    expect(createCommentMentions).toHaveBeenCalledWith(COMMENT_ID, [FRIEND]);
    expect(mentionBatch.mock.calls[0]?.[0].mentionedUserIds).toEqual([FRIEND]);
    expect(outcome.mentionedUsernames).toEqual(['Ami']);
  });

  it('la loi est interrogée pour l’auteur du commentaire, sur les seuls nommés', async () => {
    const reach = jest.fn<(ids: readonly string[]) => Promise<ReadonlySet<string>>>().mockResolvedValue(new Set());
    const { run } = harness(reach);

    await run('salut @Ami et @inconnu');

    expect(reach).toHaveBeenCalledWith([FRIEND]);
  });

  it('une loi illisible ⇒ on s’abstient : rien ne s’écrit, rien ne part', async () => {
    const { run, createCommentMentions, mentionBatch } = harness(async () => {
      throw new Error('mongo down');
    });

    const outcome = await run('salut @Ami');

    expect(createCommentMentions).not.toHaveBeenCalled();
    expect(mentionBatch).not.toHaveBeenCalled();
    expect(outcome.mentionedUsernames).toEqual([]);
  });
});
