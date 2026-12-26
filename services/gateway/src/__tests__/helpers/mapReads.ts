import { jest } from '@jest/globals';

const LARGE = 500;

/** Combien d'entrées d'une table d'au moins 500 lignes sont lues une à une pendant `run`. */
export const entriesReadDuring = async (run: () => void | Promise<void>): Promise<number> => {
  const original = Map.prototype[Symbol.iterator];
  let read = 0;
  const spy = jest.spyOn(Map.prototype, Symbol.iterator as never).mockImplementation(function counted(this: Map<unknown, unknown>) {
    const entries = original.call(this);
    if (this.size < LARGE) return entries;
    return { [Symbol.iterator]() { return this; }, next: () => { read += 1; return entries.next(); }, return: () => ({ done: true, value: undefined }) };
  } as never);
  try {
    await run();
  } finally {
    spy.mockRestore();
  }
  return read;
};
