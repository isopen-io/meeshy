import { createStore, type StoreApi } from 'zustand/vanilla';

import type { KernelAddingEnd } from './kernel-adding';
import type { KernelIncoming } from './kernel-incoming';
import type { KernelLinkTarget } from './kernel-kept';
import type { KernelProblem } from './kernel-laws';
import { holding } from './kernel-leftover';
import type { KernelSession } from './kernel-session';
import type { KernelVault } from './kernel-vault';
import type { KernelFolder } from './kernel-wire';

export type KernelKeepItem = {
  readonly id: string;
  readonly name: string;
  /** Le dossier que son type annonce ; le média lu a le dernier mot. */
  readonly category: KernelFolder;
  /** Une publication ou une communauté : c'est son lien qui se garde (#26059). */
  readonly link?: KernelLinkTarget;
  /** Déjà lu et pas encore gardé, après un ajout sans code arrêté : le même élément, donc sans doublon. `item` le relirait. */
  readonly held?: { readonly incoming: KernelIncoming; readonly item: KernelKeepItem };
  /** Le signal s'éteint quand le lot s'arrête : un média qui descend encore s'arrête avec lui. */
  readonly read: (signal: AbortSignal) => Promise<KernelIncoming | KernelProblem>;
};

export type KernelKeepProgress = {
  readonly kept: readonly KernelFolder[];
  /** Combien étaient déjà dans le Kernel : rien n'en a été gardé de plus. */
  readonly already: number;
  /** Ce qui est en clair maintenant : un seul média à la fois. */
  readonly incoming: KernelIncoming | null;
  readonly problem: KernelProblem | null;
};

/** Ce qu'un lot parti sans sa feuille dit en finissant. `rest` : ce qui n'a pas été gardé, et qu'on peut reprendre. */
export type KernelKeepEnd = {
  readonly reason: 'kept' | 'locked' | 'needs-code' | KernelProblem;
  readonly kept: readonly KernelFolder[];
  readonly already?: number;
  readonly rest: readonly KernelKeepItem[];
};

export type KernelKeepRun = {
  readonly vault: KernelVault;
  readonly store: StoreApi<KernelKeepProgress>;
  /** Ce que ce lot n'a pas encore gardé ; le premier est celui qui passe. */
  left(): readonly KernelKeepItem[];
  /** Ceux dont ce lot peut dire qu'ils sont dans le Kernel : gardés, ou trouvés déjà là. */
  held(): readonly KernelKeepItem[];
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
  readonly keptBefore?: readonly KernelFolder[];
  readonly onEnd: (end: KernelKeepEnd) => void;
}): KernelKeepRun {
  const store = createStore<KernelKeepProgress>(() => ({ kept: keptBefore, already: 0, incoming: null, problem: null }));
  const claim = session.leftover.claim(items);
  const isDropped = ({ id }: KernelKeepItem): boolean => claim.signal(id).aborted;
  const done = new Map<string, KernelAddingEnd | 'discarded'>();
  const remaining = (): readonly KernelKeepItem[] => claim.items.filter((item) => !done.has(item.id) && !isDropped(item));
  const { vault, adding, refreshOpen, exit } = session.keep();
  const life = new AbortController();
  const lot = Symbol('lot');
  /** Le média qui passe : lu, puis rangé. */
  let current: KernelKeepItem | null = null;
  let reading = false;
  let handed = false;
  let isAllowed = false;
  let hasOpened = false;
  let isAlone = false;
  /** Un élément a été dit déjà là : le lot est entamé, même si on ne le dit plus. */
  let hasFound = false;

  const isOpen = (): boolean => vault.store.getState().phase.kind === 'open';
  const isReadable = ({ category }: KernelIncoming): boolean => vault.mayKeep(category);
  const left = (): readonly KernelKeepItem[] => {
    const items = remaining();
    return [...items.filter((item) => item === current), ...items.filter((item) => item !== current)];
  };

  const read = (item: KernelKeepItem): void => {
    current = item;
    reading = true;
    store.setState({ problem: null });
    void item
      .read(life.signal)
      .catch((): KernelProblem => 'generic')
      .then((result) => {
        if (life.signal.aborted || current !== item) {
          if (typeof result !== 'string' && !session.leftover.holds(result)) result.release();
          return;
        }
        reading = false;
        store.setState(typeof result === 'string' ? { problem: result } : { incoming: result });
        return step();
      });
  };

  /** Sort l'élément de la file ; sa clé reste si le reliquat le tient. */
  const letGo = (incoming: KernelIncoming | null, wasHanded: boolean): void => {
    if (incoming === null) return;
    if (wasHanded) adding.discard(incoming.clientItemId, session.leftover.holds);
    if (!session.leftover.holds(incoming)) incoming.release();
  };

  const end = (reason: KernelKeepEnd['reason']): void => {
    if (life.signal.aborted) return;
    life.abort();
    stops.forEach((stop) => stop());
    const { incoming, kept, already } = store.getState();
    const isMine = session.account() === owner;
    const rest = remaining().map((item) => (incoming !== null && item === current ? holding(item, incoming) : item));
    if (isAlone && isMine) session.leftover.put(rest);
    letGo(incoming, handed);
    claim.end();
    exit();
    if (isAlone && isMine && kept.length + already + rest.length > 0) onEnd({ reason, kept, already, rest });
  };

  /** L'élément n'est plus en main : le média qui passe se relit et se cherche de nouveau. */
  const again = (): void => {
    current = null;
    handed = false;
    store.setState({ incoming: null, problem: null });
  };

  /** Relu à chaque changement ; rien n'attend une durée. */
  const step = (): void => {
    if (life.signal.aborted) return;
    if (session.account() !== owner) return end('locked');
    const { incoming, problem, kept, already } = store.getState();
    if (current !== null && isDropped(current)) {
      const wasHanded = handed;
      current = null;
      reading = false;
      handed = false;
      store.setState({ incoming: null, problem: null });
      letGo(incoming, wasHanded);
      return step();
    }
    const [item] = left();
    if (item === undefined) return isAlone ? end('kept') : undefined;
    // Quitté depuis, le Kernel a pu perdre ce qu'on y a trouvé : on ne le dit plus, et il se cherche de nouveau.
    if (already > 0 && !isOpen()) {
      [...done].filter(([, how]) => how === 'already').forEach(([id]) => done.delete(id));
      return store.setState({ already: 0 });
    }
    if (isAlone && !isOpen()) return end('locked');
    if (problem !== null) return isAlone ? end(problem) : undefined;
    if (incoming === null) {
      if (!reading) read(item);
      return;
    }
    if (!handed) {
      if (!isAllowed || !isOpen()) return;
      if (!isReadable(incoming)) return isAlone ? end('needs-code') : undefined;
      handed = true;
      return adding.add([incoming], owner, lot);
    }
    const waiting = adding.store.getState().find((entry) => entry.incoming === incoming);
    if (waiting?.state.kind === 'failed') return store.setState({ problem: waiting.state.problem });
    if (waiting !== undefined) return;
    const ended = adding.endOf(incoming);
    if (ended === 'already' && !isOpen()) return again();
    handed = false;
    current = null;
    done.set(item.id, ended ?? 'discarded');
    hasFound ||= ended === 'already';
    if (ended !== undefined) {
      session.leftover.settle(item.id);
      void refreshOpen();
    }
    // `undefined` : écarté de la file, ailleurs. Rien n'en a été gardé.
    store.setState({ ...(ended === 'already' ? { already: already + 1 } : ended === 'kept' ? { kept: [...kept, incoming.category] } : {}), incoming: null });
    // Trouvé, il reste à ce lot : il se cherchera peut-être de nouveau.
    if (ended !== 'already') claim.end([item.id]);
    return step();
  };

  const clock = setInterval(vault.tick, 1000);
  const stops = [vault.store.subscribe(step), adding.store.subscribe(step), store.subscribe(step), session.watchAccount(step), session.leftover.underWay.subscribe(step), () => clearInterval(clock)];
  step();

  return {
    vault,
    store,
    left,
    held: () => claim.items.filter(({ id }) => done.has(id) && done.get(id) !== 'discarded'),
    allow(isOpenNow) {
      isAllowed = isOpenNow;
      hasOpened ||= isOpenNow;
      step();
    },
    retry() {
      const { incoming, problem } = store.getState();
      if (problem === null) return;
      if (incoming !== null && handed) {
        if (!adding.store.getState().some((entry) => entry.incoming === incoming)) return again();
        adding.retry(incoming.clientItemId);
      }
      store.setState({ problem: null });
    },
    detach() {
      const { incoming, problem, kept } = store.getState();
      const remains = remaining();
      const isGoing = remains.length > 0 && isAllowed && isOpen() && problem === null && (incoming === null || handed || isReadable(incoming));
      // Rien n'était en route : la fermer est un refus, sauf s'il faut dire ce qui manque : un lot entamé, un élément que le reliquat tient.
      isAlone = isGoing || (remains.length > 0 && (kept.length > 0 || hasFound || session.leftover.among(remains.map(({ id }) => id)).length > 0));
      if (isGoing) return step();
      // Personne n'est « sorti du Kernel » sans y être entré : il manquait le code.
      return end(isOpen() || !hasOpened ? (problem ?? 'needs-code') : 'locked');
    },
  };
}
