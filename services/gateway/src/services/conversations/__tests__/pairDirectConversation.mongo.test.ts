/**
 * #26473 — le tête-à-tête à rouvrir pour une paire, sur un MongoDB RÉEL : ni une conversation supprimée en attente de
 * purge, ni une conversation sans membre, ni celle que l'un des deux a quittée. L'ancienne lecture (« tous les membres
 * sont A ou B ») rendait les deux premières.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { pairDirectConversation } from '../pairDirectConversation';

const ANNE = '507f1f77bcf86cd799439011';
const BOB = '507f1f77bcf86cd799439022';
const CLEO = '507f1f77bcf86cd799439033';
const PAIR = { userId: ANNE, peerId: BOB };

describeWithMongod('pairDirectConversation', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('pair_direct'));
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  beforeEach(async () => {
    await prisma.participant.deleteMany({});
    await prisma.conversation.deleteMany({});
  });

  const direct = async (
    identifier: string,
    members: readonly string[],
    data: { readonly deletedAt?: Date; readonly encryptionMode?: string; readonly lastMessageAt?: Date } = {},
    gone: readonly string[] = [],
  ) => {
    const { id } = await prisma.conversation.create({ data: { identifier, type: 'direct', ...data } });
    for (const userId of members) {
      await prisma.participant.create({ data: { conversationId: id, userId, type: 'user', displayName: userId, permissions: {}, isActive: !gone.includes(userId) } });
    }
    return id;
  };

  const found = async () => (await pairDirectConversation(prisma as never, PAIR, { id: true, identifier: true, type: true }))?.identifier ?? null;

  it('ne rend ni une conversation supprimée, ni une conversation sans membre, ni celle d’une autre paire', async () => {
    await direct('supprimee', [ANNE, BOB], { deletedAt: new Date() });
    await direct('orpheline', []);
    await direct('autre-paire', [ANNE, CLEO]);

    expect(await found()).toBeNull();
  });

  it('rend la conversation vivante, même à côté d’une supprimée plus récente', async () => {
    await direct('vivante', [ANNE, BOB], { lastMessageAt: new Date('2026-01-01') });
    await direct('supprimee', [ANNE, BOB], { deletedAt: new Date(), lastMessageAt: new Date('2026-06-01') });

    expect(await found()).toBe('vivante');
  });

  it('rend la chiffrée avant la lisible plus récente, et jamais celle que l’un a quittée', async () => {
    await direct('chiffree', [ANNE, BOB], { encryptionMode: 'e2ee', lastMessageAt: new Date('2026-01-01') });
    await direct('lisible', [ANNE, BOB], { lastMessageAt: new Date('2026-06-01') });
    await direct('quittee', [ANNE, BOB], { encryptionMode: 'e2ee', lastMessageAt: new Date('2026-07-01') }, [BOB]);

    expect(await found()).toBe('chiffree');
  });
});
