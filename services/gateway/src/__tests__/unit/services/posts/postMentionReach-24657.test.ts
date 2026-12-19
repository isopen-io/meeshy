/**
 * Une mention TAPÉE À LA MAIN dans un post n'atteint ni un compte en relation
 * de blocage avec l'auteur, ni un compte caché (#8104) que la recherche ne lui
 * aurait pas proposé (#24657).
 *
 * La recherche de mention d'un post (`MentionSuggestionFinder.forPost`) écarte
 * déjà les deux ; `postMentions` résolvait les pseudos du texte et les
 * références déclarées sans les regarder : taper le pseudo écrivait la ligne
 * `PostMention` et envoyait la notification. Même loi que la portée annuaire
 * d'une conversation (`MentionService.reachableInDirectory`, #24602) : un
 * intervenant du fil (commentateur, réacteur) reste mentionnable même caché,
 * comme la recherche le propose dans le contexte.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';

// La VRAIE loi de découvrabilité s'exerce : seules ses deux lectures sont
// doublées. Doubler la loi elle-même cacherait son repli « tous cachés » en
// panne, qui ferait d'une édition une destruction de mentions (revue #24657).
jest.mock('../../../../services/preferences/privacy-cache', () => ({
  loadPrivacyPreferencesCached: jest.fn(),
}));
jest.mock('../../../../services/friendship', () => ({
  amisAcceptesParmi: jest.fn(async () => new Set<string>()),
}));

import { resolvePostMentions, reconcilePostMentions } from '../../../../services/posts/postMentions';
import { loadPrivacyPreferencesCached } from '../../../../services/preferences/privacy-cache';

const AUTHOR = '000000000000000000000001';
const BLOCKED_ME = '000000000000000000000002';
const I_BLOCKED = '000000000000000000000003';
const HIDDEN = '000000000000000000000004';
const STRANGER = '000000000000000000000005';
const HIDDEN_COMMENTER = '000000000000000000000006';
const HIDDEN_REACTOR = '000000000000000000000007';
const POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaa1';

type Account = { readonly id: string; readonly username: string; readonly blockedUserIds: readonly string[] };

const world = (): Account[] => [
  { id: AUTHOR, username: 'auteur', blockedUserIds: [I_BLOCKED] },
  { id: BLOCKED_ME, username: 'mabloque', blockedUserIds: [AUTHOR] },
  { id: I_BLOCKED, username: 'bloque', blockedUserIds: [] },
  { id: HIDDEN, username: 'cache', blockedUserIds: [] },
  { id: STRANGER, username: 'inconnu', blockedUserIds: [] },
  { id: HIDDEN_COMMENTER, username: 'commentatrice', blockedUserIds: [] },
  { id: HIDDEN_REACTOR, username: 'reacteur', blockedUserIds: [] },
];

const HIDING = new Set([HIDDEN, HIDDEN_COMMENTER, HIDDEN_REACTOR]);

type Where = {
  id?: { in?: string[] } | string;
  blockedUserIds?: { has?: string };
  authorId?: { in?: string[] };
  userId?: { in?: string[] };
};

function fakePrisma(options: { failBlocking?: boolean; previous?: string[] } = {}) {
  const accounts = world();
  return {
    user: {
      findMany: jest.fn(async ({ where }: { where: Where }) => {
        if (options.failBlocking && where.blockedUserIds) throw new Error('mongo down');
        const ids = typeof where.id === 'object' ? where.id?.in ?? [] : [];
        return accounts
          .filter((a) => ids.includes(a.id))
          .filter((a) => !where.blockedUserIds?.has || a.blockedUserIds.includes(where.blockedUserIds.has))
          .map((a) => ({ id: a.id }));
      }),
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => {
        if (options.failBlocking) throw new Error('mongo down');
        const found = accounts.find((a) => a.id === where.id);
        return found ? { blockedUserIds: [...found.blockedUserIds] } : null;
      }),
    },
    postComment: {
      findMany: jest.fn(async ({ where }: { where: Where }) =>
        (where.authorId?.in ?? []).filter((id) => id === HIDDEN_COMMENTER).map((authorId) => ({ authorId }))
      ),
    },
    postReaction: {
      findMany: jest.fn(async ({ where }: { where: Where }) =>
        (where.userId?.in ?? []).filter((id) => id === HIDDEN_REACTOR).map((userId) => ({ userId }))
      ),
    },
    postMention: {
      findMany: jest.fn(async () =>
        (options.previous ?? []).map((mentionedUserId) => ({ mentionedUserId, display: 'INLINE' }))
      ),
      deleteMany: jest.fn(async () => ({ count: 0 })),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
    notification: {
      findMany: jest.fn(async () => []),
      deleteMany: jest.fn(async () => ({ count: 0 })),
    },
  };
}

function mentionService() {
  const accounts = world();
  return {
    extractMentions: jest.fn((text: string) => [...text.matchAll(/@(\w+)/g)].map((m) => m[1].toLowerCase())),
    resolveUsernames: jest.fn(async (names: string[]) =>
      new Map(
        accounts.filter((a) => names.includes(a.username)).map((a) => [a.username, { id: a.id }] as const)
      )
    ),
    createPostMentions: jest.fn(async () => undefined),
  };
}

function notifier() {
  return { createPostMentionNotificationsBatch: jest.fn(async () => undefined) };
}

const post = (visibility = 'PUBLIC') => ({ id: POST_ID, authorId: AUTHOR, type: 'POST' as const, visibility });

beforeEach(() => {
  jest.mocked(loadPrivacyPreferencesCached).mockReset();
  jest.mocked(loadPrivacyPreferencesCached).mockImplementation(async (_prisma, ids) =>
    new Map(ids.map((id) => [id, HIDING.has(id) ? { hideProfileFromSearch: true } : {}] as const))
  );
});

async function create(content: string, prisma = fakePrisma()) {
  const service = mentionService();
  const notifications = notifier();
  const result = await resolvePostMentions({
    prisma: prisma as never,
    mentionService: service,
    notificationService: notifications,
    post: post(),
    content,
  });
  return { result, service, notifications, prisma };
}

const mentionedIn = (service: ReturnType<typeof mentionService>): string[] =>
  service.createPostMentions.mock.calls.flatMap((call) => (call as unknown as [string, string[]])[1]);

const notifiedIn = (notifications: ReturnType<typeof notifier>): string[] =>
  notifications.createPostMentionNotificationsBatch.mock.calls.flatMap(
    (call) => (call as unknown as [{ mentionedUserIds: string[] }])[0].mentionedUserIds
  );

describe('#24657 — la mention d\'un post suit la loi de la recherche', () => {
  it('un compte qui m\'a bloqué, tapé à la main : aucune mention, aucune notification', async () => {
    const { result, service, notifications } = await create('salut @mabloque');

    expect(result.mentionedUserIds).toEqual([]);
    expect(mentionedIn(service)).toEqual([]);
    expect(notifiedIn(notifications)).toEqual([]);
  });

  it('un compte que j\'ai bloqué n\'est pas mentionné non plus', async () => {
    const { result, notifications } = await create('salut @bloque');

    expect(result.mentionedUserIds).toEqual([]);
    expect(notifiedIn(notifications)).toEqual([]);
  });

  it('un compte caché qui n\'intervient pas sur le post n\'est pas mentionné', async () => {
    const { result, notifications } = await create('salut @cache');

    expect(result.mentionedUserIds).toEqual([]);
    expect(notifiedIn(notifications)).toEqual([]);
  });

  it('un compte ordinaire reste mentionné et prévenu, à côté des refusés', async () => {
    const { result, service, notifications } = await create('salut @inconnu @mabloque @cache');

    expect(result.mentionedUserIds).toEqual([STRANGER]);
    expect(mentionedIn(service)).toEqual([STRANGER]);
    expect(notifiedIn(notifications)).toEqual([STRANGER]);
  });

  it('un commentateur ou un réacteur caché reste mentionnable, comme la recherche le propose', async () => {
    const { result } = await create('merci @commentatrice et @reacteur');

    expect([...result.mentionedUserIds].sort()).toEqual([HIDDEN_COMMENTER, HIDDEN_REACTOR].sort());
  });

  it('un ami accepté de l\'auteur reste mentionnable même caché', async () => {
    const { amisAcceptesParmi } = jest.requireMock<{ amisAcceptesParmi: jest.Mock }>(
      '../../../../services/friendship'
    );
    amisAcceptesParmi.mockImplementationOnce(async (_prisma: unknown, viewer: unknown) =>
      new Set(viewer === AUTHOR ? [HIDDEN] : [])
    );
    const { result } = await create('salut @cache');

    expect(result.mentionedUserIds).toEqual([HIDDEN]);
  });

  it('une référence DÉCLARÉE sur le canevas obéit à la même loi', async () => {
    const service = mentionService();
    const notifications = notifier();
    const result = await resolvePostMentions({
      prisma: fakePrisma() as never,
      mentionService: service,
      notificationService: notifications,
      post: post(),
      content: null,
      declared: [
        { userId: BLOCKED_ME, display: 'PINNED' },
        { userId: STRANGER, display: 'PINNED' },
      ],
    });

    expect(result.mentionedUserIds).toEqual([STRANGER]);
    expect(notifiedIn(notifications)).toEqual([STRANGER]);
  });

  it('une lecture de blocage en échec : rien n\'est écrit, personne n\'est prévenu', async () => {
    const { result, service, notifications } = await create('salut @inconnu', fakePrisma({ failBlocking: true }));

    expect(result.reconciled).toBe(false);
    expect(mentionedIn(service)).toEqual([]);
    expect(notifiedIn(notifications)).toEqual([]);
  });

  it('un post sans mention ne lit ni blocage ni découvrabilité', async () => {
    const { prisma } = await create('bonjour tout le monde');

    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(jest.mocked(loadPrivacyPreferencesCached)).not.toHaveBeenCalled();
  });

  it('à l\'édition, un nouveau pseudo d\'un compte qui m\'a bloqué n\'entre pas', async () => {
    const service = mentionService();
    const notifications = notifier();
    const prisma = fakePrisma({ previous: [STRANGER] });
    const result = await reconcilePostMentions({
      prisma: prisma as never,
      mentionService: service,
      notificationService: notifications,
      post: post(),
      content: 'salut @inconnu @mabloque',
    });

    expect(result.mentionedUserIds).toEqual([STRANGER]);
    expect(result.newlyMentionedUserIds).toEqual([]);
    expect(notifiedIn(notifications)).toEqual([]);
  });

  it('à l\'édition, une lecture de découvrabilité en échec ne détruit AUCUNE mention vivante', async () => {
    jest.mocked(loadPrivacyPreferencesCached).mockRejectedValue(new Error('mongo down'));
    const notifications = notifier();
    const prisma = fakePrisma({ previous: [STRANGER] });
    const result = await reconcilePostMentions({
      prisma: prisma as never,
      mentionService: mentionService(),
      notificationService: notifications,
      post: post(),
      content: 'salut @inconnu, bienvenue @cache',
    });

    expect(result.reconciled).toBe(false);
    expect(prisma.postMention.deleteMany).not.toHaveBeenCalled();
    expect(prisma.notification.deleteMany).not.toHaveBeenCalled();
    expect(notifiedIn(notifications)).toEqual([]);
  });

  it('à l\'édition, une personne DÉJÀ nommée qui a depuis bloqué l\'auteur n\'est pas retirée par une correction de frappe', async () => {
    const prisma = fakePrisma({ previous: [BLOCKED_ME] });
    const result = await reconcilePostMentions({
      prisma: prisma as never,
      mentionService: mentionService(),
      notificationService: notifier(),
      post: post(),
      content: 'salut @mabloque !',
    });

    expect(result.mentionedUserIds).toEqual([BLOCKED_ME]);
    expect(prisma.postMention.deleteMany).not.toHaveBeenCalled();
  });
});
