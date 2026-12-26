/**
 * @jest-environment node
 *
 * #26466 — une salve de notifications recomptait toute la boîte à chaque ligne : dix lignes, vingt comptages et dix
 * `notification:counts` dont seul le dernier servait. La première part toujours tout de suite ; les suivantes, dans
 * le quart de seconde, n'en font qu'une, comptée après la dernière écriture.
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => (jest.requireActual('../../../helpers/notification-service-doubles') as { makeLoggerEnhancedModule: () => unknown }).makeLoggerEnhancedModule());

import { NotificationService } from '../../../../services/notifications/NotificationService';
import { makeNotificationPrisma } from '../../../helpers/notification-service-doubles';

const READER = '64a000000000000000000001';
const OTHER = '64a000000000000000000002';

type Emission = { readonly room: string; readonly event: string; readonly payload: { readonly unread: number; readonly total: number } };

function world(countDelayMs: () => number = () => 0) {
  const rows: string[] = [];
  const emissions: Emission[] = [];
  const prisma = makeNotificationPrisma();
  prisma.userPreferences.findUnique.mockImplementation(async () => null);
  prisma.user.findUnique.mockImplementation(async () => ({ systemLanguage: 'fr' }));
  prisma.notification.create.mockImplementation(async (args: unknown) => {
    const { data } = args as { data: { userId: string } };
    rows.push(data.userId);
    return { id: `n${rows.length}`, ...data, createdAt: new Date() };
  });
  prisma.notification.count.mockImplementation(async (args: unknown) => {
    const { userId } = (args as { where: { userId: string } }).where;
    const seen = rows.filter((owner) => owner === userId).length;
    const delay = countDelayMs();
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    return seen;
  });
  const io = {
    to: (room: string) => ({ emit: (event: string, payload: Emission['payload']) => { emissions.push({ room, event, payload }); return true; } }),
    in: () => ({ fetchSockets: async () => [] }),
  };
  const service = new NotificationService(prisma as never, io as never);
  const notify = (userId: string) =>
    service.createNotification({ userId, type: 'system', priority: 'normal', content: 'Bonjour', context: {}, metadata: {} } as never);
  const countsFor = (userId: string) => emissions.filter(({ room, event }) => event === 'notification:counts' && room === `user:${userId}`).map(({ payload }) => payload);
  return { service, prisma, notify, countsFor };
}

describe('notification:counts pendant une salve (#26466)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('dix notifications en 100 ms : quatre comptages au lieu de vingt, et la dernière valeur est la vraie', async () => {
    const { prisma, notify, countsFor } = world();

    for (let sent = 0; sent < 10; sent += 1) {
      await notify(READER);
      await jest.advanceTimersByTimeAsync(10);
    }
    expect(countsFor(READER)).toEqual([{ unread: 1, total: 1 }]);

    await jest.advanceTimersByTimeAsync(1_000);

    expect(countsFor(READER)).toEqual([{ unread: 1, total: 1 }, { unread: 10, total: 10 }]);
    expect(prisma.notification.count).toHaveBeenCalledTimes(4);
  });

  it('une notification isolée met la pastille à jour tout de suite, la suivante aussi une fois la fenêtre passée', async () => {
    const { notify, countsFor } = world();

    await notify(READER);
    await jest.advanceTimersByTimeAsync(0);
    expect(countsFor(READER)).toHaveLength(1);

    await jest.advanceTimersByTimeAsync(300);
    expect(countsFor(READER)).toHaveLength(1);

    await notify(READER);
    await jest.advanceTimersByTimeAsync(0);
    expect(countsFor(READER)).toEqual([{ unread: 1, total: 1 }, { unread: 2, total: 2 }]);
  });

  it('un comptage lent ne repasse jamais derrière un plus récent', async () => {
    const delays = [900, 900];
    const { notify, countsFor } = world(() => delays.shift() ?? 0);

    await notify(READER);
    await jest.advanceTimersByTimeAsync(10);
    await notify(READER);
    await jest.advanceTimersByTimeAsync(5_000);

    expect(countsFor(READER)).toEqual([{ unread: 1, total: 1 }, { unread: 2, total: 2 }]);
  });

  it('deux personnes ne partagent pas leur fenêtre', async () => {
    const { notify, countsFor } = world();

    await notify(READER);
    await notify(OTHER);
    await jest.advanceTimersByTimeAsync(0);

    expect(countsFor(READER)).toHaveLength(1);
    expect(countsFor(OTHER)).toHaveLength(1);
  });

  it('un comptage en panne laisse le suivant partir', async () => {
    const { prisma, notify, countsFor } = world();
    prisma.notification.count.mockImplementationOnce(async () => { throw new Error('base muette'); });

    await notify(READER);
    await jest.advanceTimersByTimeAsync(10);
    await notify(READER);
    await jest.advanceTimersByTimeAsync(1_000);

    expect(countsFor(READER)).toEqual([{ unread: 2, total: 2 }]);
  });

  it('un comptage qui ne revient jamais ne fige pas la pastille de cette personne', async () => {
    const { prisma, notify, countsFor } = world();
    prisma.notification.count.mockImplementationOnce(() => new Promise(() => undefined));

    void notify(READER).catch(() => undefined);
    await jest.advanceTimersByTimeAsync(60_000);
    await notify(READER);
    await jest.advanceTimersByTimeAsync(1_000);

    expect(countsFor(READER)).toEqual([{ unread: 2, total: 2 }]);
  });
});
