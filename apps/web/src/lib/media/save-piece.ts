import { currentCredential } from '@/lib/api/client';
import { attachmentSrc } from '@/lib/api/media-url';
import type { Attachment } from '@/lib/api/types';
import { currentGallerySaver } from '@/lib/gallery/gallery-saver';
import { saveToGallery } from '@/lib/gallery/save-to-gallery';
import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { browserFileDeliveryHost } from '@/lib/media/file-delivery-host';
import type { StoreApi } from 'zustand/vanilla';
import { downloadProgressStore, type DownloadProgressState } from './download-progress';
import type { DownloadFileDeps } from './download-file';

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
export type SavableMedia = Pick<Attachment, 'id' | 'fileUrl' | 'mimeType' | 'originalName'> & { readonly fileSize?: number };

export type FetchPieceOptions = {
  /** La progression que la tuile lit (#25141) — le store de l'application par défaut. */
  readonly progress?: StoreApi<DownloadProgressState>;
  readonly deps?: DownloadFileDeps;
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
  progress.getState().begin(attachment.id, { total: attachment.fileSize ?? 0, cancel: () => controller.abort() });
  try {
    const result = await downloadFile({
      url: attachmentSrc(attachment.fileUrl),
      fallbackMediaId: attachment.id,
      deps: options.deps ?? { fetchImpl: (input, init) => fetch(input, init), credential: currentCredential },
      signal: controller.signal,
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

export async function savePiece(attachment: SavableMedia): Promise<NoticeKey> {
  try {
    const fetched = await fetchPiece(attachment);
    if (fetched.status === 'failed') return fetched.notice;
    const mimeType = fetched.blob.type !== '' ? fetched.blob.type : attachment.mimeType;
    const gallery = await saveToGallery({ saver: currentGallerySaver(), blob: fetched.blob, fileName: fetched.fileName, mimeType });
    if (gallery !== null) return gallery;
    const { fileDeliveryPortal } = await import('@/lib/media/deliver-file');
    const portal = fileDeliveryPortal(browserFileDeliveryHost());
    const outcome = portal === null ? 'unavailable' : await portal.deliver(fetched.blob, fetched.fileName, mimeType);
    if (outcome === 'delivered') return 'media.viewer.saved';
    return outcome === 'expired' ? 'media.viewer.retry' : 'media.viewer.save_failed';
  } catch {
    return 'media.viewer.offline';
  }
}
