import { lazy, Suspense, useMemo, useState } from 'react';

import type { FeedMedia } from '@/lib/api/feed-pages';
import { attachmentSrc } from '@/lib/api/media-url';
import { commentMediaAttachment, viewableCommentMedia } from '@/lib/comments/comment-media-viewer';
import { servedCommentAudio } from '@/lib/comments/comment-prism';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { MediaCarrier } from '@/lib/view/media';
import { soloVideoSlot } from '@/lib/view/media-grid-layout';

import { CompactAudioPlayer } from './compact-audio-player';
import { VideoTile } from './video-tile';

/* À LA DEMANDE : le plein écran ne se charge qu'au toucher d'une photo, de la surface d'une vidéo ou au pourcentage d'un son. */
const CommentMediaViewer = lazy(() => import('./comment-media-viewer'));

/**
 * **LES PHOTOS, VIDÉOS ET SONS D'UN COMMENTAIRE** (#9167, #9318, miroir
 * `CommentMediaView` iOS) — sous le texte, chacune à sa forme, sans
 * recadrage : une photo se voit entière (un GIF s'y anime), une vidéo se lit
 * sur place par la TUILE DU FIL (`VideoTile`, #21530, miroir du lecteur du kit
 * d'iOS et de son `onExpand`) — ▶︎, son, plein écran, muet partagé, reprise à
 * la position —, un son par le lecteur compact partagé (#21529 : anneau
 * autour de lecture, onde, vitesse), comme l'aperçu d'un son au plateau. L'image d'un sticker n'en fait pas
 * partie (l'hôte la retire : le sticker la peint déjà).
 *
 * Un seul média joue à la fois, ici comme dans le fil (#9575) : la tuile par
 * son moteur, le son par le sien. Un commentaire n'a pas d'accent de
 * conversation : la tuile reçoit celui de la marque, sans quoi son disque de
 * lecture ne se peint pas.
 *
 * Une photo se TOUCHE, la surface d'une vidéo aussi (#13881), et le
 * pourcentage d'un son ouvre le sien (#21529) : la visionneuse commune
 * s'ouvre sur la pièce, avec Partager et, pour une image, Imager.
 */
const MEDIA_MAX_HEIGHT = 220;

/** La largeur qui borne la tuile à `MEDIA_MAX_HEIGHT` : sa boîte garde le ratio de `soloVideoSlot`. */
const videoWidth = (piece: FeedMedia): number => {
  const ratio = typeof piece.width === 'number' && typeof piece.height === 'number' && piece.width > 0 && piece.height > 0 ? piece.width / piece.height : undefined;
  const slot = soloVideoSlot(ratio);
  return Math.min(slot.width, (MEDIA_MAX_HEIGHT * slot.width) / slot.height);
};

const isVideo = (media: FeedMedia) => media.mimeType?.startsWith('video/') === true;
const isImage = (media: FeedMedia) => media.mimeType?.startsWith('image/') === true;
const isAudio = (media: FeedMedia) => media.mimeType?.startsWith('audio/') === true;

export function CommentMedia({
  media,
  commentId,
  authorUsername,
  carrier,
  prism,
  fallbackLanguage = '',
}: {
  readonly media: readonly FeedMedia[];
  readonly commentId: string;
  /** L'auteur du commentaire — son @ filigrane ce qu'« Imager » compose. */
  readonly authorUsername?: string | null | undefined;
  /** Ce que le plein écran dit de la pièce : l'auteur, la date et le texte servi du commentaire. */
  readonly carrier?: MediaCarrier | undefined;
  /** LE PRISME DE LA RANGÉE (#16541) — la langue explorée en tête : un vocal
   * joue la piste de sa transcription servie. Absent ⇒ l'original. */
  readonly prism?: readonly string[] | undefined;
  /** La langue du commentaire, quand la transcription ne dit pas la sienne. */
  readonly fallbackLanguage?: string;
}) {
  const [opened, setOpened] = useState<number | null>(null);
  const shown = media.filter((piece) => (isImage(piece) || isVideo(piece) || isAudio(piece)) && piece.fileUrl !== '');
  const viewable = useMemo(() => viewableCommentMedia(media), [media]);
  if (shown.length === 0) return null;
  const language = currentInterfaceLanguage();
  const openLabel = translate(language, 'media.viewer.open_fullscreen');
  const open = (piece: FeedMedia) => () => setOpened(viewable.indexOf(piece));
  return (
    <div data-comment-media="" className="flex flex-wrap gap-1.5 py-1">
      {shown.map((piece) =>
        isAudio(piece) ? (
          <CompactAudioPlayer
            key={piece.id}
            src={attachmentSrc(prism === undefined ? piece.fileUrl : servedCommentAudio({ media: piece, prism, fallbackLanguage }).url)}
            label={translate(language, 'feed.post.media.audio')}
            waveId={piece.id}
            language={language}
            durationSeconds={(piece.duration ?? 0) / 1000}
            className="max-w-xs"
            onExpand={open(piece)}
            handOffId={piece.id}
            data={{ 'data-comment-audio': piece.id }}
          />
        ) : isVideo(piece) ? (
          <div key={piece.id} data-comment-video={piece.id} className="max-w-full" style={{ width: videoWidth(piece), ['--accent' as string]: 'var(--color-ios-brand)' }}>
            <VideoTile attachment={commentMediaAttachment(piece, commentId)} solo onExpand={open(piece)} />
          </div>
        ) : (
          <button
            key={piece.id}
            type="button"
            data-comment-media-open={piece.id}
            onClick={open(piece)}
            aria-label={openLabel}
            className="block max-w-full rounded-[12px] focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{ cursor: 'zoom-in', outlineColor: 'var(--color-ios-brand)' }}
          >
            <img
              src={attachmentSrc(piece.fileUrl)}
              alt=""
              loading="lazy"
              decoding="async"
              className="block max-w-full rounded-[12px] object-contain"
              style={{ maxHeight: MEDIA_MAX_HEIGHT, background: 'var(--color-ios-card)' }}
            />
          </button>
        ),
      )}
      {opened !== null && opened >= 0 ? (
        <Suspense fallback={null}>
          <CommentMediaViewer media={viewable} startIndex={opened} commentId={commentId} authorUsername={authorUsername} carrier={carrier} onClose={() => setOpened(null)} />
        </Suspense>
      ) : null}
    </div>
  );
}
