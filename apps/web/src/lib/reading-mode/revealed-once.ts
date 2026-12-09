import { useSyncExternalStore } from 'react';

import { sessionStore, type SessionState } from '@/lib/api/session';

/**
 * **LES FLOUS DÉJÀ RÉVÉLÉS PAR CE LECTEUR** (#22944) — la révélation d'un
 * message flouté est une phase passagère (`RevealPhase`), oubliée dès que le
 * flou revient. Ce qui dépend du fait d'AVOIR vu (la fusion d'un sticker à
 * deux dont une moitié est floutée) lit cette mémoire, tenue le temps de la
 * session : jamais persistée, jamais envoyée, et OUBLIÉE au changement de
 * compte — un autre compte n'a rien révélé.
 */
let revealed: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

const ownerOf = (session: SessionState): string | null => {
  if (session.status === 'authenticated') return `user:${session.user.id}`;
  if (session.status === 'guest') return `guest:${session.guest.participantId}`;
  return null;
};
const activeViewer = (): string | null => ownerOf(sessionStore.getState().session);

let owner: string | null | undefined;
const replace = (next: ReadonlySet<string>): void => {
  revealed = next;
  listeners.forEach((listener) => listener());
};

sessionStore.subscribe(() => {
  if (owner === undefined || activeViewer() === owner) return;
  owner = undefined;
  replace(new Set());
});

export function noteRevealedOnce(messageId: string): void {
  if (owner === undefined) owner = activeViewer();
  if (revealed.has(messageId)) return;
  replace(new Set(revealed).add(messageId));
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
  owner = undefined;
  replace(new Set());
}
