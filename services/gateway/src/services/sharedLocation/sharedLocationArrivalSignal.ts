/**
 * L'ARRIVÉE QUI VIENT DE PARTIR VERS UN LECTEUR (#24881).
 *
 * Après chaque envoi de l'éventail, le relais dit au porteur hors de l'app (l'Activité en direct
 * iOS) l'arrivée que le lecteur vient de recevoir et celle d'avant. La projection n'en donne qu'au
 * lecteur EXACT : un lecteur flouté ne fait partir qu'un signal sans arrivée, et seulement quand la
 * précédente est inconnue (premier point, liste remplacée) — pour clore une Activité qu'il aurait
 * ouverte quand il était encore exact. Sans arrivée ni avant ni maintenant, rien ne part.
 */
import type { SharedLocationChangedEventData, SharedLocationServedArrival } from '@meeshy/shared/types/shared-location';

/** `arrival` celle qu'il vient de recevoir, `previous` la précédente (`undefined` : inconnue). */
export type SharedLocationArrivalSignal = {
  readonly readerId: string;
  readonly emitterId: string;
  readonly arrival: SharedLocationServedArrival | null;
  readonly previous: SharedLocationServedArrival | null | undefined;
  readonly expiresAt: string;
  /** L'heure du relevé servi à ce lecteur exact (`updatedAt` de la projection). */
  readonly updatedAt: string;
};

export type SharedLocationDeparted = {
  readonly readerId: string;
  readonly projection: SharedLocationChangedEventData;
  readonly before: SharedLocationChangedEventData | null;
};

export function signalSharedLocationArrival(
  arrivalServed: ((signal: SharedLocationArrivalSignal) => void) | undefined,
  emitterId: string,
  delivery: SharedLocationDeparted,
): void {
  if (arrivalServed === undefined) return;
  const previous = delivery.before === null ? undefined : (delivery.before.arrival ?? null);
  const arrival = delivery.projection.arrival ?? null;
  if (arrival === null && previous === null) return;
  arrivalServed({ readerId: delivery.readerId, emitterId, arrival, previous, expiresAt: delivery.projection.expiresAt, updatedAt: delivery.projection.updatedAt });
}
