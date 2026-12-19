import type { NoticeKey, SavableMedia } from '@/lib/media/save-piece';
import { servedMediaFile } from '@/lib/media/served-media';
import { storyMediaUrl, type StoryPlaybackStory } from '@/lib/stories/playback';
import { offerStudioSeed } from '@/lib/stories/studio-seed';
import { href, navigate } from '@/routes/route-table';

type Fetched = { readonly status: 'ready'; readonly blob: Blob; readonly fileName: string } | { readonly status: 'failed'; readonly notice: NoticeKey };

export type StoryComposeDeps = {
  readonly fetch: (media: SavableMedia) => Promise<Fetched>;
  readonly seed: (piece: { readonly blob: Blob; readonly name: string; readonly type: string }) => void;
  readonly open: () => void;
};

const defaultDeps: StoryComposeDeps = {
  fetch: (media) => import('@/lib/media/save-piece').then(({ fetchPiece }) => fetchPiece(media)),
  seed: ({ blob, name, type }) => offerStudioSeed(servedMediaFile(blob, name, { type })),
  open: () => navigate(href('storyCompose')),
};

export function storyComposeDoor(params: {
  readonly story: StoryPlaybackStory | undefined;
  readonly announce: (key: NoticeKey) => void;
  readonly deps?: StoryComposeDeps;
}): (() => Promise<void>) | undefined {
  const media = params.story?.media?.[0];
  const url = media === undefined ? '' : storyMediaUrl(media);
  if (media === undefined || url === '') return undefined;
  const deps = params.deps ?? defaultDeps;
  const piece: SavableMedia = { id: media.id, fileUrl: url, mimeType: media.mimeType ?? '', originalName: '' };
  return () =>
    deps
      .fetch(piece)
      .then((fetched) => {
        if (fetched.status === 'failed') {
          params.announce(fetched.notice === 'media.viewer.offline' ? fetched.notice : 'media.viewer.compose_failed');
          return;
        }
        deps.seed({ blob: fetched.blob, name: fetched.fileName, type: piece.mimeType === '' ? fetched.blob.type : piece.mimeType });
        deps.open();
      })
      .catch(() => params.announce('media.viewer.offline'));
}
