import type { ApiFailure } from '@/lib/api/http';

/** Pourquoi une étape d'un envoi n'a pas abouti, et si la rejouer a un sens. */
export type SendFailure =
  | { readonly kind: 'network' }
  | { readonly kind: 'download' }
  /** Passagère (session à rafraîchir, délai, limite, panne serveur) : rejouable, jamais effacée. */
  | { readonly kind: 'unavailable'; readonly status: number }
  | { readonly kind: 'refused'; readonly status: number; readonly message: string; readonly code?: string };

export class StepFailed extends Error {
  constructor(readonly failure: SendFailure) {
    super(failure.kind);
  }
}

/** Le réseau est tombé pendant l'étape : la cible retourne en file, sans motif. */
export class WentOffline extends Error {}

/** L'onglet s'est figé plus longtemps que son bail : un autre a repris l'envoi (#8682). */
export class TakenOver extends Error {}

/** Une requête jumelle, à la même clé, publie en ce moment : elle finira, on redemandera. */
const MUTATION_IN_FLIGHT = 'MUTATION_IN_FLIGHT';
/** Déjà publiée sous cette clé, puis supprimée : il n'y a rien à refaire. */
export const MUTATION_RESULT_GONE = 'MUTATION_RESULT_GONE';

const isTransportFailure = (failure: ApiFailure): boolean => failure.status === 0 || failure.code === 'TIMEOUT' || failure.code === 'ABORTED';

/** 401 : le jeton se rafraîchit ou la session revient ; 408, 429, 5xx : le serveur dira oui plus tard. */
const isPassing = (status: number): boolean => status === 401 || status === 408 || status === 429 || status >= 500;

export function refusalOf(status: number, message: string, code: string | undefined): SendFailure {
  if (isPassing(status) || code === MUTATION_IN_FLIGHT) return { kind: 'unavailable', status };
  return { kind: 'refused', status, message, ...(code === undefined ? {} : { code }) };
}

export function failureOf(failure: ApiFailure): SendFailure {
  if (isTransportFailure(failure)) return { kind: 'network' };
  return refusalOf(failure.status, failure.error, failure.code);
}
