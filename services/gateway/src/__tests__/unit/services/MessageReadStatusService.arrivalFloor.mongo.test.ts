/**
 * Un membre qui arrive n'accuse pas réception de l'histoire d'avant lui (#26466).
 *
 * Sans position gardée, son premier accusé écrivait une ligne par message ancien : 20 057 lignes dans un groupe de
 * 20 056 messages, et « reçu » sous des messages qu'il ne peut pas ouvrir. Jugé sur les lignes qu'un vrai MongoDB garde.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { MessageReadStatusService } from '../../../services/MessageReadStatusService';

jest.setTimeout(120_000);

const id = (prefix: string, n: number): string => `${prefix}${String(n).padStart(24 - prefix.length, '0')}`;
const GROUP = id('c', 1);
const AUTHOR = id('b', 1);
const NEWCOMER = id('b', 2);
const ARRIVAL = new Date('2026-12-20T10:00:00.000Z');
const at = (minutes: number) => new Date(ARRIVAL.getTime() + minutes * 60_000);
const OLD = [1, 2, 3].map((n) => id('d', n));
const ON_ARRIVAL = id('d', 4);
const NEW = id('d', 5);

describeWithMongod('un membre qui arrive', () => {
  let server: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let service: MessageReadStatusService;

  beforeAll(async () => {
    server = await startReplicaSet();
    prisma = realPrisma(server.url('arrivee'));
    service = new MessageReadStatusService(prisma);
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await server?.stop();
  });

  const newcomer = (canViewHistory: boolean, role = 'member') => prisma.participant.create({
    data: { id: NEWCOMER, conversationId: GROUP, type: 'user', displayName: 'Nouveau', role, language: 'fr', joinedAt: ARRIVAL, isActive: true, permissions: { canViewHistory } as never },
  });

  beforeEach(async () => {
    (MessageReadStatusService as unknown as { recentActionCache: Map<string, number> }).recentActionCache.clear();
    await prisma.messageStatusEntry.deleteMany();
    await prisma.conversationReadCursor.deleteMany();
    await prisma.message.deleteMany();
    await prisma.participant.deleteMany();
    await prisma.conversation.deleteMany();
    await prisma.conversation.create({ data: { id: GROUP, identifier: 'mshy_groupe', type: 'group' } });
    await prisma.participant.create({ data: { id: AUTHOR, conversationId: GROUP, type: 'user', displayName: 'Auteur', role: 'creator', language: 'fr', joinedAt: at(-600), isActive: true, permissions: { canViewHistory: true } as never } });
    await prisma.message.createMany({
      data: [...OLD.map((message, n) => [message, at(n - 60)] as const), [ON_ARRIVAL, ARRIVAL] as const, [NEW, at(5)] as const]
        .map(([message, createdAt]) => ({ id: message, conversationId: GROUP, senderId: AUTHOR, content: 'x', originalLanguage: 'fr', createdAt, deletedAt: null })),
    });
  });

  const kept = async (field: 'deliveredAt' | 'readAt') =>
    (await prisma.messageStatusEntry.findMany({ where: { participantId: NEWCOMER, [field]: { not: null } }, orderBy: { messageId: 'asc' } })).map((entry) => entry.messageId);

  it('n’accuse réception que de ce qu’il peut ouvrir', async () => {
    await newcomer(false);

    expect(await service.markMessagesAsReceived(NEWCOMER, GROUP, NEW)).toBe(2);
    expect(await kept('deliveredAt')).toEqual([ON_ARRIVAL, NEW]);
  });

  it('ne marque lu, et reçu, que ce qu’il peut ouvrir', async () => {
    await newcomer(false);

    await service.markMessagesAsRead(NEWCOMER, GROUP, NEW);
    expect(await kept('readAt')).toEqual([ON_ARRIVAL, NEW]);
    expect(await kept('deliveredAt')).toEqual([ON_ARRIVAL, NEW]);
  });

  it('avance dans sa lecture dès le premier message affiché, sans attendre ceux d’avant lui', async () => {
    await newcomer(false);

    await service.markMessagesAsRead(NEWCOMER, GROUP, NEW, { messageIds: [ON_ARRIVAL, NEW] } as never);
    expect(await prisma.conversationReadCursor.findFirst({ where: { participantId: NEWCOMER } })).toMatchObject({ lastReadMessageId: NEW, lastDeliveredMessageId: NEW });
  });

  it.each([['l’historique lui est ouvert', true, 'member'], ['il administre le groupe', false, 'admin']] as const)('accuse réception de tout quand %s', async (_label, open, role) => {
    await newcomer(open, role);

    await service.markMessagesAsReceived(NEWCOMER, GROUP, NEW);
    expect(await kept('deliveredAt')).toEqual([...OLD, ON_ARRIVAL, NEW]);
  });

  it('échoue, sans rien graver, quand son droit ne se lit pas', async () => {
    await newcomer(false);
    const blind = new Proxy(prisma, {
      get: (target, key) => key === 'participant' ? { findUnique: async () => { throw new Error('base indisponible'); } } : Reflect.get(target, key),
    });

    await expect(new MessageReadStatusService(blind).markMessagesAsReceived(NEWCOMER, GROUP, NEW)).rejects.toThrow('base indisponible');
    expect(await kept('deliveredAt')).toEqual([]);
  });
});
