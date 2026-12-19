import type { QueryClient } from '@tanstack/react-query';

import type { BloodDistanceState } from '@meeshy/shared/types/blood-distance';

import { HORS_DISQUE_PREFIXE } from '@/lib/api/souverain';

/**
 * **LA DISTANCE DE MES SANGS, TENUE SUR CET ONGLET** (#18752, PRX-01) — UNE source : le cache de requêtes, sous une clé
 * HORS DISQUE (#16984), comme le mode de déplacement (`motion-states.ts`). La distance dérive de deux positions : c'est
 * une donnée de localisation, elle ne se range donc jamais sur le disque du navigateur et se reconstitue à chaque
 * session par le rattrapage. Un état dont `expiresAt` est passé ne s'affiche plus, même sans `blood-distance:cleared` :
 * chaque lecture filtre, chaque écriture élague.
 */
export const BLOOD_DISTANCE_QUERY_KEY = [HORS_DISQUE_PREFIXE, 'relations', 'distances'] as const;

export type BloodDistances = Readonly<Record<string, BloodDistanceState>>;

const alive = (state: BloodDistanceState, now: number): boolean => Date.parse(state.expiresAt) > now;

const keptOf = (client: QueryClient): BloodDistances => client.getQueryData<BloodDistances>(BLOOD_DISTANCE_QUERY_KEY) ?? {};

const aliveOnly = (states: BloodDistances, now: number): BloodDistances => Object.fromEntries(Object.entries(states).filter(([, state]) => alive(state, now)));

export function bloodDistancesOf(client: QueryClient, now: number): BloodDistances {
  return aliveOnly(keptOf(client), now);
}

/** Le même filtre, pour un sélecteur de `useQuery`. */
export const servedBloodDistance = (states: BloodDistances | undefined, userId: string | null | undefined, now: number): BloodDistanceState | null => {
  const state = userId === undefined || userId === null ? undefined : states?.[userId];
  return state !== undefined && alive(state, now) ? state : null;
};

export function bloodDistanceOf(client: QueryClient, userId: string | null | undefined, now: number): BloodDistanceState | null {
  return servedBloodDistance(keptOf(client), userId, now);
}

const write = (client: QueryClient, next: BloodDistances): void => {
  client.setQueryData<BloodDistances>(BLOOD_DISTANCE_QUERY_KEY, next);
};

export function receiveBloodDistance(client: QueryClient, state: BloodDistanceState, now: number): void {
  const others = Object.fromEntries(Object.entries(aliveOnly(keptOf(client), now)).filter(([id]) => id !== state.userId));
  write(client, alive(state, now) ? { ...others, [state.userId]: state } : others);
}

export function clearBloodDistance(client: QueryClient, userId: string): void {
  const kept = keptOf(client);
  if (!(userId in kept)) return;
  write(client, Object.fromEntries(Object.entries(kept).filter(([id]) => id !== userId)));
}

/** Le rattrapage : `untouched` dit qui n'a reçu aucun événement depuis le départ de la demande. */
export function reconcileBloodDistanceSnapshot(client: QueryClient, items: readonly BloodDistanceState[], untouched: (userId: string) => boolean, now: number): void {
  const served = new Set(items.map((item) => item.userId));
  Object.keys(keptOf(client))
    .filter((userId) => !served.has(userId) && untouched(userId))
    .forEach((userId) => clearBloodDistance(client, userId));
  items.filter((item) => untouched(item.userId)).forEach((item) => receiveBloodDistance(client, item, now));
}
