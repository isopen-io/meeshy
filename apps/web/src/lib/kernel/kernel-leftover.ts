import { createStore, type StoreApi } from 'zustand/vanilla';

import { isHeld, type KernelIncoming } from './kernel-incoming';
import type { KernelKeepItem } from './kernel-keep-run';
import type { KernelKeepLoss } from './kernel-laws';

/** Les médias qu'un lot a pris : personne d'autre ne les envoie tant qu'il ne les a pas rendus. */
export type KernelKeepClaim = {
  /** Sans ceux qu'un autre lot envoie déjà ; et, à la place d'un média neuf, l'élément que le reliquat en tient. */
  readonly items: readonly KernelKeepItem[];
  /** S'éteint quand ce média est écarté, ou que le compte change. */
  signal(id: string): AbortSignal;
  /** Rend ces médias, ou tous : les redemander est alors un geste neuf. */
  end(ids?: readonly string[]): void;
  /** Arrête tout ce que ce lot tient encore. */
  stop(): void;
};

export type KernelLeftover = {
  readonly store: StoreApi<readonly KernelKeepItem[]>;
  /** Les identifiants des médias en route. */
  readonly underWay: StoreApi<ReadonlySet<string>>;
  claim(items: readonly KernelKeepItem[]): KernelKeepClaim;
  /** Rend ce qui n'est pas resté : le brouillon d'un message ne s'attarde pas derrière un onglet masqué. */
  put(items: readonly KernelKeepItem[]): KernelKeepLoss | null;
  /** Ce qui reste à reprendre de ces médias-là. */
  among(ids: readonly string[]): readonly KernelKeepItem[];
  /** Tenu ici : qui s'en sert ne le relâche pas. */
  holds(incoming: KernelIncoming): boolean;
  settle(id: string): void;
  /** La validation a fini par aboutir après la fin de son lot : il n'y a plus rien à reprendre, et la reprise en cours s'arrête. */
  landed(incoming: KernelIncoming): void;
  /** Écarté : ce qui était en train d'être repris s'arrête. */
  clear(): void;
  /** On quitte le Kernel, ou l'onglet : un message en attente d'un nouvel essai s'oublie, comme sur iPhone et Android (#26055). */
  forgetMessages(): void;
  /** Le compte change : tout s'arrête et s'oublie. */
  forget(): void;
};

export const isMessage = ({ message }: KernelKeepItem): boolean => message !== undefined;

/** Sa validation est partie sans réponse, ou sa recherche s'est arrêtée avant de conclure : on ne sait pas s'il est dans le Kernel. */
const mayBeThere = ({ held }: KernelKeepItem): boolean => held?.incoming.provenance.isUnconfirmed() === true || held?.incoming.provenance.isSought() === true;

/** Ce qu'on perd en oubliant ces messages ; `null` : il n'y en a aucun. */
export const lossOf = (items: readonly KernelKeepItem[]): KernelKeepLoss | null => {
  const messages = items.filter(isMessage);
  if (messages.length === 0) return null;
  return messages.some(mayBeThere) ? 'unconfirmed' : 'not-kept';
};

/** Le MÊME élément pour l'essai suivant ; relâché entre-temps, il se relit, et c'en est un autre. */
export const holding = (item: KernelKeepItem, incoming: KernelIncoming): KernelKeepItem => ({
  ...item,
  category: incoming.category,
  held: { incoming, item: item.held?.item ?? item },
  read: (signal) => (isHeld(incoming) ? Promise.resolve(incoming) : item.read(signal)),
});

/** L'envoi est parti : la passerelle l'a peut-être gardé sans que la réponse arrive. Relu, il serait un autre élément, gardé deux fois. */
const hasBegun = ({ held }: KernelKeepItem): boolean => held !== undefined && held.incoming.provenance.current().kind !== 'none' && isHeld(held.incoming);

/**
 * Le seul endroit qui sait, pour le compte de l'onglet et par identifiant de média, ce qui est EN ROUTE vers le Kernel et ce
 * qu'un lot arrêté n'a pas gardé (#24422, #25160). Un média n'est donc jamais envoyé deux fois à la fois, et le reprendre —
 * par « Réessayer » ou en refaisant le geste — repart du même élément. Le reliquat garde de quoi relire un média ; seul
 * l'élément dont l'envoi a commencé garde son contenu et sa clé. En mémoire de l'onglet, jusqu'à ce qu'on le garde, qu'on
 * l'écarte ou qu'un autre compte prenne la place : sa clé s'efface alors.
 */
export function createKernelLeftover(isAway: () => boolean = () => false): KernelLeftover {
  const store = createStore<readonly KernelKeepItem[]>(() => []);
  const underWay = createStore<ReadonlySet<string>>(() => new Set());
  const lots = new Map<string, AbortController>();
  const without = (gone: readonly string[]): readonly KernelKeepItem[] => store.getState().filter(({ id }) => !gone.includes(id));
  const among = (ids: readonly string[]): readonly KernelKeepItem[] => store.getState().filter(({ id }) => ids.includes(id));
  const holds = (incoming: KernelIncoming): boolean => store.getState().some(({ held }) => held?.incoming === incoming);
  const become = (items: readonly KernelKeepItem[]): void => {
    const before = store.getState().flatMap(({ held }) => (held === undefined ? [] : [held.incoming]));
    store.setState(items, true);
    before.filter((incoming) => !holds(incoming)).forEach((incoming) => incoming.release());
  };
  const tell = (): void => underWay.setState(new Set(lots.keys()), true);
  const halt = (ids: readonly string[]): void => {
    const stopped = ids.flatMap((id) => lots.get(id) ?? []);
    ids.forEach((id) => lots.delete(id));
    tell();
    stopped.forEach((lot) => lot.abort());
  };

  return {
    store,
    underWay,
    among,
    holds,
    claim(asked) {
      const mine = new Map<string, AbortController>();
      const items = asked.flatMap((item) => {
        if (lots.has(item.id)) return [];
        const lot = new AbortController();
        mine.set(item.id, lot);
        lots.set(item.id, lot);
        const [held] = among([item.id]).filter(hasBegun);
        return [held ?? item];
      });
      const stillMine = (ids: readonly string[]): readonly string[] => ids.filter((id) => mine.has(id) && lots.get(id) === mine.get(id));
      tell();
      return {
        items,
        signal: (id) => mine.get(id)?.signal ?? AbortSignal.abort(),
        end(ids = [...mine.keys()]) {
          stillMine(ids).forEach((id) => lots.delete(id));
          tell();
        },
        stop: () => halt(stillMine([...mine.keys()])),
      };
    },
    put(items) {
      const forgotten = isAway() ? items.filter(isMessage) : [];
      become([...without(items.map(({ id }) => id)), ...items.filter((item) => !forgotten.includes(item)).map((item) => (hasBegun(item) ? item : (item.held?.item ?? item)))]);
      const loss = lossOf(forgotten);
      forgotten.forEach(({ held }) => held?.incoming.release());
      return loss;
    },
    settle: (id) => become(without([id])),
    landed(incoming) {
      const ids = store.getState().flatMap(({ id, held }) => (held?.incoming === incoming ? [id] : []));
      if (ids.length === 0) return;
      become(without(ids));
      halt(ids);
    },
    clear() {
      const ids = store.getState().map(({ id }) => id);
      become([]);
      halt(ids);
    },
    forgetMessages() {
      const ids = store.getState().filter(isMessage).map(({ id }) => id);
      if (ids.length === 0) return;
      become(without(ids));
      halt(ids);
    },
    forget() {
      become([]);
      halt([...lots.keys()]);
    },
  };
}
