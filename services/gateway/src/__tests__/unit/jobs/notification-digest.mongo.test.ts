/**
 * Ce que le résumé quotidien ÉCRIT, sur un MongoDB réel (#26478) : il ajoute « e-mail envoyé » à l'état de livraison,
 * quel que soit cet état, sans effacer ce qu'un push vient d'y poser. Un double ne le prouve pas : chez MongoDB,
 * `$set: { 'delivery.x': … }` échoue sur un état nul et arrête le lot sans lever.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { NotificationDigestJob } from '../../../jobs/notification-digest';
import { mergeNotificationDelivery } from '../../../jobs/notification-delivery';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { digestStore } from '../../helpers/digest-world';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));
jest.setTimeout(120_000);

const id = (n: number): string => n.toString(16).padStart(24, '0');
const [ANA, BOB] = [id(1), id(2)];
const at = (minute: number) => ({ $date: new Date(Date.UTC(2026, 11, 25, 10, minute)).toISOString() });

const row = (n: number, userId: string, fields: Record<string, unknown> = {}) => ({
  _id: { $oid: id(100 + n) }, userId: { $oid: userId }, type: 'new_message', content: 'c', priority: 'normal', isRead: false, expiresAt: null,
  context: { conversationId: `conv-${n}` }, createdAt: at(n), delivery: { emailSent: false, pushSent: false }, ...fields,
});

describeWithMongod('l’état de livraison du résumé quotidien, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('digest'));
    for (const [n, who] of [ANA, BOB].entries()) {
      await prisma.user.create({ data: { id: who, username: `u${n}`, email: `u${n}@example.org`, password: 'x', firstName: 'A', lastName: 'B', emailVerifiedAt: new Date(0) } });
    }
    const { delivery: _absent, ...sansEtat } = row(3, ANA);
    await prisma.$runCommandRaw({ insert: 'Notification', documents: [
      row(1, ANA),
      row(2, ANA, { delivery: null }),
      sansEtat,
      row(4, ANA, { delivery: { emailSent: false, pushSent: true } }),
      row(5, ANA, { type: 'inactivity_alert' }),
      row(6, ANA, { isRead: true }),
      row(7, BOB, { delivery: { emailSent: true, emailSentAt: '2026-01-01T18:00:00.000Z', pushSent: true } }),
    ] });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const deliveries = async () => {
    const rows = await prisma.notification.findMany({ select: { id: true, delivery: true }, orderBy: { id: 'asc' } });
    return rows.map(({ delivery }) => {
      const { emailSent, pushSent } = (delivery ?? {}) as { emailSent?: boolean; pushSent?: boolean };
      return [emailSent, pushSent];
    });
  };

  it('marque chaque notification annoncée, état nul ou absent compris, et garde le push livré pendant l’envoi', async () => {
    const mails: Array<{ to: string; unreadCount: number; magicUrl: string }> = [];
    const job = new NotificationDigestJob(
      prisma,
      { sendNotificationDigestEmail: async (mail: (typeof mails)[number]) => {
        mails.push(mail);
        await mergeNotificationDelivery(prisma, [id(101)], { pushSent: true });
        return { success: true };
      } } as never,
      { issueLoginTokenForUser: async () => 'JETON' } as never,
      digestStore(),
    );

    await job.runNow();
    await job.runNow();

    expect(mails.map(({ to, unreadCount }) => [to, unreadCount])).toEqual([['u0@example.org', 4]]);
    expect(decodeURIComponent(mails[0]!.magicUrl)).toContain('/conversations/conv-4');
    expect(await deliveries()).toEqual([
      [true, true],
      [true, undefined],
      [true, undefined],
      [true, true],
      [false, false],
      [false, false],
      [true, true],
    ]);
  });

  it('plusieurs pages de notifications nées au même instant : chacune comptée une fois, toutes marquées', async () => {
    const CHO = id(3);
    await prisma.user.create({ data: { id: CHO, username: 'u2', email: 'u2@example.org', password: 'x', firstName: 'A', lastName: 'B', emailVerifiedAt: new Date(0) } });
    await prisma.$runCommandRaw({ insert: 'Notification', documents: Array.from({ length: 257 }, (_, n) => row(1_000 + n, CHO, { createdAt: at(0) })) });
    const counts: number[] = [];
    const job = new NotificationDigestJob(
      prisma,
      { sendNotificationDigestEmail: async ({ unreadCount }: { unreadCount: number }) => { counts.push(unreadCount); return { success: true }; } } as never,
      { issueLoginTokenForUser: async () => 'JETON' } as never,
      digestStore(),
    );

    await job.runNow();

    expect(counts).toEqual([257]);
    const marked = (await prisma.notification.findMany({ where: { userId: CHO }, select: { delivery: true } })).filter(({ delivery }) => (delivery as { emailSent?: boolean }).emailSent === true);
    expect(marked).toHaveLength(257);
  });

  it('une écriture refusée par la base LÈVE : elle ne passe pas pour faite', async () => {
    await prisma.$runCommandRaw({ insert: 'Notification', documents: [row(8, BOB, { delivery: 'illisible' })] });

    await expect(mergeNotificationDelivery(prisma, [id(108)], { emailSent: true })).rejects.toThrow('not merged');
  });
});
