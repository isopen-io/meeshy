import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Post } from '@meeshy/shared/types/post';
import { UnifiedAuthRequest, requirePublishingGrace, createUnifiedAuthMiddleware } from '../../middleware/auth';
import { PostService } from '../../services/PostService';
import { NOT_DELETED } from '../../services/posts/softDelete';
import { decideContentRemoval, MODERATION_REASON_MESSAGE, notifyContentRemoved, removedPostContentType } from '../../services/moderation/contentRemoval';
import { wasDeletedForReader } from '../../services/posts/deletedForReader';
import { withViewerPoints } from '../../services/engagement/viewerPostPoints';
import { PostTranslationService } from '../../services/posts/PostTranslationService';
import {
  runPublicationEffects,
  servePublishedPost,
  finalReferences,
  hoistLocation,
  hoistTrackingLinks,
  type PublishedPostRow,
  type PublishedPostType,
} from './publication';
import { mediaIdsMaxFor, storyLimitFromIssues } from './storyLimits';
import { CreatePostSchema, UpdatePostSchema, TranslatePostSchema, PostParams, PublishAttachmentSchema, postIdParamsSchema } from './types';
import { MediaService } from '../../services/MediaService';
import {
  publishStoryAlsoAsReel,
  ReelCompanionNotQualifiedError,
  REEL_NOT_QUALIFIED,
  ALSO_AS_REEL_REQUIRES_STORY,
} from '../../services/posts/storyReelCompanion';
import {
  planAttachmentPublication,
  postMediaFieldsFromAttachment,
  defaultVisibilityForPostType,
} from '../../services/posts/publishAttachment';
// Les prédicats PARTAGÉS de protection — les mêmes qui gouvernent la bannière de
// notification (cycle 125). La protection se lit aux DEUX niveaux : le message
// parent (`protectedPreview`, où vit une vraie vue unique / flou / éphémère /
// chiffré) et la pièce jointe (`maskedAttachment`). Les réutiliser, plutôt que
// de réécrire la règle, garantit qu'un post publié ne fuit pas ce qu'un push
// masque.
import { protectedPreview, maskedAttachment } from '../../services/notifications/notification-preview';
import { contentExitLawOfSource } from '@meeshy/shared/utils/content-exit-law';
import { openedByHistory } from '../../services/messaging/messageReadAccess';
import { canAccessConversation } from '../conversations/utils/access-control';
import { mayServePostToAnonymous } from './anonymousPostGate';
import { noteRepostInteraction, notifyRepostedAuthor, readRepostedSource, repostedAuthorToNotify } from './repostedAuthorNotification';
import { audienceChangeVerdict, mayRepostSource } from '../../services/posts/moderationHold';
import { AudienceListRequiredError, RepostAudienceWideningError } from '../../services/posts/repostEditAudience';
import { sendSuccess, sendUnauthorized, sendBadRequest, sendNotFound, sendForbidden, sendInternalError, sendError } from '../../utils/response';
import { rejectBelowAppVersionFloor as rejectBelowFloor } from '../../middleware/app-version-floor';
import { issuesServies } from '../../utils/zod-issue-schema';
import { MentionService } from '../../services/MentionService';
import { reconcilePostMentions } from '../../services/posts/postMentions';
import {
  withMentions,
  graftReferences,
  projectReferencesForViewer,
} from '../../services/posts/postReferences';
import { HashtagService } from '../../services/HashtagService';
import { EngagementService } from '../../services/engagement/EngagementService';
import {
  createSocialTranslateRateLimitConfig,
  createPostWriteRateLimitPreHandler,
  createSharedWriteRateLimitPreHandler,
} from './socialRateLimit';
import { withMutationVerdict } from '../../utils/withMutationLog';
import { answered, mutationRefusal } from '../mutation-refusal';
import { SecuritySanitizer } from '../../utils/sanitize.js';
import { parseSharedPlace, type SharedPlace } from '../../services/location/sharedPlace';
import { WIRE_BROADCAST } from '../../services/posts/storyEffectsV3';
import { admitCanvasStickerRefsOrRefuse, rejectNonV3StoryEffects, rejectUnclaimedCanvasMedia } from './canvasWriteGuards';
import { broadcastPostRemoval } from '../../socketio/broadcastPostRemoval';
import { announceCitedPostWithdrawal } from '../../socketio/announceCitedPostWithdrawal';
import { reevaluatePostRoomsAfterEdit } from '../../socketio/postRoomAccess';
import { logError, logWarn } from '../../utils/logger.js';
import { isBlockedWithAny } from '../../utils/blocking';
import { mayPublishInCommunity } from '../../services/posts/communityFeed';
import { MEDIA_NOT_CLAIMED, MediaNotClaimedError } from '../../services/posts/unpublishableMedia';
import { OnlyUnlinkedBudgetRefused, refuseOnlyUnlinkedBudget, releaseOnlyUnlinkedBudget } from './onlyUnlinkedBudget';
import { withOnlyUnlinkedBudget } from './onlyUnlinkedBudgetOnCreate';
import { spendOnlyUnlinkedBudgetOnEdit } from './onlyUnlinkedBudgetOnEdit';

/**
 * Écriture stricte de `storyEffects` (spec §C3, O15) — DERRIÈRE
 * `CANVAS_V3_WRITE_STRICT` (env, défaut OFF : le merge du lot A est inerte à
 * l'écriture, l'armement est un acte de déploiement postérieur aux trois
 * écrivains v3). Drapeau armé, deux refus DISTINCTS :
 * - blob SANS `v:3` (client du passé) ⇒ 426 UPGRADE_REQUIRED, `minVersion` et
 *   `storeUrl` à la racine — `storeUrl` résolu par `X-App-Platform`
 *   (`android` ⇒ Play Store, sinon App Store) ;
 * - blob AVEC `v:3` invalide (client neuf cassé — l'inviter à se mettre à
 *   jour serait un mensonge) ⇒ 400 CANVAS_INVALID + `issues`.
 * Rend `true` si une réponse d'erreur est partie (l'appelant sort).
 */
function rejectInvalidBody(reply: FastifyReply, issues: ReadonlyArray<object>): void {
  const limit = storyLimitFromIssues(issues);
  const served = issuesServies(issues.slice(0, 5));
  logWarn(reply.log, `[${reply.request.method} ${reply.request.routeOptions.url}] body refused: ${JSON.stringify(served)}`);
  sendBadRequest(reply, 'Invalid request', {
    code: 'VALIDATION_ERROR',
    details: { issues: served, ...(limit ? { storyLimit: limit.code, limit: limit.max } : {}) },
  });
}

/**
 * Plancher `X-App-Version` (spec §C3, O2) — la porte d'en-tête ne juge que
 * les requêtes qui EN PORTENT UN : l'ABSENCE passe TOUJOURS (le web est
 * exempt — R6 — et les vieux binaires sont attrapés par le FORMAT, la garde
 * d'à côté, jamais par un en-tête qu'ils n'envoient pas). Portée : les
 * créations à scène (`storyEffects` présent OU `type === 'STORY'`). Plancher
 * vide (défaut) = porte désarmée — elle sert les ruptures FUTURES.
 * Rend `true` si le 426 est parti (l'appelant sort).
 */
function rejectBelowAppVersionFloor(
  request: FastifyRequest,
  reply: FastifyReply,
  data: { storyEffects?: unknown; type?: string }
): boolean {
  if (data.storyEffects == null && data.type !== 'STORY') return false;
  return rejectBelowFloor(request, reply);
}

/*
 * `sanitizeMediaCaptions` vivait ICI, et n'était appelée par personne (#4055).
 *
 * Elle est SUPPRIMÉE, pas rebranchée : l'assainissement des deux colonnes de
 * texte par média a rejoint `PostService.applyMediaText`, leur point de passage
 * obligé avant la base. La garder à la route en aurait fait une seconde règle
 * pour la même question — et celle-ci ne couvrait que `caption`, laissant `alt`
 * sans garde alors que les deux partagent déjà leur écriture.
 *
 * Ce qu'elle laisse comme leçon : une garde MORTE est pire qu'une garde
 * absente. L'absence se cherche ; la présence rassure.
 */

export function registerCoreRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  requiredAuth: any,
  // #9149 — la porte d'un LIEN PARTAGÉ : `GET /posts/:postId` laisse entrer un
  // visiteur sans compte, que `anonymousPostGate` juge. Absente, la route reste
  // fermée comme avant (fail-closed) : seul `postRoutes` la câble.
  optionalAuth: ReturnType<typeof createUnifiedAuthMiddleware> = requiredAuth
) {
  const postService = new PostService(prisma);
  type CreatedPost = Awaited<ReturnType<typeof postService.createPost>>;
  // Les octets que « aussi en réel » COPIE (#9476) — la même interface que
  // l'instantané de republication (`MediaStorage`).
  const companionStorage = new MediaService();
  // #4147 critère 2 — seau PARTAGÉ avec POST /posts/:postId/repost
  // (interactions.ts, sa PROPRE instance de ce même preHandler) :
  // `config.rateLimit` ne PEUT PAS le faire (chaque route qui le déclare
  // reçoit son propre "child store", namespacé par sa méthode+URL — cf.
  // socialRateLimit.ts, en-tête). Le partage réel vient de la CLÉ Redis
  // (`social:write:create:{userId}`, verbatim, calculée pareil des deux
  // côtés) — pas de l'identité de la fermeture, qui peut légitimement
  // différer par fichier. Une seule instance ICI, réutilisée par les deux
  // routes créatrices ci-dessous, pour ne construire le preHandler qu'une
  // fois par démarrage plutôt qu'à chaque enregistrement de route.
  const sharedWriteRateLimit = createSharedWriteRateLimitPreHandler();
  const mentionService = new MentionService(prisma);
  const hashtagService = new HashtagService(prisma);
  const engagementService = new EngagementService(prisma);

  /**
   * Le corps de la PUBLICATION vit dans `./publication` (#4151) — un noyau
   * unique, appelé par `POST /posts` et `POST /posts/from-attachment`. Ce qui
   * reste ici est ce qui DIFFÈRE : la porte, la validation de son corps, et la
   * décision de quelle ligne écrire. L'ÉDITION garde son propre chemin (elle
   * réconcilie plutôt qu'elle ne crée) et n'emprunte au noyau que la relecture
   * des références et la composition de la réponse.
   */
  const publicationContext = { fastify, prisma, mentionService, hashtagService, engagementService };

  // POST /posts — Create a new post
  //
  // Per-route bodyLimit 1MB : suffisant pour content (5KB max) + storyEffects
  // (`STORY_EFFECTS_MAX_BYTES`, 768KB, via StoryEffectsSchema refine) + autres champs.
  // Le bodyLimit global serveur (50MB) reste actif pour les routes d'upload
  // audio/TUS qui en ont besoin ; ici on durcit avant que Zod parse, évite
  // le DoS où un attaquant force 50MB de JSON à parser (CPU/RAM).
  /**
   * Publier une pièce jointe reçue en conversation — sans la retélécharger.
   *
   * La feuille de partage offre les conversations ET les destinations publiques.
   * Le fichier existe déjà sur le stockage : le faire redescendre chez le client
   * pour le remonter paierait deux fois la bande passante d'un octet immobile.
   *
   * Le fichier est DUPLIQUÉ, jamais partagé : un `PostMedia` pointant sur le
   * fichier d'un `MessageAttachment` ferait de la suppression du post une
   * suppression DANS la conversation — `reclaimMediaRowBytes` n'interroge que
   * la table `Sound` avant d'effacer des octets, et les pièces jointes n'y
   * figurent pas.
   */
  // Publier depuis une pièce jointe EST une création de post : même budget
  // PARTAGÉ que POST /posts et POST /posts/:postId/repost
  // (`sharedWriteRateLimit`, cf. définition ci-dessus).
  fastify.post('/posts/from-attachment', {
    // #8476 — même porte de publication que POST /posts ci-dessous.
    preValidation: [requiredAuth, requirePublishingGrace],
    preHandler: [sharedWriteRateLimit],
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const parsed = PublishAttachmentSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendBadRequest(reply, 'Invalid request', { code: 'VALIDATION_ERROR' });
      }
      const publication = parsed.data;
      const authorId = authContext.registeredUser.id;

      // Le type DEMANDÉ, pas celui de la ligne : `createPost` peut dégrader un réel.
      let plannedType: PublishedPostType = 'POST';
      // #8682 — les gardes vivent DANS l'op : un rejeu resert la publication
      // déjà faite sans rejuger la pièce, dont le message a pu partir depuis,
      // et un refus libère la clé (`answered`).
      const { result: post, replayed } = await withMutationVerdict<CreatedPost>({
        request,
        fastify,
        userId: authorId,
        kind: 'publishAttachment',
        replayCost: 'diverges',
        op: publishAttachment,
        onDuplicate: async (resultId) => (await postService.getPostById(resultId, authorId)) as unknown as (CreatedPost & { id: string }) | null,
      });
      if (replayed) {
        return sendSuccess(reply, await servePublishedPost({
          post: post as unknown as Record<string, unknown>,
          references: undefined, request, prisma,
        }), { statusCode: 201 });
      }

      // Le CORPS de la publication — le noyau partagé avec `POST /posts`
      // (#4151). Il porte tout ce qui suit l'écriture : Prisme, mentions,
      // relecture des références, diffusion, hashtags, éventail d'amis, et la
      // composition du corps servi. La charge de from-attachment n'a ni canal
      // `mentions` déclaré ni effets de scène — seul le TEXTE de la légende
      // nomme, d'où les deux `undefined`.
      const served = await runPublicationEffects({
        ...publicationContext,
        request,
        post: post as unknown as PublishedPostRow,
        authorId,
        postType: plannedType,
        submittedContent: publication.content,
        storyEffects: undefined,
        declaredMentions: undefined,
        editedInApp: publication.editedInApp,
        porte: 'POST /posts/from-attachment',
      });

      return sendSuccess(reply, served, { statusCode: 201 });

      async function publishAttachment(): Promise<CreatedPost & { id: string }> {
        const attachment = await prisma.messageAttachment.findUnique({
          where: { id: publication.attachmentId },
          select: {
            id: true, messageId: true, mimeType: true, fileUrl: true, thumbnailUrl: true,
            originalName: true, width: true, height: true, duration: true, codec: true, thumbHash: true,
            // Le crédit de la lens (#11327) suit la copie vers le post.
            lensSlug: true,
            audioKind: true,
            // Protection au niveau PIÈCE JOINTE (lue par `maskedAttachment`).
            isViewOnce: true, isBlurred: true, effectFlags: true,
            // Protection au niveau MESSAGE PARENT (lue par `protectedPreview`) —
            // c'est LÀ que vit une vraie vue unique / flou / éphémère / chiffré.
            // Une garde qui ne lisait que la pièce jointe laissait tout cela
            // sortir EN CLAIR vers un post.
            message: { select: {
              conversationId: true,
              // #14242 — `senderId` est un Participant.id : le blocage se lit sur son `userId`.
              sender: { select: { userId: true } },
              conversation: { select: { identifier: true } },
              messageType: true, isViewOnce: true, isBlurred: true, isEncrypted: true,
              effectFlags: true, expiresAt: true, createdAt: true, deletedAt: true,
              // #9572 — la loi de sortie lit la durée ET chaque pièce du message :
              // publier la pièce ordinaire d'un message dont une AUTRE pièce est
              // à vue unique reste une sortie de ce message.
              ephemeralDuration: true,
              attachments: { select: { isViewOnce: true, isBlurred: true, effectFlags: true } },
            } },
          },
        });

        // Le VERDICT de protection, composé par les prédicats partagés aux DEUX
        // niveaux. `protectedPreview` couvre aussi l'éphémère (refusé, cohérent
        // avec la bannière) ; `maskedAttachment` couvre la pièce jointe masquée.
        const mediaProtected =
          protectedPreview({
            messageType: attachment?.message?.messageType ?? null,
            isViewOnce: attachment?.message?.isViewOnce,
            isBlurred: attachment?.message?.isBlurred,
            isEncrypted: attachment?.message?.isEncrypted,
            effectFlags: attachment?.message?.effectFlags,
            expiresAt: attachment?.message?.expiresAt,
          }) !== null
          || maskedAttachment({
            isViewOnce: attachment?.isViewOnce,
            isBlurred: attachment?.isBlurred,
            effectFlags: attachment?.effectFlags,
          })
          // Le verdict « exporter » de la loi de sortie, FERMÉ sur une projection
          // incomplète. Sans message parent, l'appartenance refuse plus bas.
          || (attachment?.message != null && !contentExitLawOfSource(attachment.message).exportable);

        // L'appartenance est établie AVANT de planifier : le plan lui-même refuse
        // sans elle, mais lui donner un verdict d'accès faux le rendrait complice.
        const conversationId = attachment?.message?.conversationId ?? null;
        const isMember = conversationId
          ? await canAccessConversation(
              prisma,
              authContext,
              conversationId,
              attachment?.message?.conversation?.identifier ?? conversationId,
            )
          : false;

        // #26239 — la pièce suit les droits du message qui la porte : cachée au membre par son historique, ou d'un
        // message supprimé, elle n'existe pas pour cette porte. Jugé avant la protection, dont le refus la nommerait.
        const carrier = attachment?.message;
        const unknownToCaller = isMember && carrier != null && (carrier.deletedAt != null
          || (await openedByHistory(prisma, { kind: 'user', userId: authorId }, carrier)) === null);

        const plan = planAttachmentPublication({
          attachment: attachment && !unknownToCaller
            ? { ...attachment, messageId: attachment.messageId ?? null }
            : null,
          callerIsMemberOfConversation: isMember,
          mediaIsProtected: mediaProtected,
          target: publication.target,
        });

        if (plan.ok === false) {
          const { reason } = plan;
          if (reason === 'forbidden') {
            return answered(sendForbidden(reply, 'Not a member of this conversation', { code: 'FORBIDDEN' }));
          }
          if (reason === 'protected-media') {
            return answered(sendBadRequest(reply, 'This media is protected and cannot be published', { code: 'PROTECTED_MEDIA' }));
          }
          if (reason === 'unpublishable-media') {
            return answered(sendBadRequest(reply, 'This media cannot be published', { code: 'UNPUBLISHABLE_MEDIA' }));
          }
          return answered(sendNotFound(reply, 'Attachment not found', { code: 'ATTACHMENT_NOT_FOUND' }));
        }
        // #14242 — publier la pièce d'un expéditeur avec qui un blocage existe se refuse comme une pièce introuvable.
        if (await isBlockedWithAny(prisma, authorId, [attachment?.message?.sender?.userId])) {
          return answered(sendNotFound(reply, 'Attachment not found', { code: 'ATTACHMENT_NOT_FOUND' }));
        }

        const media = new MediaService();
        const duplicated = await media.duplicate(plan.plan.attachment.fileUrl);
        const duplicatedThumbnail = plan.plan.attachment.thumbnailUrl
          ? (await media.duplicate(plan.plan.attachment.thumbnailUrl)).fileUrl
          : null;

        const postMedia = await prisma.postMedia.create({
          data: postMediaFieldsFromAttachment({
            attachment: { ...plan.plan.attachment, messageId: plan.plan.attachment.messageId },
            duplicated,
            duplicatedThumbnailUrl: duplicatedThumbnail,
            uploaderId: authorId,
          }),
        });

        const postType = plan.plan.postType;
        plannedType = postType as PublishedPostType;
        return await postService.createPost(
          {
            type: postType,
            // La visibilité par défaut SUIT le type : une STORY tombe sur FRIENDS
            // (parité avec `POST /posts`), tout le reste sur PUBLIC. Une constante
            // unique rendait toute story publiée depuis un partage PUBLIQUE.
            visibility: publication.visibility ?? defaultVisibilityForPostType(postType),
            content: publication.content
              ? SecuritySanitizer.sanitizeText(publication.content)
              : undefined,
            mediaIds: [postMedia.id],
          },
          authorId,
        ) as CreatedPost & { id: string };
      }
    } catch (error) {
      if (mutationRefusal(reply, error, 'Post')) return;
      return sendInternalError(reply, 'Failed to publish attachment', { code: 'PUBLISH_FAILED' });
    }
  });

  // #4147 critère 2 & témoin dédié (social-write-rate-limit.test.ts) : ce
  // seau (`social:write:create:{userId}`) est PARTAGÉ avec
  // POST /posts/from-attachment ci-dessus et POST /posts/:postId/repost
  // (interactions.ts) — la garde du contournement « créer via repost pour
  // éviter le plafond de création » vit dans ce partage, pas dans un
  // plafond individuel supplémentaire.
  fastify.post('/posts', {
    // #8476 — publier suit le délai de grâce de l'adresse (#8238) ; avant le
    // budget d'écriture partagé pour ne pas le consommer en pure perte.
    preValidation: [requiredAuth, requirePublishingGrace],
    preHandler: [createPostWriteRateLimitPreHandler()],
    bodyLimit: 1 * 1024 * 1024,
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const parsed = CreatePostSchema.safeParse(request.body);
      if (!parsed.success) {
        return rejectInvalidBody(reply, parsed.error.issues ?? []);
      }

      if (rejectBelowAppVersionFloor(request, reply, parsed.data)) {
        return;
      }

      if (rejectNonV3StoryEffects(request, reply, parsed.data.storyEffects)) {
        return;
      }

      if (rejectUnclaimedCanvasMedia(reply, parsed.data.storyEffects, parsed.data.mediaIds)) {
        return;
      }
      // #23142 — les stickers par référence de la scène, prouvés avant toute écriture.
      const canvasStickers = await admitCanvasStickerRefsOrRefuse(reply, prisma, { storyEffects: parsed.data.storyEffects, authorId: authContext.registeredUser.id });
      if (!canvasStickers) return;

      // « Aussi en réel » (#9476) : une STORY originale seulement — une
      // republication désigne les médias de sa SOURCE, et aucun autre type n'a
      // de second format à porter.
      const { alsoAsReel, ...creation } = { ...parsed.data, ...canvasStickers.fields };
      if (alsoAsReel === true && (creation.type !== 'STORY' || creation.repostOfId)) {
        return sendBadRequest(reply, 'alsoAsReel requires an original story', { code: ALSO_AS_REEL_REQUIRES_STORY });
      }
      if (creation.repostOfId?.trim() && !(await mayRepostSource(prisma, creation.repostOfId, authContext.registeredUser.id))) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }
      const authorId = authContext.registeredUser.id;
      // #6379 — publier dans une communauté : ses membres et son créateur seulement, même refus pour tout le reste.
      if (creation.communityId !== undefined && !(await mayPublishInCommunity(prisma, creation.communityId, authorId))) {
        return sendForbidden(reply, 'Not allowed to publish in this community', { code: 'COMMUNITY_POST_FORBIDDEN' });
      }
      let companionReel: (CreatedPost & { id: string }) | undefined;
      // #9603 — le verdict du journal dit si la publication vient d'être
      // écrite ou si elle est REJOUÉE. Rejouée, elle est resservie et rien de
      // ce qui suit la première écriture ne repart : ni crédit, ni diffusion,
      // ni mentions, ni éventail d'amis.
      const { result: post, replayed } = await withMutationVerdict<CreatedPost>({
        request,
        fastify,
        userId: authContext.registeredUser.id,
        kind: 'createPost',
        // `diverges` — voir `ReplayCost` : chaque exécution INSÈRE une ligne.
        // Rejouer sur un résultat disparu fabriquerait un doublon (contenu
        // supprimé qui ressuscite), d'où le 410 rendu par le catch de la route.
        replayCost: 'diverges',
        op: () => withOnlyUnlinkedBudget({
          fastify, prisma, authorId,
          visibility: creation.visibility ?? 'PUBLIC',
          visibilityUserIds: creation.visibilityUserIds,
          repostOfId: creation.repostOfId?.trim(),
        }, publish),
        onDuplicate: async (resultId) => {
          const replayed = await postService.getPostById(resultId, authContext.registeredUser.id);
          return replayed ? (replayed as unknown as CreatedPost & { id: string }) : null;
        },
      });
      function publish(): Promise<CreatedPost & { id: string }> {
        // `detectedLanguage` (#5349) EST désormais une entrée de
        // `PostService.createPost`, persistée sur `Post` (#5422) : sans elle,
        // une traduction demandée après coup (`translateOnDemand`) retombait
        // sur la détection regex du serveur au lieu de la mesure on-device
        // déjà faite à la création. Elle traverse donc par le spread comme le
        // reste de `parsed.data`, au même titre qu'`originalLanguage`.
        const input = {
          ...creation,
          content: creation.content !== undefined ? SecuritySanitizer.sanitizeText(creation.content) : undefined,
          type: creation.type ?? 'POST',
          visibility: creation.visibility ?? (creation.type === 'STORY' ? 'FRIENDS' : 'PUBLIC'),
        };
        if (alsoAsReel !== true) {
          return postService.createPost(input, authorId) as Promise<CreatedPost & { id: string }>;
        }
        // Les DEUX publications, ou aucune. Le journal de mutation retient la
        // STORY (l'id rendu) ; le réel voyage à côté, dans `reel`.
        return publishStoryAlsoAsReel({
          prisma,
          storage: companionStorage,
          createPost: (post, author) => postService.createPost(post, author) as Promise<CreatedPost & { id: string }>,
          retractPost: (postId, author) => postService.deletePost(postId, author, { actorRole: 'USER', reason: 'also-as-reel-rollback' }),
        }, input, authorId).then(({ story, reel }) => {
          companionReel = reel;
          return story;
        });
      }

      // La scène voyage aussi dans le réel compagnon : ses lecteurs citent le sticker au nom de SA publication.
      if (!replayed) await Promise.all([post.id, companionReel?.id].filter((id): id is string => !!id).map((id) => canvasStickers.record(id)));
      if (replayed) {
        return sendSuccess(reply, await servePublishedPost({
          post: post as unknown as Record<string, unknown>,
          references: undefined, request, prisma,
        }), { statusCode: 201 });
      }

      // #10525 — une story ou un mood republié par le composeur passe par ICI,
      // pas par `/repost` : son auteur doit être prévenu de la même façon. La
      // source est relue AVANT le noyau, qui retire son auteur de l'éventail
      // d'amis (« a republié votre story » prime sur « nouvelle story ») ; une
      // relecture qui jette ne défait pas une publication actée (#6524).
      const sourcePostId = (post as { repostOfId?: string | null }).repostOfId ?? null;
      const repostedSource = sourcePostId
        ? await readRepostedSource((id, viewer) => postService.getPostById(id, viewer), sourcePostId, authorId)
            .catch((err: unknown) => {
              logWarn(fastify.log, '[POST /posts]: reposted source read failed', err);
              return null;
            })
        : null;

      // Le CORPS de la publication — le noyau partagé avec
      // `POST /posts/from-attachment` (#4151). Il porte le Prisme, les
      // mentions, la relecture des références, la diffusion, les hashtags,
      // l'éventail d'amis et la composition du corps servi.
      //
      // `postType` est le type DEMANDÉ, pas celui qui a été écrit : la branche
      // de diffusion suit l'intention (`createPost` peut avoir dégradé un REEL
      // non qualifiant en POST, ce qui ne change pas la branche mais changerait
      // le contrat si on lisait la ligne), l'éventail d'amis suit la base.
      const served = await runPublicationEffects({
        ...publicationContext,
        request,
        post: post as unknown as PublishedPostRow,
        authorId: authContext.registeredUser.id,
        postType: (parsed.data.type ?? 'POST') as PublishedPostType,
        submittedContent: parsed.data.content,
        // Le texte d'une story ne vit pas dans sa légende : il vit dans les
        // objets de canevas. Sans ce champ, un `@handle` tapé sur une slide ne
        // nommait personne. Le canvas ENREGISTRÉ, jamais celui de la requête :
        // `createPost` a pu y retirer une puce de crédit indue (#10497).
        storyEffects: (post as { storyEffects?: unknown }).storyEffects,
        // Les nommés que le TEXTE ne porte pas : badge posé sur le canevas
        // d'une story, note sous le contenu, métadonnée silencieuse. Sans ce
        // canal, les nommer imposait d'écrire leur `@handle` dans la légende —
        // une phrase inventée pour satisfaire l'extracteur, visible de tous et
        // traduite par le Prisme comme du contenu d'auteur.
        declaredMentions: parsed.data.mentions,
        // Langue MESURÉE côté composer web (#5349) — voir la note d'en-tête
        // de `runPublicationEffects` pour son rang face à `originalLanguage`.
        detectedLanguage: parsed.data.detectedLanguage,
        editedInApp: parsed.data.editedInApp,
        porte: 'POST /posts',
        repostedAuthorId: repostedAuthorToNotify(repostedSource, authorId),
      });

      if (sourcePostId) {
        noteRepostInteraction(fastify.prisma, { actorId: authorId, source: repostedSource });
        notifyRepostedAuthor(fastify.notificationService, {
          actorId: authorId,
          source: repostedSource,
          sourcePostId,
          repostId: post.id,
          reposterEntourageNotified: true,
        }).catch((err: unknown) => logWarn(fastify.log, '[POST /posts]: notify post repost failed', err));
      }

      if (!companionReel) {
        return sendSuccess(reply, served, { statusCode: 201 });
      }
      // Le réel est une publication à part entière : il passe par le MÊME
      // noyau (Prisme, mentions, diffusion, hashtags, éventail d'amis).
      const servedReel = await runPublicationEffects({
        ...publicationContext,
        request,
        post: companionReel as unknown as PublishedPostRow,
        authorId,
        postType: 'REEL',
        submittedContent: parsed.data.content,
        storyEffects: companionReel.storyEffects,
        declaredMentions: parsed.data.mentions,
        detectedLanguage: parsed.data.detectedLanguage,
        editedInApp: parsed.data.editedInApp,
        porte: 'POST /posts',
      });
      return sendSuccess(reply, { ...served, reel: servedReel }, { statusCode: 201 });
    } catch (error) {
      if (error instanceof ReelCompanionNotQualifiedError) {
        return sendError(reply, 422, 'The composition does not qualify as a reel', { code: REEL_NOT_QUALIFIED });
      }
      if (error instanceof OnlyUnlinkedBudgetRefused) return refuseOnlyUnlinkedBudget(reply, error.verdict);
      if (error instanceof MediaNotClaimedError) return sendBadRequest(reply, 'A requested media is gone - upload it again', { code: MEDIA_NOT_CLAIMED, details: { mediaIds: error.mediaIds } });
      if (error instanceof RepostAudienceWideningError) return sendForbidden(reply, 'A repost cannot be broader than its source', { code: error.code });
      if (mutationRefusal(reply, error, 'Post')) return;
      logError(fastify.log, '[POST /posts] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });

  // GET /posts/:postId — Get post by ID
  fastify.get('/posts/:postId', {
    schema: { params: postIdParamsSchema },
    preValidation: [optionalAuth],
  }, async (request: FastifyRequest<{ Params: PostParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      const viewerUserId = authContext?.registeredUser?.id;
      const { postId } = request.params;

      // #9149 — un visiteur SANS COMPTE (aucune session, ou l'invité d'un lien
      // de conversation) ne lit que ce que `anonymousPostGate` autorise :
      // public, vivant, d'un auteur actif, original compris. Refusé, il reçoit
      // le même 404 qu'une publication inexistante. Si son jeton de compte vient
      // d'être refusé, `reason` le dit (#26161) : cela parle du jeton, qu'il
      // connaît, jamais de la publication ; `code` ne change pas.
      if (viewerUserId === undefined && !(await mayServePostToAnonymous(prisma, postId))) {
        return sendNotFound(reply, 'Post not found', {
          code: 'POST_NOT_FOUND',
          ...(authContext?.credentialRefused ? { details: { reason: 'SESSION_NOT_RECOGNIZED' } } : {}),
        });
      }

      const post = await postService.getPostById(postId, viewerUserId);
      if (!post) {
        const deleted = viewerUserId !== undefined && (await wasDeletedForReader(prisma, postId, viewerUserId));
        return sendNotFound(reply, 'Post not found', { code: deleted ? 'POST_DELETED' : 'POST_NOT_FOUND' });
      }

      reply.header('Cache-Control', 'private, no-cache');

      // `viewerPoints` (#9569) — ce que ce post a rapporté au LECTEUR. Posé
      // ICI et non dans `getPostById` : ce dernier nourrit aussi les réponses
      // d'ÉCRITURE (like, republication, rejeu), qui partent avant que le
      // crédit du geste soit écrit — elles serviraient une valeur périmée
      // qu'un client poserait par-dessus celle de `engagement:post-updated`.
      // Une lecture le sert ; une écriture ne le porte pas.
      const [served] = await withViewerPoints(prisma, viewerUserId, [post]);

      // `getPostById` a déjà aplati ET projeté la racine pour CE lecteur —
      // `withMentions` y est neutre. Ce qu'il reste à faire est l'imbriqué : le
      // post ORIGINAL d'une republication porte, lui, la relation sous son nom
      // de schéma (`repostOfInclude`), et un client ne décode pas
      // `repostOf.postMentions`.
      return sendSuccess(reply, await servePublishedPost({
        post: served as unknown as Record<string, unknown>,
        references: undefined, request, prisma,
      }));
    } catch (error) {
      logError(fastify.log, '[GET /posts/:postId] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });

  // PUT /posts/:postId — Update a post (author only)
  // Per-route bodyLimit 1MB — voir POST /posts pour la justification.
  fastify.put('/posts/:postId', {
    schema: { params: postIdParamsSchema },
    preValidation: [requiredAuth],
    bodyLimit: 1 * 1024 * 1024,
  }, async (request: FastifyRequest<{ Params: PostParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { postId } = request.params;
      const parsed = UpdatePostSchema.safeParse(request.body);
      if (!parsed.success) {
        return rejectInvalidBody(reply, parsed.error.issues ?? []);
      }

      if (rejectNonV3StoryEffects(request, reply, parsed.data.storyEffects)) {
        return;
      }
      const canvasStickers = await admitCanvasStickerRefsOrRefuse(reply, prisma, { storyEffects: parsed.data.storyEffects, authorId: authContext.registeredUser.id });
      if (!canvasStickers) return;

      // Au-delà de dix médias, seul un post STORY est admis : le type est celui du post STOCKÉ, le corps ne le porte pas.
      if ((parsed.data.mediaIds?.length ?? 0) > mediaIdsMaxFor(undefined)) {
        const stored = await prisma.post.findUnique({ where: { id: postId }, select: { type: true } });
        const max = mediaIdsMaxFor(stored?.type);
        if (stored && parsed.data.mediaIds!.length > max) {
          return sendBadRequest(reply, 'Invalid request', { code: 'VALIDATION_ERROR', details: { limit: max } });
        }
      }

      // #10315 — une publication mise hors ligne par la modération ne se
      // rouvre pas par une édition de son auteur, ni une republication au-delà
      // de sa source.
      const audience = await audienceChangeVerdict(prisma, { postId, userId: authContext.registeredUser.id, requestedVisibility: parsed.data.visibility });
      if (audience.refusal === 'held') return sendForbidden(reply, 'This publication is held offline by moderation', { code: 'POST_MODERATION_HELD' });
      if (audience.refusal === 'repost-broader') return sendForbidden(reply, 'A repost cannot be broader than its source', { code: 'REPOST_AUDIENCE_WIDENING' });

      // Lieu à l'édition — tri-état : absent = inchangé, null = retrait,
      // objet = remplacement validé par le MÊME parseSharedPlace que la
      // création (jamais de passthrough du bloc client vers metadata).
      let locationUpdate: SharedPlace | null | undefined;
      if (parsed.data.location !== undefined) {
        if (parsed.data.location === null) {
          locationUpdate = null;
        } else {
          const place = parseSharedPlace(parsed.data.location);
          if (!place) {
            return sendBadRequest(reply, 'Invalid location', { code: 'INVALID_LOCATION' });
          }
          locationUpdate = place;
        }
      }

      // #14105 — débité APRÈS les refus de saisie : un 400 ne coûte rien.
      const onlyBudget = await spendOnlyUnlinkedBudgetOnEdit(fastify, prisma, { postId, authorId: authContext.registeredUser.id, update: parsed.data });
      if (!onlyBudget.allowed) return refuseOnlyUnlinkedBudget(reply, onlyBudget);

      const baseUpdateData = parsed.data.content !== undefined
        ? { ...parsed.data, content: SecuritySanitizer.sanitizeText(parsed.data.content) }
        : parsed.data;
      const sanitizedUpdateData = { ...baseUpdateData, ...canvasStickers.fields, location: locationUpdate };
      // L'écriture porte la condition « pas hors ligne » (`updatePost`) : un retrait posé
      // pendant la requête la fait échouer (P2025), et ce refus se dit comme le verdict.
      const releaseOnlyBudget = () => releaseOnlyUnlinkedBudget({ fastify, authorId: authContext.registeredUser.id, unlinked: onlyBudget.unlinked });
      const post = await postService.updatePost(postId, authContext.registeredUser.id, sanitizedUpdateData).catch(async (error: unknown) => {
        if (parsed.data.visibility !== undefined && parsed.data.visibility !== 'PRIVATE' && (error as { code?: unknown } | null)?.code === 'P2025') return 'held' as const;
        await releaseOnlyBudget();
        throw error;
      });
      if (post === 'held' || !post) await releaseOnlyBudget();
      if (post === 'held') return sendForbidden(reply, 'This publication is held offline by moderation', { code: 'POST_MODERATION_HELD' });
      if (!post) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }
      await canvasStickers.record(postId);
      if (audience.clearsPriorVisibility) {
        await prisma.post.updateMany({
          where: { id: postId, authorId: authContext.registeredUser.id, OR: [{ moderationHiddenAt: null }, { moderationHiddenAt: { isSet: false } }] },
          data: { moderationPriorVisibility: null },
        });
      }

      // Une édition RÉCONCILIE : elle retire les lignes des partants et ne
      // prévient que les entrants. Le bloc qui vivait ici recréait sans jamais
      // supprimer, et renotifiait tout le monde à chaque édition.
      const editedContent = (post as any).content as string | undefined;
      const reconciled = await reconcilePostMentions({
        prisma,
        mentionService,
        notificationService: fastify.notificationService,
        post: {
          id: postId,
          authorId: authContext.registeredUser.id,
          // Discriminant d'entité → surface ouverte au tap côté client.
          type: (post as any).type as 'POST' | 'STORY' | 'MOOD' | 'STATUS' | 'REEL' | undefined,
          // Audience APRÈS édition : `post` est le document rendu par
          // `updatePost`, donc restreindre la visibilité d'un post et y ajouter
          // une mention dans la même requête applique bien la NOUVELLE règle.
          visibility: (post as any).visibility as string | undefined,
          visibilityUserIds: (post as any).visibilityUserIds as string[] | undefined,
        },
        content: editedContent,
        // Même source de texte qu'à la création : la légende ET les objets de
        // canevas.
        storyEffects: parsed.data.storyEffects,
        // TRI-ÉTAT : clé absente = les références déclarées survivent, `[]` =
        // elles partent. Les déduire du texte les effacerait à la première
        // correction de frappe — elles n'y sont pas, c'est leur raison d'être.
        declared: parsed.data.mentions,
        onError: (err: unknown) => {
          logError(fastify.log, '[PUT /posts/:postId] post mention reconcile failed', err);
        },
      });

      reevaluatePostRoomsAfterEdit({ io: fastify.socketIOHandler?.getManager?.()?.getIO(), prisma, report: (err: unknown) => logWarn(fastify.log, '[PUT /posts/:postId]: post room not re-evaluated', err) }, postId, parsed.data);
      // Le jeu FINAL, relu APRÈS la réconciliation. `updatePost` rend son
      // document DANS sa transaction, donc d'avant : servir sa relation
      // laissait une référence révoquée affichée chez tous les lecteurs, que
      // rien n'invalidait ensuite (le web remplace le post en cache sans
      // refetch), et privait l'édition de toute façon d'annoncer une entrante.
      const references = await finalReferences({
        prisma,
        postId,
        resolved: reconciled,
        onError: (err: unknown) => {
          logError(fastify.log, '[PUT /posts/:postId] post reference reload failed', err);
        },
      });

      {
        const editHashtags = editedContent ? hashtagService.extractHashtags(editedContent) : [];
        if (editHashtags.length > 0) {
          hashtagService.createPostHashtags(postId, editHashtags).catch((err: unknown) => {
            logError(fastify.log, '[PUT /posts/:postId] hashtag persist failed', err);
          });
        }
        hashtagService.reconcileRemovedHashtags(postId, editHashtags.map((h) => h.tag)).catch((err: unknown) => {
          logError(fastify.log, '[PUT /posts/:postId] hashtag reconcile failed', err);
        });
      }

      // Broadcast post edits. Each type has its own event so clients can listen narrowly:
      // - STORY → story:updated (visibility-filtered, per audit X7)
      // - STATUS → status:updated (visibility-filtered)
      // - POST/MOOD → post:updated to friends feed
      const socialEvents = fastify.socialEvents;
      if (socialEvents) {
        const updatedPostType = (post as any).type as string;
        // Charge utile d'AUDIENCE : neutre, sans les silencieuses. Même règle
        // qu'à la création.
        const broadcastReferences = references && projectReferencesForViewer({
          references,
          authorId: authContext.registeredUser.id,
          viewerId: undefined,
        });
        // Second chemin d'enrichissement (le premier est la création
        // ci-dessus) : le lieu — posé à la création OU modifié/retiré par
        // l'édition (tri-état `location`, merge metadata dans `updatePost`)
        // — doit rester visible sur CE broadcast aussi, sinon un post modifié
        // après coup (visibilité, contenu…) republierait sans sa position.
        const broadcastPost = withMentions(
          graftReferences(hoistLocation(hoistTrackingLinks(post as unknown as Record<string, unknown>)), broadcastReferences),
          WIRE_BROADCAST
        ) as unknown as Post;
        if (updatedPostType === 'STORY') {
          // #16386 — une édition garde l'engagement : `false` dit aux clients,
          // anciens compris, de garder la story « vue » et ses compteurs.
          socialEvents.broadcastStoryUpdated(broadcastPost, authContext.registeredUser.id, {
            engagementReset: false,
          }).catch((err) => logWarn(fastify.log, '[PUT /posts/:postId]: broadcast story updated failed', err));
        } else if (updatedPostType === 'STATUS') {
          socialEvents.broadcastStatusUpdated(broadcastPost, authContext.registeredUser.id).catch((err) => logWarn(fastify.log, '[PUT /posts/:postId]: broadcast status updated failed', err));
        } else {
          socialEvents.broadcastPostUpdated(broadcastPost, authContext.registeredUser.id).catch((err) => logWarn(fastify.log, '[PUT /posts/:postId]: broadcast post updated failed', err));
        }
      }

      // La réponse va à l'AUTEUR — seul autorisé à éditer — et lui voit tout.
      // Même composition que les portes de création (`servePublishedPost`,
      // #4151) : une édition rend le même post que la publication.
      return sendSuccess(reply, await servePublishedPost({
        post: post as unknown as Record<string, unknown>,
        references, request, prisma,
      }));
    } catch (error) {
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        return sendForbidden(reply, 'Not authorized to edit this post', { code: 'FORBIDDEN' });
      }
      if (error instanceof RepostAudienceWideningError) return sendForbidden(reply, 'A repost cannot be broader than its source', { code: error.code });
      if (error instanceof AudienceListRequiredError) return rejectInvalidBody(reply, [{ path: ['visibilityUserIds'], code: 'custom', message: error.message }]);
      // Business-rule rejections from updatePost (invalid type switch, reel
      // without media, type change on a repost) carry a 422 statusCode.
      if (error instanceof Error && (error as { statusCode?: number }).statusCode === 422) {
        return sendBadRequest(reply, error.message, { code: 'INVALID_POST_UPDATE' });
      }
      logError(fastify.log, '[PUT /posts/:postId] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });

  // DELETE /posts/:postId — Soft delete (auteur, ou modérateur et plus avec audit)
  fastify.delete('/posts/:postId', {
    schema: { params: postIdParamsSchema },
    preValidation: [requiredAuth],
  }, async (request: FastifyRequest<{ Params: PostParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { postId } = request.params;
      const actor = authContext.registeredUser;
      const target = await prisma.post.findFirst({ where: { id: postId, deletedAt: NOT_DELETED }, select: { authorId: true, type: true } });
      if (!target) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }
      // #11149 — un tiers (MODERATOR+, dominant l'auteur) retire avec un motif.
      const decision = await decideContentRemoval(prisma, { actorId: actor.id, actorRole: actor.role, authorId: target.authorId, body: request.body });
      if (decision.kind === 'refused') {
        return decision.status === 400
          ? sendBadRequest(reply, MODERATION_REASON_MESSAGE, { code: decision.code })
          : sendForbidden(reply, 'Not authorized to delete this post', { code: decision.code });
      }
      const result = await postService.deletePost(postId, actor.id, {
        actorRole: actor.role,
        ...(decision.kind === 'moderation' ? { reason: decision.reason } : {}),
      });
      if (!result) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }
      if (decision.kind === 'moderation') {
        notifyContentRemoved({ prisma }, {
          authorUserId: target.authorId,
          contentType: removedPostContentType(target.type),
          contentId: postId,
          postId,
          reason: decision.reason,
        }).catch((err) => logWarn(fastify.log, '[DELETE /posts/:postId]: author notification failed', err));
      }

      // `deletePost` autorise « l'auteur OU un modérateur et plus » : l'acteur
      // n'est donc pas forcément l'auteur, et c'est bien l'auteur que la
      // diffusion attend (voir `broadcastPostRemoval`, invariant 1).
      broadcastPostRemoval(
        fastify.socialEvents,
        result,
        (err) => logWarn(fastify.log, '[DELETE /posts/:postId]: broadcast deletion failed', err)
      );
      // #7969 — les conversations qui CITENT ce post passent leur carte en
      // « Story indisponible » sans relire ; best-effort, jamais attendu.
      announceCitedPostWithdrawal({
        prisma,
        io: fastify.socketIOHandler?.getManager?.()?.getIO(),
        post: result,
      }).catch((err) => logWarn(fastify.log, '[DELETE /posts/:postId]: cited-post announce failed', err));

      return sendSuccess(reply, { deleted: true });
    } catch (error) {
      if (error instanceof Error && error.message === 'FORBIDDEN') {
        return sendForbidden(reply, 'Not authorized to delete this post', { code: 'FORBIDDEN' });
      }
      logError(fastify.log, '[DELETE /posts/:postId] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });

  // POST /posts/:postId/translate — Request on-demand translation for a specific language
  //
  // #4147 critère 3 — chaque appel enfile un job ZMQ coûteux vers le
  // translator ; cette route n'avait AUCUN plafond avant ce lot. Seau
  // PARTAGÉ avec POST /posts/:postId/comments/:commentId/translate
  // (comments.ts, même fabrique `createSocialTranslateRateLimitConfig`) : le
  // pipeline de traduction protégé est le même, qu'on traduise un post ou un
  // commentaire.
  fastify.post('/posts/:postId/translate', {
    schema: { params: postIdParamsSchema },
    preValidation: [requiredAuth],
    config: { rateLimit: createSocialTranslateRateLimitConfig() },
  }, async (request: FastifyRequest<{ Params: PostParams }>, reply: FastifyReply) => {
    try {
      const authContext = (request as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { postId } = request.params;
      const parsed = TranslatePostSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendBadRequest(reply, 'Invalid request', { code: 'VALIDATION_ERROR' });
      }

      // Le viewer DOIT être transmis : sans lui, `getPostById` retombe sur le
      // filtre anonyme (`visibility: PUBLIC`) et ne trouve rien d'autre qu'une
      // publication publique. Une story Meeshy étant réservée aux contacts par
      // défaut, la route répondait « Post not found » à un lecteur pourtant
      // légitime — et la feuille « Traductions » du lecteur restait sur un
      // anneau tournant sans fin (constaté au simulateur le 2026-07-27).
      const post = await postService.getPostById(postId, authContext.registeredUser.id);
      if (!post) {
        return sendNotFound(reply, 'Post not found', { code: 'POST_NOT_FOUND' });
      }

      try {
        const translationService = PostTranslationService.shared;
        await translationService.translateOnDemand(postId, parsed.data.targetLanguage, {
          force: parsed.data.force,
        });
      } catch {
        return sendError(reply, 503, 'Translation service not available', { code: 'SERVICE_UNAVAILABLE' });
      }

      return sendSuccess(reply, { requested: true, targetLanguage: parsed.data.targetLanguage });
    } catch (error) {
      logError(fastify.log, '[POST /posts/:postId/translate] Error', error);
      return sendInternalError(reply, 'Internal server error', { code: 'INTERNAL_ERROR' });
    }
  });
}
