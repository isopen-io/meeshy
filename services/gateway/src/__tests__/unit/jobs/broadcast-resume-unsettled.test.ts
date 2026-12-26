/**
 * Une reprise trouve parfois une diffusion que l'autre canal a changée, ou une base qui répond mal un instant (#26478) :
 * elle finit l'envoi, et ne perd jamais le compte de ceux qui ont déjà reçu.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../utils/logger-enhanced', () => ({
  ...jest.requireActual<object>('../../../utils/logger-enhanced'),
  enhancedLogger: { child: () => ({ info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() }) },
}));

import { BroadcastInAppSenderJob } from '../../../jobs/broadcast-inapp-sender';
import { takeOverInterruptedBroadcasts, type ResumedSend } from '../../../jobs/broadcast-lifecycle';
import { BroadcastSenderJob } from '../../../jobs/broadcast-sender';
import { BROADCAST_ID, broadcastRow, broadcastWorld, sleepingAccount } from '../../helpers/broadcast-world';

const LONG_AGO = new Date(Date.now() - 11 * 60_000);
const people = Array.from({ length: 130 }, (_, n) => sleepingAccount(n + 1));
const retryDelaysMs = [0, 0];
type World = ReturnType<typeof broadcastWorld>;

const interruptedEmail = (over: Record<string, unknown> = {}) => broadcastWorld({ accounts: people, broadcast: broadcastRow({
  updatedAt: LONG_AGO, emailRunId: 'old', emailAttemptId: people[59].id, emailCursorId: people[59].id, sentCount: 58, failedCount: 2, totalRecipients: 130, ...over,
}) });

const interruptedInApp = (over: Record<string, unknown> = {}) => broadcastWorld({ accounts: people, broadcast: broadcastRow({
  status: 'SENT', updatedAt: LONG_AGO, inAppRunId: 'old', inAppSentAt: LONG_AGO, inAppCompletedAt: null, inAppCursorId: people[99].id, inAppSentCount: 98, inAppFailedCount: 2, ...over,
}) });

async function takenOver(world: World): Promise<ResumedSend> {
  const { resumed } = await takeOverInterruptedBroadcasts(world.prisma as never);
  expect(resumed).toHaveLength(1);
  return resumed[0];
}

async function resumeEmail(world: World) {
  const written: string[] = [];
  const { runId } = await takenOver(world);
  await new BroadcastSenderJob(world.prisma as never, {
    sendBroadcastEmail: async ({ to }: { to: string }) => { written.push(to); return { success: true }; },
  } as never, { batchDelayMs: 0, retryDelaysMs }).execute(BROADCAST_ID, runId);
  return written;
}

async function resumeInApp(world: World) {
  const notified: string[] = [];
  const { runId } = await takenOver(world);
  await new BroadcastInAppSenderJob(world.prisma as never, {
    createSystemNotification: async ({ recipientUserId }: { recipientUserId: string }) => { notified.push(recipientUserId); return { id: 'n' }; },
  } as never, { retryDelaysMs }).execute(BROADCAST_ID, runId);
  return notified;
}

/** Refuse les `times` premières lectures, une fois la reprise décidée. */
function refuseReads(world: World, method: 'findUnique' | 'aggregateRaw', times: number, sparing = 0): void {
  const table = world.prisma.adminBroadcast as unknown as Record<string, (args: never) => Promise<unknown>>;
  const real = table[method];
  let calls = 0;
  table[method] = async (args) => {
    calls += 1;
    if (calls > sparing && calls <= sparing + times) throw new Error('mongo blip');
    return real(args);
  };
}

describe('la publication dans l’application, quand l’e-mail a échoué pendant qu’elle était coupée', () => {
  it('reprend, atteint les personnes qui restent et se clôt ; l’échec de l’e-mail reste dit', async () => {
    const world = interruptedInApp({ status: 'FAILED', errorMessage: 'All 130 emails failed' });

    expect(await resumeInApp(world)).toEqual(people.slice(100).map(({ id }) => id));

    expect(world.broadcast()).toMatchObject({ status: 'FAILED', errorMessage: 'All 130 emails failed', inAppSentCount: 128, inAppFailedCount: 2, inAppCompletedAt: expect.any(Date) });
    expect(await takeOverInterruptedBroadcasts(world.prisma as never, new Date(Date.now() + 11 * 60_000))).toEqual({ closed: 0, resumed: [] });
  });
});

describe('une base qui répond mal au moment de reprendre', () => {
  it.each(['findUnique', 'aggregateRaw'] as const)('e-mail : une lecture refusée (%s) se rejoue, l’envoi finit et le compte est juste', async (method) => {
    const world = interruptedEmail();
    refuseReads(world, method, 1, method === 'aggregateRaw' ? 1 : 0);

    expect(await resumeEmail(world)).toEqual(people.slice(60).map(({ email }) => email));

    expect(world.broadcast()).toMatchObject({ status: 'SENT', sentCount: 128, failedCount: 2, totalRecipients: 130 });
  });

  it.each(['findUnique', 'aggregateRaw'] as const)('dans l’application : une lecture refusée (%s) se rejoue, la publication finit et le compte est juste', async (method) => {
    const world = interruptedInApp();
    refuseReads(world, method, 1, method === 'aggregateRaw' ? 1 : 0);

    expect(await resumeInApp(world)).toEqual(people.slice(100).map(({ id }) => id));

    expect(world.broadcast()).toMatchObject({ status: 'SENT', inAppSentCount: 128, inAppFailedCount: 2, inAppCompletedAt: expect.any(Date) });
  });

  it('e-mail : la progression reste illisible, l’envoi se clôt en gardant ceux qui ont déjà reçu', async () => {
    const world = interruptedEmail();
    refuseReads(world, 'aggregateRaw', 3, 1);

    expect(await resumeEmail(world)).toEqual([]);

    expect(world.broadcast()).toMatchObject({ status: 'FAILED', sentCount: 58, failedCount: 2, totalRecipients: 130, errorMessage: expect.stringMatching(/at least 58 of 130/) });
  });

  it('e-mail : la diffusion reste illisible, la passe suivante reprend sans perdre le compte', async () => {
    const world = interruptedEmail();
    refuseReads(world, 'findUnique', 3);
    expect(await resumeEmail(world)).toEqual([]);
    expect(world.broadcast()).toMatchObject({ status: 'SENDING', sentCount: 58, failedCount: 2 });

    Object.assign(world.broadcast(), { updatedAt: LONG_AGO });
    expect(await resumeEmail(world)).toHaveLength(70);
    expect(world.broadcast()).toMatchObject({ status: 'SENT', sentCount: 128, failedCount: 2 });
  });

  it('dans l’application : la publication reste illisible, la passe suivante reprend sans perdre le compte', async () => {
    const world = interruptedInApp();
    refuseReads(world, 'findUnique', 3);
    expect(await resumeInApp(world)).toEqual([]);
    expect(world.broadcast()).toMatchObject({ status: 'SENT', inAppSentCount: 98, inAppCompletedAt: null });

    Object.assign(world.broadcast(), { updatedAt: LONG_AGO });
    expect(await resumeInApp(world)).toHaveLength(30);
    expect(world.broadcast()).toMatchObject({ inAppSentCount: 128, inAppCompletedAt: expect.any(Date) });
  });

  it('dans l’application : une progression refusée un instant se réécrit, la publication ne s’arrête pas', async () => {
    const world = interruptedInApp({ inAppCursorId: null, inAppSentCount: 0, inAppFailedCount: 0 });
    const real = world.prisma.adminBroadcast.updateMany;
    let refused = 0;
    world.prisma.adminBroadcast.updateMany = async (args) => {
      if (args.data?.inAppSentCount === 100 && refused === 0) { refused += 1; throw new Error('mongo blip'); }
      return real(args);
    };

    expect(new Set(await resumeInApp(world)).size).toBe(130);

    expect(refused).toBe(1);
    expect(world.broadcast()).toMatchObject({ status: 'SENT', inAppSentCount: 130, inAppFailedCount: 0, inAppCompletedAt: expect.any(Date) });
  });
});
