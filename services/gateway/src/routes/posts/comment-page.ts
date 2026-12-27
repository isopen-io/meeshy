import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MentionedUser } from '@meeshy/shared/types';

import { serveCitedPostMedia } from '../../services/posts/citedPostMediaBackfill';
import type { ReadComment } from '../../services/posts/commentListing';
import { servedCommentMentions } from '../../services/posts/commentMentions';
import type { ReplyPreview, ReplyPreviews } from '../../services/posts/commentReplyPreviews';
import { hoistCommentCarriers } from './commentCarriers';

type ServedComment = Record<string, unknown>;

/**
 * Une page de commentaires telle qu'elle part : lieu, sticker, contour d'auteur et média cité hissés, et les
 * personnes citées. `previews` : les premières réponses de chaque racine (#26655), servies par le même
 * passage — une lecture des citations et une des mentions pour toute la page, réponses comprises.
 */
export async function servedCommentPage(
  prisma: PrismaClient,
  comments: readonly ReadComment[],
  previews: ReplyPreviews<ReadComment> = new Map(),
): Promise<{ readonly data: ServedComment[]; readonly mentionedUsers: MentionedUser[] }> {
  const joined = [...previews.values()].flatMap(({ items }) => items);
  const all = [...comments, ...joined];
  const mentionedUsers = await servedCommentMentions(prisma, all);
  // #6578 — la citation d'un média : l'ancre FIGÉE hissée en top-level, et
  // le média RELU. Une requête pour toute la page, aucune quand personne ne
  // cite.
  const served = await serveCitedPostMedia(prisma, all.map((comment): ServedComment => hoistCommentCarriers({ ...comment })));
  const servedReplies = new Map(joined.map(({ id }, index) => [id, served[comments.length + index]]));
  const data = comments.map(({ id }, index) => withPreview(served[index], previews.get(id), servedReplies));
  return { data, mentionedUsers };
}

function withPreview(
  comment: ServedComment,
  preview: ReplyPreview<ReadComment> | undefined,
  servedReplies: ReadonlyMap<string, ServedComment>,
): ServedComment {
  if (!preview) return comment;
  return { ...comment, repliesPreview: { ...preview, items: preview.items.flatMap(({ id }) => servedReplies.get(id) ?? []) } };
}
