/**
 * Aucun éventail de notifications ne lance toutes ses créations à la fois :
 * une création coûte une dizaine de lectures, et 1 000 en vol faisaient
 * attendre toutes les autres routes 3,7 s (mesure du 2026-12-25 ; 0,19 s à 16).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

jest.mock('../../../utils/logger', () => require('../../../__tests__/helpers/notification-service-doubles').makeLoggerModule());
jest.mock('../../../utils/logger-enhanced', () =>
  require('../../../__tests__/helpers/notification-service-doubles').makeLoggerEnhancedModule()
);

import { CIRCLE_NOTIFY_KEYS } from '@meeshy/shared/utils/relation-levels';
import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { makeNotificationPrisma } from '../../../__tests__/helpers/notification-service-doubles';
import { sharedFriendships } from '../../../__tests__/helpers/shared-friendships';
import { notifyCallRecordingReady } from '../call-recording-ready';
import { announceAddedToCommunity } from '../community-added';
import type { FanoutDependencies } from '../fanout/dependencies';
import { createFriendContentNotificationsBatch } from '../fanout/friend-content';
import { createMemberJoinedNotificationsBatch } from '../fanout/member-joined';
import { createStoryCommentNotificationsBatch } from '../fanout/story-comment';
import { NOTIFICATION_FANOUT_CONCURRENCY } from '../notificationFanOutBudget';

const id = (n: number) => n.toString(16).padStart(24, '0');
const ACTOR = id(1);
const AUTHOR = id(2);
const CONTAINER = id(3);
const AUDIENCE = Array.from({ length: 100 }, (_, i) => id(1000 + i));

/** Une création qui dure : combien sont en vol au pire, et combien aboutissent. */
function meteredCreation() {
  const seen = { flying: 0, worst: 0, created: 0 };
  const createNotification = async () => {
    seen.flying += 1;
    seen.worst = Math.max(seen.worst, seen.flying);
    await new Promise<void>((resolve) => setImmediate(resolve));
    seen.flying -= 1;
    seen.created += 1;
    return { id: 'n' };
  };
  return { seen, createNotification };
}

function reachableAudience() {
  const prisma = makeNotificationPrisma();
  prisma.user.findUnique.mockImplementation(async (args: unknown) => {
    const { where } = args as { where: { id: string } };
    return { id: where.id, username: where.id, displayName: where.id, avatar: null, blockedUserIds: [] };
  });
  prisma.user.findMany.mockImplementation(async (args: unknown) => {
    // Personne n'est parti (`OR` des comptes éteints) ni bloqué ; tout le monde est vivant.
    const { where } = args as { where: { id?: { in?: string[] }; blockedUserIds?: unknown; isActive?: boolean; OR?: unknown } };
    const asksWhoLeft = where.OR !== undefined && where.isActive !== true;
    return where.blockedUserIds || asksWhoLeft ? [] : (where.id?.in ?? []).map((userId) => ({ id: userId }));
  });
  prisma.user.findFirst.mockResolvedValue(null);
  for (const empty of [prisma.userRelation, prisma.communityMember, prisma.participant, prisma.postComment, prisma.postReaction, prisma.userConversationPreferences]) {
    empty.findMany.mockResolvedValue([]);
  }
  prisma.userRelation.findUnique.mockResolvedValue(null);
  prisma.participant.count.mockResolvedValue(AUDIENCE.length);
  prisma.conversation.findUnique.mockResolvedValue({ title: 'Les Amis', type: 'group' });
  prisma.postMedia.findFirst.mockResolvedValue(null);
  prisma.userPreferences.findUnique.mockImplementation(async (args: unknown) =>
    [ACTOR, AUTHOR].includes((args as { where: { userId: string } }).where.userId)
      ? { notification: Object.fromEntries(CIRCLE_NOTIFY_KEYS.map((key) => [key, 'FRIEND'])) }
      : null,
  );
  withBlockRawRead(prisma.user as never);
  return prisma;
}

type Prisma = ReturnType<typeof reachableAudience>;
type Creation = ReturnType<typeof meteredCreation>['createNotification'];

const fanoutDeps = (prisma: Prisma, createNotification: Creation) =>
  ({
    prisma,
    createNotification,
    resolveRecipientLangs: async () => new Map<string, string>(),
    consumeMentionBudget: () => true,
    isConversationMutedFor: async () => false,
  }) as unknown as FanoutDependencies;

const FAN_OUTS: ReadonlyArray<readonly [string, (prisma: Prisma, create: Creation) => Promise<unknown>]> = [
  ['une publication, chez 100 amis', (prisma, create) => {
    prisma.friendRequest.findMany.mockResolvedValue(AUDIENCE.map((receiverId) => ({ senderId: AUTHOR, receiverId })));
    return createFriendContentNotificationsBatch(fanoutDeps(prisma, create), {
      postId: CONTAINER, authorId: AUTHOR, contentType: 'STORY', excerpt: 'x', visibility: 'FRIENDS', visibilityUserIds: [],
    });
  }],
  ['un commentaire de story, chez 100 amis', (prisma, create) => {
    sharedFriendships(prisma.friendRequest.findMany, AUTHOR, ACTOR)(AUDIENCE.map((receiverId) => ({ senderId: AUTHOR, receiverId })));
    return createStoryCommentNotificationsBatch(fanoutDeps(prisma, create), {
      postId: CONTAINER, commentId: id(4), storyAuthorId: AUTHOR, commenterId: ACTOR, commentExcerpt: 'x', postType: 'STORY', visibility: 'PUBLIC', visibilityUserIds: [],
    });
  }],
  ['une arrivée dans un groupe de 100', (prisma, create) =>
    createMemberJoinedNotificationsBatch(fanoutDeps(prisma, create), AUDIENCE, { newMemberUserId: ACTOR, conversationId: CONTAINER })],
  ['un enregistrement d’appel prêt pour 100', (prisma, create) =>
    notifyCallRecordingReady({ prisma, notifications: { createNotification: create } } as never, {
      recorderId: ACTOR, recipientUserIds: AUDIENCE, conversationId: CONTAINER, callSessionId: id(5), messageId: id(6), kind: 'audio',
    })],
  ['100 ajouts à une communauté', (prisma, create) =>
    announceAddedToCommunity({ prisma: { ...prisma, community: { findFirst: async () => ({ name: 'Les Amis' }) } }, notifications: { createNotification: create } } as never, {
      communityId: CONTAINER, actorId: ACTOR, recipientIds: AUDIENCE,
    })],
];

describe('un éventail de notifications borne ses créations en vol', () => {
  it.each(FAN_OUTS)('%s', async (_case, run) => {
    const { seen, createNotification } = meteredCreation();

    await run(reachableAudience(), createNotification);

    expect(seen.created).toBeGreaterThanOrEqual(AUDIENCE.length);
    expect(seen.worst).toBeLessThanOrEqual(NOTIFICATION_FANOUT_CONCURRENCY);
  });

  it('aucun éventail n’accumule de créations DÉJÀ lancées', () => {
    const dir = join(__dirname, '../fanout');
    const files = readdirSync(dir).filter((file) => file.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((file) => /Array<Promise</.test(readFileSync(join(dir, file), 'utf8')))).toEqual([]);
  });
});
