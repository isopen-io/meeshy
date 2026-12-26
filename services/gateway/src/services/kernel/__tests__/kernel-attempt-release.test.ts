/**
 * Rendre la place d'un essai quand la base ne répond pas (#26564) : on insiste
 * un moment, jamais sans fin, et la panne se lit au journal du serveur.
 */
const mockLog = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
jest.mock('../../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => mockLog, ...mockLog } }));

import { releaseAttempt } from '../kernel-attempt-release';
import { NO_PENDING_ATTEMPT } from '../kernel-erase';

const ATTEMPT = { vaultId: 'coffre', loginId: 'essai' };
const base = (updateMany: () => Promise<unknown>) => {
  const spy = jest.fn(updateMany);
  return { spy, prisma: { kernelAttemptLedger: { updateMany: spy } } as never };
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers();
});
afterEach(() => { jest.useRealTimers(); });

it('rend la place de CET essai, et d’aucun autre', async () => {
  const { spy, prisma } = base(async () => ({ count: 1 }));
  expect(await releaseAttempt(prisma, ATTEMPT)).toBe(true);
  expect(spy.mock.calls).toEqual([[{ where: { vaultId: 'coffre', pendingLoginId: 'essai' }, data: NO_PENDING_ATTEMPT }]]);
  expect(mockLog.error).not.toHaveBeenCalled();
});

it('une panne passagère se réessaie, sans ligne au journal', async () => {
  let failures = 2;
  const { spy, prisma } = base(async () => {
    if ((failures -= 1) >= 0) throw new Error('connection refused');
    return { count: 1 };
  });
  const released = releaseAttempt(prisma, ATTEMPT);
  await jest.advanceTimersByTimeAsync(3_000);
  expect(await released).toBe(true);
  expect(spy).toHaveBeenCalledTimes(3);
  expect(mockLog.error).not.toHaveBeenCalled();
});

it.each([
  ['qui refuse', () => Promise.reject(new Error('connection refused'))],
  ['qui ne répond plus', () => new Promise(() => undefined)],
])('une base %s : la réponse part en trois secondes au plus, et le journal nomme le coffre, jamais l’essai', async (_what, updateMany) => {
  const { prisma } = base(updateMany);
  const released = releaseAttempt(prisma, ATTEMPT);
  await jest.advanceTimersByTimeAsync(3_000);
  expect(await released).toBe(false);
  expect(mockLog.error).toHaveBeenCalledTimes(1);
  expect(mockLog.error).toHaveBeenCalledWith('kernel attempt not released', expect.any(Error), { vaultId: 'coffre' });
  expect(jest.getTimerCount()).toBe(0);
});
