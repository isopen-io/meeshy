/**
 * Rendre la place d'un essai quand la base ne répond pas (#26564) : on insiste
 * un moment, jamais sans fin, et la panne se lit au journal du serveur.
 */
const mockLog = { error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() };
jest.mock('../../../utils/logger-enhanced', () => ({ enhancedLogger: { child: () => mockLog, ...mockLog } }));

import { attemptRead, releaseAttempt } from '../kernel-attempt-release';
import { NO_PENDING_ATTEMPT } from '../kernel-erase';
import { KernelServiceError } from '../kernel-errors';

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

describe('lire un essai dont la preuve arrive', () => {
  const AGAIN = { code: 'UNAVAILABLE', details: { retryAfter: 2 } };
  const refusalOf = (read: () => Promise<unknown>) => attemptRead(read).then(() => null, (error) => ({ code: error.code, details: error.details }));

  it('une panne passagère se relit', async () => {
    const read = jest.fn().mockRejectedValueOnce(new Error('connection refused')).mockResolvedValueOnce('le coffre');
    const found = attemptRead(read);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(await found).toBe('le coffre');
    expect(read).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['qui refuse', () => Promise.reject(new Error('connection refused'))],
    ['qui ne répond plus', () => new Promise(() => undefined)],
  ])('une base %s : en trois secondes au plus, l’appareil sait qu’il peut redemander', async (_what, read) => {
    const refusal = refusalOf(read);
    await jest.advanceTimersByTimeAsync(3_000);
    expect(await refusal).toEqual(AGAIN);
    expect(mockLog.error).toHaveBeenCalledTimes(1);
    expect(jest.getTimerCount()).toBe(0);
  });

  it('un refus du Kernel est une réponse : il part aussitôt, et ne se relit pas', async () => {
    const read = jest.fn(async () => { throw new KernelServiceError('VAULT_DESTROYED'); });
    expect(await refusalOf(read)).toEqual({ code: 'VAULT_DESTROYED', details: {} });
    expect(read).toHaveBeenCalledTimes(1);
  });
});
