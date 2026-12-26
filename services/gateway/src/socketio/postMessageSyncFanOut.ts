import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import type { ServerEmitIO } from './serverEmit';
import {
  enqueueForOfflineParticipants,
  type LiveAudienceAddress,
  type OfflineParticipantQueueDeps,
} from './offlineParticipantQueue';
import type { OfflineSignedDecision } from './offlineSignedPayload';
import type { ParticipantSuperset } from './participant-superset';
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
import { quotedDeathFor, type SealedQuoteAudience } from './quotedEphemeralAudience';
import { enhancedLogger } from '../utils/logger-enhanced';
import { isServerAtRestMode } from '../services/messaging/serverAtRest';

const logger = enhancedLogger.child({ module: 'postMessageSyncFanOut' });

/**
 * Ce qui suit l'émission en direct de `message:new`, appelé par le seul diffuseur (`newMessage/broadcastNewMessage.ts`) :
 * la file hors ligne, puis la liste des conversations et ses pastilles. Deux fonctions, parce que les personnes nommées
 * s'annoncent entre les deux et que la file est la seule des trois sorties qui soit DURABLE.
 */
export type NewMessageAudience = {
  /** L'ObjectId de la conversation, déjà normalisé. */
  readonly conversationId: string;
  readonly message: Message;
  /**
   * Les participants vivants. `undefined` ⇒ leur lecture est tombée, ce que `[]` ne dirait pas : la file et les
   * pastilles refont alors leur propre requête, plus étroite, au lieu de n'annoncer le message à personne.
   */
  readonly participants: ParticipantSuperset | undefined;
};

/**
 * La file hors ligne : la seule voie par laquelle un destinataire déconnecté apprend l'existence du message.
 *
 * L'auteur est exclu sous ses DEUX identités (`message.senderId` est un `Participant.id` sur un chemin, un `User.id` sur
 * l'autre, et les deux espaces d'ids ne se croisent jamais). Un message sans auteur — agent, système — n'exclut personne
 * et s'enfile quand même (#3614).
 */
export async function enqueueNewMessageForOffline(
  deps: OfflineParticipantQueueDeps,
  { conversationId, message, participants, payload, offlineSigned, liveAudience }: NewMessageAudience & {
    /** La charge des pairs, sans `clientMessageId` : un rejeu ne livre pas l'espace d'ids optimistes de l'auteur. */
    readonly payload: QueuedPayloadFor<'new'>;
    /**
     * Ce que la file a le droit d'écrire d'un message dont une pièce se lit par lecteur (#18619). `withhold` : on ne sait
     * pas adresser la pièce, donc rien ne part en clair dans Redis pour 48 h ; la relecture du fil sert le message.
     */
    readonly offlineSigned: OfflineSignedDecision;
    /** L'adresse que l'émission en direct a employée (#23892). */
    readonly liveAudience: LiveAudienceAddress;
  },
): Promise<void> {
  if (offlineSigned.kind === 'withhold') return;
  await enqueueForOfflineParticipants(
    { deliveryQueue: deps.deliveryQueue, prisma: deps.prisma, connectedUsers: deps.connectedUsers },
    {
      conversationId,
      actorParticipantId: message.senderId,
      actorUserId: message.senderId,
      eventType: 'new',
      messageId: message.id,
      // #12822 — le clair d'une conversation chiffrée au repos part scellé dans Redis.
      atRest: isServerAtRestMode(message.encryptionMode),
      payload,
      resolvePayloadForReader: offlineSigned.kind === 'per-reader' ? offlineSigned.resolve : undefined,
      participants,
      liveAudience,
    },
  );
}

/**
 * La liste des conversations : `conversation:updated` à CHAQUE participant, auteur compris — sa propre liste remonte
 * aussi, et `message:new` n'atteint que les sockets déjà dans la conversation —, puis la pastille des destinataires.
 *
 * L'aperçu est résolu par lecteur, sous la protection du message (#7545), par la même fonction que
 * `emitConversationPreviewUpdate`. Un lecteur qui lève ne coûte que ce lecteur (#18380).
 */
export async function syncConversationListOnNewMessage(
  deps: {
    readonly prisma: PrismaClient;
    readonly io: ServerEmitIO;
    readonly readStatusService: UnreadCountReader;
    readonly bridgeService?: UnreadBridgeBuilder;
  },
  { conversationId, message, participants, updatedBy, quote }: NewMessageAudience & {
    /** L'auteur : son `User.id`, ou sa participation s'il n'a pas de compte. */
    readonly updatedBy: string;
    /** #8686 — l'audience de la citation : un lecteur pour qui le message cité est mort voit sa ligne « expirée ». */
    readonly quote: SealedQuoteAudience;
  },
): Promise<void> {
  const update = {
    conversationId,
    updatedBy: { id: updatedBy },
    // Un message fabriqué (agent, traducteur) peut arriver sans date, et la ligne de liste a besoin d'un rang.
    lastMessageAt: toIsoOrNull(message.createdAt || new Date()),
    lastMessageId: message.id,
    senderId: message.senderId,
    updatedAt: new Date().toISOString(),
  };
  emitConversationUpdatedPerReader(
    deps.io,
    participantUserRoomTargets(participants ?? []),
    (participant) => ({
      ...update,
      ...resolveLastMessagePreviewGroup(participant, message, new Date(), { quotedDeathAt: quotedDeathFor(quote, participant) }),
    }),
    (error, room) => logger.warn('conversation:updated fanout failed for one reader', { conversationId, room, error }),
  );

  await emitUnreadCountsToRecipients({
    io: deps.io,
    prisma: deps.prisma,
    readStatusService: deps.readStatusService,
    bridgeService: deps.bridgeService,
    conversationId,
    senderId: message.senderId,
    participants,
    // La liste préparée écarte déjà ceux pour qui le message est masqué ; la requête de secours doit le redemander.
    about: participants === undefined ? message.id : undefined,
    onError: (error) => logger.warn('unread count update failed', { error }),
  });
}
