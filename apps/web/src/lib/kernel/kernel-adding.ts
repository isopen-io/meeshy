import { createStore, type StoreApi } from 'zustand/vanilla';

import type { KernelIncoming } from './kernel-incoming';
import type { KernelProblem } from './kernel-laws';
import type { KernelVault } from './kernel-vault';

/** Un fichier de l'appareil à ranger : il attend, il part, ou il a échoué et le DIT (N11). */
export type KernelAdding = {
  readonly incoming: KernelIncoming;
  /** Le compte qui l'a remis : le coffre d'un autre ne le range jamais. */
  readonly owner: string;
  /** Le geste qui l'a remis : ceux d'un même lot se partagent la lecture de leur dossier (#26631). */
  readonly lot: symbol;
  readonly state: { readonly kind: 'waiting' } | { readonly kind: 'sending'; readonly fraction: number } | { readonly kind: 'failed'; readonly problem: KernelProblem };
};

/** `already` : le même objet était déjà dans le Kernel, rien n'en a été gardé de plus. */
export type KernelAddingEnd = 'kept' | 'already';

/**
 * Ce qu'on a choisi de garder et qui ne l'est pas encore. La file survit au verrouillage — sur un téléphone, choisir un
 * fichier masque l'onglet, donc referme le coffre — et ne tient que des références à des fichiers de l'appareil, jamais un
 * contenu sorti du Kernel. Un échec garde l'élément : le reprendre repart de la MÊME instance, donc sans doublon.
 * Chaque élément porte son compte, et ne se range que sous lui.
 * `onKept` : dit chaque élément gardé, même sorti de la file avant que la réponse arrive.
 */
export function createKernelAdding(vault: () => KernelVault | null, identity: () => string | null, onKept: (incoming: KernelIncoming) => void = () => undefined) {
  const store: StoreApi<readonly KernelAdding[]> = createStore<readonly KernelAdding[]>(() => []);
  let running = false;
  const ends = new WeakMap<KernelIncoming, KernelAddingEnd>();
  let sending: { readonly id: string; readonly stop: AbortController } | null = null;

  const update = (id: string, state: KernelAdding['state']): void =>
    store.setState((list) => list.map((adding) => (adding.incoming.clientItemId === id ? { ...adding, state } : adding)), true);
  /** Ce qui sort de la file cesse de partir. `isKept` : quelqu'un d'autre tient l'élément, sa clé reste. */
  const drop = (keep: (adding: KernelAdding) => boolean, isKept: (incoming: KernelIncoming) => boolean = () => false): void => {
    const list = store.getState();
    list
      .filter((adding) => !keep(adding))
      .forEach(({ incoming }) => {
        if (sending?.id === incoming.clientItemId) sending.stop.abort();
        if (!isKept(incoming)) incoming.release();
      });
    store.setState(list.filter(keep), true);
  };

  /** Un dossier à code propre encore fermé garde ses fichiers en attente : l'écran demande son code. */
  const ready = (open: KernelVault): KernelAdding | undefined => store.getState().find(({ incoming, owner, state }) => owner === identity() && state.kind === 'waiting' && open.mayKeep(incoming.category));

  const run = async (): Promise<void> => {
    if (running) return;
    running = true;
    try {
      for (let open = vault(); open !== null; open = vault()) {
        const next = ready(open);
        if (next === undefined) return;
        const id = next.incoming.clientItemId;
        update(id, { kind: 'sending', fraction: 0 });
        const stop = new AbortController();
        sending = { id, stop };
        const outcome = await open.library.add(next.incoming, (fraction) => update(id, { kind: 'sending', fraction }), stop.signal, next.lot);
        sending = null;
        if (outcome.kept) {
          ends.set(next.incoming, outcome.already === true ? 'already' : 'kept');
          drop(({ incoming }) => incoming.clientItemId !== id);
          onKept(next.incoming);
        } else update(id, outcome.problem === 'locked' || outcome.problem === 'category-closed' ? { kind: 'waiting' } : { kind: 'failed', problem: outcome.problem });
      }
    } finally {
      running = false;
    }
  };

  const until = (holds: () => boolean): Promise<void> =>
    new Promise((resolve) => {
      if (holds()) return resolve();
      const stop = store.subscribe(() => {
        if (!holds()) return;
        stop();
        resolve();
      });
    });

  return {
    store,
    run,
    /** Comment il est sorti de la file ; `undefined` : il y est encore, ou il a été écarté. */
    endOf: (incoming: KernelIncoming): KernelAddingEnd | undefined => ends.get(incoming),
    /** Aucun d'eux n'attend ni ne part plus : rangé, écarté, ou en échec et l'écran le dit. */
    over: (incoming: readonly KernelIncoming[]): Promise<void> => until(() => !store.getState().some((adding) => adding.state.kind !== 'failed' && incoming.includes(adding.incoming))),
    /** L'un d'eux, tous en échec, se reprend ou s'écarte. */
    resumed: (incoming: readonly KernelIncoming[]): Promise<void> => until(() => store.getState().filter((adding) => adding.state.kind === 'failed' && incoming.includes(adding.incoming)).length < incoming.length),
    /**
     * `owner` : le compte au moment du GESTE. Lire ou télécharger prend du temps ; un compte changé entre-temps ne reçoit rien.
     * `lot` : le geste, quand il remet ses éléments un à un.
     */
    add(incoming: readonly KernelIncoming[], owner: string | null, lot: symbol = Symbol('lot')): void {
      if (owner === null || owner !== identity()) return incoming.forEach((entry) => entry.release());
      store.setState((list) => [...list, ...incoming.map((entry): KernelAdding => ({ incoming: entry, owner, lot, state: { kind: 'waiting' } }))], true);
      void run();
    },
    retry(id: string): void {
      update(id, { kind: 'waiting' });
      void run();
    },
    discard: (id: string, isKept?: (incoming: KernelIncoming) => boolean): void => drop(({ incoming }) => incoming.clientItemId !== id, isKept),
    clear: (): void => drop(() => false),
  };
}

export type KernelAddingQueue = ReturnType<typeof createKernelAdding>;
