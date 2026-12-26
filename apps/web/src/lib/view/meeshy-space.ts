import type { AttachmentFamily } from '@/lib/api/conversation-attachments';
import type { SceneKind } from '@/lib/api/media-library';

/** Les puces de l'onglet Meeshy, dans l'ordre des apps (`MeeshySpaceFilter`). */
const SPACE_FILTERS = ['scene', 'story', 'reel', 'post', 'conversation', 'media', 'audio', 'document', 'link'] as const;
export type SpaceFilter = (typeof SPACE_FILTERS)[number];

export type SpaceSource =
  | { readonly from: 'scenes'; readonly kinds: readonly SceneKind[] }
  | { readonly from: 'conversations'; readonly family: AttachmentFamily | null }
  | { readonly from: 'links' };

export const SPACE_SOURCES: Readonly<Record<SpaceFilter, SpaceSource>> = {
  scene: { from: 'scenes', kinds: ['story', 'reel', 'post'] },
  story: { from: 'scenes', kinds: ['story'] },
  reel: { from: 'scenes', kinds: ['reel'] },
  post: { from: 'scenes', kinds: ['post'] },
  conversation: { from: 'conversations', family: null },
  media: { from: 'conversations', family: 'media' },
  audio: { from: 'conversations', family: 'audio' },
  document: { from: 'conversations', family: 'document' },
  link: { from: 'links' },
};

/** Ce qui ne peut rien montrer n'a pas de puce : sans Scènes servies, ou hors d'une conversation dont les liens se lisent. */
export const servedSpaceFilters = ({ hasScenes, hasLinks }: { readonly hasScenes: boolean; readonly hasLinks: boolean }): readonly SpaceFilter[] =>
  SPACE_FILTERS.filter((filter) => {
    const { from } = SPACE_SOURCES[filter];
    return from === 'scenes' ? hasScenes : from === 'links' ? hasLinks : true;
  });
