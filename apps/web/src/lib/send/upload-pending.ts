import { partialUploadOf, uploadAttachments, uploadShortfall, type PendingUpload } from '@/lib/api/attachments';
import type { ApiFailure } from '@/lib/api/http';

import { isMemoryOnly } from './attachments';
import type { SendDeps } from './perform-send';
import { transferFraction } from './send-progress';
import { DIRECT_UPLOAD_LIMITS, uploadBatchesOf, type UploadBatch } from './upload-batches';

export type UploadOutcome =
  | { readonly ok: true; readonly ids: readonly string[] }
  | { readonly ok: false; readonly failure: ApiFailure; readonly kept?: Kept };

/** Les pièces d'un lot refusé que la passerelle a tout de même gardées, par leur rang dans ce lot. */
type Kept = NonNullable<ReturnType<typeof partialUploadOf>>['kept'];

type Publish = (index: number, sentBytes: number) => void;

const aborted: ApiFailure = { ok: false, status: 0, error: 'Téléversement annulé', code: 'ABORTED' };

/**
 * LE TÉLÉVERSEMENT D'UN ENVOI (#16134, #25141) — sans `deps.transfer`, UNE
 * requête multipart, comme avant. Avec lui, les lots de `uploadBatchesOf` (la
 * même règle que le partage, #12974) : un fichier lourd part par la REPRISE et
 * rapporte ses octets tranche par tranche ; un lot direct part par
 * `XMLHttpRequest`, qui mesure l'envoi À L'OCTET, réparti sur ses pièces dans
 * l'ordre où le corps les porte. Chaque pièce publie (octets partis, total) sous
 * son `localId` — la tuile du fil la lit —, et la fraction du message pondère
 * chaque fichier par son poids, sous le `clientMessageId` de CE message.
 *
 * `signal` annule la requête en vol (`send-cancel.ts`). Les pièces que la
 * passerelle a déjà reçues se RETIENNENT (`mounted-pieces.ts`) : le réessai d'un
 * lot interrompu, ou traité en partie seulement (#26656), ne remonte que le reste.
 */
export async function uploadPending(params: {
  readonly deps: SendDeps;
  readonly pending: readonly PendingUpload[];
  readonly clientMessageId: string;
  readonly signal?: AbortSignal;
}): Promise<UploadOutcome> {
  const { deps, pending, clientMessageId, signal } = params;
  if (signal?.aborted === true) return { ok: false, failure: aborted };
  const transfer = deps.transfer;
  if (transfer === undefined) return directBatch({ deps, pending, signal });

  const sizes = pending.map((piece) => piece.file.size);
  const sent = pending.map(() => 0);
  const publish: Publish = (index, sentBytes) => {
    const size = sizes[index] ?? 0;
    sent[index] = Math.min(size, Math.max(0, sentBytes));
    const localId = pending[index]?.localId;
    if (localId !== undefined) transfer.progress.getState().reportPiece(clientMessageId, localId, sent[index]!, size);
    transfer.progress.getState().report(clientMessageId, transferFraction(sizes, sent.map((bytes, i) => (sizes[i]! > 0 ? bytes / sizes[i]! : 0))));
  };
  const resumable =
    transfer.resumable ??
    (async (piece) => {
      const { uploadMessageAttachment } = await import('@/lib/api/post-media-upload');
      /* Une pièce du Kernel ne laisse rien sur l'appareil : son nom et sa taille seraient dans le point de reprise (#24421). */
      const checkpoints = isMemoryOnly(piece) ? null : transfer.checkpoints;
      return uploadMessageAttachment({ ...transfer.media, ...piece, ...(checkpoints === undefined ? {} : { checkpoints }) });
    });

  const idByIndex: Array<string | undefined> = pending.map((piece) => (piece.localId === undefined ? undefined : transfer.mounted?.recall(piece.localId)));
  idByIndex.forEach((id, index) => {
    if (id !== undefined) publish(index, sizes[index] ?? 0);
  });
  const todo = pending.flatMap((_piece, index) => (idByIndex[index] === undefined ? [index] : []));
  const batches = uploadBatchesOf(todo.map((index) => sizes[index]!), transfer.limits ?? DIRECT_UPLOAD_LIMITS).map(
    (batch): UploadBatch => (batch.kind === 'resumable' ? { kind: 'resumable', index: todo[batch.index]! } : { kind: 'direct', indexes: batch.indexes.map((i) => todo[i]!) }),
  );

  for (const batch of batches) {
    const done = await sendBatch({ deps, pending, batch, resumable, publish, signal });
    const indexes = batch.kind === 'resumable' ? [batch.index] : batch.indexes;
    if (!done.ok) {
      done.kept?.forEach(({ rank, attachmentId }) => {
        const localId = pending[indexes[rank] ?? -1]?.localId;
        if (localId !== undefined) transfer.mounted?.remember(localId, attachmentId);
      });
      return { ok: false, failure: done.failure };
    }
    indexes.forEach((pieceIndex, rank) => {
      const id = done.ids[rank];
      idByIndex[pieceIndex] = id;
      const localId = pending[pieceIndex]?.localId;
      if (id !== undefined && localId !== undefined) transfer.mounted?.remember(localId, id);
    });
  }
  const ids = idByIndex.flatMap((id) => (id === undefined ? [] : [id]));
  transfer.mounted?.forget(pending.flatMap((piece) => (piece.localId === undefined ? [] : [piece.localId])));
  return { ok: true, ids };
}

async function directBatch(params: {
  readonly deps: SendDeps;
  readonly pending: readonly PendingUpload[];
  readonly signal: AbortSignal | undefined;
  readonly onSent?: (loaded: number, total: number) => void;
}): Promise<UploadOutcome> {
  const { deps, pending, signal, onSent } = params;
  const result = await uploadAttachments({
    source: deps.source,
    transport: deps.transport,
    pending,
    ...(signal === undefined ? {} : { signal }),
    ...(onSent === undefined ? {} : { onUploadProgress: onSent }),
  });
  const failure = uploadShortfall(pending.map((piece) => piece.file), result);
  if (failure !== null) {
    const partial = result.ok ? partialUploadOf(pending.length, result.data) : null;
    if (partial === null) return { ok: false, failure };
    /* Le nom d'une pièce du Kernel ne s'écrit pas sur l'appareil, et cet échec s'y range (#24421). */
    const secret = partial.failed.some(({ index }) => pending[index] !== undefined && isMemoryOnly(pending[index]));
    const { fileName: _hidden, ...unnamed } = failure;
    return { ok: false, failure: secret ? unnamed : failure, kept: partial.kept };
  }
  if (!result.ok) return { ok: false, failure: result };
  return { ok: true, ids: result.data.attachments.map((attachment) => attachment.id) };
}

async function sendBatch(params: {
  readonly deps: SendDeps;
  readonly pending: readonly PendingUpload[];
  readonly batch: UploadBatch;
  readonly resumable: NonNullable<NonNullable<SendDeps['transfer']>['resumable']>;
  readonly publish: Publish;
  readonly signal: AbortSignal | undefined;
}): Promise<UploadOutcome> {
  const { deps, pending, batch, resumable, publish, signal } = params;
  if (batch.kind === 'resumable') {
    const piece = pending[batch.index];
    if (piece === undefined) return { ok: false, failure: { ok: false, status: 0, error: 'Fichier introuvable' } };
    const sent = await resumable({
      file: piece.file,
      ...(piece.origin === undefined ? {} : { origin: piece.origin }),
      ...(piece.audioKind === undefined ? {} : { audioKind: piece.audioKind }),
      ...(piece.voicemailCallId === undefined ? {} : { voicemailCallId: piece.voicemailCallId }),
      ...(piece.memoryOnly === undefined ? {} : { memoryOnly: piece.memoryOnly }),
      ...(signal === undefined ? {} : { signal }),
      onProgress: (fraction) => publish(batch.index, fraction * piece.file.size),
    });
    if (!sent.ok) return { ok: false, failure: sent };
    publish(batch.index, piece.file.size);
    return { ok: true, ids: [sent.data.attachmentId] };
  }
  const slice = batch.indexes.flatMap((index) => (pending[index] === undefined ? [] : [pending[index]!]));
  const sent = await directBatch({
    deps,
    pending: slice,
    signal,
    onSent: (loaded) =>
      batch.indexes.reduce((before, index) => {
        const size = pending[index]?.file.size ?? 0;
        publish(index, loaded - before);
        return before + size;
      }, 0),
  });
  if (sent.ok) batch.indexes.forEach((index) => publish(index, pending[index]?.file.size ?? 0));
  return sent;
}
