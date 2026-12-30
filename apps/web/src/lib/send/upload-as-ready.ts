import type { StoreApi } from 'zustand/vanilla';

import type { AccountHold } from '@/lib/api/account-hold';
import type { ConversationsDeps } from '@/lib/api/conversations';
import type { ApiResult } from '@/lib/api/http';
import type { PostMediaUploadDeps } from '@/lib/api/post-media-upload';
import type { TusCheckpointStore } from '@/lib/api/tus-checkpoint';
import type { ImagePreparer } from '@/lib/media/prepare-image-upload';

import type { MountedPieces } from './mounted-pieces';
import type { SendProgressState } from './send-progress';
import { sharedPieceId } from './shared-piece-id';
import type { UploadBatchLimits } from './upload-batches';
import { uploadPiecesAsReady } from './upload-pieces-as-ready';

export type UploadRoutes = {
  /** Le compte pour qui la feuille s'est ouverte (#8682). */
  readonly owner: AccountHold;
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

/**
 * LES FICHIERS D'UN PARTAGE, chacun sous son identité de tuile (`shared-piece-id.ts`),
 * montés pièce prête après pièce prête (`upload-pieces-as-ready.ts`). Un fichier annulé
 * ne fait pas partie de ce qui part. Ceux que la passerelle a gardés ne s'oublient qu'à
 * la fin du partage ENTIER : la destination suivante ne remonte que le reste (#26656).
 */
export async function uploadAsReady(params: {
  readonly routes: UploadRoutes;
  readonly files: readonly File[];
  readonly shareId: string;
  /** Au rang de chaque fichier : celui qui tombe retire le sien. */
  readonly signals?: readonly AbortSignal[];
}): Promise<UploadedFiles> {
  const { routes, files, shareId, signals = [] } = params;
  const { media, limits, mounted, progress, checkpoints } = routes;
  const pieces = files.map((file) => ({ file, localId: sharedPieceId(file) }));
  const uploaded = await uploadPiecesAsReady({
    deps: routes.deps,
    transfer: { media, limits, mounted, progress, ...(checkpoints === undefined ? {} : { checkpoints }) },
    groupId: shareId,
    pieces,
    prepared: pieces.map(async (piece) => ({ ...piece, file: await routes.prepare.prepare(piece.file) })),
    signals,
    owner: routes.owner,
  });
  if (!uploaded.ok) return uploaded.failure;
  mounted.forget(pieces.map((piece) => piece.localId));
  return { ok: true, data: { attachmentIds: uploaded.ids.flatMap((id, index) => (id === undefined || signals[index]?.aborted === true ? [] : [id])) } };
}
