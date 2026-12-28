/**
 * Un invité de lien qui a réagi sans jamais écrire est supprimé au bout de 24 h,
 * et sa réaction part avec lui par cascade : le compteur du message doit suivre,
 * puisqu'il ne se recompte plus (#26455).
 *
 * @jest-environment node
 */
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { cleanupExpiredData } from '../../cleanupExpiredData';
import { ReactionService } from '../../ReactionService';

jest.setTimeout(120_000);

const HOUR = 3_600_000;
const objectId = (): string => Array.from({ length: 24 }, () => Math.floor(Math.random() * 16).toString(16)).join('');
const PERMISSIONS = {
  canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true,
};

describeWithMongod('les réactions des invités expirés, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('departing_guests'));
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const newConversation = async () => {
    const { id: conversationId } = await prisma.conversation.create({ data: { identifier: `c-${objectId()}`, type: 'group' }, select: { id: true } });
    const join = async (type: 'user' | 'anonymous', idleHours: number) =>
      (await prisma.participant.create({
        data: {
          conversationId, type, displayName: 'x', permissions: PERMISSIONS, lastActiveAt: new Date(Date.now() - idleHours * HOUR),
          ...(type === 'user' ? { userId: objectId() } : {}),
        },
        select: { id: true },
      })).id;
    const writes = async (senderId: string) =>
      (await prisma.message.create({ data: { conversationId, senderId, content: 'x', originalLanguage: 'fr' }, select: { id: true } })).id;
    return { join, writes };
  };
  const react = (messageId: string, participantId: string, emoji: string) => new ReactionService(prisma, null).addReaction({ messageId, participantId, emoji });
  const countersOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id }, select: { reactionSummary: true, reactionCount: true } });

  it('le compteur perd les réactions des invités supprimés, et garde toutes les autres', async () => {
    const { join, writes } = await newConversation();
    const [member, gone, alsoGone, present, writer] = [await join('user', 0), await join('anonymous', 48), await join('anonymous', 48), await join('anonymous', 1), await join('anonymous', 48)];
    const messageId = await writes(member);
    await writes(writer);
    for (const participantId of [member, gone, alsoGone, present, writer]) await react(messageId, participantId, '❤️');
    await react(messageId, gone, '🔥');
    await prisma.participant.updateMany({ where: { id: { in: [gone, alsoGone, writer] } }, data: { lastActiveAt: new Date(Date.now() - 48 * HOUR) } });

    await cleanupExpiredData(prisma);

    await expect(prisma.participant.count({ where: { id: { in: [gone, alsoGone] } } })).resolves.toBe(0);
    await expect(prisma.reaction.count({ where: { messageId } })).resolves.toBe(3);
    await expect(countersOf(messageId)).resolves.toEqual({ reactionSummary: { '❤️': 3 }, reactionCount: 3 });
  });

  it('le message dont une réaction est partie se date, pour que la synchronisation le resserve ; les autres ne bougent pas', async () => {
    const { join, writes } = await newConversation();
    const [member, gone] = [await join('user', 0), await join('anonymous', 48)];
    const [touched, untouched] = [await writes(member), await writes(member)];
    await react(touched, gone, '❤️');
    await react(untouched, member, '❤️');
    const dates = async () => Promise.all([touched, untouched].map(async (id) => (await prisma.message.findUniqueOrThrow({ where: { id }, select: { updatedAt: true } })).updatedAt.getTime()));
    const before = await dates();

    await cleanupExpiredData(prisma);

    const after = await dates();
    expect(after[0]).toBeGreaterThan(before[0]!);
    expect(after[1]).toBe(before[1]);
  });
});
