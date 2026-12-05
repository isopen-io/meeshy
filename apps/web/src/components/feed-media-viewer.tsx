import { lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from 'react';

import type { FeedMedia } from '@/lib/api/feed-pages';
import type { FeedCardMedia } from '@/lib/feed/card-model';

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

export function useFeedMediaViewer(media: readonly FeedCardMedia[]): FeedMediaViewer {
  const [start, setStart] = useState<number | null>(null);
  const pieces = useMemo(() => media.map(servedPieceOf), [media]);
  const close = useCallback(() => setStart(null), []);
  const opened = start === null ? undefined : media[start];
  return {
    open: setStart,
    viewer:
      start === null || opened === undefined ? null : (
        <Suspense fallback={null}>
          <CommentMediaViewer media={pieces} startIndex={start} commentId={opened.id} onClose={close} />
        </Suspense>
      ),
  };
}
