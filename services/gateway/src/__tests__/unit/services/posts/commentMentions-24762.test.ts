/**
 * #24762 — une mention dans un COMMENTAIRE de publication obéit à la loi de
 * portée des posts (#24657) : un « @pseudo » qui désigne un compte qui m'a
 * bloqué, que j'ai bloqué ou un compte caché hors du fil ne s'écrit pas, ne
 * se notifie pas, et son nom n'est jamais servi dans `meta.mentionedUsers`.
 *
 * Avant ce lot, les routes de commentaires relisaient le TEXTE BRUT
 * (`UNVALIDATED_POST_TEXT`) : tout compte actif nommé voyait son id, son nom
 * et son avatar servis — un oracle d'existence et de nom.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const reach = jest.fn<(prisma: unknown, params: { postId: string; authorId: string; candidateIds: readonly string[] }) => Promise<ReadonlySet<string>>>();

jest.mock('../../../../services/posts/postMentionReach', () => ({
  reachablePostMentions: (prisma: unknown, params: { postId: string; authorId: string; candidateIds: readonly string[] }) => reach(prisma, params),
}));

import { admitCommentMentions, servedCommentMentions } from '../../../../services/posts/commentMentions';
import { notifyCommentAdded } from '../../../../routes/posts/commentAddedNotifications';

const AUTHOR = 'u-author';
const FRIEND = 'u-friend';
const BLOCKER = 'u-blocker';
const POST_ID = 'post-1';

const USERS = [
  { id: FRIEND, username: 'ami', displayName: 'Ami', firstName: null, lastName: null, avatar: 'a.png', isActive: true },
  { id: BLOCKER, username: 'bloqueur', displayName: 'Bloqueur', firstName: null, lastName: null, avatar: 'b.png', isActive: true },
];

function userFindMany(args: { where: { OR: ReadonlyArray<{ username: { equals: string } }> } }) {
  const wanted = new Set(args.where.OR.map((clause) => clause.username.equals.toLowerCase()));
  return Promise.resolve(USERS.filter((user) => wanted.has(user.username.toLowerCase())));
}

function makePrisma(rows: ReadonlyArray<{ commentId: string; username: string }> = []) {
  return {
    user: { findMany: jest.fn(userFindMany) },
    commentMention: {
      findMany: jest.fn(async (args: { where: { commentId: { in: readonly string[] } } }) =>
        rows
          .filter((row) => args.where.commentId.in.includes(row.commentId))
          .map((row) => ({ mentionedUser: { username: row.username } }))),
    },
  } as any;
}

function onlyReachable(...ids: string[]) {
  reach.mockImplementation(async (_prisma, params) => new Set(params.candidateIds.filter((id) => ids.includes(id))));
}

beforeEach(() => {
  reach.mockReset();
});

describe('admitCommentMentions', () => {
  it('ne garde que les comptes que l\'auteur a le droit de nommer sur ce post', async () => {
    onlyReachable(FRIEND);

    const admitted = await admitCommentMentions(makePrisma(), { postId: POST_ID, commenterId: AUTHOR, candidateIds: [FRIEND, BLOCKER] });

    expect(admitted).toEqual([FRIEND]);
    expect(reach).toHaveBeenCalledWith(expect.anything(), { postId: POST_ID, authorId: AUTHOR, candidateIds: [FRIEND, BLOCKER] });
  });

  it('s\'abstient quand la loi ne peut pas être lue : personne n\'est nommé', async () => {
    reach.mockRejectedValue(new Error('mongo down'));

    const admitted = await admitCommentMentions(makePrisma(), { postId: POST_ID, commenterId: AUTHOR, candidateIds: [FRIEND] });

    expect(admitted).toEqual([]);
  });

  it('ne lit rien quand personne n\'est nommé', async () => {
    const admitted = await admitCommentMentions(makePrisma(), { postId: POST_ID, commenterId: AUTHOR, candidateIds: [] });

    expect(admitted).toEqual([]);
    expect(reach).not.toHaveBeenCalled();
  });
});

describe('servedCommentMentions', () => {
  it('ne sert que les mentions ÉCRITES, jamais un pseudo relu dans le texte', async () => {
    const prisma = makePrisma([{ commentId: 'c-1', username: 'ami' }]);

    const served = await servedCommentMentions(prisma, [{ id: 'c-1', content: 'salut @ami et @bloqueur' }]);

    expect(served.map((user) => user.userId)).toEqual([FRIEND]);
  });

  it('ne sert rien pour un commentaire dont aucune mention n\'a été écrite', async () => {
    const served = await servedCommentMentions(makePrisma(), [{ id: 'c-1', content: '@bloqueur coucou' }]);

    expect(served).toEqual([]);
  });

  it('ne sert rien quand la lecture des mentions échoue', async () => {
    const prisma = makePrisma();
    prisma.commentMention.findMany.mockRejectedValue(new Error('mongo down'));

    const served = await servedCommentMentions(prisma, [{ id: 'c-1', content: '@ami' }]);

    expect(served).toEqual([]);
  });

  it('ne lit rien pour une page sans texte', async () => {
    const prisma = makePrisma();

    const served = await servedCommentMentions(prisma, [{ id: 'c-1', content: null }]);

    expect(served).toEqual([]);
    expect(prisma.commentMention.findMany).not.toHaveBeenCalled();
  });
});

describe('notifyCommentAdded — un compte qui m\'a bloqué, nommé dans un commentaire', () => {
  function makeFastify() {
    const notificationService = {
      createCommentMentionNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
      createPostCommentNotification: jest.fn<any>().mockResolvedValue(null),
      createCommentReplyNotification: jest.fn<any>().mockResolvedValue(null),
      createStoryCommentNotificationsBatch: jest.fn<any>().mockResolvedValue(undefined),
    };
    return { fastify: { prisma: makePrisma(), notificationService } as any, notificationService };
  }

  function makeMentionService() {
    return {
      extractMentions: jest.fn(() => ['ami', 'bloqueur']),
      resolveUsernames: jest.fn(async () => new Map([['ami', { id: FRIEND }], ['bloqueur', { id: BLOCKER }]])),
      createCommentMentions: jest.fn<any>().mockResolvedValue(undefined),
    } as any;
  }

  const POST = { authorId: 'u-post-author', type: 'POST', createdAt: new Date(), expiresAt: null, visibility: 'PUBLIC', visibilityUserIds: [], communityId: null } as any;

  it('n\'écrit ni ne notifie la mention refusée, et écrit celle admise AVANT de rendre la main', async () => {
    onlyReachable(FRIEND);
    const { fastify, notificationService } = makeFastify();
    const mentionService = makeMentionService();
    const written: string[] = [];
    mentionService.createCommentMentions.mockImplementation((_id: string, ids: string[]) =>
      new Promise<void>((resolve) => setImmediate(() => { written.push(...ids); resolve(); })));

    await notifyCommentAdded({
      fastify, mentionService, commenterId: AUTHOR, commentId: 'c-1', postId: POST_ID, post: POST,
      content: '@ami @bloqueur', parentId: undefined,
    });

    expect(written).toEqual([FRIEND]);
    expect(mentionService.createCommentMentions).toHaveBeenCalledWith('c-1', [FRIEND]);
    expect(notificationService.createCommentMentionNotificationsBatch).toHaveBeenCalledWith(
      expect.objectContaining({ mentionedUserIds: [FRIEND] })
    );
  });

  it('ne nomme personne quand la loi de portée est illisible', async () => {
    reach.mockRejectedValue(new Error('mongo down'));
    const { fastify, notificationService } = makeFastify();
    const mentionService = makeMentionService();

    await notifyCommentAdded({
      fastify, mentionService, commenterId: AUTHOR, commentId: 'c-1', postId: POST_ID, post: POST,
      content: '@ami @bloqueur', parentId: undefined,
    });

    expect(mentionService.createCommentMentions).not.toHaveBeenCalled();
    expect(notificationService.createCommentMentionNotificationsBatch).not.toHaveBeenCalled();
  });
});
