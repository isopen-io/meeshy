import type { PostComment } from '@/lib/api/publication-comments';
import type { InterfaceCatalogKey } from '@/lib/i18n-catalog';

import { placeOf, type SharedPlace } from './message-body';

const recordOf = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;

export function commentPlaceOf(comment: Pick<PostComment, 'location' | 'metadata'>): SharedPlace | null {
  const metadata = recordOf(comment.metadata);
  return placeOf({ ...(metadata === undefined ? {} : { metadata }), location: comment.location });
}

const QUOTED_KINDS = ['image', 'video', 'audio', 'location', 'file'] as const;

export type CommentQuoteKind = (typeof QUOTED_KINDS)[number];

export const COMMENT_QUOTE_KIND_KEY = {
  image: 'attachment.kind.image',
  video: 'attachment.kind.video',
  audio: 'attachment.kind.audio',
  location: 'message.location.shared',
  file: 'attachment.kind.file',
} as const satisfies Readonly<Record<CommentQuoteKind, InterfaceCatalogKey>>;

export type CommentQuote = {
  readonly kind: CommentQuoteKind;
  readonly thumbnailUrl: string | null;
};

const isQuoteKind = (value: unknown): value is CommentQuoteKind => QUOTED_KINDS.some((kind) => kind === value);

export function commentQuoteOf(comment: Pick<PostComment, 'quotedPostMedia' | 'quotedMedia' | 'metadata'>): CommentQuote | null {
  const anchor = recordOf(comment.quotedPostMedia) ?? recordOf(recordOf(comment.metadata)?.quotedPostMedia);
  if (anchor === undefined || !isQuoteKind(anchor.kind)) return null;
  const media = comment.quotedMedia ?? null;
  const thumbnail = media === null ? null : (media.thumbnailUrl ?? (anchor.kind === 'image' ? media.fileUrl : null));
  return { kind: anchor.kind, thumbnailUrl: thumbnail === undefined || thumbnail === '' ? null : thumbnail };
}
