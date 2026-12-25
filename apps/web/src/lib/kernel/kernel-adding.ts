import { createStore, type StoreApi } from 'zustand/vanilla';

import type { KernelIncoming } from './kernel-incoming';
import type { KernelProblem } from './kernel-laws';
import type { KernelVault } from './kernel-vault';

/** Un fichier de l'appareil à ranger : il attend, il part, ou il a échoué et le DIT (N11). */
export type KernelAdding = {
  readonly incoming: KernelIncoming;
  readonly state: { readonly kind: 'waiting' } | { readonly kind: 'sending'; readonly fraction: number } | { readonly kind: 'failed'; readonly problem: KernelProblem };
};

/**
 * Ce qu'on a choisi de garder et qui ne l'est pas encore. La file survit au verrouillage — sur un téléphone, choisir un
 * fichier masque l'onglet, donc referme le coffre — et ne tient que des références à des fichiers de l'appareil, jamais un
 * contenu sorti du Kernel. Un échec garde l'élément : le reprendre repart de la MÊME instance, donc sans doublon.
 */
export function createKernelAdding(vault: () => KernelVault | null) {
  const store: StoreApi<readonly KernelAdding[]> = createStore<readonly KernelAdding[]>(() => []);
  let running = false;

  const update = (id: string, state: KernelAdding['state']): void =>
    store.setState((list) => list.map((adding) => (adding.incoming.clientItemId === id ? { ...adding, state } : adding)), true);
  const drop = (keep: (adding: KernelAdding) => boolean): void => {
    const list = store.getState();
    list.filter((adding) => !keep(adding)).forEach(({ incoming }) => incoming.release());
    store.setState(list.filter(keep), true);
  };

  /** Un dossier à code propre encore fermé garde ses fichiers en attente : l'écran demande son code. */
  const ready = (open: KernelVault): KernelAdding | undefined => store.getState().find(({ incoming, state }) => state.kind === 'waiting' && open.isReadable(incoming.category));

  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (let open = vault(); open !== null; open = vault()) {
        const next = ready(open);
        if (next === undefined) return;
        const id = next.incoming.clientItemId;
        update(id, { kind: 'sending', fraction: 0 });
        const outcome = await open.library.add(next.incoming, (fraction) => update(id, { kind: 'sending', fraction }));
        if (outcome.kept) drop(({ incoming }) => incoming.clientItemId !== id);
        else update(id, outcome.problem === 'locked' || outcome.problem === 'category-closed' ? { kind: 'waiting' } : { kind: 'failed', problem: outcome.problem });
      }
    } finally {
      running = false;
    }
  };

  return {
    store,
    run,
    add(incoming: readonly KernelIncoming[]): void {
      store.setState((list) => [...list, ...incoming.map((entry): KernelAdding => ({ incoming: entry, state: { kind: 'waiting' } }))], true);
      void run();
    },
    retry(id: string): void {
      update(id, { kind: 'waiting' });
      void run();
    },
    discard: (id: string): void => drop(({ incoming }) => incoming.clientItemId !== id),
    clear: (): void => drop(() => false),
  };
}

export type KernelAddingQueue = ReturnType<typeof createKernelAdding>;
