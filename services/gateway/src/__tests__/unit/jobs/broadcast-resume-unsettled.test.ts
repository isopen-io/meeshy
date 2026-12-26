/**
 * Une reprise trouve parfois une diffusion que l'autre canal a changée (#26478) : elle finit l'envoi quand même.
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
import { BROADCAST_ID, broadcastRow, broadcastWorld, sleepingAccount } from '../../helpers/broadcast-world';

const LONG_AGO = new Date(Date.now() - 11 * 60_000);
const people = Array.from({ length: 130 }, (_, n) => sleepingAccount(n + 1));
const retryDelaysMs = [0, 0];
type World = ReturnType<typeof broadcastWorld>;

const interruptedInApp = (over: Record<string, unknown> = {}) => broadcastWorld({ accounts: people, broadcast: broadcastRow({
  status: 'SENT', updatedAt: LONG_AGO, inAppRunId: 'old', inAppSentAt: LONG_AGO, inAppCompletedAt: null, inAppCursorId: people[99].id, inAppSentCount: 98, inAppFailedCount: 2, ...over,
}) });

async function takenOver(world: World): Promise<ResumedSend> {
  const { resumed } = await takeOverInterruptedBroadcasts(world.prisma as never);
  expect(resumed).toHaveLength(1);
  return resumed[0];
}

async function resumeInApp(world: World) {
  const notified: string[] = [];
  const { runId } = await takenOver(world);
  await new BroadcastInAppSenderJob(world.prisma as never, {
    createSystemNotification: async ({ recipientUserId }: { recipientUserId: string }) => { notified.push(recipientUserId); return { id: 'n' }; },
  } as never, { retryDelaysMs }).execute(BROADCAST_ID, runId);
  return notified;
}

describe('la publication dans l’application, quand l’e-mail a échoué pendant qu’elle était coupée', () => {
  it('reprend, atteint les personnes qui restent et se clôt ; l’échec de l’e-mail reste dit', async () => {
    const world = interruptedInApp({ status: 'FAILED', errorMessage: 'All 130 emails failed' });

    expect(await resumeInApp(world)).toEqual(people.slice(100).map(({ id }) => id));

    expect(world.broadcast()).toMatchObject({ status: 'FAILED', errorMessage: 'All 130 emails failed', inAppSentCount: 128, inAppFailedCount: 2, inAppCompletedAt: expect.any(Date) });
    expect(await takeOverInterruptedBroadcasts(world.prisma as never, new Date(Date.now() + 11 * 60_000))).toEqual({ closed: 0, resumed: [] });
  });
});
