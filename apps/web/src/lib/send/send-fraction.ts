import type { SendProgressState } from './send-progress';
import { uploadKeyOf } from './send-run-files';
import type { SendPayload, SendPlanEntry } from './send-sheet-plan';
import type { SendRunSnapshot } from './send-sheet-run';
import { sharedPieceId } from './shared-piece-id';

type Trip = { readonly rank: number; readonly isDone: boolean };

type Sending = Pick<SendRunSnapshot, 'uploads' | 'media' | 'withdrawn'> & { readonly entries: readonly SendPlanEntry[]; readonly payload: SendPayload };

/** Chaque voyage d'un fichier vers le serveur : un par message, partagé entre destinations, et un par publication. */
function tripsOf({ entries, uploads, media, withdrawn = [] }: Sending): readonly Trip[] {
  const steps = entries.flatMap((entry) => entry.steps);
  const messages = new Map(steps.flatMap((step) => (step.kind === 'send-files' ? [[uploadKeyOf(step.indexes), step.indexes] as const] : [])));
  const published = new Set(steps.flatMap((step) => (step.kind === 'publish-file' ? [step.fileIndex] : [])));
  return [
    ...[...messages].flatMap(([key, ranks]) => ranks.map((rank) => ({ rank, isDone: (uploads[key]?.attachmentIds ?? null) !== null }))),
    ...[...published].map((rank) => ({ rank, isDone: media[String(rank)] !== undefined })),
  ].filter(({ rank }) => !withdrawn.includes(rank));
}

/**
 * LA PART ENVOYÉE D'UN ENVOI ENTIER (#26814) — chaque fichier pèse ses octets,
 * une fois par voyage ; un fichier annulé ne compte plus. `null` quand rien ne se
 * mesure (un texte, un transfert) : l'anneau tourne sans inventer de chiffre.
 */
export function sendFractionOf(sending: Sending, pieces: SendProgressState['pieces']): number | null {
  if (sending.payload.kind !== 'files') return null;
  const { files } = sending.payload;
  const trips = tripsOf(sending);
  const sizeOf = (rank: number): number => files[rank]?.size ?? 0;
  const total = trips.reduce((sum, { rank }) => sum + sizeOf(rank), 0);
  if (total === 0) return null;
  const isUnderway = ({ rank, isDone }: Trip, at: number): boolean => !isDone && trips.findIndex((trip) => trip.rank === rank && !trip.isDone) === at;
  const sent = trips.reduce((sum, trip, at) => {
    const file = files[trip.rank];
    const piece = file === undefined || !isUnderway(trip, at) ? undefined : pieces[sharedPieceId(file)];
    return sum + sizeOf(trip.rank) * (trip.isDone ? 1 : piece === undefined ? 0 : piece.sent / piece.total);
  }, 0);
  return sent / total;
}
