import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { runOncePerPeriod } from '../../../utils/run-once-per-period';
import { memoryMarks } from '../../helpers/memory-marks';

const HOUR = 3_600_000;

describe('runOncePerPeriod — une passe coûteuse ne se rejoue pas à chaque redémarrage (#26468)', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  const passes = () => {
    const store = memoryMarks();
    const run = jest.fn<() => Promise<boolean>>().mockResolvedValue(true);
    const start = () => runOncePerPeriod({ store, key: 'passe', periodSeconds: 12 * 3600, run });
    return { store, run, start };
  };

  it('deux démarrages dans la période : une seule passe', async () => {
    const { run, start } = passes();

    await expect(start()).resolves.toBe(true);
    await jest.advanceTimersByTimeAsync(11 * HOUR);
    await expect(start()).resolves.toBe(false);

    expect(run).toHaveBeenCalledTimes(1);
  });

  it('la période passée, elle repart', async () => {
    const { run, start } = passes();
    await start();

    await jest.advanceTimersByTimeAsync(12 * HOUR);
    await start();

    expect(run).toHaveBeenCalledTimes(2);
  });

  it('deux passerelles démarrent ensemble : une seule passe', async () => {
    const { run, start } = passes();

    expect((await Promise.all([start(), start()])).filter(Boolean)).toHaveLength(1);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('une passe incomplète ou en échec rend la marque, et l’échec remonte', async () => {
    const { run, start } = passes();
    run.mockResolvedValueOnce(false).mockRejectedValueOnce(new Error('base injoignable'));

    await expect(start()).resolves.toBe(true);
    await expect(start()).rejects.toThrow('base injoignable');
    await expect(start()).resolves.toBe(true);

    expect(run).toHaveBeenCalledTimes(3);
  });

  it('un processus tué en pleine passe ne la bloque qu’une heure', async () => {
    const { run, start } = passes();
    run.mockReturnValueOnce(new Promise<boolean>(() => undefined));
    void start();
    await jest.advanceTimersByTimeAsync(HOUR);

    await expect(start()).resolves.toBe(true);
    expect(run).toHaveBeenCalledTimes(2);
  });
});
