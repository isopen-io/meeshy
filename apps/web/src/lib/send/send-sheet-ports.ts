import type { StoreApi } from 'zustand/vanilla';

import { holdAccount, type AccountHold } from '@/lib/api/account-hold';
import { forwardMessages } from '@/lib/api/forward';
import { apiDeps, postMediaUploadDeps } from '@/lib/api/deps';
import { createDirectConversation, createGroupConversation, type ConversationsDeps } from '@/lib/api/conversations';
import { newClientMessageId } from '@/lib/api/client-message-id';
import { endToEndRegimeLedger, isEndToEndMode } from '@/lib/end-to-end-regime-ledger';
import { browserImagePreparer, type ImagePreparer } from '@/lib/media/prepare-image-upload';
import { servedMediaFile } from '@/lib/media/served-media';
import type { ApiFailure, ApiResult } from '@/lib/api/http';
import { sendMessage } from '@/lib/api/messages';
import type { PostMediaUploadDeps } from '@/lib/api/post-media-upload';
import { createTextPost, publishFromAttachment, repostWithCaption } from '@/lib/api/share-publish';
import type { TusCheckpointStore } from '@/lib/api/tus-checkpoint';

import { createMountedPieces, type MountedPieces } from './mounted-pieces';
import { sendProgressStore, trackPreparation, type SendProgressState } from './send-progress';
import type { ReadyMedia, SendSheetPorts } from './send-sheet-run';
import { sharedPieceId } from './shared-piece-id';
import { DIRECT_UPLOAD_LIMITS, type UploadBatchLimits } from './upload-batches';
import { UPLOAD_ABORTED, uploadPending } from './upload-pending';

/**
 * LES VRAIS PORTS DU MOTEUR D'ENVOI (#8884) — le branchement de
 * `SendSheetPorts` (`send-sheet-run.ts`) sur les ports de `lib/api`. Aucune
 * règle ici : chaque fonction traduit UN appel du moteur en UN appel réseau.
 *
 * Les routes lourdes (TUS, publication d'une scène) sont chargées à la
 * DEMANDE : la feuille s'ouvre pour un transfert de texte sans en payer le
 * poids.
 */
export type SendSheetPortsParams = {
  /** La langue d'origine des publications que le moteur compose. */
  readonly language: string;
  /** Le compte pour qui la feuille s'est ouverte (#8682) — celui tenu à sa création par défaut. */
  readonly owner?: AccountHold;
  readonly deps?: ConversationsDeps;
  readonly media?: PostMediaUploadDeps;
  readonly fetchImpl?: typeof fetch;
  readonly online?: () => boolean;
  /** La préparation des photos avant téléversement (#11310) — le worker d'image par défaut. */
  readonly prepare?: ImagePreparer;
  /** Les bornes d'une requête directe (#12974) — celles de la passerelle par défaut. */
  readonly uploadLimits?: UploadBatchLimits;
  /** Les checkpoints de la reprise — IndexedDB par défaut, `null` pour les témoins. */
  readonly resumableCheckpoints?: TusCheckpointStore | null;
  /** Où la feuille lit le cercle de chaque fichier (#26812) — le magasin des envois par défaut. */
  readonly progress?: StoreApi<SendProgressState>;
};

/**
 * #12949 — ouvrir un tête-à-tête rend la conversation EXISTANTE (la passerelle
 * déduplique), avec son régime : un mode e2ee servi est inscrit au registre
 * avant que le moteur ne téléverse quoi que ce soit vers elle.
 */
const learnServedRegime = (conversation: { readonly id: string; readonly encryptionMode?: string | null }): { readonly id: string } => {
  if (isEndToEndMode(conversation.encryptionMode)) endToEndRegimeLedger.getState().learnEndToEnd(conversation.id);
  return { id: conversation.id };
};

const keyed = (mutationId: string | undefined): { readonly mutationId?: string } => (mutationId === undefined ? {} : { mutationId });

const browserOnline = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false;

type UploadRoutes = {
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

let shares = 0;

/** Ouvre la progression d'UN téléversement de la feuille, et l'efface à sa fin, réussie ou non. */
async function tracked<T>(progress: StoreApi<SendProgressState>, work: (shareId: string) => Promise<T>): Promise<T> {
  shares += 1;
  const shareId = `share-${shares}`;
  try {
    return await work(shareId);
  } finally {
    progress.getState().clear(shareId);
  }
}

type Uploaded = ApiResult<{ readonly attachmentIds: readonly string[] }>;

/**
 * UN PARTAGE PART EN LOTS (#12974) — jusqu'à 100 fichiers et 5 Go
 * (`SHARE_LIMITS`), qu'aucune requête unique de la passerelle n'accepte : le
 * même téléversement que celui d'un message (`upload-pending.ts`), dont chaque
 * tuile de la feuille montre la progression (#26812). Le premier refus arrête tout : un message ne part
 * jamais amputé. Les fichiers déjà gardés se retiennent, pour « Réessayer »
 * comme pour la destination suivante : seul le reste remonte (#26656).
 */
function uploadFiles(routes: UploadRoutes, files: readonly File[]): Promise<Uploaded> {
  return tracked(routes.progress, async (shareId) => {
    const pieces = files.map((file) => ({ file, localId: sharedPieceId(file) }));
    const pending = await routes.prepare.prepareUploads(pieces, trackPreparation(routes.progress, shareId, pieces));
    const transfer = {
      media: routes.media,
      limits: routes.limits,
      mounted: routes.mounted,
      progress: routes.progress,
      ...(routes.checkpoints === undefined ? {} : { checkpoints: routes.checkpoints }),
    };
    const uploaded = await uploadPending({ deps: { ...routes.deps, transfer }, pending, clientMessageId: shareId, owner: routes.owner });
    return uploaded.ok ? { ok: true, data: { attachmentIds: uploaded.ids } } : uploaded.failure;
  });
}

/** Le média d'une publication : la même tuile, le même cercle, par la reprise. */
function uploadMedia(routes: Pick<UploadRoutes, 'media' | 'prepare' | 'progress' | 'owner'>, file: File): Promise<ApiResult<ReadyMedia>> {
  return tracked(routes.progress, async (shareId) => {
    const localId = sharedPieceId(file);
    const onPrepared = trackPreparation(routes.progress, shareId, [{ file, localId }]);
    const [{ uploadPostMedia }, prepared] = await Promise.all([import('@/lib/api/post-media-upload'), routes.prepare.prepare(file)]);
    onPrepared({ file: prepared, localId });
    return uploadPostMedia({
      ...routes.media,
      owner: routes.owner,
      file: prepared,
      uploadContext: 'story',
      onProgress: (fraction) => routes.progress.getState().reportPiece(shareId, localId, fraction * prepared.size, prepared.size),
    });
  });
}

async function downloadFile(
  fetchImpl: typeof fetch,
  media: { readonly url: string; readonly mime: string; readonly name: string },
): Promise<File | null> {
  try {
    const response = await fetchImpl(media.url);
    if (!response.ok) return null;
    const blob = await response.blob();
    return servedMediaFile(blob, media.name, { type: media.mime !== '' ? media.mime : blob.type });
  } catch {
    return null;
  }
}

/**
 * Chaque étape vérifie que le compte de la feuille est toujours là : la suivante ne part jamais sous un autre (#8682).
 * L'échec est celui d'une coupure, donc la file de l'auteur garde la cible.
 */
const ownedBy =
  (owner: AccountHold) =>
  <A extends readonly unknown[], R>(port: (...args: A) => Promise<R>) =>
  (...args: A): Promise<R | ApiFailure> =>
    owner.held() ? port(...args) : Promise.resolve(UPLOAD_ABORTED);

export function createSendSheetPorts(params: SendSheetPortsParams): SendSheetPorts {
  const owner = params.owner ?? holdAccount();
  const owned = ownedBy(owner);
  const deps = params.deps ?? apiDeps;
  const mediaDeps = params.media ?? postMediaUploadDeps;
  const fetchImpl = params.fetchImpl ?? fetch;
  const prepare = params.prepare ?? browserImagePreparer;
  const progress = params.progress ?? sendProgressStore;
  const mounted = createMountedPieces();

  return {
    owner,
    online: params.online ?? browserOnline,
    openDirect: owned(async (userId: string) => {
      const result = await createDirectConversation(deps, userId);
      return result.ok ? { ok: true, data: learnServedRegime(result.data) } : result;
    }),
    openGroup: owned(async ({ userIds, title, mutationId }: Parameters<SendSheetPorts['openGroup']>[0]) => {
      const result = await createGroupConversation(deps, { title, participantIds: userIds, ...keyed(mutationId) });
      return result.ok ? { ok: true, data: learnServedRegime(result.data) } : result;
    }),
    forward: owned((forward: Parameters<SendSheetPorts['forward']>[0]) => forwardMessages({ ...deps, ...forward })),
    sendMessage: owned((message: Parameters<SendSheetPorts['sendMessage']>[0]) => sendMessage({ ...deps, ...message })),
    uploadFiles: (files) =>
      uploadFiles({
        owner,
        deps,
        media: mediaDeps,
        prepare,
        mounted,
        progress,
        limits: params.uploadLimits ?? DIRECT_UPLOAD_LIMITS,
        ...(params.resumableCheckpoints === undefined ? {} : { checkpoints: params.resumableCheckpoints }),
      }, files),
    fetchFile: (media) => downloadFile(fetchImpl, media),
    uploadMedia: (file) => uploadMedia({ media: mediaDeps, prepare, progress, owner }, file),
    publishMedia: owned(async ({ format, media, caption, mutationId }: Parameters<SendSheetPorts['publishMedia']>[0]) => {
      const [{ buildStoryCanvasEffects, studioMediaKindOf }, { publishStory }, { storyMediaCaptionPayload }] = await Promise.all([
        import('@/lib/stories/story-document'),
        import('@/lib/api/stories-publish'),
        import('@/lib/stories/media-caption'),
      ]);
      const canvas = buildStoryCanvasEffects({
        texts: [],
        background: {
          source: { postMediaId: media.postMediaId, fileUrl: media.fileUrl, ...(media.thumbHash === undefined ? {} : { thumbHash: media.thumbHash }) },
          mediaType: studioMediaKindOf(media.mimeType),
        },
      });
      if (!owner.held()) return UPLOAD_ABORTED;
      if (canvas === null) return { ok: false, status: 0, error: 'Média illisible' };
      /* LA LÉGENDE SUIT LE FORMAT COMME AU STUDIO (`studioPublicationContent`) :
         le corps n'existe que sous un POST ; une story et un réel portent la
         leur sur le MÉDIA de fond (`PostMedia.caption`), jamais sur `content`. */
      const onBody = format === 'POST' && caption !== undefined;
      const mediaCaption = format === 'POST' ? undefined : storyMediaCaptionPayload([{ postMediaId: media.postMediaId, caption }]);
      return publishStory({
        ...deps,
        type: format,
        storyEffects: canvas,
        mediaIds: [media.postMediaId],
        ...(mutationId === undefined ? {} : { clientMutationId: mutationId }),
        ...(onBody ? { content: caption, originalLanguage: params.language } : {}),
        ...(mediaCaption === undefined ? {} : { mediaCaption, originalLanguage: params.language }),
      });
    }),
    publishFromAttachment: owned(({ attachmentId, target, content, mutationId }: Parameters<SendSheetPorts['publishFromAttachment']>[0]) =>
      publishFromAttachment({ ...deps, attachmentId, target, ...keyed(mutationId), ...(content === undefined ? {} : { content }) }),
    ),
    repost: owned(({ postId, targetType, content, isQuote, mutationId }: Parameters<SendSheetPorts['repost']>[0]) =>
      repostWithCaption({ ...deps, postId, targetType, ...(content === undefined ? {} : { content }), isQuote, ...keyed(mutationId) }),
    ),
    createTextPost: owned(({ type, content, mutationId }: Parameters<SendSheetPorts['createTextPost']>[0]) => createTextPost({ ...deps, type, content, ...keyed(mutationId) })),
    newClientMessageId,
  };
}
