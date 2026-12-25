import { createStore, type StoreApi } from 'zustand/vanilla';

import { isHeld, type KernelIncoming } from './kernel-incoming';
import type { KernelKeepItem } from './kernel-keep-run';

export type KernelLeftover = {
  readonly store: StoreApi<readonly KernelKeepItem[]>;
  put(items: readonly KernelKeepItem[]): void;
  /** Tenu ici : qui s'en sert ne le relâche pas. */
  holds(incoming: KernelIncoming): boolean;
  settle(id: string): void;
  clear(): void;
};

/** L'envoi sans code est parti : la passerelle l'a peut-être gardé sans que la réponse arrive. Relu, il serait un autre élément, gardé deux fois. */
const hasBegun = ({ held }: KernelKeepItem): boolean => held !== undefined && held.incoming.provenance.current().kind === 'deposit' && isHeld(held.incoming);

/**
 * Ce qu'un lot arrêté n'a pas gardé (#24422) : de quoi le reprendre — identifiant, nom, lecteur. Un seul élément garde son
 * contenu et sa clé, celui dont l'envoi sans code a commencé (#25160). En mémoire de l'onglet, jusqu'à ce qu'on le garde,
 * qu'on l'écarte ou qu'un autre compte prenne la place : sa clé s'efface alors.
 */
export function createKernelLeftover(): KernelLeftover {
  const store = createStore<readonly KernelKeepItem[]>(() => []);
  const without = (gone: readonly string[]): readonly KernelKeepItem[] => store.getState().filter(({ id }) => !gone.includes(id));
  const holds = (incoming: KernelIncoming): boolean => store.getState().some(({ held }) => held?.incoming === incoming);
  const become = (items: readonly KernelKeepItem[]): void => {
    const before = store.getState().flatMap(({ held }) => (held === undefined ? [] : [held.incoming]));
    store.setState(items, true);
    before.filter((incoming) => !holds(incoming)).forEach((incoming) => incoming.release());
  };
  return {
    store,
    holds,
    put: (items) => become([...without(items.map(({ id }) => id)), ...items.map((item) => (hasBegun(item) ? item : (item.held?.item ?? item)))]),
    settle: (id) => become(without([id])),
    clear: () => become([]),
  };
}
