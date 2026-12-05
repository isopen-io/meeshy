import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';

import type { FeedMedia } from '@/lib/api/feed-pages';
import type { FeedCardMedia, FeedCardModel } from '@/lib/feed/card-model';
import type { MediaCarrier } from '@/lib/view/media';

const CommentMediaViewer = lazy(() => import('./comment-media-viewer'));

const DEFAULT_MIME: Readonly<Record<FeedCardMedia['kind'], string>> = { image: 'image/jpeg', video: 'video/mp4', audio: 'audio/mpeg', other: 'application/octet-stream' };

const servedPieceOf = (media: FeedCardMedia): FeedMedia => ({
  id: media.id,
  mimeType: media.mimeType ?? DEFAULT_MIME[media.kind],
  fileUrl: media.src,
  ...(media.thumbnailSrc === undefined ? {} : { thumbnailUrl: media.thumbnailSrc }),
  ...(media.durationMs === undefined ? {} : { duration: media.durationMs }),
});

export type FeedMediaViewer = { readonly open: (index: number) => void; readonly viewer: ReactNode };

export type FeedMediaOwner = { readonly postId: string; readonly authorUsername: string | null; readonly carrier: MediaCarrier };

export const feedMediaOwnerOf = (model: FeedCardModel): FeedMediaOwner => ({
  postId: model.id,
  authorUsername: model.author.username ?? null,
  carrier: {
    sender: {
      displayName: model.author.name,
      avatarUrl: model.author.avatarSrc ?? null,
      ...(model.author.ring === undefined ? {} : { ringRef: model.author.ring }),
    },
    sentAt: model.createdAt,
    caption:
      model.text === undefined || model.text.full.trim() === ''
        ? null
        : { text: model.text.full, language: model.text.language, translated: model.text.translated },
    ...(model.text?.trackingLinks === undefined ? {} : { trackingLinks: model.text.trackingLinks }),
  },
});

export function useFeedMediaViewer(media: readonly FeedCardMedia[], owner: FeedMediaOwner): FeedMediaViewer {
  const [start, setStart] = useState<number | null>(null);
  const pieces = useMemo(() => media.map(servedPieceOf), [media]);
  const close = useCallback(() => setStart(null), []);
  const opened = start === null ? undefined : media[start];
  return {
    open: setStart,
    viewer:
      start === null || opened === undefined ? null : (
        <Suspense fallback={null}>
          <CommentMediaViewer
            media={pieces}
            startIndex={start}
            commentId={owner.postId}
            authorUsername={owner.authorUsername}
            carrier={owner.carrier}
            onClose={close}
          />
        </Suspense>
      ),
  };
}
