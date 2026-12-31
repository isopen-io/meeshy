import { uploadAttachments, uploadedByRank, uploadShortfall, type PendingUpload } from '@/lib/api/attachments';
import type { AccountHold } from '@/lib/api/account-hold';
import type { ConversationsDeps } from '@/lib/api/conversations';
import { anySignal } from '@/lib/api/abort';
import type { ApiFailure } from '@/lib/api/http';

import { isMemoryOnly } from './attachments';
import type { SendTransfer } from './perform-send';
import { transferFraction, type PieceProgress } from './send-progress';
import { DIRECT_UPLOAD_LIMITS, uploadBatchesOf, type UploadBatch } from './upload-batches';

export type UploadOutcome =
  | { readonly ok: true; readonly ids: readonly string[] }
  | { readonly ok: false; readonly failure: ApiFailure; };

/** Un lot en échec dit les pièces que la passerelle a quand même gardées (#26656), à leur rang dans le lot. */
type BatchOutcome =
  | Extract<UploadOutcome, { readonly ok: true }>
  | { readonly ok: false; readonly failure: ApiFailure; readonly kept?: readonly (string | undefined)[] };

/** Ce que le téléversement lit de ses dépendances ; sans `progress`, il ne publie rien. */
export type UploadDeps = ConversationsDeps & {
  readonly transfer?: Omit<SendTransfer, 'progress'> & Partial<Pick<SendTransfer, 'progress'>>;
};

type Publish = (index: number, sentBytes: number) => void;

export const UPLOAD_ABORTED: ApiFailure = { ok: false, status: 0, error: 'Téléversement annulé', code: 'ABORTED' };

/**
 * LE TÉLÉVERSEMENT D'UN ENVOI (#16134, #25141) ET D'UN PARTAGE (#12974) — sans
 * `deps.transfer`, UNE requête multipart, comme avant. Avec lui, les lots de
 * `uploadBatchesOf`, l'un après l'autre : un fichier lourd part par la REPRISE et
 * rapporte ses octets tranche par tranche ; un lot direct part par
 * `XMLHttpRequest`, qui mesure l'envoi À L'OCTET, réparti sur ses pièces dans
 * l'ordre où le corps les porte. Chaque pièce publie (octets partis, total) sous
 * son `localId` — la tuile du fil la lit —, et la fraction du message pondère
 * chaque fichier par son poids, sous le `clientMessageId` de CE message.
 *
 * `signal` annule la requête en vol (`send-cancel.ts`). Les pièces que la
 * passerelle a déjà gardées se RETIENNENT (`mounted-pieces.ts`) : le réessai d'un
 * lot interrompu, ou refusé en partie (#26656), ne remonte que le reste.
 */
export async function uploadPending(params: {
  readonly deps: UploadDeps;
  readonly pending: readonly PendingUpload[];
  /** Le message dont la bulle montre la progression, ou le partage dont la feuille la montre. */
  readonly clientMessageId?: string;
  readonly signal?: AbortSignal;
  /** Le compte du geste : il part, le téléversement s'arrête (#8682). */
  readonly owner: AccountHold;
}): Promise<UploadOutcome> {
  const { deps, pending, clientMessageId, owner } = params;
  const signal = params.signal === undefined ? owner.signal : anySignal([params.signal, owner.signal]);
  if (!owner.held() || signal.aborted) return { ok: false, failure: UPLOAD_ABORTED };
  const transfer = deps.transfer;
  if (transfer === undefined) return directBatch({ deps, pending, signal });

  const sizes = pending.map((piece) => piece.file.size);
  const sent = pending.map(() => 0);
  const { progress } = transfer;
  /* Les autres pièces du même envoi, parties avant ou pas encore prêtes : la part affichée est celle du message ENTIER (#26814). */
  const mine = new Set(pending.map((piece) => piece.localId));
  const others = (): readonly PieceProgress[] =>
    Object.entries(progress?.getState().pieces ?? {}).flatMap(([localId, piece]) => (piece.clientMessageId === clientMessageId && !mine.has(localId) ? [piece] : []));
  const publish: Publish | undefined =
    progress === undefined || clientMessageId === undefined
      ? undefined
      : (index, sentBytes) => {
          const size = sizes[index] ?? 0;
          sent[index] = Math.min(size, Math.max(0, sentBytes));
          const localId = pending[index]?.localId;
          if (localId !== undefined) progress.getState().reportPiece(clientMessageId, localId, sent[index]!, size);
          const whole = [...sent.map((bytes, i) => ({ sent: bytes, total: sizes[i] ?? 0 })), ...others()];
          progress.getState().report(clientMessageId, transferFraction(whole.map(({ total }) => total), whole.map((piece) => (piece.total > 0 ? piece.sent / piece.total : 0))));
        };
  const resumable =
    transfer.resumable ??
    (async (piece) => {
      const { uploadMessageAttachment } = await import('@/lib/api/post-media-upload');
      /* Une pièce du Kernel ne laisse rien sur l'appareil : son nom et sa taille seraient dans le point de reprise (#24421). */
      const checkpoints = isMemoryOnly(piece) ? null : transfer.checkpoints;
      return uploadMessageAttachment({ ...transfer.media, ...piece, owner, ...(checkpoints === undefined ? {} : { checkpoints }) });
    });

  const idByIndex: Array<string | undefined> = pending.map((piece) => (piece.localId === undefined ? undefined : transfer.mounted?.recall(piece.localId)));
  idByIndex.forEach((id, index) => {
    if (id !== undefined) publish?.(index, sizes[index] ?? 0);
  });
  const todo = pending.flatMap((_piece, index) => (idByIndex[index] === undefined ? [index] : []));
  const batches = uploadBatchesOf(todo.map((index) => sizes[index]!), transfer.limits ?? DIRECT_UPLOAD_LIMITS).map(
    (batch): UploadBatch => (batch.kind === 'resumable' ? { kind: 'resumable', index: todo[batch.index]! } : { kind: 'direct', indexes: batch.indexes.map((i) => todo[i]!) }),
  );

  for (const batch of batches) {
    if (!owner.held()) return { ok: false, failure: UPLOAD_ABORTED };
    const done = await sendBatch({ deps, pending, batch, resumable, publish, signal });
    const indexes = batch.kind === 'resumable' ? [batch.index] : batch.indexes;
    const landed = done.ok ? done.ids : (done.kept ?? []);
    indexes.forEach((pieceIndex, rank) => {
      const id = landed[rank];
      idByIndex[pieceIndex] = id;
      const localId = pending[pieceIndex]?.localId;
      if (id !== undefined && localId !== undefined) transfer.mounted?.remember(localId, id);
    });
    if (!done.ok) return { ok: false, failure: done.failure };
  }
  const ids = idByIndex.flatMap((id) => (id === undefined ? [] : [id]));
  transfer.mounted?.forget(pending.flatMap((piece) => (piece.localId === undefined ? [] : [piece.localId])));
  return { ok: true, ids };
}

async function directBatch(params: {
  readonly deps: UploadDeps;
  readonly pending: readonly PendingUpload[];
  readonly signal: AbortSignal | undefined;
  readonly onSent?: (loaded: number, total: number) => void;
}): Promise<BatchOutcome> {
  const { deps, pending, signal, onSent } = params;
  const result = await uploadAttachments({
    source: deps.source,
    transport: deps.transport,
    pending,
    ...(signal === undefined ? {} : { signal }),
    ...(onSent === undefined ? {} : { onUploadProgress: onSent }),
  });
  const failure = uploadShortfall(pending.map((piece) => piece.file), result);
  if (!result.ok) return { ok: false, failure: failure ?? result };
  if (failure !== null) {
    const kept = uploadedByRank(pending.length, result.data).map((piece) => piece?.id);
    /* Le nom d'une pièce du Kernel ne s'écrit pas sur l'appareil, et cet échec s'y range (#24421). */
    const isSecret = pending.some((piece, rank) => kept[rank] === undefined && isMemoryOnly(piece));
    const { fileName: _hidden, ...unnamed } = failure;
    return { ok: false, failure: isSecret ? unnamed : failure, kept };
  }
  return { ok: true, ids: result.data.attachments.map((attachment) => attachment.id) };
}

async function sendBatch(params: {
  readonly deps: UploadDeps;
  readonly pending: readonly PendingUpload[];
  readonly batch: UploadBatch;
  readonly resumable: NonNullable<SendTransfer['resumable']>;
  readonly publish: Publish | undefined;
  readonly signal: AbortSignal | undefined;
}): Promise<BatchOutcome> {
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
      ...(publish === undefined ? {} : { onProgress: (fraction: number) => publish(batch.index, fraction * piece.file.size) }),
    });
    if (!sent.ok) return { ok: false, failure: sent };
    publish?.(batch.index, piece.file.size);
    return { ok: true, ids: [sent.data.attachmentId] };
  }
  const slice = batch.indexes.flatMap((index) => (pending[index] === undefined ? [] : [pending[index]!]));
  const sent = await directBatch({
    deps,
    pending: slice,
    signal,
    ...(publish === undefined
      ? {}
      : {
          onSent: (loaded: number) =>
            batch.indexes.reduce((before, index) => {
              const size = pending[index]?.file.size ?? 0;
              publish(index, loaded - before);
              return before + size;
            }, 0),
        }),
  });
  if (sent.ok) batch.indexes.forEach((index) => publish?.(index, pending[index]?.file.size ?? 0));
  return sent;
}
