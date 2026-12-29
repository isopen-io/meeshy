import { describe, expect, test } from 'bun:test';

import { eachBounded, readInOrder } from './each-bounded';

/** #26812 — plusieurs pièces se préparent en parallèle, jamais toutes à la fois. */
describe('eachBounded', () => {
  test('traite tout, dans l’ordre d’entrée, sans dépasser la borne', async () => {
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    await eachBounded([10, 11, 12, 13, 14], 2, async (item) => {
      started.push(item);
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 1));
      running -= 1;
    });
    expect(started).toEqual([10, 11, 12, 13, 14]);
    expect(peak).toBe(2);
  });

  test('une liste vide ne fait rien', async () => {
    let calls = 0;
    await eachBounded([], 3, async () => void (calls += 1));
    expect(calls).toBe(0);
  });
});

/** Lus dans le désordre, remis dans l'ordre du choix, chacun dès que ceux d'avant le sont. */
describe('readInOrder', () => {
  const bench = () => {
    const gates = new Map<string, { readonly done: () => void; readonly failed: () => void }>();
    const given: string[] = [];
    const over = readInOrder(
      ['a', 'b', 'c'],
      2,
      (item) => new Promise<string>((done, failed) => gates.set(item, { done: () => done(item.toUpperCase()), failed: () => failed(new Error(item)) })),
      (item, result) => given.push(`${item}:${result}`),
    );
    const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
    return { given, over, started: () => [...gates.keys()], finish: (item: string) => (gates.get(item)?.done(), turn()), refuse: (item: string) => (gates.get(item)?.failed(), turn()) };
  };

  test('le second fini d’abord attend le premier, sans retenir la lecture du troisième', async () => {
    const { given, over, started, finish } = bench();
    expect(started()).toEqual(['a', 'b']);
    await finish('b');
    expect([given, started()]).toEqual([[], ['a', 'b', 'c']]);
    await finish('a');
    expect(given).toEqual(['a:A', 'b:B']);
    await finish('c');
    await over;
    expect(given).toEqual(['a:A', 'b:B', 'c:C']);
  });

  test('un élément illisible se remet `null`, et les autres suivent', async () => {
    const { given, over, finish, refuse } = bench();
    await refuse('a');
    await finish('b');
    await finish('c');
    await over;
    expect(given).toEqual(['a:null', 'b:B', 'c:C']);
  });
});
