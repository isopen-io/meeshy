/**
 * Routes messages — surface LECTURE : GET /messages/:messageId, GET
 * /messages/:messageId/translations, GET /messages/:messageId/status-details,
 * GET /attachments/:attachmentId/status-details. Issue #4284. Point d'entrée :
 * messages.ts.
 */
import { signReaderAttachmentsIn, type ReaderBoundMessage, type SignableAttachment } from '../services/attachments/signedAttachmentUrls';
import { readerFileUrlSignerFromEnv } from '../services/attachments/readerFileSignature';
import { withServedEditAttribution } from '@meeshy/shared/utils/message-edit-attribution';
import { editAttributionReaderOf } from '../services/messaging/editAttributionReader';
import { AT_REST_MESSAGE_SELECT, lazyKeyring, revealAtRest } from '../services/messaging/serverAtRest';
import { getEncryptionService } from '../services/EncryptionService';
import { FastifyInstance } from 'fastify';
import { UnifiedAuthRequest } from '../middleware/auth.js';
import { attachmentFullSelect, MESSAGE_ATTACHMENT_ORDER } from '../services/attachments/attachmentIncludes';
import { servedSideContent, type SideContentCarrier, type SideContentRow } from '../services/attachments/mediaSideContent';
import { hoistLocationOnto } from '../services/location/sharedPlace';
import { hoistStickerOnto } from '../services/stickers/messageSticker';
import { loadViewOnceReaderStates, projectViewOnceForReader } from '../services/messaging/viewOnceAudience';
import { withoutQuotesBelowFloor } from '../services/messaging/quoteHistoryFloor';
import { HISTORY_FLOOR_PARTICIPANT_SELECT, loadHistoryFloor, loadReaderHistoryFloor, historyReaderFromAuthContext, type HistoryFloorJoin } from '../services/historyFloor';
import { transformTranslationsToArray, type MessageTranslationJSON } from '../utils/translation-transformer';
import { validatePagination } from '../utils/pagination';
import { getPresenceVisibilityService } from '../services/PresenceVisibilityService';
import {
  applyPresenceVisibilityAsOffline,
  type PresenceVisibility,
} from '@meeshy/shared/utils/presence-visibility';
import { presenceFor, viewerFromRequest } from './users/presence-gate';
import { validateParams, validateQuery } from '../validation/helpers.js';
import {
  MessageParamsSchema,
  AttachmentParamsSchema,
  MessageStatusDetailsQuerySchema,
} from '../validation/messages-schemas.js';
import { errorResponseSchema, messageSchema } from '@meeshy/shared/types/api-schemas';
import {
  sendSuccess,
  sendPaginatedSuccess,
  sendNotFound,
  sendForbidden,
  sendInternalError,
} from '../utils/response.js';
import { logger, type MessageParams, type MessagesRouteDeps } from './messages-shared';
import { callerParticipantWhere, PARTICIPATION_VIVANTE } from './conversations/utils/access-control';
import { contentStillVisibleToReader, readerMayReadMessage } from '../services/messaging/messageReadAccess';
import { readDeviceServedTo } from '../utils/read-device-visibility';
import { discoverConversationIdsByMessageIds, withOrphanedSenderRepair } from '../services/messaging/withOrphanedSenderRepair';
import { servePostReplyCitations } from '../services/messaging/servedPostReply';
import { servedLinkMetadata } from '../services/messaging/linkTrackingAuthor';
import { withNoticeUsernames } from '../services/messaging/noticeUsernames';
import { withCallSummaryParticipantNames } from '../services/calls/callSummaryParticipantNames';
import { captureNoticeWithheldFrom } from '../services/messaging/captureNoticeVisibility';
import { isEphemeralServableToReader, readEphemeralReaderResolution } from './conversations/ephemeralReaderDeadlines';
import { mapMessageProtectionFields } from './conversations/messageProtectionProjection';
import { projectEphemeralTombstone, type TombstoneRow } from './conversations/ephemeralTombstone';

/**
 * L'expéditeur tel que `GET /messages/:messageId` le CHARGE — un `Participant`,
 * et son `User` imbriqué.
 *
 * `messageSchema.sender` est `userMinimalSchema` : il couvre le participant
 * (il déclare `userId` et `type` pour lui) mais reste MINIMAL, et ce `select`
 * charge en plus le bloc `user`. Le grain juste est celui qui CHARGE — c'est
 * cette route qui charge plus, c'est elle qui déclare plus, localement.
 *
 * **Différence assumée avec `editedMessageSenderSchema`** (cycle 93,
 * `conversations/messages-advanced.ts`), et c'est pourquoi les deux ne
 * fusionnent pas en un `participantSenderSchema` partagé : les deux routes ne
 * chargent pas le même participant. Là-bas c'est `role` + `language` sans
 * `isOnline` (fail-closed : le `select` ne le charge pas). Ici c'est l'inverse
 * — pas de `role`/`language`, mais `isOnline` sur les DEUX porteurs, chargé
 * DÉLIBÉRÉMENT et gaté à la source par `applyPresenceVisibilityAsOffline`
 * (critère STRICT — `resolveForTargets` : soi-même, ADMIN/BIGBOSS, ou ami
 * accepté de l'expéditeur, jamais la seule co-présence dans la conversation ;
 * directive produit du 2026-08-25). Le déclarer est donc juste, et la garde
 * reste où elle doit être : dans le handler, pas dans le sérialiseur.
 */
const messageDetailSenderSchema = {
  type: 'object',
  nullable: true,
  properties: {
    id: { type: 'string', description: 'Participant ID' },
    userId: { type: 'string', nullable: true, description: 'Real User ID (null for anonymous participants)' },
    displayName: { type: 'string', nullable: true },
    avatar: { type: 'string', nullable: true },
    isOnline: { type: 'boolean', description: 'Presence — gated by applyPresenceVisibilityAsOffline in the handler' },
    type: { type: 'string', enum: ['user', 'anonymous', 'bot'] },
    user: {
      type: 'object',
      nullable: true,
      properties: {
        id: { type: 'string' },
        username: { type: 'string' },
        avatar: { type: 'string', nullable: true },
        isOnline: { type: 'boolean', description: 'Presence — gated with the same visibility as its participant' }
      }
    }
  }
} as const;

/**
 * L'enveloppe RÉELLE de `GET /messages/:messageId`.
 *
 * Ce qu'elle remplace était la dernière ligne de `FROZEN_INVENTORY`, et la
 * seule de la **forme 3** : un schéma qui décrit le MESSAGE (`id`, `content`,
 * `sender`…) quand `sendSuccess` répond `{ success, data }`. Aucune de ses
 * déclarations ne matchait, `success`/`data` n'étaient pas déclarés, et
 * l'`additionalProperties: true` du bloc laissait la charge utile traverser
 * ENTIÈRE et non gouvernée. Le balayage la signalait donc en FAUX POSITIF —
 * `sender: { type: 'object' }` n'y vidait rien, il masquait au contraire une
 * fuite de présence ACTIVE, fermée au cycle 88 par le gate du handler.
 *
 * Aligner ce schéma était « un lot en soi » parce que déclarer partiellement ce
 * qui passait entier TRONQUE. Les 42 clés servies ont donc été relevées
 * mécaniquement depuis le `select` et les surcharges du handler, puis passées
 * au sérialiseur : la mesure a fait apparaître les DEUX défauts que
 * l'enveloppe inerte cachait — `translations` servi en CARTE là où le contrat
 * dit tableau (corrigé dans le handler), et `encryptionMode` absent de
 * `messageSchema` (corrigé dans le schéma partagé, où il manquait pour la
 * liste aussi). *Réparer une enveloppe rend lisibles les défauts de ce qu'elle
 * contenait.*
 *
 * Composée depuis `messageSchema` et **non** en descendant dans
 * `messageResponseSchema.properties.data` : plusieurs suites mockent
 * `@meeshy/shared/types/api-schemas` avec un sous-ensemble des exports, et une
 * chaîne d'accès y lève à l'IMPORT (cycles 91 bis et 93, deux suites qui ont
 * cessé de CHARGER).
 */
export const messageDetailResponseSchema = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: true },
    data: {
      ...messageSchema,
      description: 'The message, served flat — never wrapped under `data.message`',
      properties: {
        ...messageSchema.properties,
        sender: messageDetailSenderSchema,
        // Le `select` charge la conversation POUR LE CONTRÔLE D'ACCÈS (le 403
        // vingt lignes plus bas), et l'étalement `...message` la sert depuis
        // toujours. Le `where` ne rend que la ligne de l'APPELANT
        // (`{ userId, isActive: true }`) : c'est sa propre appartenance, jamais
        // celle d'un tiers. Déclarée telle qu'elle est servie — la retirer
        // serait un changement de contrat, qui se décide sur des preuves de
        // consommation client, pas en passant.
        conversation: {
          type: 'object',
          nullable: true,
          description: "Caller's own participation row, loaded for the access check",
          properties: {
            participants: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  userId: { type: 'string', nullable: true },
                  role: { type: 'string', nullable: true }
                }
              }
            }
          }
        },
        // Les trois compteurs sont servis DEUX fois : à plat (les trois clients
        // y décodent leurs coches) et groupés ici. Le doublon est antérieur à ce
        // lot et parfaitement servi aujourd'hui ; le déclarer maintient la
        // charge utile à l'identique.
        statusSummary: {
          type: 'object',
          description: 'Grouped mirror of the three flat delivery counters',
          properties: {
            deliveredCount: { type: 'number' },
            readCount: { type: 'number' },
            recipientCount: { type: 'number' }
          }
        }
      }
    }
  }
} as const;

/** Les pièces du détail : la loi du contenu latéral, sans la description que la route ne charge pas. */
const piecesUnderSideContentLaw = (pieces: unknown, carrier: SideContentCarrier): SignableAttachment[] | undefined =>
  Array.isArray(pieces)
    ? pieces.map((piece: SignableAttachment & SideContentRow) => {
        const { alt: _alt, altLanguage: _altLanguage, altTranslations: _altTranslations, ...served } = servedSideContent({ ...piece, message: carrier });
        return { ...piece, ...served };
      })
    : undefined;

export function registerMessagesReadRoutes(fastify: FastifyInstance, deps: MessagesRouteDeps): void {
  const { prisma, requiredAuth, readerAuth } = deps;

  // Route pour récupérer un message spécifique
  // OPTIMISÉ: N'inclut plus les statusEntries - utilise les champs dénormalisés
  fastify.get<{
    Params: MessageParams;
  }>('/messages/:messageId', {
    schema: {
      description: 'Get a specific message by ID with all associated data',
      tags: ['messages'],
      summary: 'Get message details',
      response: {
        200: {
          description: 'Message details',
          ...messageDetailResponseSchema
        },
        404: {
          description: 'Message not found',
          ...errorResponseSchema
        }
      }
    },
    preValidation: [requiredAuth],
    preHandler: [validateParams(MessageParamsSchema)]
  }, async (request, reply) => {
    try {
      const { messageId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      // Récupérer le message avec ses détails (sans statusEntries - évite N+1)
      const message = await withOrphanedSenderRepair(
        { prisma, conversationIds: discoverConversationIdsByMessageIds(prisma, [messageId]) },
        () =>
      prisma.message.findFirst({
        where: {
          id: messageId,
          deletedAt: null
        },
        select: {
          id: true,
          conversationId: true,
          senderId: true,
          content: true,
          originalLanguage: true,
          messageType: true,
          messageSource: true,
          // #21177 — l'origine du texte : la bulle pré-remplie par la NSE porte son marqueur.
          origin: true,
          isEdited: true,
          editedAt: true,
          thirdPartyEditorId: true,
          thirdPartyEditorRole: true,
          deletedAt: true,
          replyToId: true,
          forwardedFromId: true,
          forwardedFromConversationId: true,
          expiresAt: true,
          // #13100 — la loi de sortie lit la durée : sans elle, toute pièce se signerait.
          ephemeralDuration: true,
          isViewOnce: true,
          // #11269 — lue pour la projection par lecteur, jamais servie.
          viewOnceBurnedAt: true,
          maxViewOnceCount: true,
          viewOnceCount: true,
          isBlurred: true,
          pinnedAt: true,
          effectFlags: true,
          pinnedBy: true,
          validatedMentions: true,
          createdAt: true,
          updatedAt: true,
          // Aucune colonne dénormalisée de statut n'est lue : les cinq ont
          // perdu leur écrivain au passage aux curseurs. Le bloc de statut
          // est calculé plus bas.
          reactionSummary: true,
          reactionCount: true,
          encryptedContent: true,
          encryptionMetadata: true,
          isEncrypted: true,
          encryptionMode: true,
          translations: true,
          // Rappel projet : tout champ lu doit figurer dans le select. Sans
          // `metadata` ici, un message géolocalisé affiché en entier (bulle
          // complète, cette route) ne montrait jamais sa position.
          metadata: true,
          sender: {
            select: {
              id: true,
              userId: true,
              displayName: true,
              avatar: true,
              isOnline: true,
              type: true,
              user: {
                select: {
                  id: true,
                  username: true,
                  avatar: true,
                  isOnline: true
                }
              }
            }
          },
          conversation: {
            select: {
              participants: {
                where: { userId: userId, isActive: true },
                // La ligne du lecteur porte aussi son PLANCHER d'historique
                // (`historyFloorFor`) : lue ici, dans la même requête.
                select: { id: true, userId: true, ...HISTORY_FLOOR_PARTICIPANT_SELECT }
              }
            }
          },
          attachments: { select: attachmentFullSelect, orderBy: MESSAGE_ATTACHMENT_ORDER }
        }
      })
      );

      if (!message) {
        return sendNotFound(reply, 'Message non trouvé');
      }

      // Vérifier que l'utilisateur a accès à cette conversation
      const [readerRow] = (message as any).conversation.participants as Array<HistoryFloorJoin | undefined>;
      if (!readerRow) {
        return sendForbidden(reply, 'Accès non autorisé à ce message');
      }

      // Un message d'AVANT l'arrivée du lecteur n'existe pas pour lui — même
      // réponse qu'un id inconnu, comme la racine de fil sous le plancher.
      const historyFloor = await loadHistoryFloor(prisma, readerRow);
      if (historyFloor && message.createdAt < historyFloor) {
        return sendNotFound(reply, 'Message non trouvé');
      }
      // #9629 — un avis de capture ne se lit par son identifiant que dans son audience.
      if (await captureNoticeWithheldFrom(prisma, { row: message, reader: historyReaderFromAuthContext(authRequest.authContext) })) {
        return sendNotFound(reply, 'Message non trouvé');
      }

      // #16581 — LA COUPURE DE SERVICE D'UN ÉPHÉMÈRE, POUR CE LECTEUR.
      //
      // Cette porte n'en avait AUCUNE, et son seul consommateur mesuré est
      // l'extension de notification iOS (`NSEDataSync.syncMessage`), qui dépose
      // la charge dans l'App Group pour que l'application pré-remplisse la
      // bulle au démarrage à froid : un éphémère expiré chez ce lecteur était
      // donc réinjecté dans son fil — et daté de SEPT JOURS par la colonne
      // brute (voir la projection plus bas), si bien que le client n'avait
      // aucune raison de le retirer. La résurrection n'était pas transitoire.
      //
      // La borne est celle du SERVICE (`D(u) + 1 h`) et non celle de la sortie
      // de contenu (`contentStillVisibleToReader`, `D(u)` sans grâce) : cette
      // porte SERT une bulle, elle n'en fait pas sortir le contenu vers un
      // tiers. L'en-tête de `messageReadAccess.ts` tranche la distinction — et
      // la grâce est précisément ce qui permet à un second appareil d'apprendre
      // qu'un message a expiré plutôt que de ne jamais savoir qu'il a existé,
      // c'est-à-dire le travail de la NSE.
      //
      // La lecture est CIBLÉE (`readEphemeralReaderResolution`), jamais le
      // balayage plafonné d'une page : sur une porte qui DÉCIDE, une ligne
      // absente d'une tranche tronquée se lirait « décompte pas démarré » et
      // ouvrirait la sortie. Un message non éphémère ne coûte aucune lecture.
      // Elle PROPAGE ses erreurs — le `catch` du gestionnaire ferme en 500 :
      // une échéance illisible n'est pas une échéance absente.
      const ephemeralReaderParticipantId = (readerRow as { id?: string }).id;
      const ephemeralReader = ephemeralReaderParticipantId
        ? await readEphemeralReaderResolution(prisma, message as never, ephemeralReaderParticipantId)
        : undefined;
      if (!isEphemeralServableToReader(message as never, ephemeralReader, new Date())) {
        return sendNotFound(reply, 'Message non trouvé');
      }
      // CE QUE CE LOT NE PORTE PAS, et pourquoi — suivi #16582. La coupure de
      // CITATION (#8630, « une réponse meurt avec ce qu'elle cite ») exigerait
      // une composition qui n'existe pas : la chaîne citée lue de façon CIBLÉE
      // sous la borne de SERVICE. Les deux seules compositions du dépôt sont
      // « chaîne plafonnée + borne de service » (`keepAliveForReader`, juste
      // pour une page) et « chaîne ciblée + borne STRICTE »
      // (`contentStillVisibleToReader`, juste pour un geste de sortie).
      // Emprunter l'une ou l'autre ici défait ce que la garde ci-dessus vient
      // d'obtenir : la première réintroduit le plafond sur une porte qui
      // DÉCIDE, la seconde refuse la bulle pendant la grâce — donc casse la
      // NSE. L'extraction est un lot en soi.

      // Le résumé se CALCULE — les colonnes dénormalisées de la ligne Message
      // n'ont aucun écrivain et valaient donc toujours `{0, 0, null, null}`.
      // Même source de vérité que la liste de messages et que le canal socket,
      // opt-out `showReadReceipts` compris. Le détail par participant reste
      // derrière GET /messages/:messageId/status-details.
      // Le résumé est un ENRICHISSEMENT : son échec — rejet comme jet
      // synchrone — ne doit pas emporter le message, qui est le contenu
      // demandé. D'où le try/catch plutôt qu'un `.catch()`, qui ne rattraperait
      // que le premier des deux.
      let summary: {
        totalMembers: number;
        receivedCount: number;
        readCount: number;
        deliveredToAllAt: Date | null;
        readByAllAt: Date | null;
      } | undefined;
      try {
        const { MessageReadStatusService } = await import('../services/MessageReadStatusService');
        const readStatusService = new MessageReadStatusService(prisma);
        const summaries = await readStatusService.getConversationReadStatuses(
          (message as any).conversationId,
          [messageId],
          null,
          { viewerUserId: authRequest.authContext.isAnonymous ? null : authRequest.authContext.userId }
        );
        summary = summaries.get(messageId);
      } catch (err) {
        logger.warn('[MESSAGES] Failed to compute read status summary', err as Error);
      }

      // Présence de l'expéditeur : gate STRICT (directive produit 2026-08-25).
      // Être co-participant ACTIF de cette conversation (le 403 vingt lignes
      // plus haut) donne accès au MESSAGE, jamais à la présence de son auteur —
      // une conversation n'est pas une relation. `isOnline`/`lastActiveAt` ne
      // se montrent donc qu'à soi-même, à un ADMIN/BIGBOSS, ou à un ami accepté
      // de l'expéditeur (sous ses préférences `showOnlineStatus`/`showLastSeen`).
      // Tout autre lecteur reçoit `isOnline: false` sur les DEUX porteurs — la
      // ligne `Participant` (`sender.isOnline`) ET le `User` imbriqué
      // (`sender.user.isOnline`), qui voyagent tous deux depuis le `select`.
      //
      // Ce site N'EST PAS une non-fuite accidentelle, contrairement à ce que
      // le balayage `{ type: 'object' }` laissait croire : le schéma de cette
      // route décrit le message quand `sendSuccess` répond `{ success, data }`,
      // si bien que ses déclarations ne s'appliquent à rien et que `data`
      // traverse entier (voir la note sur `sender` dans le schéma). `isOnline`
      // brut atteignait donc réellement le fil sans ce gate.
      //
      // Un expéditeur ANONYME (`userId` absent) n'a pas de ligne `User` à
      // résoudre via `resolveForTargets` (elle est indexée par `User.id`) —
      // rien n'est demandé au résolveur, et sa carte reste vide. Le sort d'une
      // entrée ABSENTE (anonyme, ou inscrit non résolu) n'est pas réécrit ici :
      // `presenceFor` (`presence-gate`) applique la loi partagée — révélé à
      // ADMIN/BIGBOSS, à qui la directive garantit la présence de façon
      // inconditionnelle, masqué sinon — et ne rend jamais `undefined`.
      const viewer = viewerFromRequest(request);
      const senderUserId = (message as { sender?: { userId?: string | null } }).sender?.userId;
      const senderVisibilityById = senderUserId
        ? await getPresenceVisibilityService(prisma).resolveForTargets(viewer, [senderUserId])
        : new Map<string, PresenceVisibility>();
      const senderVisibility = presenceFor(viewer, senderVisibilityById, senderUserId);
      const gatedSender = (message as { sender?: Record<string, unknown> | null }).sender
        ? (() => {
            const raw = (message as unknown as { sender: Record<string, unknown> }).sender;
            const gated = applyPresenceVisibilityAsOffline(
              raw as unknown as { isOnline: boolean | null },
              senderVisibility,
            ) as Record<string, unknown>;
            const nested = raw.user as { isOnline: boolean | null } | null | undefined;
            return nested
              ? {
                  ...gated,
                  user: applyPresenceVisibilityAsOffline(nested, senderVisibility),
                }
              : gated;
          })()
        : (message as { sender?: unknown }).sender;

      // hoistLocationOnto hisse metadata.location en champ top-level `location`
      // — Lot 1 : ce message est affiché en entier, sans hoist la position
      // resterait invisible même si elle a bien été validée à l'écriture.
      // hoistStickerOnto (#4823) : même hoist pour `metadata.sticker`.
      // #7578 — qui a déjà ouvert une vue unique n'en reçoit plus que l'état.
      const readerParticipantId = (readerRow as { id?: string }).id;
      const viewOnceStates = await loadViewOnceReaderStates(prisma, [message], readerParticipantId, (err) =>
        logger.warn('[MESSAGES] view-once reader state failed — served closed', err as Error)
      );

      // #7950 — la citation d'une story retirée sort expurgée de `metadata`.
      // #11381 — un message `server`/`hybrid` sort en clair, ses traductions comprises.
      const [quotable] = await withoutQuotesBelowFloor(prisma, [message], () => historyFloor);
      const opened = await revealAtRest(quotable ?? message, lazyKeyring(() => getEncryptionService(prisma)));
      const [citedMessage] = await withCallSummaryParticipantNames(prisma, await withNoticeUsernames(prisma, await servePostReplyCitations(prisma, [opened])));
      // #18556 — échu pour ce lecteur, encore dans sa grâce : la bulle seule.
      // L'extension de notification la dépose pour le démarrage à froid ; elle
      // y apprend que le message a brûlé, plus ce qu'il disait.
      return sendSuccess(reply, projectEphemeralTombstone(projectViewOnceForReader(hoistStickerOnto(hoistLocationOnto({
        // #11375 — `data` traverse entier : les colonnes de l'éditeur tiers en
        // sortent, ce lecteur reçoit ce que `servedEditAttribution` lui accorde.
        ...withServedEditAttribution(citedMessage, editAttributionReaderOf(authRequest.authContext)),
        // #16581 — les sept champs de protection, projetés comme sur
        // `GET .../messages` et la liste des épingles : l'étalement
        // `...citedMessage` servait `expiresAt` BRUT, et depuis #7451 cette
        // colonne porte l'heure INTERNE de destruction — le plafond de
        // rétention de sept jours tant que personne n'a reçu. Posé APRÈS
        // l'étalement et AVANT `projectViewOnceForReader`, qui garde le dernier
        // mot sur ce que ce lecteur voit d'une vue unique.
        ...mapMessageProtectionFields(message as never, ephemeralReader),
        // #10286 — un invité anonyme ne sert jamais sa carte de liens suivis.
        metadata: servedLinkMetadata(citedMessage.metadata, message.sender),
        sender: gatedSender,
        // #13100 — une pièce scellée au repos (ou protégée) sort sous l'adresse signée de CE lecteur.
        // #20017 — et sa transcription suit la loi unique du contenu latéral, comme dans la liste.
        attachments: signReaderAttachmentsIn(piecesUnderSideContentLaw(citedMessage.attachments, message), {
          message: message as ReaderBoundMessage,
          readerParticipantId,
          signer: readerFileUrlSignerFromEnv(new Date()),
        }),
        // `Message.translations` est une CARTE Mongo (`langue → {text, …}`),
        // jamais un tableau — le contrat, lui, déclare un TABLEAU d'objets
        // `{targetLanguage, translatedContent, …}`, et c'est ce que décodent
        // les clients (`APIMessage.translations: [APITextTranslation]?`).
        //
        // Les DEUX autres transports de ce fichier appliquaient déjà
        // `transformTranslationsToArray` (l'édition, la suppression) ; ce
        // GET-ci étalait `...message` et servait donc la carte BRUTE. Le
        // symptôme n'était pas côté web (permissif) mais sur le chemin PUSH :
        // l'extension de notification appelle cette route, dépose le blob dans
        // l'App Group, et `NSEPendingMessageConsumer` le décode en `APIMessage`
        // — où `translations` se décode avec un `try` NON tolérant, contrairement
        // à ses voisins `callSummary`/`trackingLinks`. Une carte y fait donc
        // échouer le décodage du message ENTIER, le consommateur SUPPRIME le
        // fichier, et le démarrage à froid depuis une notification se retrouve
        // sans son message — la garantie même que cette route avait été choisie
        // pour rétablir, reperdue une couche plus bas, pour tout message portant
        // au moins une traduction.
        translations: transformTranslationsToArray(
          messageId,
          (opened as unknown as { translations?: Record<string, MessageTranslationJSON> | null }).translations
        ),
        // Les mêmes valeurs écrasent aussi les champs de premier niveau issus
        // du `select` : les trois clients y décodent leurs coches de livraison.
        // Les laisser au contenu de la ligne aurait servi zéro ici pendant que
        // la liste de messages sert le compte réel — deux vérités pour un même
        // message, selon l'endpoint interrogé.
        deliveredCount: summary?.receivedCount ?? 0,
        readCount: summary?.readCount ?? 0,
        recipientCount: summary?.totalMembers ?? 0,
        // Les DATES du seuil « tous servis » sortaient encore de la ligne, donc
        // valaient `null` en permanence — alors que les trois clients lisent
        // `readByAllAt != null` comme la PREUVE que tous ont lu.
        deliveredToAllAt: summary?.deliveredToAllAt ?? null,
        readByAllAt: summary?.readByAllAt ?? null,

        statusSummary: {
          deliveredCount: summary?.receivedCount ?? 0,
          readCount: summary?.readCount ?? 0,
          recipientCount: summary?.totalMembers ?? 0
        }
      } as unknown as Record<string, unknown>)) as Record<string, unknown> & { id: string; isViewOnce?: boolean | null },
      viewOnceStates.get(messageId)), message as TombstoneRow, ephemeralReader, new Date()));

    } catch (error) {
      logger.error('Error fetching message', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération du message');
    }
  });

  // Route pour récupérer les traductions d'un message
  fastify.get<{
    Params: MessageParams;
  }>('/messages/:messageId/translations', {
    // C17 (#26684) — un invité lit ces langues dans son fil : il les choisit ici, sous la même loi de lecture.
    preValidation: [readerAuth],
    preHandler: [validateParams(MessageParamsSchema)]
  }, async (request, reply) => {
    try {
      const { messageId } = request.params;
      const authRequest = request as UnifiedAuthRequest;
      const reader = historyReaderFromAuthContext(authRequest.authContext);

      // Vérifier que le message existe et que l'utilisateur a accès
      const message = await prisma.message.findFirst({
        where: {
          id: messageId,
          deletedAt: null
        },
        select: {
          id: true,
          content: true,
          originalLanguage: true,
          translations: true,
          conversationId: true,
          createdAt: true,
          deletedAt: true,
          senderId: true,
          isViewOnce: true,
          viewOnceBurnedAt: true,
          replyToId: true,
          ephemeralDuration: true,
          effectFlags: true,
          expiresAt: true,
          messageType: true,
          metadata: true,
          // #12822 — de quoi ouvrir un message `server`/`hybrid` et ses traductions ; rien de cela ne sort.
          ...AT_REST_MESSAGE_SELECT
        }
      });

      if (!message) {
        return sendNotFound(reply, 'Message non trouvé');
      }
      if (await captureNoticeWithheldFrom(prisma, { row: message, reader })) {
        return sendNotFound(reply, 'Message non trouvé');
      }

      // Vérifier que le lecteur est membre de la conversation — un invité par SA ligne, jamais par `userId`.
      const membership = reader && await prisma.participant.findFirst({
        where: {
          conversationId: message.conversationId,
          ...(reader.kind === 'anonymous' ? { id: reader.participantId } : { userId: reader.userId }),
          ...PARTICIPATION_VIVANTE
        }
      });

      if (!membership) {
        return sendForbidden(reply, 'Accès non autorisé à cette conversation');
      }

      if (!reader || !(await readerMayReadMessage(prisma, { reader, message, now: new Date(), whenHidingUnreadable: 'serve' }))) {
        return sendNotFound(reply, 'Message non trouvé');
      }

      // Ni texte ni traduction d'un contenu mort pour ce lecteur : vue unique ouverte (#7578) ou purgée (#11269),
      // éphémère échu, réponse à un éphémère échu (#18556). La vue unique est jugée ici, l'échéance juste après.
      const viewOnceState = (
        await loadViewOnceReaderStates(prisma, [message], membership.id, (err) =>
          logger.warn('[MESSAGES] view-once reader state failed — served closed', err as Error)
        )
      ).get(message.id);
      const withheld = viewOnceState?.consumedByMe === true || viewOnceState?.purged === true
        || !(await contentStillVisibleToReader(prisma, {
          readerParticipantId: membership.id, message: { ...message, isViewOnce: false }, now: new Date(),
        }));
      if (withheld) {
        return sendSuccess(reply, {
          messageId: message.id,
          originalContent: '',
          originalLanguage: message.originalLanguage,
          translations: []
        });
      }

      const opened = await revealAtRest(message, lazyKeyring(() => getEncryptionService(prisma)));
      return sendSuccess(reply, {
        messageId: opened.id,
        originalContent: opened.content,
        originalLanguage: opened.originalLanguage,
        translations: transformTranslationsToArray(
          opened.id,
          opened.translations as unknown as Record<string, MessageTranslationJSON> | null
        )
      });

    } catch (error) {
      logger.error('Error fetching message translations', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération des traductions du message');
    }
  });

  // ===========================================================================
  // ROUTES DÉTAILS DE STATUT AVEC PAGINATION CURSOR (évite N+1)
  // ===========================================================================

  // Route pour récupérer les détails de statut d'un message avec pagination offset/limit
  // Utiliser UNIQUEMENT quand l'utilisateur demande explicitement les détails
  fastify.get<{
    Params: MessageParams;
    Querystring: {
      offset?: string;
      limit?: string;
      filter?: 'all' | 'delivered' | 'read' | 'unread';
    };
  }>('/messages/:messageId/status-details', {
    preValidation: [requiredAuth],
    preHandler: [validateParams(MessageParamsSchema), validateQuery(MessageStatusDetailsQuerySchema)]
  }, async (request, reply) => {
    try {
      const { messageId } = request.params;
      const { offset = '0', limit = '20', filter = 'all' } = request.query;
      const authRequest = request as UnifiedAuthRequest;

      // Vérifier que le message existe et que l'utilisateur a accès
      const message = await prisma.message.findFirst({
        where: {
          id: messageId,
          deletedAt: null
        },
        include: {
          conversation: {
            include: {
              participants: {
                // `isActive: true` : quitter une conversation en ferme aussi
                // les accusés de lecture. La ligne `Participant` laissée
                // derrière par un départ répondait encore ici.
                // L'invité se trouve par son `participantId` (#7358).
                where: callerParticipantWhere(authRequest.authContext),
                select: { id: true, userId: true }
              }
            }
          }
        }
      });

      if (!message || !message.conversation.participants.length) {
        return sendNotFound(reply, 'Message non trouvé ou accès non autorisé');
      }
      if (await captureNoticeWithheldFrom(prisma, { row: message, reader: historyReaderFromAuthContext(authRequest.authContext) })) {
        return sendNotFound(reply, 'Message non trouvé ou accès non autorisé');
      }

      // Utiliser le service pour récupérer les détails paginés
      const { MessageReadStatusService } = await import('../services/MessageReadStatusService.js');
      const readStatusService = new MessageReadStatusService(prisma);

      // SSOT guard: `?offset`/`?limit` are plain strings (validated by
      // `MessageStatusDetailsQuerySchema`, no numeric coercion), so a malformed
      // value would otherwise reach the service as `NaN` skip/take → HTTP 500.
      const { offset: pageOffset, limit: pageLimit } = validatePagination(offset, limit, { defaultLimit: 20, maxLimit: 100 });

      // #4179 -- le plancher d'historique s'applique ICI, pas seulement dans le
      // service. Un accuse de lecture est NOMINATIF (qui a lu, et quand) : c'est
      // de l'historique au meme titre que le texte du message, et un membre
      // arrive apres coup ne doit pas apprendre qui lisait avant lui. Le service
      // sait deja refuser -- il accepte `historyFloor` depuis ce lot -- mais tant
      // que cette route ne le lui PASSE pas, la garde est ecrite, testee, et
      // n'atteint personne en production. Les deux autres lectures nominatives
      // du meme service le posent deja ; celle-ci etait la derniere sans.
      const historyFloor = await loadReaderHistoryFloor(prisma, {
        conversationId: message.conversationId,
        reader: historyReaderFromAuthContext(authRequest.authContext),
      });
      if (historyFloor && message.createdAt < historyFloor) {
        return sendNotFound(reply, 'Message non trouvé ou accès non autorisé');
      }

      const statusDetails = await readStatusService.getMessageStatusDetails(messageId, {
        offset: pageOffset,
        limit: pageLimit,
        filter,
        historyFloor,
        // Mode fantôme (#25120) — réciprocité : le compte du lecteur (nul pour un invité).
        viewerUserId: message.conversation.participants[0]?.userId ?? null
      });

      const viewerParticipantId = message.conversation.participants[0]?.id ?? null;
      const statuses = statusDetails.statuses.map((row) => ({
        ...row,
        readDevice: readDeviceServedTo(row, viewerParticipantId),
      }));

      return sendPaginatedSuccess(reply, statuses, statusDetails.pagination);

    } catch (error) {
      logger.error('Error fetching message status details', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération des détails de statut');
    }
  });

  // Route pour récupérer les détails de statut d'un attachment avec pagination offset/limit
  // Utiliser UNIQUEMENT quand l'utilisateur ouvre les détails d'un attachment
  fastify.get<{
    Params: { attachmentId: string };
    Querystring: {
      offset?: string;
      limit?: string;
      filter?: 'all' | 'viewed' | 'downloaded' | 'listened' | 'watched';
    };
  }>('/attachments/:attachmentId/status-details', {
    preValidation: [requiredAuth],
    preHandler: [validateParams(AttachmentParamsSchema)]
  }, async (request, reply) => {
    try {
      const { attachmentId } = request.params;
      const { offset = '0', limit = '20', filter = 'all' } = request.query;
      const authRequest = request as UnifiedAuthRequest;
      const userId = authRequest.authContext.userId;

      // Vérifier que l'attachment existe et que l'utilisateur a accès
      const attachment = await prisma.messageAttachment.findFirst({
        // `MessageAttachment` ne porte pas `deletedAt` : c'est le MESSAGE
        // parent qui le porte (#7357). Un filtre sur l'attachment lui-même
        // lève `PrismaClientValidationError` à chaque appel.
        where: {
          id: attachmentId,
          message: { is: { deletedAt: null } }
        },
        include: {
          message: {
            include: {
              conversation: {
                include: {
                  participants: {
                    // `isActive: true` — même règle que la garde du message :
                    // un ancien membre ne lit plus, et n'écrit plus, les reçus
                    // d'une conversation qu'il a quittée. L'invité se trouve par
                    // son `participantId` (#7358), jamais par `userId`.
                    where: callerParticipantWhere(authRequest.authContext),
                    select: { userId: true }
                  }
                }
              }
            }
          }
        }
      });

      if (!attachment || !attachment.message.conversation.participants.length) {
        return sendNotFound(reply, 'Attachment non trouvé ou accès non autorisé');
      }

      // Utiliser le service pour récupérer les détails paginés
      const { MessageReadStatusService } = await import('../services/MessageReadStatusService.js');
      const readStatusService = new MessageReadStatusService(prisma);

      // SSOT guard: same string-schema pagination as the message variant above.
      const { offset: pageOffset, limit: pageLimit } = validatePagination(offset, limit, { defaultLimit: 20, maxLimit: 100 });

      // #7357 — même plancher que la porte du message : un accusé d'écoute est
      // NOMINATIF, donc de l'historique. Refusé ICI par le même 404 qu'un id
      // inconnu — le service lève aussi, mais son erreur sortirait en 500 et
      // distinguerait « antérieur à ton arrivée » de « n'existe pas ».
      const historyFloor = await loadReaderHistoryFloor(prisma, {
        conversationId: attachment.message.conversationId,
        reader: historyReaderFromAuthContext(authRequest.authContext),
      });
      if (historyFloor && attachment.message.createdAt < historyFloor) {
        return sendNotFound(reply, 'Attachment non trouvé ou accès non autorisé');
      }

      const statusDetails = await readStatusService.getAttachmentStatusDetails(attachmentId, {
        offset: pageOffset,
        limit: pageLimit,
        filter,
        // Le lecteur reste visible à lui-même même s'il a désactivé ses
        // accusés — même convention que les cinq portes texte (#3907).
        viewerUserId: userId,
        historyFloor
      });

      return sendPaginatedSuccess(reply, statusDetails.statuses, statusDetails.pagination);

    } catch (error) {
      logger.error('Error fetching attachment status details', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération des détails de statut de l\'attachment');
    }
  });
}
