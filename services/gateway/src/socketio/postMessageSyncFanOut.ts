import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import type { ServerEmitIO } from './serverEmit';
import { enqueueForOfflineParticipants, type OfflineParticipantQueueDeps } from './offlineParticipantQueue';
import type { OfflineSignedDecision } from './offlineSignedPayload';
import type { LiveAudienceAddress } from './offlineParticipantQueue';
import { fetchParticipantSuperset, type ParticipantSuperset } from './participant-superset';
import {
  emitUnreadCountsToRecipients,
  type UnreadCountReader,
  type UnreadBridgeBuilder,
} from './emitUnreadCountsToRecipients';
import { participantUserRoomTargets } from './emitToConversationParticipants';
import { emitConversationUpdatedPerReader } from './conversationUpdatedPerReader';
import { toIsoOrNull } from './utils/lastMessagePreviewPrism';
import { resolveLastMessagePreviewGroup } from './utils/lastMessagePreviewGroup';
import type { QueuedPayloadFor } from './queuedEventContract';
import { maskedReadersOf } from './maskedReaders';
import { quotedDeathFor, type SealedQuoteAudience } from './quotedEphemeralAudience';
import { enhancedLogger } from '../utils/logger-enhanced';
import { isServerAtRestMode } from '../services/messaging/serverAtRest';

const logger = enhancedLogger.child({ module: 'postMessageSyncFanOut' });

/**
 * Extracted VERBATIM (pure "extract method") from
 * `MeeshySocketIOManager._broadcastNewMessage` — issue #5263, to bring
 * `MeeshySocketIOManager.ts` back under its size ratchet after #3614 added the
 * eight lines that pushed it over. No logic, ordering, error handling or
 * comment was changed — only moved here and rewired onto an explicit context
 * instead of `this`. This is the THIRD of "the three exit doors" a new
 * message goes through once `message:new` has been emitted: the offline-queue
 * enqueue, the `CONVERSATION_UPDATED` fan-out that bumps every participant's
 * conversation list, and the unread-badge fan-out.
 *
 * The collaborators this fan-out needs, kept structural wherever the callee
 * it forwards to already declares a structural shape
 * (`OfflineParticipantQueueDeps`, `UnreadCountReader`/`UnreadBridgeBuilder`) —
 * so this file stays testable without constructing the whole manager.
 */
export interface PostMessageSyncFanOutContext {
  readonly prisma: PrismaClient;
  readonly io: ServerEmitIO;
  readonly readStatusService: UnreadCountReader;
  readonly bridgeService?: UnreadBridgeBuilder;
  readonly deliveryQueue: OfflineParticipantQueueDeps['deliveryQueue'];
  readonly connectedUsers: OfflineParticipantQueueDeps['connectedUsers'];
}

export interface PostMessageSyncFanOutParams {
  readonly normalizedId: string;
  readonly message: Message;
  readonly broadcastPayload: QueuedPayloadFor<'new'>;
  readonly resolvedSenderId: string | null | undefined;
  /** #8562 — la variante d'un lecteur que la diffusion commune ne peut pas servir (citation scellée). */
  readonly payloadForReader?: (queueKey: string) => QueuedPayloadFor<'new'>;
  /**
   * Ce que la FILE doit faire d'un message dont une pièce se lit par lecteur
   * (#18619) : retenir (plan illisible), enfiler tel quel, ou enfiler une
   * charge SIGNÉE par destinataire.
   *
   * Elle ne gouverne QUE l'enfilage. `CONVERSATION_UPDATED` et le badge de
   * non-lus qui la suivent ne portent aucune adresse de fichier et partent
   * dans tous les cas : retenir le message n'est pas retenir la conversation.
   */
  readonly offlineSigned?: OfflineSignedDecision;
  /**
   * #23892 — l'adresse que l'émission `message:new` de l'APPELANT a employée.
   *
   * Ce délégué enfile pour le compte du producteur REST/ZMQ, qui est le seul à
   * savoir quelle branche d'émission a servi. Absente, elle vaut
   * `conversation-room` — la valeur qui ARME, donc celle qui sur-enfile plutôt
   * que de perdre.
   */
  readonly liveAudience?: LiveAudienceAddress;
  /** #8686 — par clé de room personnelle, la mort de la chaîne citée : sa ligne de liste part « expirée ». */
  readonly quotedDeaths?: SealedQuoteAudience;
  /** Les participants, quand l'appelant les a déjà lus (une réponse, #26215). Absents : lus ici. */
  readonly participants?: ParticipantSuperset;
}

/**
 * 3. Synchronisation temps réel de la liste des conversations. Deux signaux
 *    par destinataire, partageant une SEULE requête participants :
 *    - CONVERSATION_UPDATED (bump lastMessageAt) → liste se re-trie et les
 *      conversations toutes neuves apparaissent même quand MESSAGE_NEW
 *      n'atteint aucun socket hors de ROOMS.conversation(id). Émis à TOUS
 *      les participants (expéditeur inclus — sa propre liste remonte aussi).
 *    - CONVERSATION_UNREAD_UPDATED (badge) → destinataires uniquement
 *      (l'expéditeur n'a pas de non-lu sur son propre message).
 *    Parité avec MessageHandler.broadcastNewMessage (chemin socket).
 *
 * L'appelant (`_broadcastNewMessage`) enveloppe cet appel dans le même
 * `try { ... } catch (syncError) { logger.warn('⚠️ [CONV_SYNC] …') }` qui
 * entourait ce bloc avant l'extraction : un accroc ici reste non-bloquant pour
 * le reste de la diffusion.
 */
export async function syncConversationListOnNewMessage(
  ctx: PostMessageSyncFanOutContext,
  params: PostMessageSyncFanOutParams,
): Promise<void> {
  const { normalizedId, message, broadcastPayload, resolvedSenderId } = params;

  // #3614 — NE PLUS gater ce bloc sur `if (senderId)`. Un message sans
  // expéditeur (agent, système — `Message.senderId` absent de l'objet JS
  // reçu par ce transport) sautait l'ENFILAGE hors ligne ci-dessous, la
  // SEULE voie par laquelle un destinataire déconnecté apprend jamais
  // l'existence de ce message. `senderId` reste lu pour l'exclusion
  // d'acteur (`actorParticipantId`/`actorUserId`, `emitUnreadCountsToRecipients`
  // — les deux acceptent déjà `null`) : sa présence ne conditionne plus
  // rien, elle ne fait plus que se PROPAGER. Parité avec le chemin WS
  // (`MessageHandler.broadcastNewMessage`), qui n'a jamais posé cette
  // garde — cf. `message-new-producer-parity.test.ts`.
  const senderId = message.senderId;
  // Site UNIQUE, partagé avec le chemin socket (`MessageHandler`) :
  // `participant-superset.ts` tient le `select`, la sémantique
  // `undefined` ≠ `[]` et la raison de cette asymétrie.
  const allParticipants = params.participants ?? await fetchParticipantSuperset(ctx.prisma, normalizedId, 'rest-zmq', { without: maskedReadersOf(message) });

  // File hors ligne — la TROISIÈME porte de sortie de ce message, et la
  // seule DURABLE. `message:new` ci-dessus ne sert que les sockets du
  // salon ; un destinataire déconnecté n'apprend jamais l'existence de
  // ce message autrement que par le rejeu de `_drainPendingMessages`.
  //
  // Elle passe AVANT les deux signaux cosmétiques qui suivent, et c'est
  // tout l'objet de sa place : elle en était l'AVAL, dans le même `try`,
  // sous un `catch` qui journalise « non-bloquant ». Un `emit` qui lève
  // (adaptateur ou encodeur en défaut) annulait alors le rejeu pour TOUS
  // les absents, en annonçant une perte cosmétique. Même règle qu'à
  // l'instantané de reconnexion, où le drain est placé HORS du `try`
  // pour qu'un accroc Mongo cosmétique n'échoue jamais le rejeu.
  //
  // `participants` reçoit `undefined` quand le superset est tombé :
  // l'unité partagée refait alors SA requête, qui ne demande que
  // `{id, userId}`. Lui passer `[]` la ferait enfiler pour personne —
  // perdre le message parce qu'une préférence de langue est illisible.
  //
  // Délègue à l'unité partagée (comme les trois autres transports) : la
  // copie inline qui vivait ici était le dernier appelant direct de
  // `deliveryQueue.enqueue` du dépôt, et son `payload as Record<string,
  // unknown>` le dernier endroit où une charge pouvait être ENFILÉE sous
  // une forme que le fil ne diffuse pas.
  // #18619 — `PLAN_UNAVAILABLE` gouverne les DEUX canaux : ne pas savoir
  // adresser une pièce peut-être protégée n'autorise pas à écrire son adresse
  // NUE dans Redis pour 48 h. Ce qu'on perd est une REMISE que la relecture du
  // fil sert de toute façon, sous les mêmes lois.
  if (params.offlineSigned?.kind !== 'withhold') await enqueueForOfflineParticipants(
    { deliveryQueue: ctx.deliveryQueue, prisma: ctx.prisma, connectedUsers: ctx.connectedUsers },
    {
      conversationId: normalizedId,
      // Les DEUX identités, comme le chemin WS : `message.senderId` porte
      // un `Participant.id` ici, un `User.id` ailleurs, et les deux
      // espaces d'ids ne se croisent jamais. `null`/`undefined` quand le
      // message n'a pas d'expéditeur — aucune exclusion d'acteur à faire.
      actorParticipantId: senderId,
      actorUserId: senderId,
      eventType: 'new',
      messageId: message.id,
      // Le corps DESTINATAIRE (cid-strippé), identique à l'émission live :
      // un rejeu portant le `clientMessageId` de l'auteur ferait fuiter son
      // espace d'ids optimistes dans celui d'un autre utilisateur.
      payload: broadcastPayload,
      // UN seul hook par lecteur, la décision ayant déjà composé masquage et
      // signature ; `payloadForReader` reste le repli des appelants qui ne la
      // passent pas encore.
      ...(params.offlineSigned?.kind === 'per-reader'
        ? { resolvePayloadForReader: params.offlineSigned.resolve }
        : params.payloadForReader
          ? { resolvePayloadForReader: params.payloadForReader }
          : {}),
      // #12822 — le clair d'une conversation chiffrée au repos part scellé dans Redis.
      atRest: isServerAtRestMode(message.encryptionMode),
      participants: allParticipants,
      // #23892 — l'adresse de l'émission de l'appelant. Le régime NOMINAL de
      // `message:new` n'adresse que le salon du fil pour un pair ordinaire :
      // celui qui a fermé la conversation n'y est plus, et c'est cette entrée
      // de file qui lui rend le message.
      ...(params.liveAudience ? { liveAudience: params.liveAudience } : {}),
    }
  );

  if (allParticipants) {
    // CONVERSATION_UPDATED → room user de CHAQUE participant (re-tri liste).
    // `updatedBy` est requis par ConversationUpdatedEventData (this.io est typé,
    // contrairement à MessageHandler) : c'est l'auteur du message qui déclenche
    // le bump (resolvedSenderId = User.id du sender, fallback participant id).
    const updatePayload = {
      conversationId: normalizedId,
      updatedBy: { id: resolvedSenderId ?? message.senderId ?? '' },
      // Chaîne ISO — voir `toIsoOrNull`. `|| new Date()` conservé : ce
      // chemin sert aussi des messages fabriqués (agent, traducteur) dont
      // le `createdAt` peut manquer, et la ligne de liste a besoin d'un
      // rang pour se trier.
      lastMessageAt: toIsoOrNull(message.createdAt || new Date()),
      lastMessageId: message.id,
      // `lastMessagePreview`, le lieu, le sous-groupe MÉDIA et la NATURE
      // sortent de `resolveLastMessagePreviewGroup`, sous la protection du
      // message (#7545). `location` y reste une clé ABSENTE quand le message
      // n'a pas de position (ou qu'il est protégé), jamais présente à `null` :
      // les clients écrivent `location` AVEC l'identité du message, donc une
      // clé nulle effacerait une épingle correcte à chaque message texte.
      senderId: message.senderId,
      updatedAt: new Date().toISOString()
    };
    // `userId ?? id` (participantUserRoomTargets) : parité avec le chemin
    // socket de MessageHandler. Un participant sans compte a une room
    // personnelle nommée d'après son `Participant.id` — la sauter privait un
    // invité de lien partagé de tout re-tri de sa liste de conversations.
    //
    // Le Prisme est résolu PAR destinataire, depuis le MÊME `message` qui
    // alimente `message:new` ci-dessus : les deux événements portent donc
    // toujours la même carte, et le `conversation:updated` jumeau ne peut pas
    // arriver derrière pour effacer ce que `message:new` vient d'installer.
    //
    // #18380 — un lecteur qui LÈVE ne coûte que ce lecteur. Le `catch` nommé
    // « non-bloquant » qui enveloppe cette unité attrapait bien la levée sans
    // la CONFINER : les lecteurs suivants ET la pastille de non-lus douze
    // lignes plus bas partaient avec elle.
    emitConversationUpdatedPerReader(
      ctx.io,
      participantUserRoomTargets(allParticipants),
      (participant) => ({
        ...updatePayload,
        // Parité avec le chemin WS (`MessageHandler.ts`) et
        // `emitConversationPreviewUpdate.ts` : les trois émetteurs composent le
        // groupe par la MÊME fonction, donc sous la même protection.
        ...resolveLastMessagePreviewGroup(participant, message, new Date(), {
          quotedDeathAt: quotedDeathFor(params.quotedDeaths, participant),
        })
      }),
      (error, room) => logger.warn('conversation:updated fanout failed for one reader', { conversationId: normalizedId, room, error }),
    );

    // Badge non-lu → destinataires uniquement (exclure l'expéditeur in-process).
    // Délégué à l'unité partagée par les trois transports d'envoi : la copie
    // inline qui vivait ici n'excluait l'expéditeur que par `Participant.id`,
    // correct sur CE chemin mais faux pour tout appelant portant un `User.id`.
    // La liste déjà chargée lui est passée — pas de seconde requête. Un
    // `senderId` absent ne fait PLUS no-op (#16691) : il n'y a pas d'exclusion
    // à faire, donc l'audience est l'ensemble des participants vivants et la
    // pastille part. Cette phrase décrivait le gate `!senderId` que #3614
    // avait retiré de l'enfilage ci-dessus en le laissant sur la pastille.
    await emitUnreadCountsToRecipients({
      io: ctx.io,
      prisma: ctx.prisma,
      readStatusService: ctx.readStatusService,
      bridgeService: ctx.bridgeService,
      conversationId: normalizedId,
      senderId,
      participants: allParticipants,
      onError: (error) => logger.warn('unread count update failed', { error }),
    });
  }
}
