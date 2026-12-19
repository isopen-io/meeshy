/**
 * Qui est prévenu d'un commentaire neuf — extrait de `comments.ts` (budget de
 * taille, #9584), à l'identique : mentions d'abord (elles priment), puis
 * l'auteur du commentaire parent ou du post, puis l'éventail des stories.
 * `postId` / `post` sont le post où le commentaire est RANGÉ.
 *
 * Sous une republication simple (#9584), `audience` dit qui peut LIRE le fil —
 * la republication ET l'original, blocages compris : tout destinataire (mention,
 * auteur du parent, auteur du post) passe par lui avant que rien ne parte, une
 * mention refusée n'est pas même persistée, et l'éventail des stories — dont
 * les destinataires ne sont pas énumérables ici — ne part pas.
 *
 * Une mention ne nomme que ce que `reachablePostMentions` admet pour le
 * commentateur (#24762) : ni un compte en relation de blocage avec lui, ni un
 * compte caché hors du contexte du post. Rend les comptes ÉCRITS — la seule
 * liste dont la route puisse servir les noms.
 */

import type { FastifyInstance } from 'fastify';
import type { Post } from '@meeshy/shared/prisma/client';
import type { MentionService } from '../../services/MentionService';
import type { ThreadAudience } from '../../services/posts/commentHome';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { PostMentionReachPrisma } from '../../services/posts/postMentionReach';
import { nameableInComment } from '../../services/posts/commentMentions';

type CommentedPost = Pick<Post, 'authorId' | 'type' | 'createdAt' | 'expiresAt' | 'visibility' | 'visibilityUserIds' | 'communityId'>;

export async function notifyCommentAdded(params: {
  readonly fastify: FastifyInstance;
  readonly prisma: PostMentionReachPrisma;
  readonly mentionService: Pick<MentionService, 'extractMentions' | 'resolveUsernames' | 'createCommentMentions'>;
  readonly commenterId: string;
  readonly commentId: string;
  readonly postId: string;
  readonly post: CommentedPost | null | undefined;
  /** Les auteurs du fil (post rangé, original d'une republication) : mentionnables même cachés. */
  readonly contextAuthorIds: readonly (string | null | undefined)[];
  readonly content: string | undefined;
  readonly parentId: string | undefined;
  readonly audience?: ThreadAudience;
  /** #23325 — le sticker RANGÉ du commentaire : chaque bannière dit « Sticker ». */
  readonly sticker?: MessageSticker | null;
}): Promise<readonly string[]> {
  const { fastify, mentionService, commenterId, commentId, postId, post, content, parentId } = params;
  const commentSticker = params.sticker ?? null;
  const audience = params.audience ?? null;
  const mayReceive = async (recipientId: string): Promise<boolean> => audience === null || audience(recipientId);
  const notifService = fastify.notificationService;

  // Mention persistence + notifications (Phase 2B) — resolved FIRST so the
  // mentioned users can be excluded from the lower-priority recipient buckets
  // (priority: user_mentioned > comment_reply > post_comment > story_new_comment
  // > story_thread_reply > friend_story_comment). Sans cette résolution amont,
  // répondre à un commentaire EN mentionnant son auteur lui envoyait DEUX
  // notifications (user_mentioned + comment_reply) au lieu de la seule mention.
  let mentionedUserIds: string[] = [];
  // Le commentaire parent est lu AVANT les mentions : son auteur est prévenu de
  // cette réponse quoi qu'il arrive, le nommer n'est donc pas pousser une
  // notification à un inconnu (#14168).
  const parentComment = parentId && notifService
    ? await fastify.prisma?.postComment
        ?.findUnique({ where: { id: parentId }, select: { authorId: true, content: true } })
        .catch(() => null)
    : null;
  // `post` conditionne le lot : c'est lui qui porte l'audience. Sans lui, on
  // ne peut pas établir qui a le droit d'être prévenu — donc on ne prévient
  // personne, plutôt que de pousser un extrait à l'aveugle.
  if (content && notifService && post) {
    const named = await nameableInComment({
      prisma: params.prisma,
      mentionService,
      postId,
      authorId: commenterId,
      content,
      contextAuthorIds: params.contextAuthorIds,
    }).catch((error: unknown): readonly string[] => {
      enhancedLogger.warn('[notifyCommentAdded] mention reach unreadable — naming nobody', { error });
      return [];
    });
    const admitted = await Promise.all(named.map((id) => mayReceive(id)));
    mentionedUserIds = named.filter((_id, index) => admitted[index]);

    if (mentionedUserIds.length > 0) {
      await mentionService.createCommentMentions(commentId, mentionedUserIds)
        .catch(err => enhancedLogger.error('comment mention persistence failed', err));

      notifService.createCommentMentionNotificationsBatch({
        commentId,
        postId,
        commenterId,
        mentionedUserIds,
        commentExcerpt: content || undefined,
        commentSticker,
        // Discriminant d'entité → surface ouverte au tap côté client.
        postType: post?.type as 'POST' | 'STORY' | 'MOOD' | 'STATUS' | 'REEL' | undefined,
        // Un commentaire n'a pas d'audience propre : il hérite de celle du
        // post. Sans ce passage, nommer quelqu'un hors audience lui
        // poussait un extrait du commentaire — donc du fil d'un post qu'il
        // n'a pas le droit d'ouvrir.
        postAuthorId: post.authorId,
        visibility: post.visibility,
        visibilityUserIds: post.visibilityUserIds ?? [],
        communityId: post.communityId ?? null,
        directlyAddressedUserIds: parentId
          ? (parentComment?.authorId ? [parentComment.authorId] : [])
          : [post.authorId],
      }).catch(err => enhancedLogger.error('comment mention notification failed', err));
    }
  }

  // Notify post author (or parent comment author for replies) — but SKIP a
  // recipient already mentioned above: la mention (user_mentioned) prime sur
  // comment_reply / post_comment pour un même destinataire.
  if (notifService) {
    if (parentId) {
      // Reply to a comment — notify the parent comment author. Le contenu
      // du commentaire parent voyage en subtitle (« En réponse à « … » »)
      // pour que le destinataire sache À QUOI on lui répond.
      if (parentComment?.authorId && !mentionedUserIds.includes(parentComment.authorId) && (await mayReceive(parentComment.authorId))) {
        notifService.createCommentReplyNotification({
          actorId: commenterId,
          postId,
          commentAuthorId: parentComment.authorId,
          commentId,
          parentCommentId: parentId,
          replyPreview: content,
          commentSticker,
          parentCommentPreview: parentComment.content ?? undefined,
          // Précise « sur votre story/réel/… » + date côté client (du JJ/MM/AAAA HH:MM).
          postType: post?.type as 'POST' | 'STORY' | 'MOOD' | 'STATUS' | 'REEL' | undefined,
          postCreatedAt: post?.createdAt ?? undefined,
          postExpiresAt: post?.expiresAt ?? undefined,
        }).catch((err) => enhancedLogger.warn('[POST /posts/:postId/comments]: notify comment reply failed', { err }));
      }
    } else if (post?.authorId && post.type !== 'STORY' && !mentionedUserIds.includes(post.authorId) && (await mayReceive(post.authorId))) {
      // Top-level comment on a regular post/mood/status — notify the
      // author with the typed subtitle. Pour une STORY, l'auteur est
      // notifié par le bucket story_new_comment du fan-out ci-dessous
      // (avant ce gate, il recevait DEUX notifications pour le même
      // commentaire : post_comment + story_new_comment).
      notifService.createPostCommentNotification({
        actorId: commenterId,
        postId,
        postAuthorId: post.authorId,
        commentId,
        commentPreview: content,
        commentSticker,
        postType: post.type as 'POST' | 'STORY' | 'MOOD' | 'STATUS' | 'REEL',
        postCreatedAt: post.createdAt ?? undefined,
        postExpiresAt: post.expiresAt ?? undefined,
      }).catch((err) => enhancedLogger.warn('[POST /posts/:postId/comments]: notify post comment failed', { err }));
    }
  }

  // Story comment fan-out notifications (Phase 1D)
  // mentionedUserIds: ceux que la mention prévient réellement ne reçoivent qu'elle (#14168)
  if (notifService && post?.authorId && !parentId && audience === null) {
    notifService.createStoryCommentNotificationsBatch({
      postId,
      commentId,
      storyAuthorId: post.authorId,
      commenterId,
      commentExcerpt: content || undefined,
      commentSticker,
      postType: post.type as 'STORY' | 'POST' | 'MOOD' | 'STATUS' | 'REEL',
      postCreatedAt: post.createdAt ?? undefined,
      postExpiresAt: post.expiresAt ?? undefined,
      mentionedUserIds,
      // Passée BRUTE : un `?? 'PUBLIC'` ici rétablirait, un étage plus haut
      // et hors de vue du build, le défaut permissif que le paramètre vient
      // de perdre. Une visibilité absente doit restreindre, pas ouvrir.
      visibility: post.visibility,
      visibilityUserIds: post.visibilityUserIds ?? [],
      communityId: post.communityId ?? null,
    }).catch(err => enhancedLogger.error('story comment notification fan-out failed', err));
  }

  return mentionedUserIds;
}
