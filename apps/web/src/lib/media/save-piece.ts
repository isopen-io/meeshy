import { anySignal } from '@/lib/api/abort';
import { currentCredential } from '@/lib/api/client';
import { attachmentSrc } from '@/lib/api/media-url';
import type { Attachment } from '@/lib/api/types';
import { currentGallerySaver, galleryMediaEssence, type GallerySaver } from '@/lib/gallery/gallery-saver';
import { galleryDigest } from '@/lib/gallery/saved-registry';
import { saveToGallery } from '@/lib/gallery/save-to-gallery';
import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { browserFileDeliveryHost } from '@/lib/media/file-delivery-host';
import type { StoreApi } from 'zustand/vanilla';
import type { FileDeliveryPortal } from './deliver-file';
import { deliveredPieces, type DeliveredPieces } from './delivered-pieces';
import { downloadProgressStore, type DownloadProgressState } from './download-progress';
import type { DownloadFileDeps } from './download-file';
import type { SaveAgainAnswer, SaveAgainPlace } from './save-again-copy';

/**
 * ENREGISTRER UNE PIÈCE (#6303 ; extrait de `viewer-media-actions.tsx` au
 * #9908) — la visionneuse ET le menu d'une pièce (appui long dans le fil) en
 * sont les deux portes : une seule écriture du téléchargement, de la galerie
 * et du repli « fichier ».
 */
export type NoticeKey = Extract<
  InterfaceCatalogKey,
  | 'media.viewer.saved'
  | 'media.viewer.already_saved'
  | 'media.viewer.save_failed'
  | 'media.viewer.save_cancelled'
  | 'media.viewer.offline'
  | 'media.viewer.retry'
  | 'media.viewer.react_failed'
  | 'media.viewer.react_limit'
  | 'media.viewer.compose_failed'
>;

type Fetched = { readonly status: 'ready'; readonly blob: Blob; readonly fileName: string } | { readonly status: 'failed'; readonly notice: NoticeKey };

/** Ce qu'il faut d'un média pour l'enregistrer : une pièce de message, ou le média d'une publication ou d'une story (#21307). */
export type SavableMedia = Pick<Attachment, 'id' | 'fileUrl' | 'mimeType' | 'originalName'> & { readonly fileSize?: number; readonly thumbnailUrl?: string | null };

export type FetchPieceOptions = {
  /** La progression que la tuile lit (#25141) — le store de l'application par défaut. */
  readonly progress?: StoreApi<DownloadProgressState>;
  readonly deps?: DownloadFileDeps;
  /** Annule avec l'hôte qui l'a demandé. */
  readonly signal?: AbortSignal;
  readonly cache?: RequestCache;
};

/**
 * Le téléchargement s'inscrit, pièce par pièce, dans le store que la tuile lit,
 * avec l'annulation de SA pièce (#25141) : toucher l'anneau sur le contenu
 * arrête le flux (`signal` de `downloadFile`), sans rien enregistrer.
 */
export async function fetchPiece(attachment: SavableMedia, options: FetchPieceOptions = {}): Promise<Fetched> {
  const { downloadFile } = await import('@/lib/media/download-file');
  const progress = options.progress ?? downloadProgressStore;
  const controller = new AbortController();
  const signal = options.signal === undefined ? controller.signal : anySignal([controller.signal, options.signal]);
  progress.getState().begin(attachment.id, { total: attachment.fileSize ?? 0, cancel: () => controller.abort() });
  try {
    const result = await downloadFile({
      url: attachmentSrc(attachment.fileUrl),
      fallbackMediaId: attachment.id,
      deps: options.deps ?? { fetchImpl: (input, init) => fetch(input, init), credential: currentCredential },
      signal,
      ...(options.cache === undefined ? {} : { cache: options.cache }),
      onProgress: (ratio) => progress.getState().report(attachment.id, ratio),
    });
    if (result.status === 'ready') {
      return { status: 'ready', blob: result.blob, fileName: attachment.originalName !== '' ? attachment.originalName : result.fileName };
    }
    if (result.status === 'cancelled') return { status: 'failed', notice: 'media.viewer.save_cancelled' };
    return { status: 'failed', notice: result.status === 'offline' ? 'media.viewer.offline' : 'media.viewer.save_failed' };
  } finally {
    progress.getState().end(attachment.id);
  }
}

/** Ce dont l'enregistrement dépend — injectable pour les témoins. */
export type SavePieceDoors = {
  readonly saver: GallerySaver | null;
  readonly delivered: DeliveredPieces;
  readonly ask: (place: SaveAgainPlace) => Promise<SaveAgainAnswer>;
  readonly portal: () => Promise<FileDeliveryPortal | null>;
  readonly fetch?: FetchPieceOptions;
};

const appDoors = (): SavePieceDoors => ({
  saver: currentGallerySaver(),
  delivered: deliveredPieces(),
  ask: (place) =>
    import('@/components/save-again-dialog').then(
      ({ askSaveAgain }) => askSaveAgain(place),
      () => 'unasked' as const,
    ),
  portal: () => import('@/lib/media/deliver-file').then(({ fileDeliveryPortal }) => fileDeliveryPortal(browserFileDeliveryHost())),
});

/**
 * UNE SECONDE FOIS, ON DEMANDE (#25951) — jumelle d'Android et d'iOS (#25143).
 *
 * - Dans la GALERIE de la coque, c'est elle qui dit si le média y est encore :
 *   supprimé, il se réenregistre sans question.
 * - AILLEURS, seul le souvenir de ce que Meeshy a livré à CE compte existe : l'identifiant
 *   de la pièce, lu avant tout téléchargement, puis l'empreinte des octets, qui
 *   reconnaît la même image transférée. Question impossible à afficher : le
 *   fichier part, comme avant.
 */
export async function savePiece(attachment: SavableMedia, doors: SavePieceDoors = appDoors()): Promise<NoticeKey> {
  const { saver, delivered, ask } = doors;
  try {
    const byGallery = saver !== null && galleryMediaEssence(attachment.mimeType) !== null;
    const pieceKey = `piece:${attachment.id}`;
    const knownPiece = !byGallery && (await delivered.knows(pieceKey));
    if (knownPiece && (await ask('app')) === 'keep') return 'media.viewer.already_saved';

    const fetched = await fetchPiece(attachment, doors.fetch);
    if (fetched.status === 'failed') return fetched.notice;
    const { blob, fileName } = fetched;
    const mimeType = blob.type !== '' ? blob.type : attachment.mimeType;

    const gallery = await saveToGallery({ saver, blob, fileName, mimeType });
    if (gallery === 'media.viewer.already_saved' && (await ask('gallery')) === 'copy') {
      return (await saveToGallery({ saver, blob, fileName, mimeType, copy: true })) ?? 'media.viewer.save_failed';
    }
    if (gallery !== null) return gallery;

    const contentKey = await galleryDigest(blob).catch(() => null);
    if (!knownPiece && contentKey !== null && (await delivered.knows(contentKey)) && (await ask('app')) === 'keep') {
      return 'media.viewer.already_saved';
    }
    const portal = await doors.portal();
    const outcome = portal === null ? 'unavailable' : await portal.deliver(blob, fileName, mimeType);
    if (outcome === 'delivered') {
      await delivered.remember([pieceKey, ...(contentKey === null ? [] : [contentKey])]);
      return 'media.viewer.saved';
    }
    return outcome === 'expired' ? 'media.viewer.retry' : 'media.viewer.save_failed';
  } catch {
    return 'media.viewer.offline';
  }
}
