import type { StoreApi } from 'zustand/vanilla';

import type { PendingUpload } from '@/lib/api/attachments';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult } from '@/lib/api/http';
import type { PostMediaUploadDeps } from '@/lib/api/post-media-upload';
import type { TusCheckpointStore } from '@/lib/api/tus-checkpoint';
import type { ImagePreparer } from '@/lib/media/prepare-image-upload';

import type { MountedPieces } from './mounted-pieces';
import { trackPreparation, type SendProgressState } from './send-progress';
import { sharedPieceId } from './shared-piece-id';
import { uploadBatchesOf, type UploadBatchLimits } from './upload-batches';
import { uploadPending } from './upload-pending';

export type UploadRoutes = {
  readonly deps: ConversationsDeps;
  readonly media: PostMediaUploadDeps;
  readonly prepare: ImagePreparer;
  readonly limits: UploadBatchLimits;
  readonly checkpoints?: TusCheckpointStore | null;
  /** Les fichiers que la passerelle a déjà gardés, d'un essai à l'autre. */
  readonly mounted: MountedPieces;
  readonly progress: StoreApi<SendProgressState>;
};

export type UploadedFiles = ApiResult<{ readonly attachmentIds: readonly string[] }>;

/** Laisse finir ensemble les pièces qui n'ont rien à compresser : elles partent dans la même requête. */
const nextTurn = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Les pièces prêtes d'affilée à partir de `from` que la passerelle accepte en un lot. */
function readyBatch(ready: readonly (PendingUpload | undefined)[], from: number, limits: UploadBatchLimits): readonly PendingUpload[] {
  const end = ready.findIndex((piece, index) => index >= from && piece === undefined);
  const pieces = ready.slice(from, end === -1 ? undefined : end).flatMap((piece) => (piece === undefined ? [] : [piece]));
  const [batch] = uploadBatchesOf(pieces.map((piece) => piece.file.size), limits);
  if (batch === undefined) return [];
  return pieces.slice(0, batch.kind === 'resumable' ? 1 : batch.indexes.length);
}

/**
 * UN PARTAGE PART PIÈCE PRÊTE APRÈS PIÈCE PRÊTE (#26814) — toutes se préparent,
 * mais l'envoi n'attend que la SUIVANTE : le premier octet part pendant que les
 * autres photos se compressent, et chaque lot emporte tout ce qui est prêt à son
 * départ. L'ordre des pièces, les plafonds d'un lot (#12974) et ce que reçoit la
 * passerelle ne changent pas.
 *
 * Le premier refus arrête tout : un message ne part jamais amputé. Les fichiers
 * déjà gardés ne s'oublient qu'à la fin du partage ENTIER, pour que « Réessayer »
 * comme la destination suivante ne remontent que le reste (#26656).
 */
export async function uploadAsReady(params: { readonly routes: UploadRoutes; readonly files: readonly File[]; readonly shareId: string }): Promise<UploadedFiles> {
  const { routes, files, shareId } = params;
  const pieces = files.map((file) => ({ file, localId: sharedPieceId(file) }));
  const onPrepared = trackPreparation(routes.progress, shareId, pieces);
  const ready: (PendingUpload | undefined)[] = pieces.map(() => undefined);
  const preparations = pieces.map(async (piece, index) => {
    const prepared = { ...piece, file: await routes.prepare.prepare(piece.file) };
    ready[index] = prepared;
    onPrepared(prepared);
  });
  const transfer = {
    media: routes.media,
    limits: routes.limits,
    mounted: { ...routes.mounted, forget: () => undefined },
    progress: routes.progress,
    ...(routes.checkpoints === undefined ? {} : { checkpoints: routes.checkpoints }),
  };

  const ids: string[] = [];
  while (ids.length < pieces.length) {
    await preparations[ids.length];
    await nextTurn();
    const pending = readyBatch(ready, ids.length, routes.limits);
    const uploaded = await uploadPending({ deps: { ...routes.deps, transfer }, pending, clientMessageId: shareId });
    if (!uploaded.ok) return uploaded.failure;
    ids.push(...uploaded.ids);
  }
  routes.mounted.forget(pieces.map((piece) => piece.localId));
  return { ok: true, data: { attachmentIds: ids } };
}
