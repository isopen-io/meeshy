import { messageLifetimeOpen } from '@meeshy/shared/utils/message-lifetime';
import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { servedLinkMetadata, type LinkSenderFacts } from '../../services/messaging/linkTrackingAuthor';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ouvrirConversationLisible } from './utils/conversation-read-gate';
import {
  loadPersonalHistoryHiding,
  applyPersonalHistoryHiding,
  NO_PERSONAL_HIDING,
  type PersonalHistoryHiding
} from '../../services/personalHistoryFilter';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { applyHistoryFloor, historyReaderFromAuthContext, loadReaderHistoryFloor } from '../../services/historyFloor';
import { readerShareLinkHasExpired, refuseExpiredShareLink } from '../../services/shareLinkReadGate';
import { attachmentMediaSelect, attachmentSideContentSelect, MESSAGE_ATTACHMENT_ORDER } from '../../services/attachments/attachmentIncludes';
import { sendSuccess, sendNotFound, sendInternalError } from '../../utils/response';
import { servePostReplyCitations } from '../../services/messaging/servedPostReply';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { hoistLocationOnto } from '../../services/location/sharedPlace';
import { hoistStickerOnto } from '../../services/stickers/messageSticker';
import { transformTranslationsToArray, type MessageTranslationJSON } from '../../utils/translation-transformer';
import { mapMessageProtectionFields, MESSAGE_PROTECTION_SELECT } from './messages-list-query';
import { servedQuotedMessage, type QuotedMessageRow } from '../../services/messaging/servedQuotedMessage';
import { attachmentReplyToFromMetadata } from '../../services/messaging/attachmentReplySnapshot';
import { withOrphanedSenderRepair } from '../../services/messaging/withOrphanedSenderRepair';
import { loadQuotedEphemeralReaders, type EphemeralReaderResolution } from './ephemeralReaderDeadlines';
import { keepAliveForReader, withInheritedExpiry } from '../../services/messaging/quoteCascade';
import { readerParticipantIdOf } from './readerParticipant';
import { servedSideContent } from '../../services/attachments/mediaSideContent';
import { signMessagesAttachmentsForReader } from '../../services/attachments/signServedAttachments';
import { readerFileUrlSignerFromEnv } from '../../services/attachments/readerFileSignature';
import { captureNoticeWithheldFrom } from '../../services/messaging/captureNoticeVisibility';
import { AT_REST_MESSAGE_SELECT, revealAtRestRowsForWire } from '../../services/messaging/serverAtRest';
import { gatewayKeyring } from '../../services/messaging/atRestTranslationSource';
import { withCallSummaryParticipantNames } from '../../services/calls/callSummaryParticipantNames';
import { withoutBornMaskedQuotes } from '../../services/messaging/bornMaskedLines';
import { withoutQuotesBelowFloor } from '../../services/messaging/quoteHistoryFloor';

const logger = enhancedLogger.child({ module: 'ThreadsRoute' });

const MAX_THREAD_MESSAGES = 200;
const MAX_DEPTH = 10;

const threadMessageSelect = {
  id: true,
  content: true,
  originalLanguage: true,
  conversationId: true,
  senderId: true,
  messageType: true,
  messageSource: true,
  origin: true,
  editedAt: true,
  deletedAt: true,
  replyToId: true,
  reactionSummary: true,
  reactionCount: true,
  translations: true,
  validatedMentions: true,
  createdAt: true,
  updatedAt: true,
  // Lot 1 : le fil affiche une bulle complète pour la racine ET pour le
  // message cité (replyTo) — sans `metadata`, un message géolocalisé perd
  // sa position dans ce thread alors qu'il la restitue ailleurs.
  metadata: true,
  // #4885 — les quatre drapeaux de protection : `formatThreadMessage` étale
  // `...message`, donc les sélectionner suffit à les servir. Sans eux, un
  // message à vue unique ouvert par son fil de réponses était FORWARDABLE
  // au même titre que celui trouvé par `GET .../messages/search`.
  ...MESSAGE_PROTECTION_SELECT,
  // #12822 — de quoi ouvrir un message `server`/`hybrid` et ses traductions
  // (`revealAtRestRowsForWire`) ; le chiffré ne sort pas.
  ...AT_REST_MESSAGE_SELECT,
  sender: {
    select: {
      id: true,
      userId: true,
      displayName: true,
      avatar: true,
      type: true,
      role: true,
      language: true,
      user: {
        select: {
          id: true,
          username: true,
          displayName: true,
          firstName: true,
          lastName: true,
          avatar: true,
          systemLanguage: true,
          role: true
        }
      }
    }
  },
  // #20017, #21818 — la PROTECTION et le chiffrement de la pièce : `attachmentMediaSelect`
  // porte `transcription` et `translations` et aucun d'entre eux, donc la loi
  // du contenu latéral ne pourrait rien garder sans eux (`maskedAttachment` ne
  // regarde que les drapeaux PRÉSENTS). Le PORTEUR, lui, est déjà complet —
  // `MESSAGE_PROTECTION_SELECT` + `deletedAt` + `AT_REST_MESSAGE_SELECT`
  // couvrent les sept colonnes de `MESSAGE_SIDE_PROTECTION_SELECT`, et le
  // message du fil EST le porteur de ses pièces : aucune requête de plus.
  attachments: { select: { ...attachmentMediaSelect, ...attachmentSideContentSelect }, orderBy: MESSAGE_ATTACHMENT_ORDER },
  replyTo: {
    select: {
      id: true,
      content: true,
      // #7927 — un parent supprimé garde `content` en base : sans ce champ, la
      // citation le resservirait.
      deletedAt: true,
      originalLanguage: true,
      createdAt: true,
      senderId: true,
      validatedMentions: true,
      // Même rappel que ci-dessus, sur le message CITÉ cette fois.
      metadata: true,
      // #4952 — sans ces quatre drapeaux, `servedQuotedMessage` ne peut pas
      // savoir que le message CITÉ est protégé : `quotedMessageIsProtected`
      // les lit tous, et une citation manquante sur l'un d'eux servirait le
      // texte en clair en croyant appliquer la garde.
      isViewOnce: true,
      isBlurred: true,
      isEncrypted: true,
      effectFlags: true,
      // #12822 — le message CITÉ `server`/`hybrid` s'ouvre comme la racine.
      conversationId: true,
      encryptionMode: true,
      encryptedContent: true,
      encryptionMetadata: true,
      // #8562 — l'échéance du LECTEUR se résout depuis ces deux champs ; la
      // colonne brute n'est jamais resservie pour un éphémère.
      ephemeralDuration: true,
      expiresAt: true,
      lifetimeEndsAt: true,
      sender: {
        select: {
          id: true,
          userId: true,
          displayName: true,
          avatar: true,
          type: true,
          language: true,
          user: {
            select: {
              id: true,
              username: true,
              displayName: true,
              firstName: true,
              lastName: true,
              avatar: true
            }
          }
        }
      },
      attachments: {
        orderBy: MESSAGE_ATTACHMENT_ORDER,
        select: {
          id: true,
          fileName: true,
          originalName: true,
          mimeType: true,
          fileSize: true,
          fileUrl: true,
          thumbnailUrl: true,
          thumbHash: true,
          // Les mêmes trois drapeaux, au niveau de la PIÈCE JOINTE cette
          // fois : `maskedAttachment` (`servedQuotedMessage`) les lit pour
          // décider si CETTE pièce, indépendamment du message qui la porte,
          // doit perdre son URL et son ThumbHash.
          isViewOnce: true,
          isBlurred: true,
          effectFlags: true
        }
      }
    }
  },
  _count: {
    select: {
      reactions: true
    }
  }
};

/**
 * Hisse `metadata.location` ET `metadata.sticker` sur un message de fil ET
 * sur son `replyTo` imbriqué (le message cité). Les deux affichent une vraie
 * bulle complète — un hoist qui ne porterait que sur la racine laisserait la
 * citation sans position ni décoration, comme si le message cité n'en avait
 * jamais eu.
 */
function hoistThreadMessageLocation<T extends Record<string, unknown>>(message: T): T {
  const hoisted: T = hoistStickerOnto(hoistLocationOnto(message));
  const replyTo = (hoisted as { replyTo?: unknown }).replyTo;
  if (replyTo && typeof replyTo === 'object' && !Array.isArray(replyTo)) {
    return {
      ...hoisted,
      replyTo: hoistStickerOnto(hoistLocationOnto(replyTo as Record<string, unknown>)),
    } as T;
  }
  return hoisted;
}

/**
 * `threadMessageSelect` rapporte `translations` sous sa forme de STOCKAGE — une
 * carte Mongo indexée par langue — alors que toutes les autres routes de
 * messages servent le tableau au format API. Le fil renvoyait le résultat
 * Prisma verbatim, et son schéma de réponse (`additionalProperties: true`) le
 * laissait passer sans broncher : pas de 500 comme sur `pinned-messages`, mais
 * une charge que le client ne sait pas lire. `APIMessage.init(from:)` décode ce
 * tableau avec `try` et non `try?` (SDK iOS) — un message de fil serait
 * indécodable EN ENTIER, pas seulement privé de ses traductions.
 */
function serializeThreadMessage<T extends Record<string, unknown>>(message: T): T {
  return {
    ...message,
    translations: transformTranslationsToArray(
      message.id as string,
      message.translations as Record<string, MessageTranslationJSON> | null
    ),
    // #10286 — un invité anonyme ne sert jamais sa carte de liens suivis.
    metadata: servedLinkMetadata(message.metadata, message.sender as LinkSenderFacts | null | undefined),
    // #19672 — `attachmentMediaSelect` charge `translations` avec le chemin
    // disque de chaque piste ; le schéma du fil (`additionalProperties: true`)
    // ne le retire pas.
    ...(Array.isArray(message.attachments)
      ? { attachments: message.attachments.map((att) => servedThreadAttachment(att, message)) }
      : {}),
  };
}

/**
 * #19672 retirait le CHEMIN DISQUE de chaque piste. #20017 ajoute le reste de
 * la loi : `servedAttachmentTranslations` est la moitié que `servedSideContent`
 * contient déjà, et la transcription comme la description partaient dans le
 * même objet littéral — le schéma du fil étant `additionalProperties: true`,
 * il ne retient RIEN.
 *
 * Le porteur est le message du fil lui-même, passé ici plutôt que relu : il est
 * déjà chargé avec ses sept colonnes de protection (cf. `threadMessageSelect`).
 *
 * #21818 — le chiffrement de la pièce est lu pour la loi, pas servi.
 */
function servedThreadAttachment(attachment: unknown, carrier: unknown): unknown {
  if (!attachment || typeof attachment !== 'object') return attachment;
  const { isEncrypted: _isEncrypted, encryptionMode: _encryptionMode, ...row } = attachment as Record<string, unknown>;
  return {
    ...row,
    ...servedSideContent({ ...(attachment as Record<string, unknown>), message: carrier } as Parameters<typeof servedSideContent>[0]),
  };
}

/**
 * Applique `servedQuotedMessage` — le site UNIQUE partagé avec la liste REST
 * et `message:new` socket — au `replyTo` imbriqué d'un message de fil (#4952).
 *
 * `threadMessageSelect.replyTo` charge la ligne CITÉE en entier (content,
 * traductions absentes du select, pièces jointes) ; sans ce masquage, un
 * message à vue unique / flouté / chiffré ouvert par son fil de réponses
 * servait son texte et ses pièces jointes en clair dans la citation — alors
 * que le message RACINE porte déjà ses drapeaux depuis #4885 et que le schéma
 * de réponse (`additionalProperties: true`) ne tronque rien qui les
 * accompagnerait.
 *
 * #6164 — l'instantané de la PIÈCE NOMMÉE passe par la même unité, et il se lit
 * sur `message.metadata` : il est gravé sur le message QUI CITE, jamais sur le
 * message CITÉ (dont le `metadata`, chargé ici pour le hoist de position,
 * porterait la pièce que LUI visait un cran plus haut dans le fil). Sans ce
 * relais, l'aperçu du parent d'un fil désigne le média représentatif quand la
 * liste du même fil désigne la pièce nommée.
 */
function maskThreadMessageQuote<T extends Record<string, unknown>>(message: T, readers: QuotedReaders): T {
  const replyTo = (message as { replyTo?: unknown }).replyTo;
  if (!replyTo || typeof replyTo !== 'object' || Array.isArray(replyTo)) {
    return message;
  }
  const quotedRow = replyTo as Record<string, unknown> & QuotedMessageRow;
  return {
    ...message,
    replyTo: {
      ...quotedRow,
      ...servedQuotedMessage(quotedRow, {
        includeTranslations: false,
        attachmentReplyTo: attachmentReplyToFromMetadata(message['metadata']),
        ephemeralReader: { resolution: quotedRow.id ? readers.deadlines.get(quotedRow.id) : undefined, now: readers.now },
      }),
    },
  };
}

type QuotedReaders = { readonly deadlines: ReadonlyMap<string, EphemeralReaderResolution>; readonly now: Date };

const formatThreadMessage = <T extends Record<string, unknown>>(message: T, readers: QuotedReaders): T =>
  hoistThreadMessageLocation(maskThreadMessageQuote(serializeThreadMessage(message), readers));

const REFUS_DE_FIL = {
  sansSession: 'Authentication required to read this thread'
} as const;

export function registerThreadsRoutes(
  fastify: FastifyInstance,
  prisma: PrismaClient,
  requiredAuth: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
) {
  fastify.get<{ Params: { id: string; messageId: string } }>('/conversations/:id/threads/:messageId', {
    schema: {
      description: 'Get a flat thread: parent message + all nested replies recursively',
      tags: ['conversations', 'threads'],
      summary: 'Get thread for a message',
      params: {
        type: 'object',
        required: ['id', 'messageId'],
        properties: {
          id: { type: 'string', description: 'Conversation ID or identifier' },
          messageId: { type: 'string', description: 'Parent message ID' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            // Pas de sous-schéma pour `data` (forme récursive libre :
            // message + replyTo + replies[]) — `additionalProperties: true`
            // évite que fast-json-stringify le sérialise comme `{}` faute de
            // `properties` déclarées, ce qui aurait aussi bien tronqué le
            // hoist `location` en silence.
            data: { type: 'object', additionalProperties: true }
          }
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        403: errorResponseSchema,
        404: errorResponseSchema,
        500: errorResponseSchema
      }
    },
    preValidation: [requiredAuth]
  }, async (request, reply) => {
    try {
      const { id, messageId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const authContext = authRequest.authContext;

      const conversationId = await ouvrirConversationLisible({
        prisma,
        reply,
        authContext,
        identifiant: id,
        messages: REFUS_DE_FIL
      });
      if (!conversationId) {
        return;
      }
      // #7388 — la porte d'un lien de partage ÉCHU, la même que sur le fil.
      if (await readerShareLinkHasExpired(prisma, { conversationId, reader: historyReaderFromAuthContext(authContext) })) {
        return refuseExpiredShareLink(reply);
      }

      // La racine du fil est soumise au même masquage que ses réponses : un
      // fil dont la racine est masquée n'est pas un fil tronqué, il n'existe
      // plus pour ce lecteur — d'où le 404 plutôt qu'une racine vide.
      const hiding = await loadPersonalHistoryHiding(prisma, {
        userId: authContext.type === 'anonymous' ? null : authContext.userId,
        conversationId
      });
      // Même loi pour le plancher d'historique : une racine d'AVANT l'arrivée
      // du lecteur n'existe pas pour lui, et ses réponses non plus.
      const historyFloor = await loadReaderHistoryFloor(prisma, {
        conversationId,
        reader: historyReaderFromAuthContext(authContext)
      });

      const parent = await withOrphanedSenderRepair({ prisma, conversationIds: [conversationId] }, () =>
        prisma.message.findFirst({
          where: applyPersonalHistoryHiding(
            applyHistoryFloor({ id: messageId, conversationId, deletedAt: null, AND: [messageLifetimeOpen()] }, historyFloor),
            hiding
          ),
          select: threadMessageSelect
        })
      );

      if (!parent) {
        return sendNotFound(reply, 'Message not found');
      }
      if (await captureNoticeWithheldFrom(prisma, { row: parent, reader: historyReaderFromAuthContext(authContext) })) {
        return sendNotFound(reply, 'Message not found');
      }

      const collected = await collectThreadReplies(prisma, conversationId, messageId, hiding, historyFloor);

      // #7451 × #8630 — ce qui est mort pour CE lecteur ne se sert pas : un
      // éphémère échu, et toute réponse à ce qui l'est. Une racine morte
      // n'est pas un fil tronqué : le fil n'existe plus pour lui.
      const readerParticipantId = await readerParticipantIdOf(prisma, conversationId, authContext);
      const now = new Date();
      const readerPage = await keepAliveForReader(prisma, [parent, ...collected], readerParticipantId, now);
      if (!readerPage.alive.some((m) => m.id === parent.id)) {
        return sendNotFound(reply, 'Message not found');
      }
      const servedRoot = readerPage.alive.find((m) => m.id === parent.id) ?? parent;
      const replies = readerPage.alive.filter((m) => m.id !== parent.id);

      // #7950 — la citation d'une story retirée sort expurgée : UNE requête
      // pour le parent et toutes ses réponses.
      const readers: QuotedReaders = {
        deadlines: await loadQuotedEphemeralReaders(prisma, [servedRoot, ...replies], async () => readerParticipantId),
        now,
      };
      // #7451, #26334 — `formatThreadMessage` étale la ligne : les échéances servies sont celles de CE lecteur, jamais les colonnes.
      const served = (m: ThreadMessage) =>
        withInheritedExpiry({
          ...(formatThreadMessage(m as unknown as Record<string, unknown>, readers) as Record<string, unknown> & { id: string }),
          ...mapMessageProtectionFields(m, readerPage.deadlines.get(m.id), readerPage.readsDeadline(m)),
        }, readerPage.inherited);
      const quotable = await withoutQuotesBelowFloor(prisma, await withoutBornMaskedQuotes(prisma, authContext.type === 'anonymous' ? null : authContext.userId, [servedRoot, ...replies]), () => historyFloor);
      const opened = await revealAtRestRowsForWire(quotable, gatewayKeyring(prisma));
      const [servedParent, ...servedReplies] = await servePostReplyCitations(prisma, opened.map((m) => served(m as unknown as ThreadMessage)));
      // #9646 — les pièces d'un message protégé du fil, signées pour CE lecteur.
      // #18242 B2 — et le nom des participants d'un résumé d'appel, lu à la lecture.
      const [signedParent, ...signedReplies] = await withCallSummaryParticipantNames(prisma, await signMessagesAttachmentsForReader(prisma, {
        messages: [servedParent, ...servedReplies],
        readerParticipantId,
        signer: readerFileUrlSignerFromEnv(new Date()),
      }), { conversationId });
      return sendSuccess(reply, {
        parent: signedParent,
        replies: signedReplies,
        totalCount: replies.length
      });
    } catch (error) {
      const { id, messageId } = request.params;
      logger.error('Error fetching thread', { error, conversationId: id, messageId });
      return sendInternalError(reply, 'Error fetching thread');
    }
  });
}

function findReplies(
  prisma: PrismaClient,
  conversationId: string,
  parentIds: string[],
  hiding: PersonalHistoryHiding = NO_PERSONAL_HIDING,
  historyFloor: Date | null = null
) {
  return withOrphanedSenderRepair({ prisma, conversationIds: [conversationId] }, () =>
    prisma.message.findMany({
      where: applyPersonalHistoryHiding(
        applyHistoryFloor({ conversationId, replyToId: { in: parentIds }, deletedAt: null, AND: [messageLifetimeOpen()] }, historyFloor),
        hiding
      ),
      select: threadMessageSelect,
      orderBy: { createdAt: 'asc' as const }
    })
  );
}

type ThreadMessage = Awaited<ReturnType<typeof findReplies>>[number];

async function collectThreadReplies(
  prisma: PrismaClient,
  conversationId: string,
  rootMessageId: string,
  hiding: PersonalHistoryHiding = NO_PERSONAL_HIDING,
  historyFloor: Date | null = null
): Promise<ThreadMessage[]> {
  const allReplies: ThreadMessage[] = [];
  let frontier = [rootMessageId];

  for (let depth = 0; depth < MAX_DEPTH; depth++) {
    /* istanbul ignore next -- frontier is always non-empty here: initially [rootMessageId]; updated only when batch.length>0 (else we break first) */
    if (frontier.length === 0) break;

    // Le masquage s'applique à CHAQUE niveau, pas seulement au premier : une
    // réponse masquée coupe aussi la branche qu'elle porte, ce qui est le
    // comportement voulu — ses filles descendent d'un message que ce lecteur
    // ne voit plus.
    const batch = await findReplies(prisma, conversationId, frontier, hiding, historyFloor);

    if (batch.length === 0) break;

    allReplies.push(...batch);

    if (allReplies.length >= MAX_THREAD_MESSAGES) break;

    frontier = batch.map((m) => m.id);
  }

  return allReplies
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
    .slice(0, MAX_THREAD_MESSAGES);
}
