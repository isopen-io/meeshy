/**
 * Une diffusion atteint chaque destinataire UNE fois : ni sautée parce que la
 * cible rétrécit pendant l'envoi, ni doublée par deux demandes simultanées, ni
 * laissée « en cours » après un arrêt (#26478).
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { BroadcastSenderJob } from '../../../jobs/broadcast-sender';
import { BroadcastInAppSenderJob } from '../../../jobs/broadcast-inapp-sender';
import { takeOverInterruptedBroadcasts } from '../../../jobs/broadcast-lifecycle';
import { BROADCAST_ID, broadcastRow, broadcastWorld, sleepingAccount } from '../../helpers/broadcast-world';

const MINUTE = 60_000;
const people = (n: number) => Array.from({ length: n }, (_, i) => sleepingAccount(i + 1));

function emailJob(world: ReturnType<typeof broadcastWorld>, onSend: (count: number, to: string) => unknown = () => undefined) {
  const written: string[] = [];
  const job = new BroadcastSenderJob(world.prisma as never, {
    sendBroadcastEmail: async ({ to }: { to: string }) => { written.push(to); await onSend(written.length, to); return { success: true }; },
  } as never, { batchDelayMs: 0, retryDelaysMs: [0, 0] });
  return { written, run: () => job.execute(BROADCAST_ID) };
}

function inAppJob(world: ReturnType<typeof broadcastWorld>, onNotify: (count: number) => unknown = () => undefined) {
  const notified: string[] = [];
  const job = new BroadcastInAppSenderJob(world.prisma as never, {
    createSystemNotification: async ({ recipientUserId }: { recipientUserId: string }) => { notified.push(recipientUserId); await onNotify(notified.length); return { id: 'n' }; },
  } as never, { retryDelaysMs: [0, 0] });
  return { notified, run: () => job.execute(BROADCAST_ID) };
}

const comeBack = (accounts: Array<Record<string, unknown>>, from: number, to: number) =>
  accounts.slice(from, to).forEach((account) => { account.lastActiveAt = new Date(); });

describe('la cible rétrécit pendant l’envoi', () => {
  it('écrit une fois à chaque personne encore ciblée, même quand 20 de la première page sont revenues', async () => {
    const world = broadcastWorld({ accounts: people(120) });
    const { written, run } = emailJob(world, (n) => { if (n === 50) comeBack(world.accounts, 0, 20); });

    await run();

    expect(written).toHaveLength(120);
    expect(new Set(written).size).toBe(120);
    expect(world.broadcast()).toMatchObject({ status: 'SENT', sentCount: 120, failedCount: 0, totalRecipients: 120 });
  });

  it('notifie de même chaque compte dans l’application', async () => {
    const world = broadcastWorld({ accounts: people(230), broadcast: broadcastRow({ status: 'READY', inAppSentAt: new Date(), inAppCompletedAt: null }) });
    const { notified, run } = inAppJob(world, (n) => { if (n === 100) comeBack(world.accounts, 0, 40); });

    await run();

    expect(new Set(notified).size).toBe(230);
    expect(world.broadcast()).toMatchObject({ status: 'READY', inAppSentCount: 230, inAppCompletedAt: expect.any(Date) });
  });
});

describe('le désabonnement est lu avant d’écrire', () => {
  const [first, second, third] = people(3);
  const optedOut = { userId: second.id, notification: { emailEnabled: false } };

  it('n’écrit pas à la personne désabonnée, même si la première lecture échoue', async () => {
    const world = broadcastWorld({ accounts: [first, second, third], preferences: [optedOut] });
    const read = world.prisma.userPreferences.findMany;
    let calls = 0;
    world.prisma.userPreferences.findMany = async (args) => { calls += 1; if (calls === 1) throw new Error('mongo blip'); return read(args); };
    const { written, run } = emailJob(world);

    await run();

    expect(written).toEqual([first.email, third.email]);
    expect(world.broadcast()).toMatchObject({ status: 'SENT', sentCount: 2 });
  });

  it('s’arrête et le dit quand les préférences restent illisibles, sans écrire à personne', async () => {
    const world = broadcastWorld({ accounts: [first, second, third], preferences: [optedOut] });
    world.prisma.userPreferences.findMany = async () => { throw new Error('mongo down'); };
    const { written, run } = emailJob(world);

    await run();

    expect(written).toEqual([]);
    expect(world.broadcast()).toMatchObject({ status: 'FAILED', errorMessage: expect.stringContaining('mongo down'), completedAt: expect.any(Date) });
  });
});

describe('une diffusion interrompue, partie avant les reprises', () => {
  const later = (minutes: number) => new Date(Date.now() + minutes * MINUTE);
  const closeInterruptedBroadcasts = async (prisma: never, now?: Date) => {
    const { closed, resumed } = await takeOverInterruptedBroadcasts(prisma, now);
    expect(resumed).toEqual([]);
    return closed;
  };

  it('un arrêt au 60e e-mail se dit dans l’état, avec le compte de ceux qui sont partis', async () => {
    const world = broadcastWorld({ accounts: people(120) });
    let stopped: () => void = () => undefined;
    const stop = new Promise<void>((resolve) => { stopped = resolve; });
    const { run } = emailJob(world, (n) => (n < 60 ? undefined : (stopped(), new Promise(() => undefined))));
    void run().catch(() => undefined);
    await stop;

    expect(await closeInterruptedBroadcasts(world.prisma as never, later(9))).toBe(0);
    expect(world.broadcast().status).toBe('SENDING');
    expect(await closeInterruptedBroadcasts(world.prisma as never, later(11))).toBe(1);

    expect(world.broadcast()).toMatchObject({ status: 'FAILED', sentCount: 59, completedAt: expect.any(Date) });
    expect(world.broadcast().errorMessage).toMatch(/at least 59 of 120/);
  });

  it('un envoi déclaré interrompu ne reprend pas : le processus qui se réveille n’écrit plus à personne', async () => {
    const world = broadcastWorld({ accounts: people(120) });
    const { written, run } = emailJob(world, async (n) => { if (n === 60) await closeInterruptedBroadcasts(world.prisma as never, later(11)); });

    await run();

    expect(written).toHaveLength(60);
    expect(world.broadcast()).toMatchObject({ status: 'FAILED', sentCount: 59 });
  });

  it('un envoi qui donne signe de vie entre la lecture et la clôture n’est pas clos', async () => {
    const world = broadcastWorld({ broadcast: broadcastRow({ updatedAt: new Date(Date.now() - 11 * MINUTE), sentCount: 59 }) });
    const { findMany } = world.prisma.adminBroadcast;
    world.prisma.adminBroadcast.findMany = async (args) => {
      const silent = await findMany(args);
      Object.assign(world.broadcast(), { sentCount: 60, updatedAt: new Date() });
      return silent;
    };

    expect(await closeInterruptedBroadcasts(world.prisma as never)).toBe(0);
    expect(world.broadcast()).toMatchObject({ status: 'SENDING', sentCount: 60 });
  });

  it('une publication dans l’application interrompue se clôt sans toucher au canal e-mail', async () => {
    const world = broadcastWorld({ broadcast: broadcastRow({ status: 'SENT', completedAt: new Date(0), inAppSentAt: new Date(), inAppCompletedAt: null, inAppSentCount: 100, totalRecipients: 300 }) });

    expect(await closeInterruptedBroadcasts(world.prisma as never, later(11))).toBe(1);

    expect(world.broadcast()).toMatchObject({ status: 'SENT', completedAt: new Date(0), inAppCompletedAt: expect.any(Date), inAppFailedCount: 1 });
    expect(world.broadcast().errorMessage).toMatch(/at least 100/);
    expect(await closeInterruptedBroadcasts(world.prisma as never, later(30))).toBe(0);
  });

  it('une écriture de progression refusée n’arrête pas l’envoi', async () => {
    const world = broadcastWorld({ accounts: people(5) });
    const real = world.prisma.adminBroadcast.updateMany;
    world.prisma.adminBroadcast.updateMany = async (args) => { if (args.data?.sentCount === 2 && args.data.status === undefined) throw new Error('mongo blip'); return real(args); };
    const { written, run } = emailJob(world);

    await run();

    expect(written).toHaveLength(5);
    expect(world.broadcast()).toMatchObject({ status: 'SENT', sentCount: 5 });
  });
});

describe('les deux canaux ne se marchent pas dessus', () => {
  it.each(['SENT', 'SENDING'])('un échec dans l’application laisse le statut e-mail %s et garde son message', async (status) => {
    const world = broadcastWorld({ accounts: people(3), broadcast: broadcastRow({ status, inAppSentAt: new Date(), inAppCompletedAt: null }) });

    await inAppJob(world, () => { throw new Error('push down'); }).run();

    expect(world.broadcast()).toMatchObject({ status, inAppSentCount: 0, inAppFailedCount: 3, inAppCompletedAt: expect.any(Date), errorMessage: expect.stringContaining('3 in-app') });
  });

  it('une panne du canal dans l’application après un e-mail parti se compte comme un échec, statut gardé', async () => {
    const world = broadcastWorld({ accounts: people(3), broadcast: broadcastRow({ status: 'SENT', inAppSentAt: new Date(), inAppCompletedAt: null }) });
    world.prisma.user.findMany = async () => { throw new Error('mongo down'); };

    await inAppJob(world).run();

    expect(world.broadcast()).toMatchObject({ status: 'SENT', inAppFailedCount: 1, inAppCompletedAt: expect.any(Date), errorMessage: expect.stringContaining('mongo down') });
  });

  it('au plus seize notifications sont créées à la fois', async () => {
    const world = broadcastWorld({ accounts: people(100), broadcast: broadcastRow({ status: 'READY', inAppSentAt: new Date(), inAppCompletedAt: null }) });
    const flight = { now: 0, max: 0 };

    await inAppJob(world, async () => {
      flight.now += 1; flight.max = Math.max(flight.max, flight.now);
      await new Promise((resolve) => setImmediate(resolve));
      flight.now -= 1;
    }).run();

    expect(flight.max).toBe(16);
  });
});
