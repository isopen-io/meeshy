/**
 * **LE LOT COMMUN** (#26654) — le comptage (`social-events.ts`), ses `open` et le catalogue v2 (`social-events-v2.ts`)
 * partaient dans trois requêtes, parce qu'un serveur ancien refuse en 400 un lot qui porte un type inconnu. Dès qu'une
 * réponse a porté `data.accepts`, la passerelle lit événement par événement : le comptage emporte alors le catalogue v2
 * de la même identité. Sans cette annonce, le découpage d'avant reste.
 *
 * Un lot part en `keepalive`, et un navigateur n'accorde que 64 Kio à l'ensemble des envois `keepalive` d'une page : il
 * se borne donc en OCTETS autant qu'en nombre.
 */

export type LotRoom = { readonly events: number; readonly bytes: number };

export type LotOutcome = 'sent' | 'retry' | 'drop';

/** Ce que le catalogue v2 confie à un lot ; `settle` lui rend le sort de l'envoi. */
export type Cargo = { readonly events: readonly unknown[]; readonly settle: (outcome: LotOutcome) => void };

/** Le catalogue v2, vu par le comptage. */
export type LotCompanion = {
  /** La passerelle a-t-elle annoncé qu'elle lit événement par événement, sans se dédire depuis ? */
  readonly together: () => boolean;
  /** Ce qu'une réponse annonce (types acceptés, échantillonnage), quelle que soit la file qui l'a reçue. */
  readonly answered: (data: unknown) => void;
  /** Un lot commun refusé en bloc : on ne mélange plus. */
  readonly refused: () => void;
  readonly take: (lane: string, room: LotRoom) => Cargo;
};

/** Sous les 64 Kio du navigateur, le contexte du lot et une autre requête courte compris. */
export const LOT_BYTES = 56 * 1024;

const encoder = new TextEncoder();

export const bytesOf = (value: unknown): number => encoder.encode(JSON.stringify(value)).length;

/** Les premiers événements qui tiennent. Un événement plus gros que la place part seul : il ne bloque jamais sa file. */
export function cutLot<E>(events: readonly E[], room: LotRoom): readonly E[] {
  let bytes = 0;
  const end = events.findIndex((event, index) => {
    bytes += bytesOf(event) + 1;
    return index >= room.events || (index > 0 && bytes > room.bytes);
  });
  return end === -1 ? events : events.slice(0, end);
}

/** La place qui reste derrière des événements déjà pris. */
export const roomAfter = (events: readonly unknown[], room: LotRoom): LotRoom => ({
  events: room.events - events.length,
  bytes: room.bytes - events.reduce<number>((total, event) => total + bytesOf(event) + 1, 0),
});
