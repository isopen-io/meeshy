import { createStore, type StoreApi } from 'zustand/vanilla';

import type { KernelIncoming } from './kernel-incoming';
import type { KernelProblem } from './kernel-laws';
import type { KernelSession } from './kernel-session';
import type { KernelVault } from './kernel-vault';
import type { KernelCategory } from './kernel-wire';

export type KernelKeepItem = {
  readonly id: string;
  readonly name: string;
  /** Le dossier que son type annonce ; le média lu a le dernier mot. */
  readonly category: KernelCategory;
  /** Déjà lu et pas encore gardé, après un ajout sans code arrêté : le même élément, donc sans doublon. `item` le relirait. */
  readonly held?: { readonly incoming: KernelIncoming; readonly item: KernelKeepItem };
  /** Le signal s'éteint quand le lot s'arrête : un média qui descend encore s'arrête avec lui. */
  readonly read: (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;
};

export type KernelKeepProgress = {
  readonly kept: readonly KernelCategory[];
  /** Ce qui est en clair maintenant : un seul média à la fois. */
  readonly incoming: KernelIncoming | null;
  readonly problem: KernelProblem | null;
};

/** Ce qu'un lot parti sans sa feuille dit en finissant. `rest` : ce qui n'a pas été gardé, et qu'on peut reprendre. */
export type KernelKeepEnd = {
  readonly reason: 'kept' | 'locked' | 'needs-code' | KernelProblem;
  readonly kept: readonly KernelCategory[];
  readonly rest: readonly KernelKeepItem[];
};

export type KernelKeepRun = {
  readonly vault: KernelVault;
  readonly store: StoreApi<KernelKeepProgress>;
  /** Le seuil est franchi, création conclue : ce qui est lu peut se ranger. */
  allow(isOpen: boolean): void;
  retry(): void;
  /** La feuille part : le lot continue s'il était en route, coffre ouvert ; sinon il s'arrête là. */
  detach(): void;
};

/**
 * Un lot à garder (#24422), un média après l'autre. Sa feuille le montre mais ne le porte pas : fermée, le lot finit tant que
 * le coffre reste ouvert, qu'il tient LUI-MÊME ouvert (`session.keep`). Verrouillage, masquage ou échéance l'arrêtent
 * aussitôt ; un autre compte aussi, sans un mot.
 */
export function createKernelKeepRun({ session, owner, items, keptBefore = [], onEnd }: {
  readonly session: KernelSession;
  readonly owner: string;
  readonly items: readonly KernelKeepItem[];
  /** Ce que ce lot avait déjà gardé sans code, avant qu'un refus le mène ici (#25160). */
  readonly keptBefore?: readonly KernelCategory[];
  readonly onEnd: (end: KernelKeepEnd) => void;
}): KernelKeepRun {
  const store = createStore<KernelKeepProgress>(() => ({ kept: keptBefore, incoming: null, problem: null }));
  const total = keptBefore.length + items.length;
  const left = (kept: readonly KernelCategory[]): readonly KernelKeepItem[] => items.slice(kept.length - keptBefore.length);
  const { vault, adding, exit } = session.keep();
  const life = new AbortController();
  let reading = false;
  let handed = false;
  let isAllowed = false;
  let hasOpened = false;
  let isAlone = false;

  const isOpen = (): boolean => vault.store.getState().phase.kind === 'open';
  const isReadable = ({ category }: KernelIncoming): boolean => vault.store.getState().readable.includes(category);

  const read = (item: KernelKeepItem): void => {
    reading = true;
    store.setState({ problem: null });
    void item
      .read(life.signal)
      .catch((): KernelProblem => 'generic')
      .then((result) => {
        if (life.signal.aborted) return typeof result === 'string' ? undefined : result.release();
        reading = false;
        store.setState(typeof result === 'string' ? { problem: result } : { incoming: result });
        return step();
      });
  };

  const end = (reason: KernelKeepEnd['reason']): void => {
    if (life.signal.aborted) return;
    life.abort();
    stops.forEach((stop) => stop());
    const { incoming, kept } = store.getState();
    if (incoming !== null) {
      if (handed) adding.discard(incoming.clientItemId);
      if (handed || !session.leftover.holds(incoming)) incoming.release();
    }
    exit();
    if (!isAlone || session.account() !== owner) return;
    const rest = left(kept);
    session.leftover.put(rest);
    onEnd({ reason, kept, rest });
  };

  /** Relu à chaque changement ; rien n'attend une durée. */
  const step = (): void => {
    if (life.signal.aborted) return;
    if (session.account() !== owner) return end('locked');
    const { incoming, problem, kept } = store.getState();
    const [item] = left(kept);
    if (item === undefined) return isAlone ? end('kept') : undefined;
    if (isAlone && !isOpen()) return end('locked');
    if (problem !== null) return isAlone ? end(problem) : undefined;
    if (incoming === null) return reading ? undefined : read(item);
    if (!handed) {
      if (!isAllowed || !isOpen()) return;
      if (!isReadable(incoming)) return isAlone ? end('needs-code') : undefined;
      handed = true;
      return adding.add([incoming], owner);
    }
    const waiting = adding.store.getState().find((entry) => entry.incoming === incoming);
    if (waiting?.state.kind === 'failed') return store.setState({ problem: waiting.state.problem });
    if (waiting !== undefined) return;
    handed = false;
    session.leftover.settle(item.id);
    store.setState({ kept: [...kept, incoming.category], incoming: null });
    return step();
  };

  const clock = setInterval(vault.tick, 1000);
  const stops = [vault.store.subscribe(step), adding.store.subscribe(step), store.subscribe(step), session.watchAccount(step), () => clearInterval(clock)];
  step();

  return {
    vault,
    store,
    allow(isOpenNow) {
      isAllowed = isOpenNow;
      hasOpened ||= isOpenNow;
      step();
    },
    retry() {
      const { incoming, problem } = store.getState();
      if (problem === null) return;
      if (incoming !== null && handed) adding.retry(incoming.clientItemId);
      store.setState({ problem: null });
    },
    detach() {
      const { incoming, problem, kept } = store.getState();
      const isGoing = kept.length < total && isAllowed && isOpen() && problem === null && (incoming === null || handed || isReadable(incoming));
      // Rien n'était en route : la fermer est un refus, sauf s'il faut dire ce qui manque d'un lot entamé.
      isAlone = isGoing || (kept.length > 0 && kept.length < total);
      if (isGoing) return step();
      // Personne n'est « sorti du Kernel » sans y être entré : il manquait le code.
      return end(isOpen() || !hasOpened ? (problem ?? 'needs-code') : 'locked');
    },
  };
}
