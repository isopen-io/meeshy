/** Un Redis en mémoire : les vraies unités de l'assistant y écrivent, le test lit ce qui y reste. */
export function memoryRedis(initial: Readonly<Record<string, string>> = {}) {
  const store = new Map(Object.entries(initial));
  const writes: string[] = [];
  return {
    store,
    writes,
    get: async (key: string) => store.get(key) ?? null,
    set: async (key: string, value: string, ...options: unknown[]) => {
      if (options.includes('NX') && store.has(key)) return null;
      store.set(key, value);
      writes.push(key);
      return 'OK';
    },
    del: async (...keys: string[]) => keys.filter((key) => store.delete(key)).length,
    exists: async (key: string) => (store.has(key) ? 1 : 0),
    smembers: async () => [] as string[],
    publish: async () => 0,
  };
}
