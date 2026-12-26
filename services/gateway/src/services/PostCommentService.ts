import { notePairInteraction } from './relations/pairInteractionRecorder.js';
import { isVeiled } from './posts/translationArrival';
import type { PrismaClient, Prisma } from '@meeshy/shared/prisma/client';
import { decodeCursor, encodeCursor } from '../utils/keyset-cursor';
import type { MobileTranscription } from './posts/mobile-transcription';
import { commentMediaInclude, NOT_DELETED, postAuthorSelect } from './posts/postIncludes';
import { TrackingLinkService } from './TrackingLinkService';
import { syncCommentTrackingLinks } from './posts/publicationTrackingLinks';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { parseSharedPlace } from './location/sharedPlace';
import { stickerFromMetadata, writableMessageSticker } from './stickers/messageSticker';
import type { StickerCitationToRecord } from './stickers/stickerRefAdmission';
import { UserStickerCitations } from './stickers/UserStickerCitations';
import { assertCommentMediaClaimable, claimCommentMedia, transcribeCommentAudio } from './posts/commentMediaClaim';
import { applyCommentMediaOrder } from './posts/mediaOrder';
import type { QuotedPostMedia } from './posts/quotedPostMediaSnapshot';
import { enhancedLogger } from '../utils/logger-enhanced';
import { getSharedNotificationService } from './notifications/notification-service-registry';
import type { RetractedNotificationAnnouncer } from './notifications/retractedNotifications';
import { retractCommentNotifications } from './posts/retractCommentNotifications';
import { reproduceEditedSubjectNotifications } from './posts/reproduceEditedSubjectNotifications';
import { assertReactionAllowed } from '../utils/reaction-limit-guard.js';
import { EngagementService } from './engagement/EngagementService';
import { creditPostEngagement, creditSource, reclaimContentCredits, removalReclaimsAuthorCredits, type PostEngagementRecorder } from './posts/postEngagementCredits';
import { creditEngagedReaderView } from './posts/postViewCredit';
import { separatedCommentAuthors, withoutSeparatedAuthors } from './posts/separatedCommentAuthors';
import { eraseCountedReactions, isAlreadyWritten, writeCountedReaction } from './reactions/reactionCounters';

const log = enhancedLogger.child({ module: 'PostCommentService' });

/**
 * La forme d'un commentaire tel que sa CRÉATION le rend — et tel qu'un rejeu
 * d'idempotence doit le resservir (#9603), à l'identique. `postId` est REQUIS
 * par le service de la citation (#6578) : la relecture du média cité revérifie
 * son appartenance au post commenté sur la LIGNE relue.
 */
const CREATED_COMMENT_SELECT = {
  id: true,
  content: true,
  originalLanguage: true,
  translations: true,
  likeCount: true,
  reactionSummary: true,
  replyCount: true,
  effectFlags: true,
  parentId: true,
  createdAt: true,
  metadata: true,
  postId: true,
  author: { select: postAuthorSelect },
} as const;

type ReplyAuthor = { readonly id: string; readonly authorId: string };

/** `parentId` absent : ce geste n'a rien décompté, le client n'a rien à refléter. */
export type CommentRemoval = {
  readonly success: true;
  readonly postId: string;
  readonly deletedCommentIds: string[];
  readonly parentId?: string | null;
};

export class PostCommentService {
  private readonly trackingLinkService: TrackingLinkService;

  constructor(
    private readonly prisma: PrismaClient,
    // Source UNIQUE du mapping `metadata.trackingLinks` partagée avec
    // messages/posts/stories. Injectable pour les tests ; défaut = même prisma.
    trackingLinkService?: TrackingLinkService,
    // Crédit `tool.comment_like` (#8959) du like REST — voir `likeComment`.
    private readonly engagement: PostEngagementRecorder = new EngagementService(prisma),
  ) {
    this.trackingLinkService = trackingLinkService ?? new TrackingLinkService(prisma);
  }

  /**
   * Crée un commentaire.
   *
   * La QUEUE des paramètres est un objet d'options (#6578) : elle en portait
   * neuf, positionnels, et le lot y ajoutait le dixième — un site d'appel ne
   * pouvait plus dire ce qu'il passait sans compter les virgules. CLAUDE.md
   * § Code Style le prescrit ; les trois premiers restent positionnels parce
   * qu'ils sont l'identité même de l'écriture.
   */
  async addComment(
    postId: string,
    authorId: string,
    content: string,
    options: {
      parentId?: string;
      effectFlags?: number;
      originalLanguage?: string;
      /// PostMedia déjà uploadés (pending) à rattacher au commentaire via
      /// `commentId`. **PLURIEL depuis #6578** — la relation Prisma est
      /// `PostMedia[]`, le bandeau du composer affiche un TABLEAU, et la
      /// directive porteur du 2026-09-14 dit « ajouter d'autres média ».
      mediaIds?: readonly string[];
      /// Transcription Whisper mobile pour un média audio — persistée sur le
      /// PostMedia (évite la re-transcription serveur, même mécanisme que les
      /// posts). Elle décrit UNE piste : elle se pose sur le média AUDIO du
      /// lot, jamais sur tous — un commentaire à trois photos et un vocal ne
      /// doit pas se retrouver avec la même transcription gravée quatre fois.
      mobileTranscription?: MobileTranscription;
      /// Lieu partagé — champ dédié, jamais un `metadata` brut. Validé par
      /// `parseSharedPlace` ci-dessous avant écriture.
      location?: unknown;
      /// Sticker (#9080) — la MÊME forme que celui d'un message
      /// (`MessageSticker`), champ dédié, jamais un `metadata` brut. Validé et
      /// BLANCHI par `parseMessageSticker` avant écriture ; l'image rendue,
      /// elle, arrive par `mediaIds` comme tout média de commentaire.
      sticker?: unknown;
      /// Le sticker de bibliothèque que ce commentaire CITE (#23142), déjà admis par
      /// `admitCommentSticker` : la citation se range une fois le commentaire né.
      stickerCitation?: StickerCitationToRecord | null;
      /// Le média du POST COMMENTÉ que ce commentaire CITE (#6578), déjà ADMIS
      /// par `admitQuotedPostMedia` — ce service ne revalide pas l'appartenance,
      /// il n'en a pas les moyens (il ne reçoit que l'instantané). La garde vit
      /// au transport, site unique.
      quotedPostMedia?: QuotedPostMedia | null;
    } = {},
  ) {
    const {
      parentId,
      effectFlags,
      originalLanguage,
      mediaIds,
      mobileTranscription,
      location,
      sticker,
      stickerCitation,
      quotedPostMedia,
    } = options;
    // Un id répété ne doit consommer qu'une place — `Set` préserve l'ordre de
    // première apparition, exactement comme `applyMediaOrder`.
    const demandes = [...new Set(mediaIds ?? [])];
    // Verify post exists
    const post = await this.prisma.post.findFirst({
      where: { id: postId, deletedAt: NOT_DELETED },
    });
    if (!post) return null;

    // If parentId, verify parent exists
    let parentAuthorId: string | null = null;
    if (parentId) {
      const parent = await this.prisma.postComment.findFirst({
        where: { id: parentId, postId, deletedAt: NOT_DELETED },
      });
      if (!parent) throw new Error('PARENT_NOT_FOUND');
      parentAuthorId = parent.authorId;
    }

    // Chaque média demandé doit être LIBRE et téléversé par l'auteur de la
    // requête, AVANT toute création (#9745) — `posts/commentMediaClaim.ts`.
    // Un SEUL média indisponible refuse tout le lot : publier un commentaire
    // amputé d'une de ses pièces, en silence, est pire que le refus.
    await assertCommentMediaClaimable(this.prisma, { authorId, mediaIds: demandes });

    // Lieu partagé : validation stricte côté serveur (bornes, rejet
    // NaN/Infinity, bornage des chaînes). Chiffrement : stockage EN CLAIR
    // dans `metadata.location`, même décision assumée que pour message/post
    // (cf. services/location/sharedPlace.ts).
    const sharedPlace = parseSharedPlace(location);
    const stickerDescriptor = writableMessageSticker(sticker);

    const creation = {
      data: {
        postId,
        authorId,
        content,
        parentId: parentId ?? null,
        effectFlags: effectFlags ?? 0,
        // Canonicalize the client claim at the write boundary (raw platform locale
        // `fr_FR`/`fr-FR` → `fr`); irreducible codes (`bas`) fall back verbatim.
        // Mirrors the message + post funnel so the stored source lines up with NLLB
        // + the Prisme resolver.
        originalLanguage:
          originalLanguage != null
            ? (normalizeLanguageCode(originalLanguage) ?? originalLanguage)
            : null,
        // `metadata` porte QUATRE choses aujourd'hui — le lieu, le sticker, les
        // liens tracés (écrits plus bas) et le média CITÉ. Composé en une
        // fois : deux écritures séparées se seraient écrasées l'une l'autre,
        // `metadata` étant un document remplacé en bloc et non fusionné.
        ...(sharedPlace || stickerDescriptor || quotedPostMedia
          ? {
              metadata: {
                ...(sharedPlace ? { location: sharedPlace } : {}),
                ...(stickerDescriptor ? { sticker: stickerDescriptor } : {}),
                ...(quotedPostMedia ? { quotedPostMedia } : {}),
              } as unknown as Prisma.InputJsonValue,
            }
          : {}),
      },
      select: CREATED_COMMENT_SELECT,
    };
    // UNE transaction dès qu'il y a des médias, et elle porte TOUT ce qui fait
    // le commentaire : la ligne, ses pièces réclamées, leur rang, la
    // transcription, et leur relecture. Un média pris entre l'admission et la
    // réclamation — ou n'importe laquelle de ces écritures qui échoue — annule
    // l'ensemble : rien n'est né, le rejeu repart de zéro.
    // Sans média, une seule écriture — aucune transaction à ouvrir.
    const { comment, media } = demandes.length === 0
      ? { comment: await this.prisma.postComment.create(creation), media: [] }
      : await this.prisma.$transaction(async (tx) => {
          const created = await tx.postComment.create(creation);
          await claimCommentMedia(tx, { commentId: created.id, authorId, mediaIds: demandes });
          // Le RANG suit l'ordre de la requête — le seul endroit qui porte
          // l'ordre voulu par l'utilisateur (`applyMediaOrder` côté post).
          await applyCommentMediaOrder(tx, created.id, demandes);
          await transcribeCommentAudio(tx, created.id, mobileTranscription);
          // Renvoyés top-level (`media: [PostMedia]`) — même forme que les posts.
          const attached = await tx.postMedia.findMany({ where: { commentId: created.id }, ...commentMediaInclude });
          return { comment: created, media: attached };
        });

    // À partir d'ici le commentaire EXISTE (#9745). Plus rien ne peut échouer
    // la création : un échec rendrait 500 pour un commentaire publié, la ligne
    // de journal de la mutation serait libérée, et le rejeu sous le même
    // identifiant trouverait ses médias déjà pris (400) — ou, sans média,
    // publierait un doublon. Les compteurs sont dénormalisés : un écart se
    // journalise et se rattrape, un commentaire né ne se renie pas.
    await this.afterBirth('post.commentCount', comment.id, () => this.prisma.post.update({
      where: { id: postId },
      data: { commentCount: { increment: 1 } },
    }));
    // #10404 — commenter le post d'un autre, c'est l'avoir vu.
    await creditEngagedReaderView(this.prisma, { postId, userId: authorId, authorId: post.authorId });
    // Les cercles (#13932) : commenter le post de l'autre, ou répondre à son commentaire, compte pour la paire.
    [...new Set([post.authorId, parentAuthorId])].forEach((otherId) => {
      if (otherId) notePairInteraction(this.prisma, { actorId: authorId, otherId, nature: 'comment', at: comment.createdAt });
    });
    if (stickerCitation) {
      await this.afterBirth('sticker.citation', comment.id, () => new UserStickerCitations({ prisma: this.prisma }).record({
        stickerId: stickerCitation.stickerId,
        subject: { kind: 'comment', postId, commentId: comment.id },
      }));
    }
    if (parentId) {
      await this.afterBirth('parent.replyCount', comment.id, () => this.prisma.postComment.update({
        where: { id: parentId },
        data: { replyCount: { increment: 1 } },
      }));
    }

    // Carte `metadata.trackingLinks` (#9073) : corps + légende de son média,
    // mapping `url → token` SANS réécrire le contenu. Jamais bloquant.
    const trackingMetadata = await syncCommentTrackingLinks({
      prisma: this.prisma, linkService: this.trackingLinkService, comment: { ...comment, media }, createdBy: authorId,
    });
    if (trackingMetadata !== undefined) return { ...comment, metadata: trackingMetadata, media };

    return { ...comment, media };
  }

  private async afterBirth(step: string, commentId: string, work: () => Promise<unknown>): Promise<void> {
    try {
      await work();
    } catch (err) {
      log.warn('addComment: post-commit step failed, comment kept', { step, commentId, err });
    }
  }

  /**
   * Édition d'un commentaire par son AUTEUR : contenu et/ou effets visuels
   * (`effectFlags` — lueur/pulse/etc., même bitfield que les messages).
   * `isEdited` passe à true ; un contenu modifié PURGE `translations` (les
   * traductions décrivent l'ANCIEN texte — les garder les servirait
   * indéfiniment, et les gardes de cache empêcheraient toute régénération).
   * La re-traduction est déclenchée par la route (fire-and-forget, comme au
   * POST). Retourne le commentaire au même select que la création (+ media),
   * `null` si introuvable, jette `FORBIDDEN` pour un non-auteur.
   */
  private async commentsClosedOn(postId: string): Promise<boolean> {
    const post = await this.prisma.post.findFirst({
      where: { id: postId },
      select: { commentsDisabled: true, repostOf: { select: { commentsDisabled: true } } },
    });
    return post?.commentsDisabled === true || post?.repostOf?.commentsDisabled === true;
  }

  async updateComment(
    commentId: string,
    userId: string,
    data: { content?: string; effectFlags?: number; originalLanguage?: string },
  ) {
    const existing = await this.prisma.postComment.findFirst({
      where: { id: commentId, deletedAt: NOT_DELETED },
      select: { id: true, postId: true, authorId: true, content: true, metadata: true },
    });
    if (!existing) return null;
    if (existing.authorId !== userId) throw new Error('FORBIDDEN');
    // #16930 — un fil FERMÉ (#16541) s'aime et se signale encore, il ne
    // s'édite plus : la publication qui porte le commentaire, ou l'original
    // qu'elle republie — même règle que l'admission (`admitCommentHome`).
    if (await this.commentsClosedOn(existing.postId)) throw new Error('COMMENTS_DISABLED');

    // Contenu blanc : accepté SEULEMENT pour un commentaire à média (retrait
    // de légende) ou à sticker hérité VALIDE (#23325, « sticker + texte » qui
    // garde son sticker) — un commentaire texte ne s'édite pas vers du vide
    // (le retrait passe par DELETE).
    // #23142 — le texte d'un commentaire-sticker par référence EST celui du sticker : il ne se réécrit pas,
    // comme celui d'un message sticker.
    if (data.content !== undefined && stickerFromMetadata(existing.metadata)?.ref !== undefined) throw new Error('STICKER_CONTENT_NOT_EDITABLE');
    if (data.content !== undefined && data.content.trim() === '' && stickerFromMetadata(existing.metadata) === null) {
      const mediaCount = await this.prisma.postMedia.count({ where: { commentId } });
      if (mediaCount === 0) throw new Error('EMPTY_CONTENT');
    }

    const contentChanged = data.content !== undefined && data.content !== existing.content;
    // isEdited ne se pose QUE sur un vrai changement de texte : un ajustement
    // d'effets visuels seul ne doit pas marquer le commentaire « modifié ».
    const updateData: Prisma.PostCommentUpdateInput = {};
    if (contentChanged) updateData.isEdited = true;
    if (data.content !== undefined) updateData.content = data.content;
    if (data.effectFlags !== undefined) updateData.effectFlags = data.effectFlags;
    // Texte changé → les traductions décrivaient l'ANCIEN contenu, purgées
    // dans tous les cas. La langue d'origine suit `data.originalLanguage` —
    // la déclaration du composer (pastille de langue), même contrat que
    // `UpdatePostSchema.originalLanguage` — quand l'appelant la fournit ;
    // sans déclaration, `null` relance l'auto-détection du nouveau texte par
    // le pipeline de retraduction (comportement inchangé).
    if (!contentChanged && data.effectFlags !== undefined && isVeiled(data.effectFlags)) updateData.translations = {};
    if (contentChanged) {
      updateData.translations = {};
      updateData.originalLanguage = data.originalLanguage ?? null;
    }

    const comment = await this.prisma.postComment.update({
      where: { id: commentId },
      data: updateData,
      select: {
        id: true,
        content: true,
        originalLanguage: true,
        isEdited: true,
        translations: true,
        likeCount: true,
        reactionSummary: true,
        replyCount: true,
        effectFlags: true,
        parentId: true,
        createdAt: true,
        metadata: true,
        // `postId` est REQUIS par le service de la citation (#6578) : la
        // re-lecture du média cité revérifie son appartenance au post commenté
        // sur la LIGNE relue — une garde d'écriture ne dit rien des lignes
        // écrites avant elle.
        postId: true,
        author: { select: postAuthorSelect },
      },
    });

    const media = await this.prisma.postMedia.findMany({
      where: { commentId },
      ...commentMediaInclude,
    });

    // Les notifications que le commentaire a produites portent une copie
    // DÉNORMALISÉE de son texte (corps de « X a commenté votre publication »,
    // extrait serti dans le sous-titre d'une réaction) qu'aucune lecture ne
    // rafraîchit. Sans cette réécriture, le destinataire garde le texte
    // d'AVANT, définitivement.
    //
    // Conditionné à `contentChanged`, et c'est la même borne que celle qui
    // décide `isEdited` : un ajustement d'effets visuels seul n'a rien changé
    // au texte, donc rien à reproduire — et l'annonce ferait retirer puis
    // ré-insérer la notification chez tous les destinataires pour rien.
    //
    // BEST-EFFORT : l'édition est déjà committée.
    if (contentChanged) {
      await reproduceEditedSubjectNotifications(
        this.prisma,
        { subject: { kind: 'comment', id: commentId }, content: comment.content, sticker: stickerFromMetadata(comment.metadata) },
        getSharedNotificationService()
      ).catch((err: unknown) => {
        log.warn('updateComment: notification reproduction failed', { commentId, err });
      });
    }

    // Édition : la carte de liens suivis se recalcule (#9073) — le document
    // rendu porte la nouvelle carte, que la diffusion socket hisse.
    const trackingMetadata = contentChanged
      ? await syncCommentTrackingLinks({
          prisma: this.prisma, linkService: this.trackingLinkService, comment: { ...comment, media }, createdBy: userId,
        })
      : undefined;
    const served = trackingMetadata === undefined ? comment : { ...comment, metadata: trackingMetadata };
    return { ...served, postId: existing.postId, contentChanged, media };
  }

  /// Relecture d'un commentaire au FORMAT de `updateComment` — pour le rejeu
  /// idempotent du PATCH (MutationLog) : une ligne Prisma brute n'a ni
  /// `author` ni `media`, et casserait le décodage côté client.
  /**
   * Le commentaire au format de sa création (`addComment` : même sélection,
   * médias compris) — ce qu'un rejeu d'idempotence resert (#9603). `null` s'il
   * a été supprimé depuis : le rejeu d'une création ne le ressuscite pas.
   */
  async getCommentAsCreated(commentId: string) {
    const comment = await this.prisma.postComment.findFirst({
      where: { id: commentId, deletedAt: NOT_DELETED },
      select: CREATED_COMMENT_SELECT,
    });
    if (!comment) return null;
    const media = await this.prisma.postMedia.findMany({
      where: { commentId },
      ...commentMediaInclude,
    });
    return { ...comment, media };
  }

  async getCommentAsUpdateResult(commentId: string) {
    const comment = await this.prisma.postComment.findFirst({
      where: { id: commentId, deletedAt: NOT_DELETED },
      select: {
        id: true,
        content: true,
        originalLanguage: true,
        isEdited: true,
        translations: true,
        likeCount: true,
        reactionSummary: true,
        replyCount: true,
        effectFlags: true,
        parentId: true,
        createdAt: true,
        metadata: true,
        postId: true,
        author: { select: postAuthorSelect },
      },
    });
    if (!comment) return null;
    const media = await this.prisma.postMedia.findMany({
      where: { commentId },
      ...commentMediaInclude,
    });
    return { ...comment, contentChanged: false, media };
  }

  async getComments(postId: string, cursor?: string, limit: number = 20, currentUserId?: string) {
    const cursorData = cursor ? decodeCursor(cursor) : null;

    // Top-level comments only — replies (parentId set) are loaded lazily via
    // getReplies. The parentId filter lives in AND so the cursor's own OR can
    // be appended without clobbering it (a bare `where.OR = …` on pagination
    // dropped the parentId guard and leaked replies into page 2+).
    const where: any = {
      postId,
      deletedAt: NOT_DELETED,
      AND: [
        { OR: [{ parentId: null }, { parentId: { isSet: false } }] },
        ...withoutSeparatedAuthors(await separatedCommentAuthors(this.prisma, currentUserId)),
      ],
    };

    if (cursorData) {
      where.AND.push({
        OR: [
          { createdAt: { lt: new Date(cursorData.createdAt) } },
          { createdAt: new Date(cursorData.createdAt), id: { lt: cursorData.id } },
        ],
      });
    }

    const comments = await this.prisma.postComment.findMany({
      where,
      select: {
        id: true,
        content: true,
        originalLanguage: true,
        translations: true,
        likeCount: true,
        reactionSummary: true,
        replyCount: true,
        reactionCount: true,
        effectFlags: true,
        parentId: true,
        createdAt: true,
        metadata: true,
        // `postId` est REQUIS par le service de la citation (#6578) : la
        // re-lecture du média cité revérifie son appartenance au post commenté
        // sur la LIGNE relue — une garde d'écriture ne dit rien des lignes
        // écrites avant elle.
        postId: true,
        author: { select: postAuthorSelect },
        media: commentMediaInclude,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });

    const hasMore = comments.length > limit;
    const items = hasMore ? comments.slice(0, limit) : comments;
    const nextCursor = hasMore && items.length > 0
      ? encodeCursor(items[items.length - 1].createdAt, items[items.length - 1].id)
      : null;

    const commentIds = items.map((c) => c.id);
    const userReactions = currentUserId && commentIds.length > 0
      ? await this.prisma.commentReaction.findMany({
          where: { userId: currentUserId, commentId: { in: commentIds } },
          select: { commentId: true, emoji: true },
        })
      : [];
    const userReactionsMap = new Map<string, string[]>();
    userReactions.forEach((r) => {
      const list = userReactionsMap.get(r.commentId) ?? [];
      list.push(r.emoji);
      userReactionsMap.set(r.commentId, list);
    });
    // `isLikedByMe` DÉRIVÉ des réactions déjà lues — aucune requête de plus : le
    // like d'un commentaire EST une `CommentReaction`, exactement comme celui
    // d'un post (`PostFeedService.enrichWithLikeStatus`).
    //
    // Servi EXPLICITEMENT, y compris `false`, et y compris pour un lecteur
    // anonyme : c'est l'ABSENCE du champ qui faisait mentir le client (le SDK
    // décode un champ manquant en `?? false`), donc un commentaire liké
    // s'affichait éteint. Même défaut que celui corrigé le même jour sur les
    // posts, une couche plus bas.
    const enriched = items.map((c) => {
      const reactions = userReactionsMap.get(c.id) ?? [];
      return { ...c, currentUserReactions: reactions, isLikedByMe: reactions.length > 0 };
    });

    return { items: enriched, nextCursor, hasMore };
  }

  async getReplies(commentId: string, cursor?: string, limit: number = 20, currentUserId?: string) {
    const cursorData = cursor ? decodeCursor(cursor) : null;

    const separated = await separatedCommentAuthors(this.prisma, currentUserId);
    if (separated.length > 0) {
      const parentBySeparated = await this.prisma.postComment.findFirst({
        where: { id: commentId, authorId: { in: separated } },
        select: { id: true },
      });
      if (parentBySeparated) return { items: [], nextCursor: null, hasMore: false };
    }

    const where: any = {
      parentId: commentId,
      deletedAt: NOT_DELETED,
      AND: withoutSeparatedAuthors(separated),
    };

    // Replies are ordered ASCENDING (oldest → newest, threaded reading order),
    // so the cursor must select rows strictly AFTER the last item of the
    // previous page (`gt`). `nextCursor` is the last item's (createdAt, id) —
    // the largest so far under asc ordering — so `lt` would walk BACKWARD,
    // re-yielding already-shown replies and permanently dropping the rest.
    // (Sibling `getComments` orders DESC and correctly pairs that with `lt`.)
    if (cursorData) {
      where.OR = [
        { createdAt: { gt: new Date(cursorData.createdAt) } },
        { createdAt: new Date(cursorData.createdAt), id: { gt: cursorData.id } },
      ];
    }

    const replies = await this.prisma.postComment.findMany({
      where,
      select: {
        id: true,
        content: true,
        originalLanguage: true,
        translations: true,
        likeCount: true,
        reactionSummary: true,
        replyCount: true,
        reactionCount: true,
        effectFlags: true,
        parentId: true,
        createdAt: true,
        metadata: true,
        // `postId` est REQUIS par le service de la citation (#6578) : la
        // re-lecture du média cité revérifie son appartenance au post commenté
        // sur la LIGNE relue — une garde d'écriture ne dit rien des lignes
        // écrites avant elle.
        postId: true,
        author: { select: postAuthorSelect },
        media: commentMediaInclude,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      take: limit + 1,
    });

    const hasMore = replies.length > limit;
    const items = hasMore ? replies.slice(0, limit) : replies;
    const nextCursor = hasMore && items.length > 0
      ? encodeCursor(items[items.length - 1].createdAt, items[items.length - 1].id)
      : null;

    const replyIds = items.map((r) => r.id);
    const userReactions = currentUserId && replyIds.length > 0
      ? await this.prisma.commentReaction.findMany({
          where: { userId: currentUserId, commentId: { in: replyIds } },
          select: { commentId: true, emoji: true },
        })
      : [];
    const userReactionsMap = new Map<string, string[]>();
    userReactions.forEach((r) => {
      const list = userReactionsMap.get(r.commentId) ?? [];
      list.push(r.emoji);
      userReactionsMap.set(r.commentId, list);
    });
    // Même règle que `getComments` : une réponse est un commentaire.
    const enriched = items.map((r) => {
      const reactions = userReactionsMap.get(r.id) ?? [];
      return { ...r, currentUserReactions: reactions, isLikedByMe: reactions.length > 0 };
    });

    return { items: enriched, nextCursor, hasMore };
  }

  async deleteComment(
    commentId: string,
    userId: string,
    // Défaut = le service partagé du processus, le seul câblé avec `io`. Même
    // résolution que `applyPostRemovalEffects` et `applyMessageRemovalEffects` :
    // la route n'a rien à câbler, et un appelant hors serveur (worker, script,
    // test) retire quand même les lignes, sans annonce. Le défaut est évalué à
    // CHAQUE appel — le service n'est enregistré qu'au démarrage du socket,
    // après la construction des routes.
    announcer: RetractedNotificationAnnouncer | undefined = getSharedNotificationService(),
    // Le retrait PAR LA MODÉRATION (#10394, `routes/admin/moderation-acts.ts`) : la
    // garde d'auteur cède à la décision d'un modérateur, déjà autorisée en amont
    // (`canModerateContent`, hiérarchie), et la reprise des crédits suit la règle
    // `removalReclaimsAuthorCredits` sous modération.
    options: { readonly byModeration?: boolean } = {},
  ): Promise<CommentRemoval | null> {
    const byModeration = options.byModeration === true;
    const comment = await this.prisma.postComment.findFirst({
      where: { id: commentId, deletedAt: NOT_DELETED },
    });
    if (!comment) return null;
    if (comment.authorId !== userId && !byModeration) throw new Error('FORBIDDEN');

    // Soft-delete the WHOLE reply subtree, not just the target comment.
    // `addComment` increments `post.commentCount` for EVERY comment — top-level
    // AND reply (l.102) — so `commentCount` counts the full non-deleted thread.
    // The relation is `onDelete: NoAction` (schema l.3102) and `PostComment`
    // allows arbitrary-depth chains (any live comment can be a `parentId`), so a
    // decrement of 1 would (a) leave surviving replies orphaned — `getComments`
    // filters `parentId: null` and their now-deleted parent is never rendered, so
    // `getReplies` is never called for them — and (b) permanently over-count
    // `commentCount` by the number of surviving descendants. Collect the subtree
    // breadth-first and remove it atomically-in-count.
    const descendants = await this.liveRepliesUnder([commentId]);

    // La liste est calculée UNE fois et sert partout : soft-delete, décompte,
    // retrait des notifications, et — rendue à l'appelant — annonce Socket.IO.
    // Une seconde dérivation dériverait : après le soft-delete, la reconstruire
    // demanderait de relire des lignes que `NOT_DELETED` masque désormais.
    const deletedCommentIds = [commentId, ...descendants.map(({ id }) => id)];

    const { removedCount, removedTarget } = await this.markRemoved(deletedCommentIds);
    // Un autre retrait du même commentaire est passé pendant la lecture : lui
    // seul compte, reprend et retire les notifications. L'auteur obtient ce
    // qu'il demandait — la réponse d'un rejeu, sans `parentId` à décompter — ;
    // un modérateur n'a rien retiré, et son geste ne se consigne pas.
    if (removedCount === 0) {
      return byModeration ? null : { success: true as const, postId: comment.postId, deletedCommentIds: [commentId] };
    }

    // Ce que chaque commentaire retiré a rapporté à SON auteur se reprend
    // selon `removalReclaimsAuthorCredits` (#9584) : la cible, retirée par son
    // auteur, oui ; les réponses des AUTRES qu'elle emporte, non. Une
    // suppression rejouée ne reprend rien.
    [...(removedTarget ? [{ id: commentId, authorId: comment.authorId }] : []), ...descendants]
      .filter(({ authorId }) => removalReclaimsAuthorCredits({ removedBy: userId, authorId, byModeration }))
      .forEach(({ id, authorId }) => reclaimContentCredits(this.prisma, authorId, creditSource.comment(id), this.engagement));

    await this.prisma.post.update({
      where: { id: comment.postId },
      data: { commentCount: { decrement: removedCount } },
    });

    // Only the direct parent's `replyCount` moves: it counts direct children, and
    // exactly one direct child (this comment) disappears. Descendant reply counts
    // are irrelevant once their rows are soft-deleted.
    if (removedTarget && comment.parentId) {
      await this.prisma.postComment.update({
        where: { id: comment.parentId },
        data: { replyCount: { decrement: 1 } },
      });
    }

    // Les notifications que le fil retiré a produites. Le soft-delete ne
    // déclenche aucune cascade et le lien vit dans un blob JSON : sans ceci,
    // l'extrait du commentaire supprimé reste affiché — et non lu — dans
    // l'inbox de toute son audience, avec un `view_post` qui n'ouvre plus rien.
    // Sur la MÊME liste d'ids que le soft-delete, pas sur la seule cible.
    //
    // Best-effort DÉLIBÉRÉ, comme les quatre effets du retrait de post : quand
    // ceci s'exécute, `deletedAt` est déjà committé. Une inbox récalcitrante ne
    // doit pas transformer une suppression réussie en 500.
    try {
      await retractCommentNotifications(this.prisma, deletedCommentIds, announcer);
    } catch (err) {
      log.warn('comment removal: notification retraction failed', { commentId, err });
    }

    // `deletedCommentIds` remonte pour que la route ANNONCE le fil entier. Sans
    // elle, les descendants restaient affichés chez tout client qui les avait
    // dépliés, et aucun refetch ne les enlevait : `getComments` filtre
    // `parentId: null`, leur parent supprimé n'est plus rendu, donc `getReplies`
    // n'est plus jamais appelé pour eux.
    // `parentId` remonte pour la MÊME raison que `deletedCommentIds` : il est
    // la seule chose que le client ne peut pas redériver. Le décrément
    // ci-dessus ne touche que le parent DIRECT, et l'affordance « N réponses »
    // qui l'affiche ne se voit que fil REPLIÉ — donc précisément quand la
    // cible n'est PAS en cache et ne peut pas livrer son propre parent.
    // `postId` remonte pour ADRESSER l'annonce. C'est le post que le décrément
    // ci-dessus vient de toucher, et la route n'a aucun autre moyen de le
    // connaître : le `:postId` de son chemin est choisi par l'appelant, et sur
    // un repost simple il nomme la carte affichée là où le commentaire vit sur
    // la RACINE (`resolveInteractionTarget`). Une seule vérité, déjà en main.
    return {
      success: true as const,
      postId: comment.postId,
      deletedCommentIds,
      ...(removedTarget ? { parentId: comment.parentId ?? null } : {}),
    };
  }

  /** Les réponses vivantes sous ces commentaires, à toute profondeur, niveau par niveau. */
  private async liveRepliesUnder(parentIds: string[]): Promise<readonly ReplyAuthor[]> {
    const replies = await this.prisma.postComment.findMany({
      where: { parentId: { in: parentIds }, deletedAt: NOT_DELETED },
      select: { id: true, authorId: true },
    });
    if (replies.length === 0) return [];
    return [...replies, ...(await this.liveRepliesUnder(replies.map(({ id }) => id)))];
  }

  /**
   * Retire la cible et ses réponses par UNE écriture : une coupure retire tout le
   * fil ou rien, et un nouvel essai aboutit. Rend ce que CE geste a retiré ; la
   * date de l'écriture dit si la cible en fait partie quand un autre retrait est
   * passé au même moment.
   */
  private async markRemoved(ids: readonly string[]): Promise<{ readonly removedCount: number; readonly removedTarget: boolean }> {
    const deletedAt = new Date();
    const { count } = await this.prisma.postComment.updateMany({
      where: { id: { in: [...ids] }, deletedAt: NOT_DELETED },
      data: { deletedAt },
    });
    if (count === 0 || count === ids.length) return { removedCount: count, removedTarget: count > 0 };
    const target = await this.prisma.postComment.findFirst({ where: { id: ids[0], deletedAt }, select: { id: true } });
    return { removedCount: count, removedTarget: target !== null };
  }

  async likeComment(commentId: string, userId: string, emoji: string = '❤️') {
    const comment = await this.prisma.postComment.findFirst({
      where: { id: commentId, deletedAt: NOT_DELETED },
      select: { id: true, postId: true, authorId: true },
    });
    if (!comment) return null;

    // Plafond des cinq réactions (2026-08-20) : règle déclarée UNE SEULE FOIS
    // dans `packages/shared/utils/reaction-limit.ts`. SECOND chemin de
    // création des réactions de commentaire (le premier est
    // `CommentReactionService.addReaction`, emprunté par le socket) — sans ce
    // garde ici aussi, ce fallback REST contournerait silencieusement le
    // plafond que le socket applique. Skip le comptage quand CET emoji précis
    // est déjà posé : la purge+upsert qui suit ne fait alors que le
    // CONFIRMER, sans consommer de place neuve — exactement comme sur les
    // trois autres chemins de création (message, pièce jointe, post,
    // commentaire/socket). Reconfirmer un emoji DÉJÀ posé ne consomme aucune
    // place : la garde ne s'applique qu'à une création réelle.
    const alreadyHasThisEmoji = await this.prisma.commentReaction.findFirst({
      where: { commentId, userId, emoji },
      select: { id: true },
    });
    if (!alreadyHasThisEmoji) {
      const existingReactionCount = await this.prisma.commentReaction.count({
        where: { commentId, userId },
      });
      // `assertReactionAllowed` jette `ConflictError` : la route REST
      // (POST /posts/:postId/comments/:commentId/like) trie sur `instanceof
      // ConflictError` pour répondre 409, comme `CommentReactionService`
      // (premier chemin, socket).
      assertReactionAllowed(existingReactionCount);
    }

    // Source de vérité = table `CommentReaction`, EMPILÉE — comme le chemin
    // socket, et comme le schéma le dit depuis toujours :
    // `@@unique([commentId, userId, emoji])` porte l'emoji, donc la base n'a
    // jamais plafonné à une réaction. Le seul plafond est
    // `MAX_REACTIONS_PER_OBJECT`, et il vaut cinq.
    //
    // Ce site exécutait ici `deleteMany({ emoji: { not: emoji } })` au nom d'un
    // « invariant max 1 réaction par user » qui n'existait sur AUCUN des deux
    // autres chemins : `CommentReactionService.addReaction` (socket) empile.
    // Les deux partageaient pourtant la GARDE de plafond et divergeaient sur la
    // MUTATION — la divergence ne se voyait donc pas en comparant les gardes.
    // Effet vécu : quelqu'un ayant empilé sur iOS puis touchant le cœur depuis
    // Android perdait tout le reste, sans erreur ni notification. Au plafond
    // c'était pire — reconfirmer un emoji déjà posé fait sauter la garde
    // (confirmer ne consomme pas de place, c'est juste), et la purge partait
    // quand même : cinq réactions, quatre détruites.
    //
    // Reconfirmer un emoji posé n'écrit rien (❤️ sur ❤️ ne change rien), donc le
    // REST demeure un FALLBACK sûr du socket, sans double-comptage si les deux
    // se déclenchent sur le même geste.
    const like = alreadyHasThisEmoji ? null : await this.writeLike({ commentId, userId, emoji });
    // `tool.comment_like` (#8959) — seulement quand CE geste a écrit la ligne :
    // reconfirmer (ou passer en repli derrière le socket, qui l'a déjà écrit et
    // crédité) ne recrédite pas.
    if (like) {
      creditPostEngagement(
        this.prisma,
        userId,
        'tool.comment_like',
        { postId: comment.postId, targetId: commentId, targetOwnerId: comment.authorId, receipt: creditSource.commentReaction(like.id) },
        this.engagement,
      );
      // Les cercles (#13932) : réagir au commentaire de l'autre compte pour la paire.
      notePairInteraction(this.prisma, { actorId: userId, otherId: comment.authorId, nature: 'reaction' });
    }
    return this.readLikedComment(commentId);
  }

  /** La ligne écrite par CE geste ; `null` quand le même geste l'a écrite ailleurs au même instant. */
  private async writeLike(row: { readonly commentId: string; readonly userId: string; readonly emoji: string }): Promise<{ readonly id: string } | null> {
    try {
      return await writeCountedReaction(
        this.prisma,
        { collection: 'PostComment', id: row.commentId, emoji: row.emoji },
        () => this.prisma.commentReaction.create({ data: row, select: { id: true } }),
      );
    } catch (error) {
      if (isAlreadyWritten(error)) return null;
      throw error;
    }
  }

  /**
   * Retire UNE réaction du lecteur sur un commentaire.
   *
   * `emoji` FOURNI ⇒ c'est celui-là qui part, exactement. ABSENT ⇒ la PLUS
   * RÉCENTE part — la règle produit dit « re-toucher retire la dernière posée,
   * une par une, jusqu'à n'en plus avoir », et cette règle vaut pour les
   * commentaires comme pour les publications (`PostService.unlikePost`).
   *
   * Le défaut `= '❤️'` qui vivait sur ce paramètre rendait le repli
   * INATTEIGNABLE : « rien demandé » devenait « retire le cœur », donc une pile
   * sans cœur ne se pelait jamais, et quelqu'un qui n'en avait jamais posé en
   * perdait un. Le schéma de route porte la même correction (`UnlikeSchema`,
   * emoji optionnel et SANS défaut, distinct de `LikeSchema`).
   */
  async unlikeComment(commentId: string, userId: string, emoji?: string) {
    const comment = await this.prisma.postComment.findFirst({
      where: { id: commentId, deletedAt: NOT_DELETED },
      select: { id: true },
    });
    if (!comment) return null;

    // L'emoji demandé restreint la pile ; son absence la laisse entière. Dans
    // les deux cas le tri décroissant fait de la tête la réaction à retirer :
    // la désignée, ou la plus récente. Même forme que `unlikePost`.
    const requested = emoji?.trim();
    const pile = await this.prisma.commentReaction.findMany({
      where: { commentId, userId, ...(requested ? { emoji: requested } : {}) },
      orderBy: { createdAt: 'desc' },
      select: { id: true, emoji: true },
      take: 1,
    });
    const cible = pile[0]?.emoji ?? null;
    if (!cible) {
      const inchange = await this.readLikedComment(commentId);
      return inchange && { ...inchange, removedEmoji: null };
    }

    const erased = await eraseCountedReactions(
      this.prisma,
      { collection: 'PostComment', id: commentId, emoji: cible },
      () => this.prisma.commentReaction.deleteMany({ where: { commentId, userId, emoji: cible } }),
    );
    // Retirer le like reprend ce qu'il a rapporté (#9584) — une fois : le même
    // retrait, passé ailleurs au même instant, l'a déjà repris et annoncé.
    if (erased > 0) reclaimContentCredits(this.prisma, userId, creditSource.commentReaction(pile[0]!.id), this.engagement);
    // `removedEmoji` voyage AVEC le commentaire, exactement comme sur le chemin
    // des publications (`PostService.unlikePost`). La route diffuse ce que le
    // serveur a FAIT, jamais ce que le client a DEMANDÉ : sans lui, un retrait
    // non désigné annonçait `undefined`, et un client optimiste ne savait quel
    // compteur décrémenter — il se désynchronisait sur un geste RÉUSSI.
    const apres = await this.readLikedComment(commentId);
    return apres && { ...apres, removedEmoji: erased > 0 ? cible : null };
  }

  /** Le commentaire et ses compteurs, relus après le geste : la réponse et la diffusion portent l'état de la base. */
  private readLikedComment(commentId: string) {
    return this.prisma.postComment.findUnique({
      where: { id: commentId },
      select: {
        id: true,
        postId: true,
        authorId: true,
        content: true,
        likeCount: true,
        reactionSummary: true,
      },
    });
  }
}
