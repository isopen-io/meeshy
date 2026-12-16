import type { FeedMedia } from '@/lib/api/feed-pages';
import type { Attachment } from '@/lib/api/types';
import { standaloneSharePage, type MediaViewerPage } from '@/lib/view/viewer-page-offers';

/**
 * **UN MÉDIA DE COMMENTAIRE S'OUVRE EN PLEIN ÉCRAN** (#13881, miroir
 * `CommentMediaView` → `ConversationMediaGalleryView` iOS) — la visionneuse
 * commune, sur les photos, vidéos et sons du commentaire. Aucun message ne
 * porte la pièce : elle se PARTAGE comme un média nu (`standaloneSharePage`)
 * et, visuelle, s'IMAGE dans l'atelier de carte (#16393), signée par l'auteur
 * du commentaire. Un son s'ouvre par le pourcentage de son lecteur (#21529).
 */
const EPOCH_ISO = new Date(0).toISOString();

const isVisual = (piece: FeedMedia): boolean => piece.mimeType?.startsWith('image/') === true || piece.mimeType?.startsWith('video/') === true;

const isSound = (piece: FeedMedia): boolean => piece.mimeType?.startsWith('audio/') === true;

export const viewableCommentMedia = (media: readonly FeedMedia[]): readonly FeedMedia[] =>
  media.filter((piece) => (isVisual(piece) || isSound(piece)) && piece.fileUrl !== '');

const positive = (value: number | null | undefined): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;

export function commentMediaAttachment(piece: FeedMedia, commentId: string): Attachment {
  const width = positive(piece.width);
  const height = positive(piece.height);
  const duration = positive(piece.duration);
  return {
    id: piece.id,
    messageId: commentId,
    fileName: piece.id,
    originalName: piece.id,
    mimeType: piece.mimeType ?? '',
    fileSize: positive(piece.fileSize) ?? 0,
    fileUrl: piece.fileUrl,
    ...(typeof piece.thumbnailUrl === 'string' && piece.thumbnailUrl !== '' ? { thumbnailUrl: piece.thumbnailUrl } : {}),
    ...(width !== undefined ? { width } : {}),
    ...(height !== undefined ? { height } : {}),
    ...(duration !== undefined ? { duration } : {}),
    /* #24125 — la transcription et les versions traduites voyagent jusqu'au plein écran : sans elles, ni texte, ni drapeaux, ni saut au segment. */
    ...(piece.transcription !== undefined && piece.transcription !== null ? { transcription: piece.transcription } : {}),
    ...(piece.translations !== undefined && piece.translations !== null ? { translations: piece.translations } : {}),
    uploadedBy: '',
    isAnonymous: false,
    createdAt: EPOCH_ISO,
    isForwarded: false,
    capturedInApp: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    viewedCount: 0,
    downloadedCount: 0,
    consumedCount: 0,
    isEncrypted: false,
  };
}

export function commentMediaPage(params: {
  readonly piece: FeedMedia;
  readonly commentId: string;
  readonly imager: (piece: FeedMedia) => void;
}): MediaViewerPage | null {
  const { piece, commentId } = params;
  const base = standaloneSharePage(commentMediaAttachment(piece, commentId));
  if (base === null) return null;
  if (isSound(piece)) return { ...base, transcribe: false };
  return isVisual(piece) && piece.fileUrl.trim() !== '' ? { ...base, imager: () => params.imager(piece) } : base;
}
