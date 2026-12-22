/**
 * **LA PLAQUE** (#24219 ; `CallPlaque` et `CallPlaqueQueue` d'iOS, #24192) — ce que l'appel dit ou demande,
 * à UN seul endroit : la barre du bas. Une annonce (« Zoé a coupé votre micro ») part seule au bout de
 * `ANNOUNCEMENT_MS` ; une demande (« Autoriser ? ») attend sa réponse ; une attente (« En attente de l'accord
 * de tous… ») n'offre qu'« Annuler ». L'identifiant dédoublonne : la même plaque reposée remplace ses mots,
 * sans file en plus.
 *
 * Une loi pure, sans horloge ni écran : le magasin (`call-plaque-store.ts`) la tient, la rangée
 * (`call-plaque-row.tsx`) la dessine. `urgent` est le seul ajout du web : un échec de MON geste s'annonce en
 * alerte, ce que les autres ont fait se dit en statut (`noticeRole`, #8438).
 */

export const ANNOUNCEMENT_MS = 4_000;

export type CallPlaqueKind =
  | { readonly kind: 'announcement' }
  | { readonly kind: 'request'; readonly accept: string; readonly decline: string }
  | { readonly kind: 'waiting'; readonly cancel: string };

export type CallPlaque = {
  readonly id: string;
  readonly text: string;
  readonly symbol?: string | null;
  readonly what: CallPlaqueKind;
  readonly urgent?: boolean;
};

export type CallPlaqueQueue = readonly CallPlaque[];

export const EMPTY_PLAQUE_QUEUE: CallPlaqueQueue = [];

/** Une demande ou une attente : elle reste tant qu'on n'y a pas répondu. */
export const isPlaqueRequest = (plaque: CallPlaque): boolean => plaque.what.kind !== 'announcement';

/** Une annonce part seule ; une demande ou une attente jamais. */
export const plaqueAutoDismissMs = (plaque: CallPlaque): number | null => (isPlaqueRequest(plaque) ? null : ANNOUNCEMENT_MS);

/** La plaque montrée : la première de la file. */
export const currentPlaque = (queue: CallPlaqueQueue): CallPlaque | null => queue[0] ?? null;

/**
 * Une plaque à la fois. Une demande passe devant les annonces qui attendent, jamais devant la plaque déjà
 * montrée ; une plaque de même identifiant remplace la précédente à sa place.
 */
export function enqueuePlaque(queue: CallPlaqueQueue, plaque: CallPlaque): CallPlaqueQueue {
  const known = queue.findIndex((item) => item.id === plaque.id);
  if (known >= 0) return queue.map((item, index) => (index === known ? plaque : item));
  if (!isPlaqueRequest(plaque) || queue.length === 0) return [...queue, plaque];
  const firstWaiting = queue.findIndex((item, index) => index > 0 && !isPlaqueRequest(item));
  const at = firstWaiting < 0 ? queue.length : firstWaiting;
  return [...queue.slice(0, at), plaque, ...queue.slice(at)];
}

export const dismissPlaqueFrom = (queue: CallPlaqueQueue, id: string): CallPlaqueQueue => (queue.some((item) => item.id === id) ? queue.filter((item) => item.id !== id) : queue);
