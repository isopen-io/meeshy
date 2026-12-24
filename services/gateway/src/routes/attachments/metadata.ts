/**
 * Metadata and management routes for attachments
 */

import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AttachmentService } from '../../services/attachments';
// #20113 — `ownsAsUploader` vivait ICI, privée et sans autre appelant, alors
// que six autres sites comparaient `uploadedBy` à un identifiant d'utilisateur
// sans elle. Site unique désormais, et son second test ne garde plus que les
// lignes HÉRITÉES : les deux écrivains de copie posent l'identité de compte.
import { ownsAsUploader } from '../../services/attachments/uploaderIdentity';
import {
  messageAttachmentSchema,
  messageAttachmentMinimalSchema,
  errorResponseSchema,
} from '@meeshy/shared/types/api-schemas';
import type {
  AttachmentParams,
  ConversationParams,
  ConversationAttachmentsQuery,
} from './types';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import { sendSuccess, sendError, sendUnauthorized, sendForbidden, sendNotFound, sendInternalError, sendBadRequest } from '../../utils/response.js';
import { messageRefusesPlainErasure, SIGNAL_CHANNEL_REFUSAL } from '../../services/e2ee/e2ee-signal-channel';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';
import { createHash } from 'crypto';
import { signAttachmentsForReader } from '../../services/attachments/signServedAttachments';
import { backgroundFileDetail } from '../../services/attachments/backgroundFileDetail';
import { isBackgroundFile } from '../../services/attachments/backgroundFileReading';
import { readerFileUrlSignerFromEnv } from '../../services/attachments/readerFileSignature';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloor, applyHistoryFloor, historyReaderFromAuthContext } from '../../services/historyFloor';
import { hiddenFromMember } from '../../services/messaging/messageReadAccess';
import { applyPersonalHistoryHiding, loadPersonalHistoryHiding } from '../../services/personalHistoryFilter';
import { CARRIER_LIFECYCLE_SELECT, carrierMessageStillServesBytes } from '../../services/attachments/carrierMessageLifecycle';
import { READER_LIFECYCLE_MESSAGE_SELECT, readerStillReadsBytes } from '../../services/attachments/readerAttachmentLifecycle';
import { servedSideContent } from '../../services/attachments/mediaSideContent';
import { refuserCommeIntrouvable } from '../conversations/utils/access-control';
import { RECIPIENT_LANG_SELECT, recipientLanguages } from '../../utils/recipient-language';
import {
  SUBTITLE_LANG_PATTERN,
  servedSubtitles,
  subtitleSourceSelect,
  type SubtitleCarrier,
} from '../../services/attachments/servedSubtitles';
import { isPrivilegedPlatformRole } from '@meeshy/shared/utils/platform-privilege';
import { broadcastAttachmentDeleted } from '../../socketio/broadcastAttachmentDeleted';
import { cutTogetherWhere } from '../../services/together/togetherDeps';
import { togetherMediaOf, togetherPlayableAttachmentWhere } from '../../services/together/togetherGate';

const logger = enhancedLogger.child({ module: 'AttachmentMetadataRoutes' });

/**
 * Le contrat SERVI par `GET /conversations/:conversationId/attachments`.
 *
 * Il ÉPAND `messageAttachmentMinimalSchema` — il ne le remplace pas : le
 * minimal reste la base, et tout champ qu'il gagnera arrivera ici sans que
 * personne ait à y penser. (Un double partiel d'un schéma partagé perd en
 * silence tout ce que le schéma GAGNE — cf. `services/gateway/CLAUDE.md`,
 * cycles 91/93/104. La règle vaut pour la production autant que pour un
 * harnais.)
 *
 * POURQUOI ICI ET PAS DANS LE MINIMAL PARTAGÉ (#4887, critère 2). Le grain
 * juste est celui qui CHARGE : cette liste est le seul consommateur du minimal
 * dans tout le dépôt, et six champs de plus n'ont aucune raison d'atterrir sur
 * les réponses d'un futur appelant qui, lui, n'en veut pas. « Le schéma
 * partagé ne grossit pas pour deux appelants » — a fortiori pour un seul.
 *
 * LES SIX CHAMPS, ET POURQUOI ILS SONT SERVIS. `AttachmentGallery.tsx` rend
 * `messageId`, `originalName`, `uploadedBy`, `createdAt`, `width` et `height`.
 * Deux d'entre eux ne sont pas décoratifs : `uploadedBy` décide si le bouton
 * « supprimer » EXISTE (`uploadedBy === currentUserId`), et `messageId` est
 * l'argument de « aller au message ». Aucun n'étant déclaré, `fast-json-
 * stringify` les supprimait tous : panneau d'information vide, bouton de
 * suppression jamais rendu, navigation cassée.
 *
 * L'alternative — retirer ces champs de la galerie — reviendrait à supprimer
 * la navigation vers le message, la suppression par son propriétaire, le nom
 * du fichier, sa date et ses dimensions. On ne renonce pas à cinq affordances
 * pour éviter six lignes de schéma.
 *
 * ET ILS ONT LE DROIT D'ÊTRE VUS (règle du cycle 84 : rendre une donnée
 * visible oblige à décider, dans le MÊME lot, si elle a le droit de l'être).
 * La galerie est un SECOND LECTEUR des messages de la conversation ; le
 * PREMIER — `GET /conversations/:id/messages`, dont `messageSchema.attachments`
 * est `messageAttachmentSchema` — sert déjà les six au même lecteur, borné par
 * les mêmes exclusions (plancher de lien de partage, masquage personnel,
 * tombstone `deletedAt`), et le fil temps réel les sert aussi
 * (`serializeAttachmentForSocket`). Le lot n'ouvre donc aucune surface : il
 * rend au second lecteur ce que le premier rendait déjà.
 *
 * CE QUI N'ENTRE PAS : `transcription` et `translations`. Elles ne sont plus
 * chargées du tout (#4887, défaut 3) — le retrait se fait au `select`, jamais
 * par un élargissement du schéma. La distinction liste / détail établie par
 * #4392 tient : le DÉTAIL (`GET /attachments/:id/metadata`,
 * `messageAttachmentSchema`) reste le seul à les servir.
 *
 * CE QUI Y EST ENTRÉ AU #9249 : `isViewOnce` et `isBlurred`, les drapeaux de
 * protection PROPRES à la pièce jointe. Ce schéma épand
 * `messageAttachmentMinimalSchema`, donc il hérite de `fileUrl` ET de
 * `thumbnailUrl` : l'URL d'un média à vue unique ou flouté partait, et les deux
 * champs qui disent au client de poser un voile étaient supprimés par
 * `fast-json-stringify`. La projection les REND déjà
 * (`AttachmentService.toAttachment`) ; seule la déclaration manquait.
 *
 * La protection d'une pièce jointe est DÉCLARÉE par ses champs et APPLIQUÉE
 * par le client — c'est la décision du cycle 125 / #6189, qui a fait monter la
 * loi dans `packages/shared/utils/attachment-protection.ts` pour que les trois
 * clients puissent la lire. Une porte qui sert l'URL sans les drapeaux ne
 * contourne pas cette garde : elle la rend INEXPRIMABLE. Les autres portes qui
 * servent une pièce jointe brute ont rejoint cette règle une par une —
 * `routes/admin/content.ts` (#4333), le producteur `message:new` /
 * `message:edited` (#7070), la liste de messages (#5125) ; la galerie était la
 * dernière restée en arrière.
 *
 * `effectFlags`, le TROISIÈME canal du OU, n'y entre pas : il est absent de
 * l'interface `Attachment` elle-même (`packages/shared/types/attachment.ts`),
 * donc de la projection de ce service. Le porter jusqu'ici élargit un type que
 * trois services et trois clients lisent — un lot à soi, consigné dans #9249.
 */
const conversationAttachmentListItemSchema = {
  ...messageAttachmentMinimalSchema,
  description: 'Attachment data served to the conversation gallery',
  properties: {
    ...messageAttachmentMinimalSchema.properties,
    messageId: { type: 'string', nullable: true, description: 'Message this attachment belongs to — target of « go to message »' },
    originalName: { type: 'string', description: 'Original filename, as displayed' },
    uploadedBy: { type: 'string', description: 'Uploader id — gates the delete affordance' },
    createdAt: { type: 'string', description: 'Upload date (ISO 8601)' },
    width: { type: 'number', nullable: true, description: 'Image/video width (px)' },
    height: { type: 'number', nullable: true, description: 'Image/video height (px)' },
    isViewOnce: { type: 'boolean', description: 'Attachment-level view-once flag — the client must veil and count the view' },
    isBlurred: { type: 'boolean', description: 'Attachment-level blur flag — the client must veil until the reader lifts it' },
  },
} as const;

export async function registerMetadataRoutes(
  fastify: FastifyInstance,
  authOptional: any,
  prisma: PrismaClient
) {
  const attachmentService = new AttachmentService(prisma);

  /**
   * #4923 — le DÉTAIL exige désormais les MÊMES bornes que la LISTE, plus bas
   * dans ce fichier : appartenance à la conversation (résolue sous les DEUX
   * colonnes, `userId` pour un inscrit et `id` pour un invité de lien —
   * `socketio/utils/participant-resolver.ts`), plancher d'historique du lien
   * partagé, masquage personnel, et cycle de vie du message porteur
   * (`carrierMessageStillServesBytes`, partagée avec `GET /attachments/:id`,
   * `services/attachments/attachmentReadVerdict.ts`).
   *
   * Rend un BOOLÉEN, jamais un motif : un id hors périmètre (existe, mais
   * ailleurs) et un id inexistant doivent rendre la MÊME réponse au site
   * d'appel, sinon la route redevient un oracle d'existence de pièce jointe —
   * le défaut que #4150 a fermé sur les impressions.
   */
  async function attachmentDetailReader(
    request: FastifyRequest,
    attachment: { messageId: string | null; uploadedBy: string | null; isViewOnce?: boolean | null }
  ): Promise<{ readonly readerParticipantId: string | null; readonly carrier: SubtitleCarrier | null } | null> {
    const authContext = (request as UnifiedAuthRequest).authContext;

    if (!attachment.messageId) {
      // Pas encore rattachée à un message (envoi en cours) : seul le
      // déposant y accède. Même repli que `resolveAttachmentReadVerdict`.
      const caller = authContext.isAnonymous ? authContext.participantId : authContext.userId;
      return Boolean(caller) && caller === attachment.uploadedBy ? { readerParticipantId: null, carrier: null } : null;
    }

    const message = await prisma.message.findUnique({
      where: { id: attachment.messageId },
      select: {
        id: true, conversationId: true, ...CARRIER_LIFECYCLE_SELECT, ...READER_LIFECYCLE_MESSAGE_SELECT,
        isBlurred: true, isEncrypted: true, encryptionMode: true,
      },
    });
    if (!message) return null;

    // Même discriminant et même projection que la LISTE ci-dessous : un
    // participant sans ligne `User` (invité de lien) se résout par `id`,
    // jamais par `userId`.
    const isAnonymous = Boolean(authContext.isAnonymous && authContext.participantId);
    const participantSelect = { id: true, conversationId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT } as const;
    const participant = isAnonymous
      ? await prisma.participant.findUnique({ where: { id: authContext.participantId }, select: participantSelect })
      : await prisma.participant.findFirst({
          where: { conversationId: message.conversationId, userId: authContext.userId, isActive: true },
          select: participantSelect,
        });

    if (!participant || participant.conversationId !== message.conversationId) return null;

    // Les octets suivent la vie du message porteur — rappelé, expiré, ou
    // brûlure de vue unique consommée (cf. `carrierMessageLifecycle.ts`).
    const now = new Date();
    if (!carrierMessageStillServesBytes(message, now)) return null;

    // #9589 — puis l'échéance de CE lecteur (décompte, consommation après
    // lecture, vue unique ouverte) : même loi que `GET /attachments/:id`.
    const readerReads = await readerStillReadsBytes(prisma, {
      messageId: message.id,
      message,
      attachmentIsViewOnce: attachment.isViewOnce,
      readerParticipantId: participant.id,
      now,
    });
    if (!readerReads) return null;

    const [historyFloor, personalHiding] = await Promise.all([
      loadHistoryFloor(prisma, participant),
      loadPersonalHistoryHiding(prisma, {
        userId: isAnonymous ? null : authContext.userId,
        conversationId: message.conversationId,
      }),
    ]);

    // Une seule requête referme À LA FOIS le plancher d'historique et le
    // masquage personnel — le même idiome que la LISTE, appliqué à un message
    // NOMMÉ plutôt qu'à une page.
    const visible = await prisma.message.findFirst({
      where: applyPersonalHistoryHiding(
        applyHistoryFloor({ id: message.id, conversationId: message.conversationId, AND: [messageLifetimeOpen()] }, historyFloor),
        personalHiding
      ),
      select: { id: true },
    });
    return visible !== null ? { readerParticipantId: participant.id, carrier: message } : null;
  }

  /**
   * GET /attachments/:attachmentId/metadata
   * Get attachment metadata including transcription, translations, and voice analysis
   */
  fastify.get(
    '/attachments/:attachmentId/metadata',
    {
      // #4923 — `authRequired` (JWT seul) excluait tout invité de lien
      // partagé du chemin nominal AVANT même la question d'appartenance.
      // `authOptional` + la garde manuelle ci-dessous couvrent les deux
      // natures d'appelant, comme la LISTE voisine.
      onRequest: [authOptional],
      schema: {
        description: 'Get comprehensive attachment metadata including transcription (with voice quality analysis), translated audios, and all metadata fields. Returns the complete attachment object with all relations. Caller must be an active member of the conversation the attachment belongs to.',
        tags: ['attachments'],
        summary: 'Get attachment metadata',
        params: {
          type: 'object',
          required: ['attachmentId'],
          properties: {
            attachmentId: {
              type: 'string',
              description: 'Unique attachment identifier'
            }
          }
        },
        response: {
          200: {
            description: 'Attachment metadata retrieved successfully',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  attachment: messageAttachmentSchema
                }
              }
            }
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          // #4923 — sert aussi le cas « existe, mais hors de la portée de
          // l’appelant » : voir `attachmentDetailReader`.
          404: {
            description: 'Attachment not found (or not visible to this caller)',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      }
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const authContext = (request as UnifiedAuthRequest).authContext;
        if (!authContext || !authContext.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const { attachmentId } = request.params as AttachmentParams;

        const found = await attachmentService.getAttachmentWithMetadata(attachmentId);
        const now = new Date();
        const signer = readerFileUrlSignerFromEnv(now);

        // #26356 — le fichier d'un FOND, qu'aucun message ne porte, a sa loi et sa fiche.
        if (found && isBackgroundFile(found)) {
          const background = await backgroundFileDetail(prisma, { attachmentId, request, signer, now });
          if (!background) return sendNotFound(reply, 'ATTACHMENT_NOT_FOUND', { message: 'Attachment not found' });
          reply.header('Cache-Control', 'private, no-cache');
          reply.header('ETag', background.etag);
          if (request.headers['if-none-match'] === background.etag) return reply.code(304).send();
          return sendSuccess(reply, { attachment: background.attachment });
        }

        const reader = found ? await attachmentDetailReader(request, found) : null;
        if (!found || !reader) {
          return sendNotFound(reply, 'ATTACHMENT_NOT_FOUND', { message: 'Attachment not found' });
        }
        // La marque d'un ancien fond, parti depuis dans un message, nomme une
        // conversation que ce lecteur ne connaît pas forcément : elle ne sort pas.
        const { wallpaperConversationId: _backgroundOf, ...stored } = found;

        // #9646 — les adresses d'une pièce protégée sont celles de CE lecteur.
        // Signées, elles changent à chaque pas d'échéance : l'ETag les suit et
        // la réponse se revalide, sans quoi un 304 rendrait une adresse échue.
        const [attachment] = await signAttachmentsForReader(prisma, {
          attachments: [stored],
          readerParticipantId: reader.readerParticipantId,
          signer,
        });
        const signed = attachment !== stored;
        const etag = signed
          ? `"${stored.id}-${createHash('sha256').update(String(attachment.fileUrl)).digest('base64url').slice(0, 16)}"`
          : `"${stored.id}-${(stored as { updatedAt?: Date }).updatedAt?.getTime() ?? 0}"`;
        if (request.headers['if-none-match'] === etag) {
          return reply.code(304).send();
        }

        reply.header('Cache-Control', signed ? 'private, no-cache' : 'private, max-age=3600, stale-while-revalidate=86400');
        reply.header('ETag', etag);

        // #20017 — la loi du CONTENU LATÉRAL, que la route jumelle
        // `…/subtitles/:lang` applique quarante lignes plus bas
        // (`servedSubtitles` → `subtitlesMayTravel`, qui EST
        // `mediaSideContentMayTravel`) et que celle-ci n'appliquait pas :
        // `attachment: messageAttachmentSchema` DÉCLARE `transcription`, donc
        // rien ne la retenait au sérialiseur.
        //
        // APRÈS la signature, sur l'objet remis : l'adresse et le contenu
        // latéral sont deux lois indépendantes, et appliquer celle-ci en
        // dernier garantit qu'aucun spread de la ligne brute ne la suit.
        // `reader.carrier` est nul pour le déposant d'une pièce PAS ENCORE
        // rattachée — il n'y a alors pas de porteur, et la loi juge la pièce
        // seule, ce qui est exact et non un repli permissif.
        const served = {
          ...attachment,
          ...servedSideContent({ ...attachment, message: reader.carrier } as Parameters<typeof servedSideContent>[0]),
        };

        return sendSuccess(reply, { attachment: served });
      } catch (error: unknown) {
        logger.error('error fetching attachment metadata', error);
        return sendInternalError(reply, 'METADATA_FETCH_FAILED', { message: 'Failed to fetch attachment metadata' });
      }
    }
  );

  /**
   * GET /attachments/:attachmentId/subtitles/:lang — #11329
   *
   * La transcription d'une vidéo ou d'un vocal, en WebVTT. `auto` descend le
   * prisme du LECTEUR (`recipientLanguages` pour un inscrit, la langue de sa
   * participation pour un invité de lien) ; un code nomme une langue précise.
   * Mêmes bornes que la fiche ci-dessus, et le même 404 pour une pièce
   * PROTÉGÉE (`subtitlesMayTravel`) que pour une pièce inexistante.
   */
  fastify.get(
    '/attachments/:attachmentId/subtitles/:lang',
    {
      onRequest: [authOptional],
      schema: {
        description: 'Serve the transcription of a video or voice attachment as WebVTT subtitles. `auto` resolves the reader\'s language through the Prisme (rank by rank, original when no rank is served); a language code asks for that language. Protected attachments (view-once, blurred, ephemeral, encrypted) never serve subtitles.',
        tags: ['attachments'],
        summary: 'Get attachment subtitles (WebVTT)',
        params: {
          type: 'object',
          required: ['attachmentId', 'lang'],
          properties: {
            attachmentId: { type: 'string', description: 'Unique attachment identifier' },
            lang: { type: 'string', description: '`auto` or a language code (validated after authentication)' },
          },
        },
        response: {
          200: { description: 'WebVTT subtitles', type: 'string' },
          400: { description: 'Malformed language code', ...errorResponseSchema },
          401: { description: 'Authentication required', ...errorResponseSchema },
          404: { description: 'No subtitles for this caller and language', ...errorResponseSchema },
          500: { description: 'Internal server error', ...errorResponseSchema },
        },
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const authContext = (request as UnifiedAuthRequest).authContext;
        if (!authContext || !authContext.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required', { code: AUTH_ERROR_CODES.UNAUTHORIZED });
        }
        const { attachmentId, lang } = request.params as { attachmentId: string; lang: string };
        if (!new RegExp(SUBTITLE_LANG_PATTERN).test(lang)) {
          return sendBadRequest(reply, 'INVALID_LANGUAGE', { message: 'lang must be `auto` or a language code' });
        }

        const source = await prisma.messageAttachment.findUnique({
          where: { id: attachmentId },
          select: subtitleSourceSelect,
        });
        const reader = source ? await attachmentDetailReader(request, source) : null;
        const readerLanguages = reader ? await subtitleReaderLanguages(authContext, reader.readerParticipantId) : [];
        const served = source && reader
          ? servedSubtitles({ attachment: source, carrier: reader.carrier, requested: lang, readerLanguages })
          : null;
        if (!served) {
          return sendNotFound(reply, 'SUBTITLES_NOT_FOUND', { message: 'Subtitles not found' });
        }

        reply.header('Cache-Control', 'private, no-cache');
        reply.header('Content-Language', served.language);
        reply.header('Vary', 'Authorization, X-Session-Token');
        return reply.type('text/vtt; charset=utf-8').send(served.vtt);
      } catch (error: unknown) {
        logger.error('error serving attachment subtitles', { error });
        return sendInternalError(reply, 'SUBTITLES_FETCH_FAILED', { message: 'Failed to serve subtitles' });
      }
    }
  );

  async function subtitleReaderLanguages(
    authContext: UnifiedAuthRequest['authContext'],
    readerParticipantId: string | null
  ): Promise<readonly string[]> {
    if (!authContext.isAnonymous) {
      const user = await prisma.user.findUnique({ where: { id: authContext.userId }, select: RECIPIENT_LANG_SELECT });
      return recipientLanguages(user);
    }
    const participantId = readerParticipantId ?? authContext.participantId;
    if (!participantId) return [];
    const participant = await prisma.participant.findUnique({ where: { id: participantId }, select: { language: true } });
    return participant?.language ? [participant.language] : [];
  }

  /**
   * DELETE /attachments/:attachmentId
   * Supprime un attachment (support utilisateurs authentifiés ET anonymes)
   */
  fastify.delete(
    '/attachments/:attachmentId',
    {
      onRequest: [authOptional],
      schema: {
        description: 'Delete an attachment and its associated files (original and thumbnail). Authorization rules: attachment owner can delete their own files, admins/moderators can delete any attachment, anonymous users can only delete their own attachments. This permanently removes the file from storage.',
        tags: ['attachments'],
        summary: 'Delete attachment',
        params: {
          type: 'object',
          required: ['attachmentId'],
          properties: {
            attachmentId: {
              type: 'string',
              description: 'Unique attachment identifier'
            }
          }
        },
        response: {
          200: {
            description: 'Attachment deleted successfully',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  message: { type: 'string', example: 'Attachment deleted successfully' }
                }
              }
            }
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          403: {
            description: 'Insufficient permissions - can only delete own attachments',
            ...errorResponseSchema
          },
          404: {
            description: 'Attachment not found',
            ...errorResponseSchema
          },
          409: {
            description: 'End-to-end encrypted message: erase it through the encrypted signal channel',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      }
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const authContext = (request as UnifiedAuthRequest).authContext;

        // `isAnonymous` vaut `true` sur le contexte d'un VISITEUR NU : la garde
        // `!isAuthenticated && !isAnonymous` était donc toujours fausse et ne
        // rejetait personne. Un participant anonyme réellement identifié par un
        // jeton de session porte `isAuthenticated: true` — c'est le seul test utile.
        if (!authContext || !authContext.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const { attachmentId } = request.params as AttachmentParams;
        const userId = authContext.userId;
        const isAnonymous = authContext.isAnonymous;

        const attachment = await attachmentService.getAttachment(attachmentId);
        if (!attachment) {
          return sendNotFound(reply, 'Attachment not found');
        }

        let hasPermission = false;

        if (isAnonymous) {
          hasPermission = attachment.uploadedBy === userId && attachment.isAnonymous;
        } else {
          // Retirer le média d'autrui est un geste de modération de contenu :
          // la table des rôles de plateforme privilégiés le gouverne (#11217).
          hasPermission = isPrivilegedPlatformRole(authContext.registeredUser?.role) ||
            await ownsAsUploader(prisma, attachment.uploadedBy, userId);
        }

        const messageId = attachment.messageId ?? null;
        if (!hasPermission) {
          // #26215 — une pièce que l'historique ne lui ouvre pas répond comme une pièce inconnue.
          const placed = messageId ? await prisma.message.findUnique({ where: { id: messageId }, select: { conversationId: true, createdAt: true, lifetimeEndsAt: true } }) : null;
          if (placed && await hiddenFromMember(prisma, historyReaderFromAuthContext(authContext), placed)) return sendNotFound(reply, 'Attachment not found');
          return sendForbidden(reply, 'Insufficient permissions - You can only delete your own attachments');
        }

        // #13802 — la pièce d'un message scellé au serveur s'efface comme lui
        // (#13142), par signal chiffré ; jugée sur la LIGNE de son message,
        // après le contrôle du droit.
        const carrier = messageId
          ? await prisma.message.findUnique({
              where: { id: messageId },
              select: { conversationId: true, isEncrypted: true, encryptionMode: true },
            })
          : null;
        if (carrier && await messageRefusesPlainErasure(prisma, carrier)) {
          return sendError(reply, 409, SIGNAL_CHANNEL_REFUSAL.error, { code: SIGNAL_CHANNEL_REFUSAL.code });
        }
        await attachmentService.deleteAttachment(attachmentId);
        // #20019 — l'audience vivante ET la file hors ligne, par leur site
        // unique : ce retrait ne partait qu'à `conversation:<id>`, sans file.
        await broadcastAttachmentDeleted({
          prisma,
          manager: fastify.socketIOHandler?.getManager(),
          messageId,
          attachmentId,
          // Les DEUX rôles, dérivés séparément d'`isAnonymous` : cette route est
          // `authOptional`, et un INVITÉ y retire la pièce qu'il a téléversée —
          // `authContext.userId` porte alors un `Participant.id`, qu'un champ
          // nommé `actorUserId` ne doit pas recevoir (CLAUDE.md, § Authentication).
          actorUserId: isAnonymous ? null : userId,
          ...(isAnonymous ? { actorParticipantId: userId } : {}),
          onError: (err) => logger.warn('attachment:deleted broadcast failed', { attachmentId, error: err }),
        });
        // #17022 — une séance « ensemble » qui lisait cette pièce s'arrête chez les deux.
        if (carrier && togetherMediaOf(attachment.mimeType)) {
          await cutTogetherWhere({ conversationId: carrier.conversationId });
        }

        return sendSuccess(reply, { message: 'Attachment deleted successfully' });
      } catch (error: unknown) {
        logger.error('error deleting attachment', error);
        return sendInternalError(reply, 'Error deleting attachment');
      }
    }
  );

  /**
   * GET /conversations/:conversationId/attachments
   * Récupère les attachments d'une conversation (support authentifiés ET anonymes)
   *
   * Ce que cette LISTE sert, et pourquoi (#4392, critère 3 : « pour que le
   * prochain lot n'ait pas à reposer la question » ; #4887, critères 2 et 3).
   *
   * SERVI : les QUINZE clés de `conversationAttachmentListItemSchema` (voir son
   * doc-comment) — les sept de `messageAttachmentMinimalSchema` qu'il épand,
   * plus les six que la galerie REND, plus les deux drapeaux de protection
   * ajoutés au #9249. Et rien d'autre : `fast-json-stringify` supprime toute
   * clé qu'aucun schéma ne déclare — c'est ce qui retenait les drapeaux.
   *
   * NI CHARGÉ NI SERVI : `transcription` et `translations`. #4392 avait mesuré
   * que `AttachmentService.getConversationAttachments` les demandait à MongoDB
   * pour chaque pièce de la page — jusqu'à 100 — et que le sérialiseur les
   * jetait ; l'issue #4392 les portait comme « servies systématiquement », la
   * mesure disait CHARGÉES, jamais servies. Le comptage des lecteurs rendait
   * zéro par CONSTRUCTION, et zéro aussi en balayant les clients : web —
   * `apps/web/components/attachments/AttachmentGallery.tsx`, qui ne cite ni
   * l'une ni l'autre ; iOS/SDK — `ConversationsEndpoint.byConversationIdAttachments`
   * est DÉCLARÉ et jamais appelé ; Android — aucun endpoint.
   *
   * #4887 a soldé ce travail mort au sens exact de #4177 : le service lit
   * désormais `attachmentServiceRowSelect` (27 colonnes, sans les deux
   * lourdes) et rend un `Attachment`. Le retrait s'est fait au `select`,
   * JAMAIS par un élargissement du schéma — la distinction liste / détail
   * établie par #4392 tient : le DÉTAIL (`GET /attachments/:id/metadata`,
   * `messageAttachmentSchema`) reste le seul à servir ces deux colonnes.
   *
   * Deux témoins gardent l'ensemble, et ils gardent deux choses différentes :
   * `__tests__/unit/routes/attachments/conversation-attachments-served-keys.test.ts`
   * gèle le jeu de clés SERVI (la réponse), et
   * `__tests__/unit/services/attachments/conversation-attachments-select.test.ts`
   * gèle les colonnes DEMANDÉES (la requête) — un double Prisma rend ce qu'on
   * lui dit quel que soit le `select`, donc seul l'argument passé à `findMany`
   * peut attester d'un retrait de colonne.
   */
  fastify.get(
    '/conversations/:conversationId/attachments',
    {
      onRequest: [authOptional],
      schema: {
        description: 'Get all attachments from a conversation with optional filtering by type. Supports pagination. Authenticated users must be members of the conversation. Anonymous users must have view history permission on their share link.',
        tags: ['attachments', 'conversations'],
        summary: 'List conversation attachments',
        params: {
          type: 'object',
          required: ['conversationId'],
          properties: {
            conversationId: {
              type: 'string',
              description: 'Conversation unique identifier'
            }
          }
        },
        querystring: {
          type: 'object',
          properties: {
            type: {
              type: 'string',
              enum: ['image', 'document', 'audio', 'video', 'text'],
              description: 'Filter by attachment type'
            },
            limit: {
              type: 'number',
              minimum: 1,
              maximum: 100,
              default: 50,
              description: 'Maximum number of attachments to return'
            },
            offset: {
              type: 'number',
              minimum: 0,
              default: 0,
              description: 'Number of attachments to skip (for pagination)'
            },
            together: {
              type: 'boolean',
              description: 'Only what can be played together (#18817): no view-once piece or message, no ephemeral message'
            },
          },
        },
        response: {
          200: {
            description: 'Attachments retrieved successfully',
            type: 'object',
            properties: {
              success: { type: 'boolean', example: true },
              data: {
                type: 'object',
                properties: {
                  attachments: {
                    type: 'array',
                    items: conversationAttachmentListItemSchema
                  }
                }
              }
            }
          },
          401: {
            description: 'Authentication required',
            ...errorResponseSchema
          },
          // #4856 — un invité anonyme dont le `participantId` de session ne
          // résout plus à aucune ligne (retiré entretemps) est un « je ne
          // trouve pas » sur SA PROPRE identité, pas un refus d'accès à un
          // tiers : rien à cacher.
          404: {
            description: 'Conversation not found — or the caller is not a member (#8116: both answer the same) — or the anonymous participant this session was authenticated as no longer exists',
            ...errorResponseSchema
          },
          500: {
            description: 'Internal server error',
            ...errorResponseSchema
          }
        }
      },
    },
    async (request: FastifyRequest, reply: FastifyReply) => {
      try {
        const authContext = (request as UnifiedAuthRequest).authContext;

        // `isAnonymous` vaut `true` sur le contexte d'un VISITEUR NU : la garde
        // `!isAuthenticated && !isAnonymous` était donc toujours fausse et ne
        // rejetait personne. Un participant anonyme réellement identifié par un
        // jeton de session porte `isAuthenticated: true` — c'est le seul test utile.
        if (!authContext || !authContext.isAuthenticated) {
          return sendUnauthorized(reply, 'Authentication required');
        }

        const { conversationId } = request.params as ConversationParams;
        const query = request.query as ConversationAttachmentsQuery;

        // Le discriminant est le TYPE d'identité, pas `isAuthenticated` : un
        // participant anonyme muni d'un jeton de session est authentifié lui
        // aussi. Tester `isAuthenticated` en premier le faisait tomber dans la
        // branche « utilisateur enregistré », où la recherche par `userId`
        // échoue — et rendait la branche anonyme ci-dessous inatteignable.
        //
        // La galerie est un SECOND LECTEUR des messages de la conversation :
        // elle en sert les pièces jointes, avec leur URL, leur nom d'origine et
        // la transcription des audios. Elle doit donc s'arrêter aux mêmes
        // bornes que le premier lecteur (`GET /conversations/:id/messages`), et
        // les tenir des mêmes modules — sans quoi la règle a deux énoncés qui
        // dérivent l'un de l'autre.
        const isAnonymous = Boolean(authContext.isAnonymous && authContext.participantId);
        // La projection du plancher est PARTAGÉE avec `GET messages` et `/sync`
        // — l'omettre d'un champ ferait retomber ce lecteur sur le lien
        // pendant que les deux autres appliquent la ligne, soit la règle à
        // deux énoncés que ce bloc s'interdit.
        const participantSelect = {
          id: true,
          conversationId: true,
          ...HISTORY_FLOOR_PARTICIPANT_SELECT,
        } as const;

        const participant = isAnonymous
          ? await prisma.participant.findUnique({
              where: { id: authContext.participantId },
              select: participantSelect,
            })
          : await prisma.participant.findFirst({
              where: {
                conversationId,
                userId: authContext.userId,
                isActive: true,
              },
              select: participantSelect,
            });

        if (!participant) {
          // #4856 — les deux branches n'étaient pas le même refus : la
          // branche anonyme cherche la ligne `Participant` de SA PROPRE
          // session (son `participantId` de jeton), jamais celle d'un tiers
          // — son absence est un « je ne trouve pas ». La branche inscrite,
          // elle, cherche un membership sous l'identité de l'appelant dans
          // CETTE conversation : rien n'y distingue « pas membre » de
          // « conversation inexistante », et la réponse est celle de toute
          // lecture d'une conversation (#8116) — le 404 d'une conversation
          // introuvable, jamais un 403 qui dirait qu'elle existe.
          return isAnonymous
            ? sendNotFound(reply, 'Participant not found')
            : refuserCommeIntrouvable(reply);
        }

        if (isAnonymous && participant.conversationId !== conversationId) {
          return refuserCommeIntrouvable(reply);
        }

        // `participant.shareLinkId` et non la copie embarquée dans
        // `anonymousSession` : la jointure anonyme écrit le fait DEUX fois
        // (`routes/anonymous.ts`), et la colonne est celle que lisent
        // `messages.ts`, `/sync` et le module de plancher. Elle est aussi la
        // seule des deux qu'un utilisateur INSCRIT entré par un lien porte —
        // c'est par là que la galerie servait tout l'avant-jointure.
        //
        // Le plancher RÉTRÉCIT la lecture, il ne la refuse pas : ce participant
        // voit les messages postés depuis son arrivée, donc leurs médias.
        //
        // Les deux lectures sont indépendantes et recouvertes. `Promise.all`
        // est sûr ici bien que leurs postures d'échec diffèrent : le masquage
        // personnel ne rejette jamais (il se dégrade en « on sert »), donc le
        // seul rejet possible est celui du plancher, et il n'abandonne aucune
        // promesse sans écouteur.
        const [historyFloor, personalHiding] = await Promise.all([
          loadHistoryFloor(prisma, participant),
          loadPersonalHistoryHiding(prisma, {
            userId: isAnonymous ? null : authContext.userId,
            conversationId,
          }),
        ]);

        const messageFilter = applyPersonalHistoryHiding(
          historyFloor ? { createdAt: { gte: historyFloor } } : {},
          personalHiding
        );

        const attachments = await attachmentService.getConversationAttachments(
          conversationId,
          {
            type: query.type,
            limit: query.limit,
            offset: query.offset,
            messageFilter,
            ...(query.together === true ? { attachmentFilter: togetherPlayableAttachmentWhere() } : {}),
          }
        );

        // #9646 — la galerie sert les pièces protégées sous les adresses de CE lecteur.
        const served = await signAttachmentsForReader(prisma, {
          attachments,
          readerParticipantId: participant.id,
          signer: readerFileUrlSignerFromEnv(new Date()),
        });

        return sendSuccess(reply, { attachments: served });
      } catch (error: unknown) {
        logger.error('error fetching conversation attachments', error, { conversationId: (request.params as ConversationParams)?.conversationId });
        return sendInternalError(reply, 'Error fetching attachments');
      }
    }
  );
}
