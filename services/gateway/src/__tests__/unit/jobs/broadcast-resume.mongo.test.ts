/**
 * Une diffusion coupée au milieu reprend là où elle en était (#26478) : personne n'est sauté, personne n'est prévenu
 * deux fois. Seul un MongoDB réel dit si une condition d'écriture tient quand l'ancien envoi se réveille.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, expect, it, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<object>('../../../utils/logger-enhanced'),
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { BroadcastInAppSenderJob } from '../../../jobs/broadcast-inapp-sender';
import { claimEmailSend, claimInAppSend, takeOverInterruptedBroadcasts } from '../../../jobs/broadcast-lifecycle';
import { resumeInterruptedBroadcasts } from '../../../jobs/broadcast-resume';
import { allowBroadcasts, stopBroadcasts } from '../../../jobs/broadcast-running';
import { BroadcastSenderJob } from '../../../jobs/broadcast-sender';
import { NotificationService } from '../../../services/notifications/NotificationService';

jest.setTimeout(120_000);

const PEOPLE = 130;
const BROADCAST = '6777000000000000000067b1';
const ADMIN = '507f1f77bcf86cd799439099';
const id = (n: number): string => n.toString(16).padStart(24, '0');
const mailOf = (n: number): string => `a${n}@example.org`;
const everyone = Array.from({ length: PEOPLE }, (_, n) => n + 1);
const never = () => new Promise<never>(() => undefined);
const laterBy = (minutes: number): Date => new Date(Date.now() + minutes * 60_000);

describeWithMongod('une diffusion coupée au milieu, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let mails: string[];
  let asked: string[];

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('broadcast_resume'));
    await prisma.user.createMany({ data: everyone.map((n) => ({
      id: id(n), username: `a${n}`, displayName: `A${n}`, firstName: 'A', lastName: 'A', password: 'x', email: mailOf(n), phoneNumber: `+${n}`,
      systemLanguage: 'fr', regionalLanguage: 'fr', emailVerifiedAt: new Date(0), isActive: true, deletedAt: null,
    })) });
    await prisma.$runCommandRaw({ create: 'Notification' });
  });
  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });
  beforeEach(async () => {
    allowBroadcasts();
    mails = [];
    asked = [];
    await prisma.adminBroadcast.deleteMany({});
    await prisma.notification.deleteMany({});
    await prisma.adminBroadcast.create({ data: { id: BROADCAST, name: 'Rentrée', subject: 'Bonjour', body: 'Corps', sourceLanguage: 'fr', targeting: { activityStatus: 'all' }, status: 'READY', createdById: ADMIN } });
  });

  const row = () => prisma.adminBroadcast.findUniqueOrThrow({ where: { id: BROADCAST } });
  const settled = async (done: (current: Awaited<ReturnType<typeof row>>) => boolean) => {
    for (let tries = 0; tries < 600 && !done(await row()); tries += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    return row();
  };

  const mailer = (onMail: (count: number) => unknown = () => undefined) => ({
    sendBroadcastEmail: async ({ to }: { to: string }) => { mails.push(to); await onMail(mails.length); return { success: true }; },
  }) as never;
  /** Le vrai service : la ligne `Notification` écrite en base est la preuve de la livraison. */
  const notifier = (onNotice: (count: number) => unknown = () => undefined) => {
    const service = new NotificationService(prisma);
    return { createSystemNotification: async (params: Parameters<NotificationService['createSystemNotification']>[0]) => {
      asked.push(params.recipientUserId);
      const created = await service.createSystemNotification(params);
      await onNotice(asked.length);
      return created;
    } };
  };
  const resumeAll = (now = laterBy(11), emailService = mailer()) => resumeInterruptedBroadcasts({ prisma, emailService, notifications: notifier(), now });

  /** Coupe l'envoi au `at`-ième e-mail : l'ancien processus reste figé sur lui, jusqu'à ce que `wake` le réveille. */
  async function cutEmailAt(at: number) {
    let reached: () => void = () => undefined;
    let wake: () => void = () => undefined;
    const cut = new Promise<void>((resolve) => { reached = resolve; });
    const asleep = new Promise<void>((resolve) => { wake = resolve; });
    const runId = await claimEmailSend(prisma, { broadcastId: BROADCAST, adminId: ADMIN });
    const old = new BroadcastSenderJob(prisma, mailer((count) => (count === at ? (reached(), asleep) : undefined)), { batchDelayMs: 0 }).execute(BROADCAST, runId ?? undefined);
    await cut;
    return { old, wake };
  }

  it('e-mail : chacun est écrit une fois, l’ancien envoi réveillé pendant la reprise n’écrit plus à personne', async () => {
    const { old, wake } = await cutEmailAt(60);

    expect(await resumeAll(laterBy(9))).toEqual({ closed: 0, resumed: [] });
    const wakingTheOld = mailer((count) => { if (count === 70) wake(); });
    expect((await resumeAll(laterBy(11), wakingTheOld)).resumed).toEqual([{ broadcastId: BROADCAST, channel: 'email', runId: expect.any(String) }]);
    await old;
    const done = await settled(({ status }) => status !== 'SENDING');

    expect([...mails].sort()).toEqual(everyone.map(mailOf).sort());
    expect(done).toMatchObject({ status: 'SENT', totalRecipients: PEOPLE, sentCount: PEOPLE - 1, failedCount: 0, completedAt: expect.any(Date) });
    expect(done.errorMessage).toMatch(/One email was leaving at that moment/);
  });

  it('e-mail : coupé entre deux destinataires, le compte est exact et rien n’est mis en doute', async () => {
    const runId = await claimEmailSend(prisma, { broadcastId: BROADCAST, adminId: ADMIN });
    let stopped: Promise<void> = Promise.resolve();
    await new BroadcastSenderJob(prisma, mailer((count) => { if (count === 60) stopped = stopBroadcasts(); }), { batchDelayMs: 0 }).execute(BROADCAST, runId ?? undefined);
    await stopped;
    expect(mails).toHaveLength(60);
    expect(await row()).toMatchObject({ status: 'SENDING', sentCount: 60 });

    allowBroadcasts();
    await resumeAll();

    expect(await settled(({ status }) => status !== 'SENDING')).toMatchObject({ status: 'SENT', sentCount: PEOPLE, errorMessage: null });
    expect([...mails].sort()).toEqual(everyone.map(mailOf).sort());
  });

  it('deux passerelles qui passent ensemble : une seule reprend', async () => {
    await cutEmailAt(60);

    const taken = await Promise.all([1, 2, 3].map(() => takeOverInterruptedBroadcasts(prisma, laterBy(11))));

    expect(taken.flatMap(({ resumed }) => resumed)).toHaveLength(1);
  });

  it('dans l’application : coupée au milieu d’une page, chacun a UNE annonce', async () => {
    let reached: () => void = () => undefined;
    const cut = new Promise<void>((resolve) => { reached = resolve; });
    const runId = await claimInAppSend(prisma, { broadcastId: BROADCAST, adminId: ADMIN });
    void new BroadcastInAppSenderJob(prisma, notifier((count) => (count < 112 ? undefined : (reached(), never())))).execute(BROADCAST, runId ?? undefined).catch(() => undefined);
    await cut;
    const before = await prisma.notification.count({ where: { type: 'system' } });
    expect(before).toBeGreaterThan(100);

    expect((await resumeAll()).resumed).toMatchObject([{ channel: 'inApp' }]);
    const done = await settled(({ inAppCompletedAt }) => inAppCompletedAt !== null);

    const rows = await prisma.notification.findMany({ where: { type: 'system' }, select: { userId: true } });
    expect(rows.map(({ userId }) => userId).sort()).toEqual(everyone.map(id));
    expect(asked.length).toBeLessThan(PEOPLE + 17);
    expect(done).toMatchObject({ status: 'READY', inAppSentCount: PEOPLE, inAppFailedCount: 0, errorMessage: null });
  });

  it('une publication relancée par l’administrateur après sa fin repart pour tout le monde', async () => {
    for (const _again of [1, 2]) {
      const runId = await claimInAppSend(prisma, { broadcastId: BROADCAST, adminId: ADMIN });
      await new BroadcastInAppSenderJob(prisma, notifier()).execute(BROADCAST, runId ?? undefined);
    }

    expect(await prisma.notification.count({ where: { type: 'system' } })).toBe(2 * PEOPLE);
    expect(await row()).toMatchObject({ inAppSentCount: PEOPLE });
  });

  it('une diffusion partie avant les reprises se clôt, sans écrire à personne', async () => {
    await prisma.adminBroadcast.update({ where: { id: BROADCAST }, data: { status: 'SENDING', sentCount: 59, totalRecipients: PEOPLE, inAppSentAt: new Date(), inAppSentCount: 100 } });

    expect(await resumeAll()).toEqual({ closed: 1, resumed: [] });

    expect(await row()).toMatchObject({ status: 'FAILED', sentCount: 59, inAppCompletedAt: expect.any(Date), inAppFailedCount: 1, errorMessage: expect.stringMatching(/at least 59 of 130.*at least 100/) });
    expect([mails, asked]).toEqual([[], []]);
  });
});
