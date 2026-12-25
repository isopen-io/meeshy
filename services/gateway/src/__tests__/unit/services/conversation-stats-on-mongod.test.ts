/**
 * LES STATISTIQUES D'UNE CONVERSATION, SUR UN MONGODB RÉEL (#26457).
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import { JOIN_NOTICE_KIND } from '@meeshy/shared/utils/join-notice';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { conversationMessageStatsService as service } from '../../../services/ConversationMessageStatsService';

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const AUTHOR = id(1, 1);

describeWithMongod('les statistiques d’une conversation', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('statistiques'));
    await prisma.user.create({ data: {
      id: AUTHOR, username: 'auteur', displayName: 'Auteur', firstName: 'A', lastName: 'B', email: 'a@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
    } as never });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  /** Une conversation de `count` messages de l'auteur, sans ligne de statistiques. */
  const conversationOf = async (n: number, count: number): Promise<string> => {
    const conversationId = id(2, n);
    await prisma.conversation.create({ data: { id: conversationId, identifier: `fil-${n}`, type: 'group', title: `Fil ${n}` } as never });
    await prisma.participant.create({ data: { id: id(3, n), conversationId, userId: AUTHOR, type: 'user', displayName: 'Auteur', role: 'creator', permissions: {} } as never });
    await prisma.message.createMany({ data: Array.from({ length: count }, (_, m) => ({
      id: id(4 + n, m), conversationId, senderId: id(3, n), content: 'deux mots', originalLanguage: 'fr', messageType: 'text', deletedAt: null,
      createdAt: new Date(Date.parse('2026-12-20T10:00:00.000Z') + m * 1000),
    })) as never });
    return conversationId;
  };

  /** La réparation recompte elle-même la conversation : attendue DANS le recalcul partagé, elle l'attendrait en retour. */
  it('un expéditeur disparu se répare pendant un recalcul, et le recalcul se termine', async () => {
    const conversationId = await conversationOf(1, 4);
    await service.recompute(prisma, conversationId);
    const gone = id(3, 9_999);
    await prisma.message.create({ data: {
      id: id(99, 1), conversationId, senderId: gone, content: 'arrivée', originalLanguage: 'fr', messageType: 'system', messageSource: 'system', deletedAt: null,
      metadata: { kind: JOIN_NOTICE_KIND, participantId: gone, displayName: 'Parti' },
    } as never });

    await service.recomputeIfTracked(prisma, conversationId);

    expect(await prisma.message.count({ where: { conversationId } })).toBe(4);
    expect(await service.getStats(prisma, conversationId)).toMatchObject({ totalMessages: 4 });
  }, 20_000);
});
