import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { guestAccessEnd } from '../../services/guestAccessEnd';
import { guestShareLinkId } from '../../services/shareLinkReadGate';
import { z } from 'zod';
import { logError } from '../../utils/logger';
import { sendSuccess, sendUnauthorized, sendForbidden, sendNotFound, sendBadRequest, sendInternalError, sendError } from '../../utils/response.js';
import { writeLinkMessageIdempotently } from './messageIdempotency';
import { isClientMessageIdTakenError, ownReplayWhere } from '../../services/messaging/clientMessageIdOwnership';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes.js';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { isValidMongoId } from '@meeshy/shared/utils/conversation-helpers';
import { normalizeLanguageCode } from '@meeshy/shared/utils/language-normalize';
import { parseSharedPlace, sharedPlaceFromMetadata } from '../../services/location/sharedPlace';
import { stickerFromMetadata } from '../../services/stickers/messageSticker';
import { stripClientMessageId } from '../../socketio/utils/message-ack-shaping.js';
import { broadcastLinkMessage } from '../../socketio/broadcastLinkMessage.js';
import { runMessagePostSaveEffects } from '../../services/messaging/messagePostSaveEffects.js';
import { startedGroupAnnouncer } from '../../services/conversations/announceStartedGroup';
import { notifyMessageRecipients } from '../../services/messaging/messageNotificationFanOut.js';
import { resolveMessageMentions } from '../../services/messaging/messageMentions.js';
import {
  admitConversationWriteFor,
  isConversationWriteRefused,
  describeConversationWriteRefusal,
  writeRefusalHttpResponse
} from '../../services/messaging/conversationWriteAdmission.js';
import { ErrorCode, ErrorMessages } from '@meeshy/shared/types';
import { isRetryableMessageWrite } from '../../services/messaging/retryableWrite';
import { settleWrittenMessage } from '../../services/messaging/writtenRegimeSettlement';
import type { ConversationWriteRefused } from '../../services/messaging/conversationWriteAdmission.js';
import { sharedSendReservations } from '../../services/messaging/newcomerSendReservations.js';
import { resolveParticipantRights } from '../../services/participantRights.js';
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import {
  sendMessageSchema,
  sendMessageBodySchema,
  sendLinkMessageResponseSchema
} from './types';
import type { SharedPlace } from '../../services/location/sharedPlace';
import { LIVE_MESSAGE_MARK } from '../../services/messaging/liveMessage';
import { getEncryptionService } from '../../services/EncryptionService';
import { sealsAtRest, sealTextAtRest } from '../../services/messaging/atRestWrite';
import { isServerAtRestUnavailable, servedClearAtRest } from '../../services/messaging/serverAtRest';
import {
  E2EE_PLAINTEXT_REFUSAL_MESSAGE,
  E2EE_PLAINTEXT_REFUSED,
  plaintextRefusedIn,
} from '../../services/messaging/e2eePlaintextAdmission';

/**
 * La réponse à un refus d'admission, pour les DEUX chemins de lien.
 *
 * Nommée plutôt que recopiée, et pour la raison exacte qui a motivé le `select`
 * partagé ci-dessus : les deux sites portaient un `if/else` BINAIRE — état
 * terminal, sinon « vous n'avez pas le droit ». Cette forme range tout refus
 * futur dans la branche par défaut, et le troisième refus y est arrivé sans
 * qu'un témoin rougisse : le mode lent est un « pas encore », qu'un 403 fait
 * ranger au client comme un échec DÉFINITIF au lieu d'une reprise à programmer.
 *
 * Le code de statut porte la différence — 410 (parti pour de bon), 403 (jamais),
 * 429 + `Retry-After` (pas maintenant) — parce que c'est ce que les files
 * d'attente clientes savent lire sans connaître notre vocabulaire de refus.
 */
function sendWriteRefusal(reply: FastifyReply, refusal: ConversationWriteRefused): void {
  const message = describeConversationWriteRefusal(refusal);
  const response = writeRefusalHttpResponse(refusal);

  if (response.status === 429) {
    reply.header('Retry-After', String(response.retryAfterSeconds));
    return sendError(reply, 429, message, { code: response.code });
  }

  if (response.status === 410) return sendError(reply, 410, message, { code: response.code });
  return 'code' in response ? sendForbidden(reply, message, { code: response.code }) : sendForbidden(reply, message);
}

/**
 * Un « pas encore » opposé au RENVOI d'un message déjà écrit ferait marquer « échoué »
 * un message délivré : l'envoi continue, et l'écriture idempotente rend l'original.
 * La lecture ne coûte que sur ce refus-là.
 */
async function refusesAnAlreadyWrittenMessage(
  prisma: PrismaClient,
  refusal: ConversationWriteRefused,
  sent: { readonly conversationId: string; readonly clientMessageId: string; readonly senderId: string },
): Promise<boolean> {
  if (writeRefusalHttpResponse(refusal).status !== 429) return false;
  return (await prisma.message.findFirst({ where: ownReplayWhere(sent), select: { id: true } })) !== null;
}

/**
 * Corps d'un message de lien de partage, construit UNE fois par envoi.
 *
 * Les deux routes servent le même message par deux tuyaux — l'événement socket
 * `link:message:new` pour les autres participants, la réponse 201 pour l'auteur.
 * Deux littéraux jumeaux les faisaient diverger en silence : le cycle 7 a ajouté
 * `conversationId`/`senderId` au seul littéral socket, laissant l'auteur sans
 * moyen de router son propre message. Un objet unique rend la divergence
 * impossible à écrire.
 *
 * Ce que la fonction rend est le payload de l'AUTEUR : il porte le
 * `clientMessageId`, seule clé qui relie le message serveur à la ligne
 * optimiste que l'auteur affiche déjà. Le payload des pairs s'en déduit par
 * `stripClientMessageId` — même règle, même helper que le chemin nominal
 * (Phase 4 §6.2, cf. MessageHandler) : le cid revient à son auteur, jamais à
 * un tiers, qui n'a pas à connaître l'espace d'ids de sa file d'attente.
 *
 * `sender` reste le `Participant` chargé par Prisma : c'est ce que les clients
 * reçoivent déjà du chemin socket, et `linkMessageSchema` décrit cette forme.
 */
/**
 * Les usernames que la PREMIÈRE tentative a validés, relus sur la ligne.
 *
 * `Message.validatedMentions` est un scalaire, donc la projection partagée le
 * ramène sans avoir à le demander. Le repli est le tableau VIDE et non une
 * re-résolution : sur un renvoi, recalculer les mentions écrirait des lignes et
 * renotifierait: ici on ne fait que RENDRE ce qui est déjà vrai.
 */
function persistedValidatedMentions(row: { validatedMentions?: unknown }): readonly string[] {
  const raw = row.validatedMentions;
  return Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : [];
}

function buildLinkMessagePayload(params: {
  message: {
    id: string;
    content: string;
    originalLanguage: string;
    messageType: string;
    clientMessageId?: string | null;
    isEdited: boolean;
    editedAt: Date | null;
    deletedAt: Date | null;
    replyToId: string | null;
    createdAt: Date;
    updatedAt: Date;
    sender?: unknown;
  };
  conversationId: string;
  senderId: string;
  place: SharedPlace | null;
  /**
   * Les usernames retenus par la validation de mentions. Le web surligne
   * DEPUIS ce champ (`use-message-display`) : absent du payload, un `@alice`
   * reconnu par le serveur reste du texte brut chez tous ses lecteurs.
   */
  validatedMentions: readonly string[];
}) {
  const { message, conversationId, senderId, place, validatedMentions } = params;
  return {
    id: message.id,
    ...(message.clientMessageId ? { clientMessageId: message.clientMessageId } : {}),
    // Seul routage dont dispose le destinataire : Socket.IO ne transporte pas
    // le nom de la room côté réception, donc un message sans `conversationId`
    // est indélivrable — le client ne sait pas dans quelle conversation
    // l'insérer. Même valeur que la room.
    conversationId,
    senderId,
    content: message.content,
    originalLanguage: message.originalLanguage,
    messageType: message.messageType,
    isEdited: message.isEdited,
    editedAt: message.editedAt,
    deletedAt: message.deletedAt,
    replyToId: message.replyToId,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    sender: message.sender,
    validatedMentions: [...validatedMentions],
    ...(place ? { location: place } : {})
  };
}

/**
 * Ce que ce chemin range dans `Message.metadata` : le lieu partagé, et lui
 * seul. Jamais de carte de liens suivis : l'expéditeur de ce chemin est
 * toujours un invité anonyme, dont les adresses ne sont pas suivies (#10286).
 * Rien ⇒ aucune clé `metadata`.
 */
function linkMessageMetadata(place: SharedPlace | null): { metadata?: Prisma.InputJsonValue } {
  return place ? { metadata: { location: place } as unknown as Prisma.InputJsonValue } : {};
}

export async function registerMessageRoutes(fastify: FastifyInstance) {
  // Envoyer un message via un lien partagé (sessionToken uniquement)
  fastify.post('/links/:identifier/messages', {
    schema: {
      description: 'Send a message as an anonymous user via share link. Requires x-session-token header. The share link must be active, not expired, and allow anonymous messages. The anonymous participant must have message sending permissions. Message content is required — these routes do not serve attachments. Automatically processes and tracks links in message content.',
      tags: ['links', 'messages'],
      summary: 'Send message (anonymous)',
      params: {
        type: 'object',
        required: ['identifier'],
        properties: {
          identifier: {
            type: 'string',
            description: 'Link identifier (linkId or database ID)',
            example: 'mshy_67890abcdef12345_a1b2c3d4'
          }
        }
      },
      headers: {
        type: 'object',
        required: ['x-session-token'],
        properties: {
          'x-session-token': {
            type: 'string',
            description: 'Anonymous session token'
          }
        }
      },
      body: sendMessageBodySchema,
      response: {
        201: {
          description: 'Message sent successfully',
          ...sendLinkMessageResponseSchema
        },
        400: {
          description: 'Bad request - invalid data',
          ...errorResponseSchema
        },
        401: {
          description: 'Session token required',
          ...errorResponseSchema
        },
        403: {
          description: 'Forbidden - anonymous messages not allowed or insufficient permissions',
          ...errorResponseSchema
        },
        409: {
          // #19960 — la clé d'idempotence est tenue par un AUTRE expéditeur.
          // DÉCLARÉ ici : #18617 a mesuré ce que coûte un code rendu sans
          // schéma sur cette route, et son commentaire est encore dans le
          // gestionnaire. Un code qu'on sert se déclare, toujours.
          description: 'Le clientMessageId est déjà pris dans cette conversation par un autre expéditeur (CLIENT_MESSAGE_ID_TAKEN) : renvoyer sous une clé neuve',
          ...errorResponseSchema
        },
        404: {
          description: 'Share link not found',
          ...errorResponseSchema
        },
        410: {
          description: 'Link expired or inactive',
          ...errorResponseSchema
        },
        429: {
          description: 'Mode lent actif (SLOW_MODE_ACTIVE) : l’en-tête Retry-After donne l’attente en secondes',
          ...errorResponseSchema
        },
        500: {
          description: 'Internal server error',
          ...errorResponseSchema
        }
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    // La place du mode lent que cet envoi a prise : rendue s'il n'écrit rien de neuf.
    let releaseReservation: (() => Promise<void>) | undefined;
    let messageWritten = false;

    try {
      const { identifier } = request.params as { identifier: string };
      const body = sendMessageSchema.parse(request.body);
      // Canonicalise the client-claimed locale at the write boundary — this
      // anonymous share-link path does NOT go through the MessagingService
      // funnel (which normalizes since iteration 218), so clients sending the
      // raw platform locale (`fr-FR`, `en_US`, `FR`) would otherwise persist
      // `Message.originalLanguage` non-canonically and fragment every
      // downstream consumer (NLLB source, translation cache key, language
      // stats). Irreducible codes (`bas`, unknown 2-letter) are kept verbatim.
      const originalLanguage = normalizeLanguageCode(body.originalLanguage) ?? body.originalLanguage;

      const sessionToken = request.headers['x-session-token'] as string;

      if (!sessionToken) {
        return sendUnauthorized(reply, 'Session token requis pour envoyer un message', { code: AUTH_ERROR_CODES.LINK_SESSION_REQUIRED });
      }

      const isLinkId = identifier.startsWith('mshy_');

      // Un identifiant mal formé ne se lit pas : la base le refuserait au lieu de ne rien trouver.
      const shareLink = isLinkId || isValidMongoId(identifier)
        ? await fastify.prisma.conversationShareLink.findUnique({
            where: isLinkId ? { linkId: identifier } : { id: identifier }
          })
        : null;

      if (!shareLink) {
        return sendNotFound(reply, 'Lien de partage non trouvé');
      }

      const { hashSessionToken } = await import('../../utils/session-token');
      const tokenHash = hashSessionToken(sessionToken);
      const anonymousParticipant = await fastify.prisma.participant.findFirst({
        where: {
          sessionTokenHash: tokenHash,
          type: 'anonymous',
          isActive: true,
          // `isActive: true` et RIEN de plus — clause délibérément NUE sur le
          // bannissement (#20183, audit
          // adversarial). Cette lecture n'autorise rien : l'autorisation vit
          // soixante-dix lignes plus bas, dans `guestAccessEnd` (#10470), qui
          // appelle `participationEstVivante` et rend `'revoked'` pour toute
          // ligne portant `bannedAt` — un invité banni reçoit donc DÉJÀ le
          // `410 GUEST_ACCESS_REVOKED`, sans rien ici.
          //
          // Le lot #20183 l'avait resserrée en la comptant parmi ses portes.
          // Mesuré, c'était un no-op de sécurité ET une régression : la ligne
          // ne revenant plus, le 410 PRÉCOCE de `guestAccessEnded` (ligne
          // ~330) partait AVANT le contrôle d'échéance, si bien qu'un invité
          // banni dont le lien était ÉCHU lisait « accès retiré » au lieu de
          // « lien expiré » — l'inverse de l'ORDRE UNIQUE des causes que
          // #10457 a posé (`link-expired` d'abord, `revoked` ensuite) pour
          // qu'un même invité ne lise pas deux causes selon le chemin.
          //
          // > Une clause nue n'est pas une fuite, et resserrer « en défense en
          // > profondeur » n'est gratuit que si l'on a mesuré ce qui dépend de
          // > la ligne qu'on retire. Ici, l'ORDRE en dépendait.
        }
      });

      // #10492 — le lien de l'invité se lit comme aux autres portes : la
      // colonne de la participation d'abord, la session embarquée en repli.
      const participantShareLinkId = anonymousParticipant ? guestShareLinkId(anonymousParticipant) : null;
      const participantShareLink = participantShareLinkId
        ? await fastify.prisma.conversationShareLink.findUnique({
            where: { id: participantShareLinkId },
            select: {
              id: true,
              conversationId: true,
              isActive: true,
              allowAnonymousMessages: true,
              expiresAt: true,
              guestRevocationPendingAt: true,
              // L'état TERMINAL du conteneur ET sa police d'écriture. Le lien
              // de partage est le SEUL transport d'envoi d'un invité anonyme :
              // sans cette lecture, fermer une conversation ne fermait rien
              // pour l'inconnu qui détient l'URL, et un canal d'annonces lui
              // restait grand ouvert.
              conversation: {
                select: {
                  type: true,
                  isActive: true,
                  closedAt: true,
                  isAnnouncementChannel: true,
                  defaultWriteRole: true,
                  slowModeSeconds: true,
                  // #11216 — ce transport contourne `saveMessage` : il lit
                  // lui-même le régime pour ne jamais écrire de clair en e2ee,
                  // et (#11381) pour sceller au repos en server/hybrid.
                  encryptionMode: true,
                  encryptionEnabledAt: true,
                  serverEncryptionKeyId: true
                }
              }
            }
          })
        : null;

      // #10492 — un accès FINI ne se lit pas comme une session inconnue : la
      // participation désactivée, ou celle dont le lien n'existe plus, reçoit
      // le 410 `GUEST_ACCESS_REVOKED` des autres portes. Un 401 se rejoue.
      const guestAccessEnded = anonymousParticipant
        ? participantShareLinkId !== null && !participantShareLink
        : (await fastify.prisma.participant.findFirst({
            where: { sessionTokenHash: tokenHash, type: 'anonymous' },
            select: { id: true },
          })) !== null;
      if (guestAccessEnded) {
        return sendError(reply, 410, 'GUEST_ACCESS_REVOKED', { message: "L'accès de cet invité a été retiré" });
      }

      if (!anonymousParticipant || !participantShareLink) {
        return sendUnauthorized(reply, 'Session invalide ou non autorisée pour ce lien', { code: AUTH_ERROR_CODES.SESSION_INVALID });
      }

      if (!participantShareLink.isActive) {
        return sendError(reply, 410, 'Ce lien n\'est plus actif', { code: 'LINK_INACTIVE' });
      }

      if (participantShareLink.expiresAt && new Date() > participantShareLink.expiresAt) {
        return sendError(reply, 410, 'Ce lien a expiré', { code: 'LINK_EXPIRED' });
      }

      // #10470 — la garde commune d'un invité (`guestAccessEnd`) : révocation
      // DIFFÉRÉE d'un gros lien en attente pour un invité entré avant elle, ou
      // invité banni. Même refus que la résolution de session REST.
      if (guestAccessEnd({
        linkExpiresAt: null,
        linkIsActive: participantShareLink.isActive,
        linkRevocationPendingAt: participantShareLink.guestRevocationPendingAt,
        participation: anonymousParticipant,
        now: new Date(),
      }) === 'revoked') {
        return sendError(reply, 410, 'GUEST_ACCESS_REVOKED', { message: "L'accès de cet invité a été retiré" });
      }

      if (!participantShareLink.allowAnonymousMessages) {
        return sendForbidden(reply, 'Les messages anonymes ne sont pas autorisés pour ce lien');
      }

      // Même garde, même prédicat partagé que le jumeau authentifié ci-dessous :
      // ce chemin contourne lui aussi le point de convergence. Les droits du
      // LIEN vérifiés autour disent ce que le lien autorise ; ils ne disent rien
      // de ce que la conversation accepte, et un lien anonyme ouvert sur un
      // canal d'annonces est précisément la contradiction que ce garde tranche.
      const anonymousAdmission = await admitConversationWriteFor(fastify.prisma, {
        conversation: participantShareLink.conversation,
        conversationId: participantShareLink.conversationId,
        senderParticipantId: anonymousParticipant.id,
        reservations: sharedSendReservations,
        sendId: body.clientMessageId
      });
      if (isConversationWriteRefused(anonymousAdmission)) {
        const replay = await refusesAnAlreadyWrittenMessage(fastify.prisma, anonymousAdmission, {
          conversationId: participantShareLink.conversationId,
          clientMessageId: body.clientMessageId,
          senderId: anonymousParticipant.id,
        });
        if (!replay) return sendWriteRefusal(reply, anonymousAdmission);
      } else {
        releaseReservation = anonymousAdmission.releaseReservation;
      }

      // `resolveParticipantRights` — jamais `permissions` brut : un hôte peut
      // avoir retiré `canSendMessages` APRÈS le join via
      // `PATCH …/participants/:id/rights`, et cette surcharge vit dans
      // `anonymousSession.rights`, pas dans l'instantané (#4855, même loi que
      // `participantConversationPayload` / `historyFloorFor`).
      if (!resolveParticipantRights(anonymousParticipant).canSendMessages) {
        return sendForbidden(reply, 'Vous n\'êtes pas autorisé à envoyer des messages');
      }

      if (plaintextRefusedIn({
        encryptionMode: participantShareLink.conversation?.encryptionMode,
        plaintext: body.content,
      })) {
        return sendBadRequest(reply, E2EE_PLAINTEXT_REFUSAL_MESSAGE, { code: E2EE_PLAINTEXT_REFUSED });
      }


      // Un invité anonyme ne fait JAMAIS de ses adresses des liens suivis
      // (#10286) : ni `m+<token>`, ni carte `trackingLinks`, ni `TrackingLink`.
      // Le texte part tel qu'écrit — le domaine Meeshy ne blanchit pas
      // l'adresse d'un inconnu. Même loi que `linkTrackingAuthorOf`.

      // Lieu partagé — ce chemin (participant anonyme via lien de partage)
      // CONTOURNE MessagingService.handleMessage / MessageProcessor.saveMessage,
      // donc la validation `parseSharedPlace` + l'écriture dans
      // `metadata.location` doivent être refaites ICI. Chiffrement : stockage
      // EN CLAIR hors bout en bout. En `e2ee` rien n'arrive jusqu'ici : le
      // contenu est REQUIS par le schéma et `plaintextRefusedIn` vient de le
      // refuser ; un lieu en clair n'y est donc jamais écrit (#12526).
      const sharedPlace = parseSharedPlace(body.location);

      // Créer le message avec le contenu transformé.
      // Phase 4 §6.2 — `clientMessageId` propagé pour le dedup contract.
      //
      // #18617 — l'écriture rejoint ce contrat au lieu de s'en exempter. Le
      // commentaire qui vivait ici promettait « un 409 que la couche Fastify
      // mappe » : mesuré, aucun mappeur n'était atteint (le `create` est dans
      // le `try` du gestionnaire, dont la branche terminale est
      // `sendInternalError`) et le bloc `response:` ne déclarait pas de 409.
      // Un renvoi — le seul scénario que l'idempotence existe pour absorber —
      // rendait donc 500, sur une surface dont le `clientMessageId` est
      // OBLIGATOIRE : le conflit y est garanti, pas accidentel.
      // #11381 — dans une conversation `server`/`hybrid`, la base ne reçoit que le chiffré.
      const regime = participantShareLink.conversation;
      const sealedText = sealsAtRest(regime)
        ? await sealTextAtRest({
          sealer: await getEncryptionService(fastify.prisma),
          mode: regime?.encryptionMode ?? '',
          conversationId: participantShareLink.conversationId,
          plaintext: body.content,
          preferredKeyId: regime?.serverEncryptionKeyId ?? null,
        })
        : null;

      const written = await writeLinkMessageIdempotently({
        prisma: fastify.prisma,
        conversationId: participantShareLink.conversationId,
        clientMessageId: body.clientMessageId,
        data: {
          conversationId: participantShareLink.conversationId,
          senderId: anonymousParticipant.id,
          ...(sealedText
            ? { content: '', isEncrypted: true, encryptionMode: sealedText.mode, encryptedContent: sealedText.encryptedContent, encryptionMetadata: sealedText.encryptionMetadata }
            : { content: body.content }),
          originalLanguage,
          messageType: body.messageType,
          clientMessageId: body.clientMessageId,
          ...LIVE_MESSAGE_MARK,
          ...linkMessageMetadata(sharedPlace)
        },
      });
      messageWritten = !written.isDuplicate;
      const stored = written.row;
      // #14643 — admis quand la conversation était ouverte, écrit pendant son obsolescence : né effacé, diffusé à personne.
      // #26064 — la MÊME relecture voit un passage au bout en bout survenu entre l'admission et l'écriture : la ligne est
      // effacée, l'envoi refusé, rien ne part.
      const settlement = await settleWrittenMessage(fastify.prisma, {
        conversationId: participantShareLink.conversationId, messageId: stored.id, sealedByDevice: false, replayed: written.isDuplicate,
      });
      if (settlement === 'end-to-end') return sendBadRequest(reply, E2EE_PLAINTEXT_REFUSAL_MESSAGE, { code: E2EE_PLAINTEXT_REFUSED });
      if (settlement === 'obsoleted') {
        return sendWriteRefusal(reply, { admitted: false, reason: 'conversation-closed' });
      }

      // L'invité, `message:new` et la traduction reçoivent le CLAIR ; la notification, la ligne scellée.
      const message = sealedText ? servedClearAtRest(stored, body.content) : stored;

      // Lieu partagé : hisser `metadata.location` en top-level `location`,
      // même contrat que le chemin nominal (messages.ts / MessageHandler).
      const place = sharedPlaceFromMetadata(message.metadata);

      // Ce que ce message doit à ceux qu'il NOMME : une ligne `Mention`, un
      // `Message.validatedMentions` à jour et le lot d'ids que l'éventail
      // ci-dessous transforme en notification de mention. Ce chemin contournant
      // `MessageProcessor`, rien d'autre ne le fera. Attendu — et non
      // fire-and-forget — parce que ses DEUX sorties partent avec le message :
      // les usernames dans le payload, les ids dans l'éventail. L'unité
      // court-circuite d'elle-même un contenu sans `@`, qui ne coûte donc
      // aucune requête.
      // #18617 — un RENVOI : la première tentative a déjà tout fait. On ne garde
      // que ce qui COMPOSE la réponse, et on saute tout ce qui a un EFFET.
      //
      // Ce n'est pas une optimisation, c'est la correction : les mentions
      // écrivent des lignes `Mention`, les effets post-sauvegarde poussent au
      // translator et comptent les statistiques, la notification pousse une
      // bannière, et la diffusion afficherait le message une SECONDE FOIS chez
      // tous les participants. C'est la garde `!isDuplicate` que les trois
      // appelants du chemin canonique portent déjà.
      //
      // `validatedMentions` se lit sur la ligne RELUE plutôt que recalculé :
      // c'est la trace durable que la première tentative a laissée, et la
      // recalculer renotifierait ceux qu'elle nomme.
      //
      // La garde d'OBSOLESCENCE (#14643) reste en AMONT de cette branche, et
      // c'est délibéré : elle ne décrit pas ce que le renvoi refait, mais
      // l'état de la conversation MAINTENANT. Une conversation fermée entre la
      // première tentative et le renvoi doit rendre le même refus qu'à une
      // écriture neuve — sinon le renvoi serait la seule porte par laquelle un
      // message ressort d'une conversation close.
      if (written.isDuplicate) {
        return sendSuccess(reply, {
          messageId: message.id,
          message: buildLinkMessagePayload({
            message,
            conversationId: participantShareLink.conversationId,
            senderId: anonymousParticipant.id,
            place,
            validatedMentions: persistedValidatedMentions(stored),
          })
        }, { statusCode: 201 });
      }

      const mentions = await resolveMessageMentions({
        prisma: fastify.prisma,
        mentionService: fastify.mentionService,
        message: {
          id: message.id,
          conversationId: participantShareLink.conversationId,
          senderId: anonymousParticipant.id
        },
        content: message.content,
        onError: (err) => logError(fastify.log, 'Link message mention resolution failed:', err)
      });

      const payload = buildLinkMessagePayload({
        message,
        conversationId: participantShareLink.conversationId,
        senderId: anonymousParticipant.id,
        place,
        validatedMentions: mentions.validatedUsernames
      });

      // Ce que ce message doit à sa conversation — bump de `lastMessageAt`,
      // poussée au translator, statistiques de langue. Ce chemin CONTOURNE
      // `MessagingService.handleMessage`, donc rien d'autre ne les exécutera :
      // sans cet appel, le message reste en langue originale à vie (Prisme
      // Linguistique éteint) et la conversation ne remonte jamais dans la liste
      // triée serveur. L'avancement du curseur de lecture de l'auteur est le
      // seul effet du chemin nominal délibérément absent — cf. le docstring de
      // `runMessagePostSaveEffects`.
      runMessagePostSaveEffects({
        prisma: fastify.prisma,
        translationService: fastify.translationService,
        startedGroupAnnouncer: startedGroupAnnouncer(() => ({
          prisma: fastify.prisma,
          io: fastify.socketIOHandler?.getManager()?.getIO(),
          notificationService: fastify.notificationService,
        })),
        message: {
          id: message.id,
          conversationId: participantShareLink.conversationId,
          senderId: anonymousParticipant.id,
          // Un anonyme n'a pas d'utilisateur : les compteurs le créditent sous
          // son `Participant.id`, exactement comme le fait `recompute()`.
          senderUserId: null,
          attachmentMimeTypes: [],
          hasSticker: Boolean(stickerFromMetadata(message.metadata)),
          content: message.content,
          messageType: message.messageType,
          replyToId: message.replyToId,
          encryptionMode: participantShareLink.conversation?.encryptionMode ?? null
        },
        originalLanguage,
        onError: (effect, err) => logError(fastify.log, `Link message post-save effect failed (${effect}):`, err)
      });

      // Ce que ce message doit à ses destinataires quand ils ne REGARDENT pas :
      // la notification. La room, la file hors ligne et la pastille ne parlent
      // qu'à un client ouvert ; un destinataire qui n'a pas l'application au
      // premier plan n'apprend l'existence du message que par un push APNs/FCM.
      // Ce chemin contournant `MessageProcessor`, rien d'autre ne l'enverra.
      // Fire-and-forget avec `.catch` explicite : un push raté ne doit ni
      // allonger le 201 ni le transformer en 500, et une promesse rejetée sans
      // handler tue le processus sous Node 22 (`--unhandled-rejections=throw`).
      void notifyMessageRecipients({
        prisma: fastify.prisma,
        notificationService: fastify.notificationService,
        message: stored,
        senderParticipantId: anonymousParticipant.id,
        conversationId: participantShareLink.conversationId,
        processedContent: message.content,
        validatedMentionUserIds: mentions.validatedUserIds,
        onError: (err) => logError(fastify.log, 'Link message notification fan-out failed:', err)
      }).catch((err) => logError(fastify.log, 'Link message notification fan-out failed:', err));

      // Émettre vers les DEUX audiences (room live + file hors ligne) — voir
      // `broadcastLinkMessage`. Même raison : rien d'autre ne rejouera ce
      // message à un participant déconnecté.
      await broadcastLinkMessage({
        manager: fastify.socketIOHandler.getManager(),
        // #23834 — la lecture qui nomme l'audience VIVANTE : sans elle,
        // l'émission retomberait sur la room du fil seule, que tout pair ayant
        // fermé la conversation a délibérément quittée.
        prisma: fastify.prisma,
        conversationId: participantShareLink.conversationId,
        senderParticipantId: anonymousParticipant.id,
        messageId: message.id,
        payload: { message: stripClientMessageId(payload) },
        atRest: sealsAtRest(regime),
        onError: (err) => logError(fastify.log, 'Link message broadcast error:', err)
      });

      return sendSuccess(reply, {
        messageId: message.id,
        message: payload
      }, { statusCode: 201 });

    } catch (error) {
      if (error instanceof z.ZodError) {
        return sendBadRequest(reply, 'Données invalides');
      }
      // #11381 — sans clé maîtresse, un message server/hybrid est refusé, jamais écrit en clair.
      if (isServerAtRestUnavailable(error)) {
        return sendError(reply, 503, error.message, { code: error.code });
      }
      // #26064 — régime illisible après l'écriture : la ligne est effacée, le même envoi rejoué aboutira.
      if (isRetryableMessageWrite(error)) {
        return sendError(reply, 503, ErrorMessages[ErrorCode.MESSAGE_SEND_RETRYABLE].fr, { code: ErrorCode.MESSAGE_SEND_RETRYABLE });
      }
      // #19960 — la clé d'idempotence est tenue par un AUTRE expéditeur :
      // `409`, et le motif NOMMÉ. Un `503` serait faux — renvoyer sous la même
      // clé échouerait toujours.
      //
      // Ce que le `409` ne fait PAS, mesuré par l'audit adversarial et dit ici
      // plutôt qu'omis : il n'atteint aucun lecteur. Les trois clients ont une
      // politique de `409` écrite pour un AUTRE sens — iOS l'exclut
      // délibérément de ses refus définitifs, Android le range en transitoire,
      // le web le jette sans bouton « Réessayer ». iOS et Android traitent
      // donc `409` et `500` à l'IDENTIQUE : ce statut n'est pas meilleur que
      // le repli pour eux, il est seulement plus VRAI, et il cesse de servir
      // la ligne d'autrui en `success: true`. Leur apprendre à tirer une clé
      // neuve est #19993.
      if (isClientMessageIdTakenError(error)) {
        return sendError(reply, 409, error.message, { code: error.code });
      }
      logError(fastify.log, 'Send link message error:', error);
      return sendInternalError(reply, 'Erreur interne du serveur');
    } finally {
      if (releaseReservation && !messageWritten) {
        await releaseReservation().catch((error: unknown) => logError(fastify.log, 'Link slow-mode reservation release failed:', error));
      }
    }
  });
}
