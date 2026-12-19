import type { QueryClient } from '@tanstack/react-query';

import type { MotionState } from '@meeshy/shared/types/motion';

import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';

/**
 * **LE MODE DE DÉPLACEMENT DE MES SANGS, TENU SUR CET ONGLET** (#18742, TEL-06) — UNE source : le cache de requêtes,
 * sous une clé HORS DISQUE (#16984). Le mode dit qu'on se déplace et comment : c'est une donnée de localisation au
 * sens large (décision passerelle du 2026-11-30), il ne se range donc jamais sur le disque du navigateur et se
 * reconstitue à chaque session par le rattrapage. Un état dont `expiresAt` est passé ne s'affiche plus, même sans
 * `motion:cleared` : chaque lecture filtre, chaque écriture élague.
 *
 * Module LÉGER (ni décodeur, ni socket) : le geste d'appel le lit pour « peut-être au volant » (ACT-02) sans tirer
 * le reste de la feature.
 */
export const MOTION_STATES_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'motion'] as const;

export type MotionStates = Readonly<Record<string, MotionState>>;

const alive = (state: MotionState, now: number): boolean => Date.parse(state.expiresAt) > now;

const keptOf = (client: QueryClient): MotionStates => client.getQueryData<MotionStates>(MOTION_STATES_QUERY_KEY) ?? {};

const aliveOnly = (states: MotionStates, now: number): MotionStates => Object.fromEntries(Object.entries(states).filter(([, state]) => alive(state, now)));

export function motionStatesOf(client: QueryClient, now: number): MotionStates {
  return aliveOnly(keptOf(client), now);
}

/** Le même filtre, pour un sélecteur de `useQuery`. */
export const servedMotionState = (states: MotionStates | undefined, userId: string | null | undefined, now: number): MotionState | null => {
  const state = userId === undefined || userId === null ? undefined : states?.[userId];
  return state !== undefined && alive(state, now) ? state : null;
};

export function motionStateOf(client: QueryClient, userId: string | null | undefined, now: number): MotionState | null {
  return servedMotionState(keptOf(client), userId, now);
}

const write = (client: QueryClient, next: MotionStates): void => {
  client.setQueryData<MotionStates>(MOTION_STATES_QUERY_KEY, next);
};

export function receiveMotionState(client: QueryClient, state: MotionState, now: number): void {
  const others = Object.fromEntries(Object.entries(aliveOnly(keptOf(client), now)).filter(([id]) => id !== state.userId));
  write(client, alive(state, now) ? { ...others, [state.userId]: state } : others);
}

export function clearMotionState(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileMotionSnapshot(client: QueryClient, items: readonly MotionState[], untouched: (userId: string) => boolean, now: number): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(keptOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearMotionState(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveMotionState(client, item, now));
}
