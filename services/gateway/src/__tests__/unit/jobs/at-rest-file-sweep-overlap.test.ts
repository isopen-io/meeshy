/**
 * Le rattrapage du scellement relit 48 h de pièces : il peut durer plus que ses
 * dix minutes. Le suivant l'attend au lieu de relire les mêmes (#26468).
 */
import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AT_REST_SWEEP_EVERY_MS, startAtRestFileSweep } from '../../../jobs/at-rest-file-sweep';

describe('startAtRestFileSweep', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  it('ne lance pas un second passage tant que le premier court, reprend ensuite, et s’arrête', async () => {
    const ends: Array<() => void> = [];
    const sweep = jest.fn(() => new Promise<void>((resolve) => { ends.push(resolve); }));
    const handle = startAtRestFileSweep({} as PrismaClient, sweep);

    await jest.advanceTimersByTimeAsync(3 * AT_REST_SWEEP_EVERY_MS);
    expect(sweep).toHaveBeenCalledTimes(1);

    ends.forEach((end) => end());
    await jest.advanceTimersByTimeAsync(AT_REST_SWEEP_EVERY_MS);
    expect(sweep).toHaveBeenCalledTimes(2);

    ends.forEach((end) => end());
    handle.stop();
    await jest.advanceTimersByTimeAsync(3 * AT_REST_SWEEP_EVERY_MS);
    expect(sweep).toHaveBeenCalledTimes(2);
  });
});
