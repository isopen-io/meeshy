/**
 * QUI LIT un sticker de bibliothèque (#23143, #23150, décision #23141 § 5).
 *
 * Un sticker de « Mes stickers » se sert :
 *  - à son PROPRIÉTAIRE ;
 *  - au lecteur d'un MESSAGE qui le cite, sous la règle des pièces jointes (`resolveMessageReadVerdict` :
 *    participation admise, plancher d'historique, vie du message, échéance de CE lecteur) — un ex-membre,
 *    un banni, un message rappelé ou expiré ne lisent rien ;
 *  - à l'audience d'une PUBLICATION (ou d'un commentaire de publication) qui le cite, sous la loi de la
 *    publication (`canUserConsumePost`) — supprimée, retirée par la modération, expirée : rien ;
 *  - à personne d'autre.
 *
 * Un sticker retiré par la modération (`moderationHiddenAt`) n'est servi à PERSONNE, propriétaire compris :
 * c'est la parité avec une pièce jointe masquée. Un sticker que son propriétaire a retiré de sa bibliothèque
 * (`deletedAt`) reste lisible par ceux qu'une citation y autorise — un message garde ce qu'il a montré — mais
 * plus par son propriétaire au titre de la propriété.
 *
 * Les citations se lisent par `UserStickerCitations.readersOf`, bornées : la loi examine les plus récentes,
 * jamais une liste illimitée. Un refus ne dit jamais pourquoi : l'appelant rend le même 404 qu'à un inconnu.
 */
import type { PrismaClient, PostVisibility } from '@meeshy/shared/prisma/client';
import { resolveMessageReadVerdict } from '../attachments/attachmentReadVerdict';
import { ADMITTED_FILE_READER_WHERE } from '../attachments/fileReaderAdmission';
import { canUserConsumePost, type PostAclPrisma } from '../posts/postVisibility';
import { NOT_DELETED } from '../posts/softDelete';
import type { StickerReader } from './stickerFileSignature';
import type { StickerCitationReads } from './UserStickerCitations';

export type StickerReadPrisma = PostAclPrisma &
  Pick<PrismaClient, 'message' | 'participant' | 'messageStatusEntry' | 'conversationShareLink' | 'post' | 'postComment'>;

/** Ce que la loi lit d'un sticker : sa ligne, son propriétaire, et ce que la modération en a fait. */
export type ReadableStickerRow = {
  readonly id: string;
  readonly userId: string;
  readonly moderationHiddenAt?: Date | null;
};

/** Combien de messages cités, dans les conversations où le lecteur est ADMIS, la loi rejoue au plus. */
export const STICKER_READ_MESSAGE_PROBES = 5;

/** Combien de publications citantes la loi confronte au plus : une adresse rejouée ne fait pas lire 500 publications. */
export const STICKER_READ_POST_PROBES = 10;

const POST_ACL_SELECT = {
  id: true,
  authorId: true,
  visibility: true,
  visibilityUserIds: true,
  expiresAt: true,
  communityId: true,
  deletedAt: true,
  moderationHiddenAt: true,
} as const;

type CitedPost = {
  readonly id: string;
  readonly authorId: string;
  readonly visibility: PostVisibility;
  readonly visibilityUserIds: string[];
  readonly expiresAt: Date | null;
  readonly communityId: string | null;
  readonly deletedAt: Date | null;
  readonly moderationHiddenAt: Date | null;
};

const readerColumns = (reader: StickerReader): { readonly userId: string } | { readonly participantId: string } =>
  reader.kind === 'user' ? { userId: reader.userId } : { participantId: reader.participantId };

const live = (at: Date | null | undefined): boolean => at === null || at === undefined;

async function readsACitingMessage(
  prisma: StickerReadPrisma,
  messages: readonly { readonly conversationId: string; readonly messageId: string }[],
  reader: StickerReader,
  now: Date,
): Promise<boolean> {
  if (messages.length === 0) return false;
  const conversationIds = [...new Set(messages.map((message) => message.conversationId))];
  const memberships = await prisma.participant.findMany({
    where: {
      conversationId: { in: conversationIds },
      ...(reader.kind === 'user' ? { userId: reader.userId } : { id: reader.participantId }),
      ...ADMITTED_FILE_READER_WHERE,
    },
    select: { conversationId: true },
  });
  const mine = new Set(memberships.map((membership) => membership.conversationId));
  const probes = messages.filter((message) => mine.has(message.conversationId)).slice(0, STICKER_READ_MESSAGE_PROBES);
  for (const probe of probes) {
    const verdict = await resolveMessageReadVerdict(prisma, { messageId: probe.messageId, reader: readerColumns(reader), now });
    if (verdict === 'allow') return true;
  }
  return false;
}

async function readsACitingPost(
  prisma: StickerReadPrisma,
  citations: readonly { readonly postId: string; readonly commentId: string | null }[],
  reader: StickerReader,
  now: Date,
): Promise<boolean> {
  if (citations.length === 0) return false;
  const commentIds = citations.map((citation) => citation.commentId).filter((id): id is string => id !== null);
  const liveCommentPost =
    commentIds.length === 0
      ? new Map<string, string>()
      : new Map(
          (await prisma.postComment.findMany({ where: { id: { in: commentIds }, deletedAt: NOT_DELETED }, select: { id: true, postId: true } })).map(
            (comment) => [comment.id, comment.postId] as const,
          ),
        );
  // Un commentaire ne cite pour une publication que s'il lui APPARTIENT : la publication se lit en base.
  const postIds = [
    ...new Set(
      citations
        .filter((citation) => citation.commentId === null || liveCommentPost.get(citation.commentId) === citation.postId)
        .map((citation) => citation.postId),
    ),
  ].slice(0, STICKER_READ_POST_PROBES);
  if (postIds.length === 0) return false;

  const posts: readonly CitedPost[] = await prisma.post.findMany({ where: { id: { in: postIds } }, select: POST_ACL_SELECT });
  const servable = posts.filter(
    (post) => live(post.deletedAt) && live(post.moderationHiddenAt) && (post.expiresAt === null || post.expiresAt.getTime() > now.getTime()),
  );
  const viewerId = reader.kind === 'user' ? reader.userId : undefined;
  for (const post of servable) {
    if (await canUserConsumePost(prisma, post, viewerId)) return true;
  }
  return false;
}

export async function mayReadUserSticker(
  prisma: StickerReadPrisma,
  citations: StickerCitationReads,
  input: { readonly sticker: ReadableStickerRow; readonly reader: StickerReader; readonly ownerStillKeepsIt: boolean; readonly now: Date },
): Promise<boolean> {
  const { sticker, reader, now } = input;
  if (!live(sticker.moderationHiddenAt)) return false;
  if (reader.kind === 'user' && reader.userId === sticker.userId && input.ownerStillKeepsIt) return true;

  const cited = await citations.readersOf(sticker.id);
  if (await readsACitingMessage(prisma, cited.messages, reader, now)) return true;
  return readsACitingPost(prisma, cited.posts, reader, now);
}
