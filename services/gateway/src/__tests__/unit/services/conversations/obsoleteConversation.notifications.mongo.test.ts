/**
 * Rendre une conversation obsolète retire SES notifications, sans joindre celles des autres à leurs messages (#26474).
 *
 * @jest-environment node
 */
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { obsoleteConversation } from '../../../../services/conversations/obsoleteConversation';

jest.setTimeout(180_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const READER = id('a', 1);

describeWithMongod('les notifications d’une conversation rendue obsolète', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let written = 0;

  const conversationWith = async (n: number, messages: number) => {
    const conversationId = id('c', n);
    const messageIds = Array.from({ length: messages }, () => id('d', ++written));
    await prisma.conversation.create({ data: { id: conversationId, identifier: `conversation-${n}`, type: 'group' } });
    await prisma.participant.create({ data: { id: id('b', n), conversationId, userId: READER, type: 'user', displayName: 'Lecteur', role: 'member', permissions: {} } as never });
    await prisma.message.createMany({ data: messageIds.map((messageId) => ({ id: messageId, conversationId, senderId: id('b', n), content: 'mot', originalLanguage: 'fr', deletedAt: null })) as never });
    await prisma.notification.createMany({ data: [
      ...messageIds.map((messageId) => ({ userId: READER, type: 'new_message', content: 'mot', priority: 'normal', messageId, context: {}, metadata: {}, delivery: { pushSent: true } })),
      { userId: READER, type: 'added_to_conversation', content: 'invitation', priority: 'normal', context: { conversationId }, metadata: {}, delivery: {} },
    ] as never });
    return conversationId;
  };
  const obsolete = async (conversationId: string) => {
    const announceNotificationsRetracted = jest.fn(async () => undefined);
    await obsoleteConversation({ prisma, io: null, manager: null, announcer: { announceNotificationsRetracted } as never }, { conversationId, actorId: READER });
    return (announceNotificationsRetracted.mock.calls as unknown as ReadonlyArray<readonly [ReadonlyArray<unknown>]>).flatMap(([rows]) => rows).length;
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('obsolete'));
    for (const [collection, key] of [['Message', { conversationId: 1 }], ['Message', { replyToId: 1 }], ['Notification', { messageId: 1 }], ['Participant', { conversationId: 1 }]] as const) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: `${Object.keys(key)[0]}_1` }] });
    }
    await prisma.user.create({ data: { id: READER, username: 'lecteur', displayName: 'Lecteur', firstName: 'L', lastName: 'L', email: 'lecteur@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  it('retire celles de ses messages et celles qui la nomment, annonce les deux, laisse celles des autres', async () => {
    const [closed] = [await conversationWith(1, 150), await conversationWith(2, 2)];

    expect(await obsolete(closed)).toBe(151);

    expect(await prisma.notification.count()).toBe(3);
  });

  it('ne joint pas les notifications des autres à leurs messages : le seul parcours est celui du contexte, une lecture et un retrait', async () => {
    const [first, second] = [await conversationWith(3, 5), await conversationWith(4, 5)];
    const before = await examinedBy(prisma, () => obsolete(first));
    await conversationWith(5, 300);
    const after = await examinedBy(prisma, () => obsolete(second));

    expect({ ...after, Notification: 0 }).toEqual({ ...before, Notification: 0 });
    expect((after.Notification ?? 0) - (before.Notification ?? 0)).toBeLessThanOrEqual(2 * 301);
  });
});
