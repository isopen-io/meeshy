import type { PeriodMarkStore } from '../../utils/run-once-per-period';

/** Des marques en mémoire qui expirent, partagées par les « démarrages » d'un même témoin. */
export const memoryMarks = (): PeriodMarkStore => {
  const marks = new Map<string, number>();
  const alive = (key: string) => (marks.get(key) ?? 0) > Date.now();
  return {
    setnx: async (key, _value, ttlSeconds = 3_600) => {
      if (alive(key)) return false;
      marks.set(key, Date.now() + ttlSeconds * 1000);
      return true;
    },
    set: async (key, _value, ttlSeconds = 3_600) => { marks.set(key, Date.now() + ttlSeconds * 1000); },
    del: async (key) => { marks.delete(key); },
  };
};
