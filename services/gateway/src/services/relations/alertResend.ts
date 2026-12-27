/**
 * LE RENVOI D'UNE ALERTE DE DÉTRESSE NON REÇUE (#26472) — les règles pures, communes au SOS, à la chute et à « je ne me
 * sens pas bien ». Une alerte est DUE à un lecteur tant qu'aucun de ses appareils ne l'a reçue. L'état dû est rangé avec
 * l'épisode : une passerelle qui s'arrête pendant l'envoi ne la perd pas.
 *
 * - Chaque attente est au moins aussi longue que tout le temps déjà écoulé (20 s, 40 s, 80 s…) : les renvois
 *   s'espacent, et ne sonnent jamais en boucle.
 * - Un renvoi se RÉSERVE sous le verrou de l'épisode avant de partir ({@link claimed}) : deux passerelles, ou un
 *   appui et un balayage, n'envoient pas deux fois.
 */
export type OwedAlert = {
  readonly userId: string;
  readonly firstAt: string;
  readonly lastAt: string;
  /** Un envoi est parti et n'a pas encore rendu sa réponse. */
  readonly inFlight: boolean;
};

const MIN_WAIT_MS = 20_000;
/** Au-delà, l'envoi n'a plus de réponse à rendre : trois essais de dix secondes, plus leurs attentes (`PushNotificationService`). */
const IN_FLIGHT_MAX_MS = 40_000;

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const isTime = (value: unknown): value is string => typeof value === 'string' && Number.isFinite(Date.parse(value));

export const owedTo = (userIds: readonly string[], at: string): readonly OwedAlert[] => userIds.map((userId) => ({ userId, firstAt: at, lastAt: at, inFlight: true }));

export function parseOwed(value: unknown): OwedAlert | null {
  if (!isRecord(value) || typeof value.userId !== 'string' || !isTime(value.firstAt) || !isTime(value.lastAt)) return null;
  return { userId: value.userId, firstAt: value.firstAt, lastAt: value.lastAt, inFlight: value.inFlight === true };
}

const answered = (owed: OwedAlert, now: number): boolean => !owed.inFlight || now - Date.parse(owed.lastAt) >= IN_FLIGHT_MAX_MS;

/** Un appui de la personne relance tout de suite, sauf l'envoi encore en vol. */
export const dueOnRequest = (owed: readonly OwedAlert[], now: number): readonly OwedAlert[] => owed.filter((entry) => answered(entry, now));

/** Le balayage relance en espaçant. */
export const dueOnSweep = (owed: readonly OwedAlert[], now: number): readonly OwedAlert[] =>
  owed.filter((entry) => answered(entry, now) && now - Date.parse(entry.lastAt) >= Math.max(MIN_WAIT_MS, Date.parse(entry.lastAt) - Date.parse(entry.firstAt)));

/** Les alertes que l'appelant va envoyer maintenant, réservées. */
export const claimed = (owed: readonly OwedAlert[], due: readonly OwedAlert[], at: string): readonly OwedAlert[] =>
  owed.map((entry) => (due.some((one) => one.userId === entry.userId) ? { ...entry, lastAt: at, inFlight: true } : entry));

/** La réponse d'un envoi : reçue, l'alerte n'est plus due ; sinon elle le reste. */
export const answeredBy = (owed: readonly OwedAlert[], userId: string, delivered: boolean): readonly OwedAlert[] =>
  delivered ? withoutOwed(owed, [userId]) : owed.map((entry) => (entry.userId === userId ? { ...entry, inFlight: false } : entry));

export const withoutOwed = (owed: readonly OwedAlert[], userIds: readonly string[]): readonly OwedAlert[] => owed.filter((entry) => !userIds.includes(entry.userId));

/** L'alerte est-elle encore à l'envoi qui l'a réservée ? Faux dès qu'un renvoi l'a reprise, ou qu'elle est arrivée. */
export const stillClaimed = (now: readonly OwedAlert[], then: readonly OwedAlert[], userId: string): boolean => {
  const claimOf = (owed: readonly OwedAlert[]): string | undefined => owed.find((entry) => entry.userId === userId)?.lastAt;
  return claimOf(now) === claimOf(then);
};
