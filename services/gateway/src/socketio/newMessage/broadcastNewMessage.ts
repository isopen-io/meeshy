import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { Message } from '@meeshy/shared/types/index';
import { ROOMS, type SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { revealsForwardSource } from '../../services/preferences/forward-source-visibility';
import { resolveUsernamesToIds } from '../../services/MentionService';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { emitMentionCreated } from '../emitMentionCreated';
import type { UnreadBridgeBuilder, UnreadCountReader } from '../emitUnreadCountsToRecipients';
import { maskedReadersOf } from '../maskedReaders';
import { emitMessageNewBestEffort, messageNewLiveAudience, type LanguageExclusion } from '../messageNewEmission';
import { emitMessageNewByLanguage } from '../messageNewByLanguage';
import type { OfflineParticipantQueueDeps } from '../offlineParticipantQueue';
import { offlineSignedPayload } from '../offlineSignedPayload';
import { fetchParticipantSuperset, type ParticipantSuperset } from '../participant-superset';
import { resolvePeerBroadcastSplit } from '../peerBroadcastSplit';
import { enqueueNewMessageForOffline, syncConversationListOnNewMessage } from '../postMessageSyncFanOut';
import { withheldFromReply } from '../quotedEphemeralAudience';
import { readerSignedPlanBestEffort } from '../readerSignedDelivery';
import type { ServerEventPayload } from '../serverEmit';
import type { MeeshyIOServer, MeeshySocket } from '../typed-socket';
import { stripClientMessageId } from '../utils/message-ack-shaping';
import type { SocketUser } from '../utils/socket-helpers';
import { buildNewMessagePayload } from './buildNewMessagePayload';

const logger = enhancedLogger.child({ module: 'BroadcastNewMessage' });

export type NewMessageBroadcastDeps = {
  readonly prisma: PrismaClient;
  readonly io: MeeshyIOServer;
  readonly connectedUsers: Map<string, SocketUser>;
  readonly socketToUser: ReadonlyMap<string, string>;
  readonly readStatusService: UnreadCountReader;
  readonly bridgeService?: UnreadBridgeBuilder;
  readonly deliveryQueue: OfflineParticipantQueueDeps['deliveryQueue'];
  /** L'accusé de remise des destinataires connectés mais ailleurs (✓ → ✓✓). Jamais attendu. */
  readonly autoDeliver: (message: Message, conversationId: string) => Promise<void>;
};

export type NewMessageBroadcast = {
  readonly message: Message;
  /** L'ObjectId de la conversation, déjà normalisé. */
  readonly conversationId: string;
  /** Les traductions au format du fil : chaque chemin tient la colonne sous une forme différente. */
  readonly translations: unknown;
  /** Le chemin d'envoi, pour les journaux. */
  readonly transport: 'socket' | 'rest-zmq';
  /** Ce qu'un seul chemin sert en plus, sur la même charge. */
  readonly extraFields?: { readonly originalContent?: string; readonly metadata?: Message['metadata'] };
  /** La socket qui a envoyé le message : la seule adresse d'un auteur sans compte. */
  readonly senderSocket?: MeeshySocket;
};

type NewMessagePayload = Awaited<ReturnType<typeof buildNewMessagePayload>> & NewMessageBroadcast['extraFields'];

/** Le compte de l'auteur, en `User.id` ; `null` pour un invité de lien. */
const accountOf = ({ sender }: Message): string | null => sender?.userId || sender?.user?.id || null;

/** Qui les clients nomment comme auteur : son compte, ou sa participation s'il n'en a pas. */
const authorOf = (message: Message): string => accountOf(message) || message.senderId || '';

/**
 * Le filtre par langue (`SOCKET_LANG_FILTER=true`, éteint par défaut) : chaque groupe de sockets ne reçoit que les
 * traductions que ses langues lisent. Les langues viennent des sockets connectées, sans requête.
 */
function emitByReaderLanguage(
  { io, connectedUsers, socketToUser }: Pick<NewMessageBroadcastDeps, 'io' | 'connectedUsers' | 'socketToUser'>,
  { room, payload, exclusion, onEmissionError }: {
    readonly room: string;
    readonly payload: ServerEventPayload<typeof SERVER_EVENTS.MESSAGE_NEW>;
    readonly exclusion: LanguageExclusion;
    readonly onEmissionError?: (error: unknown, audience: string) => void;
  },
): void {
  emitMessageNewByLanguage({
    io,
    room,
    payload,
    exclusion,
    socketToUser: (socketId) => socketToUser.get(socketId),
    resolveLanguages: (userId) => connectedUsers.get(userId)?.resolvedLanguages,
    userLanguage: (userId) => connectedUsers.get(userId)?.language,
    onEmissionError,
  });
}

/**
 * L'émission en direct, et ce que la suite doit en savoir : la charge que les pairs ont reçue, ce que la file a le droit
 * d'enfiler, l'adresse employée, et l'audience de la citation.
 *
 * L'auteur garde son `clientMessageId` sur toutes ses sockets (c'est ce qui promeut sa bulle optimiste) ; les autres ne
 * le reçoivent jamais.
 */
async function emitLive(
  deps: NewMessageBroadcastDeps,
  { message, conversationId, senderSocket }: NewMessageBroadcast,
  payload: NewMessagePayload,
  participants: ParticipantSuperset | undefined,
) {
  const room = ROOMS.conversation(conversationId);
  const senderUserId = message.sender?.userId ?? null;
  const { quote, peerPayload, senderPayload, hiddenKeys, payloadForKey } = await resolvePeerBroadcastSplit(deps.prisma, {
    senderUserId,
    conversationId,
    sharedParticipants: participants,
    broadcastPayload: stripClientMessageId(payload),
    senderPayload: payload,
    userRoom: (key) => ROOMS.user(key),
    quoted: message.replyTo,
    senderKeys: [senderUserId, message.senderId, (message as { senderParticipantId?: string }).senderParticipantId],
  });

  // Un seul plan pour les deux canaux (#18619) : ce que le direct ne sait pas adresser, la file ne l'écrit pas en clair.
  const plan = await readerSignedPlanBestEffort(
    deps.prisma,
    { conversationId, message, attachments: peerPayload.attachments },
    (error) => logger.error('reader-signed plan failed — no live per-reader delivery', { conversationId, messageId: message.id, error }),
  );
  const onEmissionError = (error: unknown, audience: string) =>
    logger.error('message:new live emission failed — offline replay unaffected', { conversationId, messageId: message.id, audience, error });

  emitMessageNewBestEffort({
    io: deps.io,
    room,
    senderPayload,
    peerPayload,
    senderUserId,
    senderParticipantId: message.senderId,
    senderSocket,
    hiddenKeys,
    withheldKeys: withheldFromReply(quote, maskedReadersOf(message)),
    payloadForKey,
    emitByLanguage: process.env.SOCKET_LANG_FILTER === 'true'
      ? (common, exclusion) => emitByReaderLanguage(deps, { room, payload: common, exclusion, onEmissionError })
      : null,
    readerSigned: plan,
  }, onEmissionError);

  return {
    quote,
    peerPayload,
    liveAudience: messageNewLiveAudience(plan),
    // Masquages et scellements d'abord, signature ensuite : l'inverse signerait ce que le lecteur n'a pas le droit de voir.
    offlineSigned: offlineSignedPayload({
      plan,
      base: (key) => (hiddenKeys.has(key) ? payloadForKey(key) : peerPayload) as Record<string, unknown>,
      basePerReader: hiddenKeys.size > 0,
    }),
  };
}

/**
 * Annoncer un nouveau message : LE diffuseur, quel que soit le chemin d'envoi — WebSocket, REST, agent, serveur (#26576).
 *
 * L'ordre fait partie du contrat :
 * 1. `message:new` en direct. Les participants ne sont lus avant que pour une réponse ou un transfert, dont une partie se
 *    décide lecteur par lecteur ; un message ordinaire n'attend aucune requête de plus.
 * 2. La file hors ligne, seule voie par laquelle un absent apprend le message : rien de ce qui suit ne doit la retarder.
 * 3. Les personnes nommées, puis la liste des conversations et ses pastilles.
 * 4. L'accusé de remise, détaché.
 *
 * Après le direct, chaque étape est confinée : celle qui tombe se journalise et n'emporte pas les suivantes.
 */
export async function broadcastNewMessage(deps: NewMessageBroadcastDeps, broadcast: NewMessageBroadcast): Promise<void> {
  const { message, conversationId } = broadcast;
  const confined = async (step: string, run: () => Promise<void>): Promise<void> => {
    try {
      await run();
    } catch (error) {
      logger.warn('new message fan-out step failed — the other steps go on', { step, conversationId, messageId: message.id, error });
    }
  };
  const readParticipants = () =>
    fetchParticipantSuperset(deps.prisma, conversationId, broadcast.transport, { without: maskedReadersOf(message) });

  const payload: NewMessagePayload = {
    ...(await buildNewMessagePayload(deps.prisma, message, { conversationId, translations: broadcast.translations })),
    ...broadcast.extraFields,
  };
  const readFirst = message.replyTo || revealsForwardSource(payload) ? readParticipants() : undefined;
  const { quote, peerPayload, offlineSigned, liveAudience } = await emitLive(deps, broadcast, payload, await readFirst);
  // Lus une fois ; une seconde seulement si la première lecture est tombée.
  const participants = (await readFirst) ?? (await readParticipants());

  await confined('offline queue', () =>
    enqueueNewMessageForOffline(deps, { conversationId, message, payload: peerPayload, participants, offlineSigned, liveAudience }));

  const usernames = (message.validatedMentions ?? []) as unknown as string[];
  if (usernames.length > 0) {
    await confined('named people', async () => emitMentionCreated({
      io: deps.io,
      prisma: deps.prisma,
      newlyMentionedUserIds: await resolveUsernamesToIds(deps.prisma, usernames),
      messageId: message.id,
      conversationId,
      editorUserId: accountOf(message),
      announcedSenderId: authorOf(message),
      quote,
      content: message.content,
      timestamp: new Date(),
      onError: (error) => logger.warn('mention:created fanout (send) failed', { conversationId, messageId: message.id, error }),
    }));
  }

  await confined('conversation list', () =>
    syncConversationListOnNewMessage(deps, { conversationId, message, participants, updatedBy: authorOf(message), quote }));

  deps.autoDeliver(message, conversationId).catch((error) => {
    logger.warn('auto-deliver background failure', { conversationId, messageId: message.id, error });
  });
}
