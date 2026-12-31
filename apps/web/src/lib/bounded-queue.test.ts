import { describe, expect, test } from 'bun:test';

import { boundedQueue } from './bounded-queue';

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

describe('boundedQueue — quelques travaux à la fois, dans l’ordre', () => {
  test('jamais plus que la largeur, et chaque fin fait partir le suivant', async () => {
    const run = boundedQueue(3);
    const ends = new Map<number, () => void>();
    const started: number[] = [];
    const results = Promise.all(
      [1, 2, 3, 4, 5].map((id) =>
        run(async () => {
          started.push(id);
          await new Promise<void>((resolve) => ends.set(id, resolve));
          return id * 10;
        }),
      ),
    );
    await settle();
    expect(started).toEqual([1, 2, 3]);
    ends.get(2)!();
    await settle();
    expect(started).toEqual([1, 2, 3, 4]);
    [1, 3, 4].forEach((id) => ends.get(id)!());
    await settle();
    ends.get(5)!();
    expect(await results).toEqual([10, 20, 30, 40, 50]);
  });

  test('un travail qui échoue rend sa place', async () => {
    const run = boundedQueue(1);
    const failed = run(() => Promise.reject(new Error('illisible'))).catch(() => 'perdu');
    const next = run(async () => 'lu');
    expect(await Promise.all([failed, next])).toEqual(['perdu', 'lu']);
  });
});
