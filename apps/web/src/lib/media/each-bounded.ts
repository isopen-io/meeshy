/** Passe chaque élément à `work`, au plus `limit` à la fois, dans l'ordre d'entrée. `work` dit ses propres échecs : il ne lève pas. */
export async function eachBounded<T>(items: readonly T[], limit: number, work: (item: T, index: number) => Promise<void>): Promise<void> {
  const queue = items.entries();
  const lane = async (): Promise<void> => {
    for (let next = queue.next(); next.done !== true; next = queue.next()) await work(next.value[1], next.value[0]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
}

/**
 * Lit au plus `limit` éléments à la fois et remet chacun dans l'ordre d'entrée, dès que ceux d'avant le sont ;
 * `null` : sa lecture a échoué, elle n'arrête pas les autres.
 */
export async function readInOrder<T, R>(items: readonly T[], limit: number, read: (item: T) => Promise<R>, onRead: (item: T, result: R | null) => void): Promise<void> {
  const ready = new Map<number, () => void>();
  let turn = 0;
  await eachBounded(items, limit, async (item, index) => {
    const result = await read(item).catch(() => null);
    ready.set(index, () => onRead(item, result));
    for (let give = ready.get(turn); give !== undefined; give = ready.get(turn)) {
      turn += 1;
      give();
    }
  });
}
