import { describe, it, expect, jest, beforeEach, afterEach } from '@jest/globals';
import { oneAtATime } from '../one-at-a-time';

const HOUR_MS = 60 * 60 * 1000;

/** #26468, #26558 — une passe de fond, jamais deux à la fois. */
describe('oneAtATime', () => {
  beforeEach(() => { jest.useFakeTimers(); });
  afterEach(() => { jest.useRealTimers(); });

  const setup = (run: () => unknown) => {
    const logger = { warn: jest.fn<(message: string) => void>(), error: jest.fn<(message: string, error?: unknown) => void>() };
    return { logger, pass: oneAtATime({ name: 'purge', run, logger }) };
  };

  it('saute la passe suivante tant que la précédente travaille, puis reprend', async () => {
    const finish: Array<() => void> = [];
    const run = jest.fn(() => new Promise<void>((done) => { finish.push(done); }));
    const { logger, pass } = setup(run);

    pass();
    await jest.advanceTimersByTimeAsync(HOUR_MS / 2);
    pass();
    expect(run).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.error).not.toHaveBeenCalled();

    finish.forEach((done) => done());
    await jest.advanceTimersByTimeAsync(0);
    pass();
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('une passe qui ne rend jamais la main se dit en erreur, avec sa durée, sans qu’une seconde parte', async () => {
    const run = jest.fn(() => new Promise<void>(() => undefined));
    const { logger, pass } = setup(run);

    pass();
    await jest.advanceTimersByTimeAsync(6 * HOUR_MS);
    pass();

    expect(run).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      'purge: the same pass has been running for 360 min, nothing else runs under this name until it ends or the gateway restarts',
    );
  });

  it('une passe bloquée se redit une fois par heure, pas à chaque battement', async () => {
    const { logger, pass } = setup(() => new Promise<void>(() => undefined));

    pass();
    for (let minute = 0; minute < 180; minute += 1) {
      await jest.advanceTimersByTimeAsync(HOUR_MS / 60);
      pass();
    }

    expect(logger.error.mock.calls.map(([message]) => message.match(/for (\d+) min/)?.[1])).toEqual(['60', '120', '180']);
  });

  it('une passe en échec rend la place', async () => {
    const run = jest.fn(() => Promise.reject(new Error('base indisponible')));
    const { logger, pass } = setup(run);

    pass();
    await jest.advanceTimersByTimeAsync(0);
    pass();
    expect(run).toHaveBeenCalledTimes(2);
    expect(logger.error).toHaveBeenCalledWith('purge failed', expect.any(Error));
  });
});
