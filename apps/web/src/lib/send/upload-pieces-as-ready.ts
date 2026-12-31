import { anySignal } from '@/lib/api/abort';
import type { AccountHold } from '@/lib/api/account-hold';
import type { PendingUpload } from '@/lib/api/attachments';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiFailure } from '@/lib/api/http';

import type { SendTransfer } from './perform-send';
import { unlessAborted } from './send-cancel';
import { trackPreparation } from './send-progress';
import { DIRECT_UPLOAD_LIMITS, uploadBatchesOf, type UploadBatchLimits } from './upload-batches';
import { UPLOAD_ABORTED, uploadPending } from './upload-pending';

/** L'identifiant serveur au rang de chaque pièce ; une pièce annulée n'en a pas. */
export type RankedUpload = { readonly ok: true; readonly ids: readonly (string | undefined)[] } | { readonly ok: false; readonly failure: ApiFailure };

/** Laisse finir ensemble les pièces qui n'ont rien à compresser : elles partent dans la même requête. */
const nextTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const NEVER = new AbortController().signal;

type ReadyPiece = { readonly index: number; readonly piece: PendingUpload };

/** Les pièces prêtes d'affilée à partir de `from` que la passerelle accepte en un lot, celles qu'on a annulées en moins. */
function readyBatch(params: {
  readonly ready: readonly (PendingUpload | undefined)[];
  readonly from: number;
  readonly isGone: (index: number) => boolean;
  readonly limits: UploadBatchLimits;
}): readonly ReadyPiece[] {
  const { ready, from, isGone, limits } = params;
  const end = ready.findIndex((piece, index) => index >= from && piece === undefined && !isGone(index));
  const pieces = ready
    .slice(0, end === -1 ? undefined : end)
    .flatMap((piece, index): readonly ReadyPiece[] => (index < from || piece === undefined || isGone(index) ? [] : [{ index, piece }]));
  const [batch] = uploadBatchesOf(pieces.map(({ piece }) => piece.file.size), limits);
  if (batch === undefined) return [];
  return pieces.slice(0, batch.kind === 'resumable' ? 1 : batch.indexes.length);
}

/**
 * UN ENVOI PART PIÈCE PRÊTE APRÈS PIÈCE PRÊTE (#26814) — toutes se préparent,
 * mais l'envoi n'attend que la SUIVANTE : le premier octet part pendant que les
 * autres photos se compressent, et chaque lot emporte tout ce qui est prêt à son
 * départ. L'ordre des pièces, les plafonds d'un lot (#12974) et ce que reçoit la
 * passerelle ne changent pas. Le message du fil et la feuille de partage partent
 * tous deux par ici.
 *
 * **Une pièce s'annule seule** : son signal coupe le lot qui la porte, et ce lot
 * repart sans elle. Un fichier lourd voyage seul, donc rien d'autre ne se refait.
 *
 * Le premier refus arrête tout : un message ne part jamais amputé. Les fichiers
 * déjà gardés se retiennent (`mounted-pieces.ts`) : c'est à l'appelant de les
 * oublier, l'envoi ENTIER fini, pour que le réessai ne remonte que le reste (#26656).
 */
export async function uploadPiecesAsReady(params: {
  readonly deps: ConversationsDeps;
  readonly transfer: SendTransfer;
  /** Le message ou le partage dont la progression se montre. */
  readonly groupId: string;
  readonly pieces: readonly PendingUpload[];
  /** Au rang de chaque pièce, la même une fois préparée. */
  readonly prepared: readonly Promise<PendingUpload>[];
  /** Au rang de chaque pièce : celui qui tombe retire la sienne. */
  readonly signals?: readonly AbortSignal[];
  /** Le compte du geste : il part, plus aucune pièce ne monte (#8682). */
  readonly owner: AccountHold;
}): Promise<RankedUpload> {
  const { deps, transfer, groupId, pieces, prepared, signals = [], owner } = params;
  const limits = transfer.limits ?? DIRECT_UPLOAD_LIMITS;
  const signalOf = (index: number): AbortSignal => signals[index] ?? NEVER;
  const isGone = (index: number): boolean => signalOf(index).aborted;
  const onPrepared = trackPreparation(transfer.progress, groupId, pieces);
  const ready: (PendingUpload | undefined)[] = pieces.map(() => undefined);
  const arrivals = prepared.map(async (arrival, index) => {
    const piece = await arrival;
    ready[index] = piece;
    onPrepared(piece);
  });
  /* Une préparation qui tombe se dit à son tour : attendue plus bas, jamais laissée sans écoute. */
  arrivals.forEach((arrival) => void arrival.catch(() => undefined));
  const { mounted } = transfer;
  const kept = { ...transfer, ...(mounted === undefined ? {} : { mounted: { ...mounted, forget: () => undefined } }) };

  const ids: (string | undefined)[] = pieces.map(() => undefined);
  for (let next = 0; next < pieces.length; ) {
    if (!isGone(next)) {
      await unlessAborted(arrivals[next] ?? Promise.resolve(), anySignal([signalOf(next), owner.signal]));
      await nextTurn();
    }
    if (!owner.held()) return { ok: false, failure: UPLOAD_ABORTED };
    const batch = readyBatch({ ready, from: next, isGone, limits });
    if (batch.length === 0) {
      next += 1;
      continue;
    }
    const uploaded = await uploadPending({
      deps: { ...deps, transfer: kept },
      pending: batch.map(({ piece }) => piece),
      clientMessageId: groupId,
      signal: anySignal(batch.map(({ index }) => signalOf(index))),
      owner,
    });
    if (uploaded.ok) {
      batch.forEach(({ index }, rank) => (ids[index] = uploaded.ids[rank]));
      next = (batch.at(-1)?.index ?? next) + 1;
    } else if (!batch.some(({ index }) => isGone(index))) return uploaded;
  }
  return { ok: true, ids };
}
