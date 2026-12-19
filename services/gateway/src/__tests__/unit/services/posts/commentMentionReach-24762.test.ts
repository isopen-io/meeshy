/**
 * Une mention dans un commentaire de publication n'atteint ni un compte qui
 * m'a bloqué ni un compte caché (#24762).
 *
 * Les commentaires servaient `meta.mentionedUsers` en RELISANT le texte brut :
 * nom et avatar de tout compte actif nommé par « @pseudo », bloqué ou caché
 * compris — l'oracle que #24656 a fermé pour les messages. L'éventail, lui,
 * écrivait la ligne `CommentMention` et poussait la notification sans regarder
 * ni blocage ni découvrabilité.
 *
 * Désormais un commentaire n'écrit, ne notifie et ne sert que ce que
 * `reachablePostMentions` admet pour son auteur — la loi des posts (#24657) —,
 * et les lectures servent la LISTE ÉCRITE, jamais une relecture du texte.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// La VRAIE loi de découvrabilité s'exerce : seules ses deux lectures sont doublées.
jest.mock('../../../../services/preferences/privacy-cache', () => ({
  loadPrivacyPreferencesCached: jest.fn(),
}));
jest.mock('../../../../services/friendship', () => ({
  amisAcceptesParmi: jest.fn(async () => new Set<string>()),
}));

import { notifyCommentAdded } from '../../../../routes/posts/commentAddedNotifications';
import { servedCommentMentions, recordEditedCommentMentions } from '../../../../services/posts/commentMentions';
import { loadPrivacyPreferencesCached } from '../../../../services/preferences/privacy-cache';

const COMMENTER = '000000000000000000000001';
const BLOCKED_ME = '000000000000000000000002';
const HIDDEN = '000000000000000000000004';
const STRANGER = '000000000000000000000005';
const POST_AUTHOR = '000000000000000000000008';
const POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaa1';
const COMMENT_ID = 'bbbbbbbbbbbbbbbbbbbbbbb1';

type Account = { readonly id: string; readonly username: string; readonly blockedUserIds: readonly string[] };

const world = (): Account[] => [
  { id: COMMENTER, username: 'moi', blockedUserIds: [] },
  { id: BLOCKED_ME, username: 'mabloque', blockedUserIds: [COMMENTER] },
  { id: HIDDEN, username: 'cache', blockedUserIds: [] },
  { id: STRANGER, username: 'inconnu', blockedUserIds: [] },
  { id: POST_AUTHOR, username: 'autrice', blockedUserIds: [] },
];

const HIDING = new Set([HIDDEN, POST_AUTHOR]);

type UserWhere = {
  id?: { in?: string[] };
  blockedUserIds?: { has?: string };
  OR?: ReadonlyArray<{ username: { equals: string } }>;
};

function fakePrisma(options: { failBlocking?: boolean; rows?: readonly { commentId: string; mentionedUserId: string }[] } = {}) {
  const accounts = world();
  return {
    user: {
      findMany: jest.fn(async ({ where }: { where: UserWhere }) => {
        if (where.OR) {
          const names = where.OR.map((clause) => clause.username.equals.toLowerCase());
          return accounts
            .filter((a) => names.includes(a.username))
            .map((a) => ({ id: a.id, username: a.username, displayName: a.username.toUpperCase(), firstName: null, lastName: null, avatar: null }));
        }
        if (options.failBlocking && where.blockedUserIds) throw new Error('mongo down');
        const ids = where.id?.in ?? [];
        return accounts
          .filter((a) => ids.includes(a.id))
          .filter((a) => !where.blockedUserIds?.has || a.blockedUserIds.includes(where.blockedUserIds.has))
          .map((a) => ({ id: a.id, username: a.username }));
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        if (options.failBlocking) throw new Error('mongo down');
        const found = accounts.find((a) => a.id === where.id);
        return found ? { blockedUserIds: [...found.blockedUserIds] } : null;
      }),
    },
    postComment: {
      findMany: jest.fn(async () => []),
      findUnique: jest.fn(async () => null),
    },
    postReaction: { findMany: jest.fn(async () => []) },
    commentMention: {
      findMany: jest.fn(async ({ where }: { where: { commentId: { in?: string[] } | string } }) => {
        const ids = typeof where.commentId === 'string' ? [where.commentId] : where.commentId.in ?? [];
        return (options.rows ?? []).filter((row) => ids.includes(row.commentId));
      }),
    },
  };
}

function mentionService() {
  const accounts = world();
  return {
    extractMentions: jest.fn((text: string) => [...text.matchAll(/@(\w+)/g)].map((m) => m[1].toLowerCase())),
    resolveUsernames: jest.fn(async (names: string[]) =>
      new Map(accounts.filter((a) => names.includes(a.username)).map((a) => [a.username, { id: a.id }] as const))
    ),
    createCommentMentions: jest.fn(async (_commentId: string, _ids: string[]) => undefined),
  };
}

function notifier() {
  return {
    createCommentMentionNotificationsBatch: jest.fn(async (_params: { mentionedUserIds: string[] }) => undefined),
    createCommentReplyNotification: jest.fn(async () => null),
    createPostCommentNotification: jest.fn(async () => null),
    createStoryCommentNotificationsBatch: jest.fn(async () => undefined),
  };
}

const commentedPost = {
  authorId: POST_AUTHOR,
  type: 'POST' as const,
  createdAt: new Date('2026-12-01T10:00:00Z'),
  expiresAt: null,
  visibility: 'PUBLIC' as const,
  visibilityUserIds: [],
  communityId: null,
};

async function comment(content: string, prisma = fakePrisma()) {
  const service = mentionService();
  const notifications = notifier();
  const named = await notifyCommentAdded({
    fastify: { notificationService: notifications, prisma } as never,
    prisma: prisma as never,
    mentionService: service as never,
    commenterId: COMMENTER,
    commentId: COMMENT_ID,
    postId: POST_ID,
    post: commentedPost,
    contextAuthorIds: [POST_AUTHOR],
    content,
    parentId: undefined,
  });
  const written = service.createCommentMentions.mock.calls.flatMap((call) => call[1]);
  const notified = notifications.createCommentMentionNotificationsBatch.mock.calls.flatMap((call) => call[0].mentionedUserIds);
  return { named, written, notified, notifications };
}

beforeEach(() => {
  jest.mocked(loadPrivacyPreferencesCached).mockReset();
  jest.mocked(loadPrivacyPreferencesCached).mockImplementation(async (_prisma, ids) =>
    new Map(ids.map((id) => [id, HIDING.has(id) ? { hideProfileFromSearch: true } : {}] as const))
  );
});

describe('#24762 — la mention d\'un commentaire suit la loi de portée des posts', () => {
  it('un compte qui m\'a bloqué, tapé à la main : ni mention, ni notification, ni nom servi', async () => {
    const { named, written, notified } = await comment('salut @mabloque');

    expect(named).toEqual([]);
    expect(written).toEqual([]);
    expect(notified).toEqual([]);
  });

  it('un compte caché qui n\'intervient pas sur le post : ni mention, ni notification', async () => {
    const { named, written, notified } = await comment('salut @cache');

    expect(named).toEqual([]);
    expect(written).toEqual([]);
    expect(notified).toEqual([]);
  });

  it('un compte joignable reste mentionné et prévenu, à côté des refusés', async () => {
    const { named, written, notified } = await comment('salut @inconnu @mabloque @cache');

    expect(named).toEqual([STRANGER]);
    expect(written).toEqual([STRANGER]);
    expect(notified).toEqual([STRANGER]);
  });

  it('l\'autrice cachée du post commenté reste mentionnable : la recherche la propose dans le contexte', async () => {
    const { named, notified, notifications } = await comment('merci @autrice');

    expect(named).toEqual([POST_AUTHOR]);
    expect(notified).toEqual([POST_AUTHOR]);
    expect(notifications.createPostCommentNotification).not.toHaveBeenCalled();
  });

  it('une lecture de blocage en échec : rien n\'est écrit, personne n\'est nommé, l\'autrice du post reste prévenue', async () => {
    const { named, written, notified, notifications } = await comment('salut @inconnu', fakePrisma({ failBlocking: true }));

    expect(named).toEqual([]);
    expect(written).toEqual([]);
    expect(notified).toEqual([]);
    expect(notifications.createPostCommentNotification).toHaveBeenCalledTimes(1);
  });
});

describe('#24762 — les lectures servent la liste écrite, jamais une relecture du texte', () => {
  it('un pseudo bloqué présent dans le texte n\'est pas servi ; le pseudo écrit l\'est', async () => {
    const prisma = fakePrisma({ rows: [{ commentId: COMMENT_ID, mentionedUserId: STRANGER }] });

    const served = await servedCommentMentions(prisma as never, [{ id: COMMENT_ID, content: 'salut @inconnu @mabloque @cache' }]);

    expect(served.map((user) => user.userId)).toEqual([STRANGER]);
    expect(served[0]).toMatchObject({ username: 'inconnu', displayName: 'INCONNU' });
  });

  it('une ligne dont le pseudo a quitté le texte n\'est plus servie', async () => {
    const prisma = fakePrisma({ rows: [{ commentId: COMMENT_ID, mentionedUserId: STRANGER }] });

    const served = await servedCommentMentions(prisma as never, [{ id: COMMENT_ID, content: 'texte corrigé' }]);

    expect(served).toEqual([]);
  });

  it('une page sans « @ » ne lit rien', async () => {
    const prisma = fakePrisma();

    const served = await servedCommentMentions(prisma as never, [{ id: COMMENT_ID, content: 'bonjour' }]);

    expect(served).toEqual([]);
    expect(prisma.commentMention.findMany).not.toHaveBeenCalled();
  });

  it('une lecture en échec ne sert aucun nom', async () => {
    const prisma = fakePrisma();
    prisma.commentMention.findMany.mockRejectedValueOnce(new Error('mongo down'));

    const served = await servedCommentMentions(prisma as never, [{ id: COMMENT_ID, content: '@inconnu' }]);

    expect(served).toEqual([]);
  });
});

describe('#24762 — l\'édition n\'écrit que les entrants joignables', () => {
  it('un nouveau pseudo d\'un compte qui m\'a bloqué n\'entre pas ; un compte joignable entre', async () => {
    const prisma = fakePrisma();
    const service = mentionService();

    await recordEditedCommentMentions({
      prisma: prisma as never,
      mentionService: service as never,
      commentId: COMMENT_ID,
      postId: POST_ID,
      authorId: COMMENTER,
      contextAuthorIds: [POST_AUTHOR],
      content: 'salut @inconnu @mabloque @cache',
    });

    expect(service.createCommentMentions.mock.calls.flatMap((call) => call[1])).toEqual([STRANGER]);
  });

  it('une personne déjà nommée n\'est ni réécrite ni rejugée', async () => {
    const prisma = fakePrisma({ rows: [{ commentId: COMMENT_ID, mentionedUserId: BLOCKED_ME }] });
    const service = mentionService();

    await recordEditedCommentMentions({
      prisma: prisma as never,
      mentionService: service as never,
      commentId: COMMENT_ID,
      postId: POST_ID,
      authorId: COMMENTER,
      contextAuthorIds: [POST_AUTHOR],
      content: 'salut @mabloque !',
    });

    expect(service.createCommentMentions).not.toHaveBeenCalled();
  });

  it('une lecture de portée en échec n\'écrit rien', async () => {
    const prisma = fakePrisma({ failBlocking: true });
    const service = mentionService();

    await recordEditedCommentMentions({
      prisma: prisma as never,
      mentionService: service as never,
      commentId: COMMENT_ID,
      postId: POST_ID,
      authorId: COMMENTER,
      contextAuthorIds: [POST_AUTHOR],
      content: 'salut @inconnu',
    });

    expect(service.createCommentMentions).not.toHaveBeenCalled();
  });
});
