import { createStore, type StoreApi } from 'zustand/vanilla';

import type { KernelKeepItem } from './kernel-keep-run';

export type KernelLeftover = {
  readonly store: StoreApi<readonly KernelKeepItem[]>;
  put(items: readonly KernelKeepItem[]): void;
  settle(id: string): void;
  clear(): void;
};

/**
 * Ce qu'un lot arrêté n'a pas gardé (#24422) : de quoi le reprendre — identifiant, nom, lecteur —, jamais un octet. En mémoire
 * de l'onglet, jusqu'à ce qu'on le garde, qu'on l'écarte ou qu'un autre compte prenne la place.
 */
export function createKernelLeftover(): KernelLeftover {
  const store = createStore<readonly KernelKeepItem[]>(() => []);
  const without = (gone: readonly string[]): readonly KernelKeepItem[] => store.getState().filter(({ id }) => !gone.includes(id));
  return {
    store,
    put: (items) => store.setState([...without(items.map(({ id }) => id)), ...items.map((item) => item.held?.item ?? item)], true),
    settle: (id) => store.setState(without([id]), true),
    clear: () => store.setState([], true),
  };
}
