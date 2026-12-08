import { useSyncExternalStore } from 'react';

/**
 * **LES FLOUS DÉJÀ RÉVÉLÉS PAR CE LECTEUR** (#22944) — la révélation d'un
 * message flouté est une phase passagère (`RevealPhase`), oubliée dès que le
 * flou revient. Ce qui dépend du fait d'AVOIR vu (la fusion d'un sticker à
 * deux dont une moitié est floutée) lit cette mémoire, tenue le temps de la
 * session : jamais persistée, jamais envoyée.
 */
let revealed: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

export function noteRevealedOnce(messageId: string): void {
  if (revealed.has(messageId)) return;
  revealed = new Set(revealed).add(messageId);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const snapshot = (): ReadonlySet<string> => revealed;

export function useRevealedOnce(): ReadonlySet<string> {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export function forgetRevealedOnceForTests(): void {
  revealed = new Set();
  listeners.forEach((listener) => listener());
}
