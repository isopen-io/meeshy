import { describe, expect, jest, test } from 'bun:test';

const sleepForReal = (ms: number): void => {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
};

const elapsedAcross = (ms: number): number => {
  const start = performance.now();
  sleepForReal(ms);
  return performance.now() - start;
};

describe('une horloge simulée laissée posée ne passe pas au témoin suivant (#25833)', () => {
  test('un témoin pose l’horloge simulée et ne la rend pas', () => {
    jest.useFakeTimers();

    expect(elapsedAcross(10)).toBe(0);
  });

  test('le témoin suivant lit le temps réel', () => {
    expect(elapsedAcross(10)).toBeGreaterThanOrEqual(8);
  });
});

describe('une minuterie réelle qui échoit sous l’horloge simulée ne fige rien (#25833)', () => {
  test('elle part au retour de l’horloge réelle, la simulée en attente est jetée', async () => {
    const fired: string[] = [];
    setTimeout(() => fired.push('réelle'), 5);
    jest.useFakeTimers();
    setTimeout(() => fired.push('simulée'), 2_000);
    sleepForReal(30);
    await Promise.resolve();
    jest.advanceTimersByTime(10);
    jest.useRealTimers();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));

    expect(fired).toEqual(['réelle']);
  });

  test('le témoin suivant voit ses propres minuteries réelles échoir', async () => {
    const started = performance.now();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await new Promise<void>((resolve) => setTimeout(resolve, 20));

    expect(performance.now() - started).toBeGreaterThanOrEqual(15);
  });
});
