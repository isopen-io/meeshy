import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { MentionedUser } from '@meeshy/shared/types';

import { resolveMentionedUsers, type MentionService } from '../MentionService';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { reachablePostMentions, type PostMentionReachPrisma } from './postMentionReach';

/**
 * Les mentions d'un commentaire de publication (#24762).
 *
 * Un commentaire n'ÉCRIT, ne NOTIFIE et ne SERT que les comptes que
 * `reachablePostMentions` admet pour son auteur — la loi de portée des posts
 * (#24657) : ni un compte en relation de blocage avec lui, ni un compte caché
 * qu'il ne peut pas trouver hors du contexte du post. Les lectures servent la
 * liste ÉCRITE (`CommentMention`), jamais une relecture du texte : taper
 * « @pseudo » ne fait plus dire au serveur qui se cache derrière.
 */

export type CommentMentionNamer = Pick<MentionService, 'extractMentions' | 'resolveUsernames'>;

export type CommentMentionWriter = CommentMentionNamer & Pick<MentionService, 'createCommentMentions'>;

export type CommentMentionReadPrisma = Pick<PrismaClient, 'commentMention' | 'user'>;

type NameableParams = {
  readonly prisma: PostMentionReachPrisma;
  readonly mentionService: CommentMentionNamer;
  readonly postId: string;
  readonly authorId: string;
  readonly content: string;
  /** Les auteurs du fil (post rangé, original d'une republication) : dans le contexte sans y intervenir. */
  readonly contextAuthorIds: readonly (string | null | undefined)[];
  readonly alreadyNamed?: ReadonlySet<string>;
};

/**
 * Les comptes NOUVEAUX que le texte nomme et que l'auteur a le droit de nommer.
 * Une lecture de portée en échec LÈVE : l'appelant s'abstient, il ne nomme personne.
 */
export async function nameableInComment(params: NameableParams): Promise<readonly string[]> {
  const handles = params.mentionService.extractMentions(params.content);
  if (handles.length === 0) return [];

  const resolved = await params.mentionService.resolveUsernames(handles);
  const alreadyNamed = params.alreadyNamed ?? new Set<string>();
  const entrants = [...new Set([...resolved.values()].map((user) => user.id))].filter((id) => !alreadyNamed.has(id));
  if (entrants.length === 0) return [];

  const reachable = await reachablePostMentions(params.prisma, {
    postId: params.postId,
    authorId: params.authorId,
    candidateIds: entrants,
    contextIds: params.contextAuthorIds.filter((id): id is string => typeof id === 'string' && id.length > 0),
  });
  return entrants.filter((id) => reachable.has(id));
}

/**
 * À l'édition, écrit les entrants joignables. Une personne DÉJÀ nommée n'est
 * pas rejugée : la retirer sur une correction de frappe faite ailleurs serait
 * une modification que l'auteur n'a pas faite (même règle que les posts).
 */
export async function recordEditedCommentMentions(
  params: Omit<NameableParams, 'prisma' | 'mentionService' | 'alreadyNamed'> & {
    readonly prisma: PostMentionReachPrisma & Pick<PrismaClient, 'commentMention'>;
    readonly mentionService: CommentMentionWriter;
    readonly commentId: string;
  }
): Promise<void> {
  if (params.mentionService.extractMentions(params.content).length === 0) return;
  try {
    const previous = await params.prisma.commentMention.findMany({
      where: { commentId: params.commentId },
      select: { mentionedUserId: true },
    });
    const entrants = await nameableInComment({
      ...params,
      alreadyNamed: new Set(previous.map((row) => row.mentionedUserId)),
    });
    if (entrants.length > 0) await params.mentionService.createCommentMentions(params.commentId, [...entrants]);
  } catch (error) {
    enhancedLogger.warn('[commentMentions] edited comment mentions skipped — reach unreadable', { error });
  }
}

/** Décrit (nom, avatar) les comptes ÉCRITS que les textes nomment encore. */
export async function describeNamedInComments(
  prisma: Pick<PrismaClient, 'user'>,
  contents: readonly string[],
  userIds: readonly string[]
): Promise<MentionedUser[]> {
  if (userIds.length === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(userIds)] } },
    select: { username: true },
  });
  return resolveMentionedUsers(prisma, contents, { validated: users.map((user) => user.username) });
}

/**
 * `meta.mentionedUsers` d'une page de commentaires : la liste ÉCRITE de ces
 * commentaires. Une page sans « @ » ne lit rien ; une lecture en échec ne sert
 * aucun nom — un nom en moins n'est qu'une décoration absente.
 */
export async function servedCommentMentions(
  prisma: CommentMentionReadPrisma,
  comments: ReadonlyArray<{ readonly id: string; readonly content?: string | null }>
): Promise<MentionedUser[]> {
  const named = comments.filter((comment) => comment.content?.includes('@'));
  if (named.length === 0) return [];
  try {
    const rows = await prisma.commentMention.findMany({
      where: { commentId: { in: named.map((comment) => comment.id) } },
      select: { mentionedUserId: true },
    });
    return await describeNamedInComments(
      prisma,
      named.map((comment) => comment.content ?? ''),
      rows.map((row) => row.mentionedUserId)
    );
  } catch (error) {
    enhancedLogger.warn('[commentMentions] served mentions unreadable — serving none', { error });
    return [];
  }
}
