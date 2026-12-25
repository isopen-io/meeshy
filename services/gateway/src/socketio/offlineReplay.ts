import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { QueuedMessagePayload } from '@meeshy/shared/types/delivery-queue';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ReplayHold } from '../services/deliveryQueueHold';
import type { RedisDeliveryQueue } from '../services/RedisDeliveryQueue';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { authorizeDrainedEntries, type DrainAuthorization } from './drainAuthorization';
import { floorRefusalIsProven } from './drainHistoryFloor';
import { linkMessageEmissions, type SocketEmission } from './linkMessageEmissions';
import { drainedEventName, isAddressableConversationId, isDeliverableQueuedPayload } from './queuedEventContract';
import { dropQueuedEntriesWhoseMessageDied } from './queuedMessageLiveness';
import { receivedByDevice, type ReplaySocket } from './replayReceipt';
import type { ReplayTurn } from './replayTurns';
import { emitServerEvent, type ServerEmitIO, type ServerEmitTarget } from './serverEmit';
import { socketStillAlive } from './utils/socketStillAlive';

const logger = enhancedLogger.child({ module: 'OfflineReplay' });

export type OfflineReplayDeps = {
  readonly io: ServerEmitIO;
  readonly prisma: PrismaClient;
  readonly queue: Pick<RedisDeliveryQueue, 'drain'>;
  /** Fait avancer la coche des expéditeurs — seulement pour ce qui est arrivé. */
  readonly announceArrivals: (delivered: QueuedMessagePayload[]) => Promise<void>;
};

/** `userId` est la CLÉ DE FILE : `User.id` pour un inscrit, `Participant.id` pour un invité de lien. */
export type ReplayReader = { readonly userId: string; readonly isAnonymous: boolean };

/** La socket dont on attend la preuve de réception, et son tour dans les rejeux du compte. */
export type ReplayConnection = ReplayTurn & { readonly socket: ReplaySocket & ServerEmitTarget };

type AdmittedReplay = {
  readonly pending: readonly QueuedMessagePayload[];
  /** Perdues sans être refusées : leur conversation est nommée au client, qui la relit. */
  readonly lost: readonly QueuedMessagePayload[];
};

/**
 * Rejoue la file hors ligne d'un compte à sa reconnexion, et ne l'oublie qu'une
 * fois l'appareil servi (#26458). Socket fermée avant la preuve de réception :
 * tout revient en file pour la connexion suivante, et l'expéditeur ne voit pas
 * sa coche avancer. Sans `connection`, la prise est définitive.
 */
export async function replayOfflineQueue(
  deps: OfflineReplayDeps,
  reader: ReplayReader,
  connection?: ReplayConnection,
): Promise<void> {
  const reachable = (): boolean =>
    !connection || (socketStillAlive(connection.socket) && !connection.giveUp.aborted);
  if (!reachable()) return;
  if (connection) nameMissedThreads(reader, connection);

  const hold = new ReplayHold();
  try {
    const drained = await deps.queue.drain(reader.userId, hold);
    const admitted = drained.length > 0 ? await admitDrainedEntries(deps.prisma, reader, drained) : null;
    if (!admitted) return hold.confirm();
    if (!reachable()) return await hold.returnToQueue();

    const { delivered, conversationIds } = emitReplay(deps.io, reader, admitted);
    const emittedAt = performance.now();
    if (connection && !(await receivedByDevice(connection.socket, connection.giveUp))) {
      logger.info('Offline replay not received: the queue keeps it for the next connection', {
        userId: reader.userId, entries: drained.length,
      });
      return await hold.returnToQueue();
    }
    hold.confirm();
    connection?.recent.note(reader.userId, { emittedAt, conversationIds });
    deps.announceArrivals(delivered).catch((error: unknown) => {
      logger.warn('Failed to emit delivery receipts for drained messages', { userId: reader.userId, error });
    });
  } catch (error) {
    logger.warn('Failed to drain pending messages', { userId: reader.userId, error });
    await hold.returnToQueue();
  }
}

/** Une autre socket du compte a reçu la file juste avant celle-ci : le client relit les fils nommés. */
function nameMissedThreads(reader: ReplayReader, { socket, recent, arrivedAt }: ReplayConnection): void {
  const conversationIds = recent.missedBy(reader.userId, arrivedAt);
  if (conversationIds.length > 0) socket.emit(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, { count: 0, conversationIds });
}

/**
 * La seule trace qu'une perte de rejeu laissera : elle NOMME le message, parce
 * que c'est l'identité de ce qui est tombé, pas son nombre, qui permet de le
 * rattraper. Chaque raison envoie chercher à un endroit différent.
 */
function logLoss(reader: ReplayReader, entry: QueuedMessagePayload, reason: string, error?: unknown): void {
  logger.error('Queued entry dropped without delivery — it is already out of the queue', {
    userId: reader.userId, reason, ...entryIdentity(entry), error,
  });
}

function entryIdentity(entry: QueuedMessagePayload) {
  return { conversationId: entry.conversationId, messageId: entry.messageId, eventType: entry.eventType ?? 'new' };
}

/**
 * Les trois refus, dans cet ordre. `null` : rien à émettre ni à annoncer.
 *
 * 1. l'ADRESSE — avant toute lecture, par nécessité : `authorizeDrainedEntries`
 *    agrège les ids du lot en un seul `in`, donc une seule entrée illisible le
 *    ferait lever, et son repli rejoue l'arriéré SANS filtre ;
 * 2. l'AUTORISATION — appartenance et plancher d'histoire ;
 * 3. la VIVACITÉ — un message détruit depuis l'enfilage (jusqu'à 48 h) ne rend
 *    pas son texte. Le refus est délibéré : rien à relire, donc rien à annoncer.
 */
async function admitDrainedEntries(
  prisma: PrismaClient,
  reader: ReplayReader,
  drained: readonly QueuedMessagePayload[],
): Promise<AdmittedReplay | null> {
  const { userId, isAnonymous } = reader;
  const addressable = drained.filter((entry) => isAddressableConversationId(entry.conversationId));
  const unaddressable = drained.filter((entry) => !isAddressableConversationId(entry.conversationId));
  unaddressable.forEach((entry) => logLoss(reader, entry, 'conversation-id-not-addressable'));
  if (addressable.length === 0) return null;

  const authorization = await authorizeDrainedEntries({
    prisma,
    reader: { key: userId, isAnonymous },
    entries: addressable,
    onParticipationReadFailure: (error) =>
      logger.warn('Membership re-read failed on drain — replaying the backlog unfiltered', { userId, error }),
  });
  const lost = [...unaddressable, ...lostToAuthorization(reader, authorization)];
  if (authorization.kept.length === 0 && lost.length === 0) return null;

  const { kept: pending, refused } = dropQueuedEntriesWhoseMessageDied({
    entries: authorization.kept,
    facts: authorization.facts,
    onReadFailure: (error) =>
      logger.warn('Message liveness re-read failed on drain — replaying the backlog unfiltered', { userId, error }),
  });
  refused.forEach(({ entry, cause }) =>
    logger.info('Dropped a queued entry whose message no longer exists', { userId, cause, ...entryIdentity(entry) }));
  return pending.length === 0 && lost.length === 0 ? null : { pending, lost };
}

/**
 * Un refus PROUVÉ (conversation quittée, message sous le plancher) ne nomme
 * rien : aucune porte REST ne sert ce message à ce lecteur. Une IGNORANCE
 * (plancher ou date illisibles, #18615) est une perte : sa conversation est
 * nommée, et la relecture du client repasse par le même plancher.
 */
function lostToAuthorization(reader: ReplayReader, authorization: DrainAuthorization): QueuedMessagePayload[] {
  const { userId } = reader;
  if (authorization.endedConversationIds.length > 0) {
    logger.info('Dropped queued events for conversations the reader has left', {
      userId, dropped: authorization.endedEntryCount, conversationIds: authorization.endedConversationIds,
    });
  }
  return authorization.flooredRefusals.flatMap(({ entry, reason }) => {
    const context = { userId, reason, ...entryIdentity(entry) };
    if (floorRefusalIsProven(reason)) {
      logger.info('Dropped a queued entry the reader may no longer read', context);
      return [];
    }
    logger.warn('Queued entry dropped without delivery — the reader floor could not be resolved', context);
    return [entry];
  });
}

/**
 * Émet vers la room du COMPTE — tous ses appareils connectés — et rend ce qui
 * est réellement parti. Chaque entrée est isolée : une seule émission qui lève
 * n'emporte ni les suivantes, ni l'annonce de fin, ni les accusés.
 */
function emitReplay(
  io: ServerEmitIO,
  reader: ReplayReader,
  { pending, lost }: AdmittedReplay,
): { readonly delivered: QueuedMessagePayload[]; readonly conversationIds: string[] } {
  logger.info(`Delivering ${pending.length} queued messages to ${reader.userId}`);
  const room = io.to(ROOMS.user(reader.userId));
  const failures = new Map<QueuedMessagePayload, { readonly reason: string; readonly error?: unknown }>();
  for (const entry of pending) {
    const emissions = isDeliverableQueuedPayload(entry.payload) ? emissionsOf(entry) : null;
    if (!emissions?.length) {
      failures.set(entry, { reason: undeliverableReason(entry, emissions) });
      continue;
    }
    try {
      emissions.forEach((emission) => emitServerEvent(room, emission));
    } catch (error) {
      failures.set(entry, { reason: 'emit-failed', error });
    }
  }
  failures.forEach(({ reason, error }, entry) => logLoss(reader, entry, reason, error));

  const delivered = pending.filter((entry) => !failures.has(entry));
  const touched = [...delivered, ...lost, ...failures.keys()].map((entry) => entry.conversationId);
  const conversationIds = [...new Set(touched.filter(isAddressableConversationId))];
  announceReplayEnd(room, reader, { count: delivered.length, conversationIds });
  return { delivered, conversationIds };
}

function undeliverableReason(entry: QueuedMessagePayload, emissions: readonly SocketEmission[] | null): string {
  if (emissions === null) return 'payload-not-an-object';
  return entry.eventType === 'link-message' ? 'link-envelope-without-message' : 'unresolvable-event-type';
}

/**
 * Ce qu'une entrée met sur le fil : un événement, sauf `link-message` qui doit
 * les DEUX que la diffusion directe doit (`linkMessageEmissions`). La charge
 * sort de Redis en JSON : la forme s'affirme ici, à la frontière. Une liste vide
 * dit « je ne sais pas diffuser ceci » — `emit(undefined, …)` ne lève pas, il
 * diffuserait un événement anonyme que personne n'écoute.
 */
function emissionsOf(entry: QueuedMessagePayload): SocketEmission[] {
  if (entry.eventType === 'link-message') return linkMessageEmissions(entry.payload);
  const event = drainedEventName(entry.eventType);
  if (event === undefined) return [];
  return [{ event, payload: entry.payload } as SocketEmission];
}

/**
 * `count` ne compte que ce qui est parti ; `conversationIds` nomme aussi les
 * conversations des entrées perdues, que le client relira : leurs messages sont
 * toujours en base. Isolée, pour ne pas emporter les accusés qui suivent.
 */
function announceReplayEnd(
  room: ServerEmitTarget,
  reader: ReplayReader,
  end: { readonly count: number; readonly conversationIds: string[] },
): void {
  try {
    room.emit(SERVER_EVENTS.PENDING_MESSAGES_DELIVERED, end);
  } catch (error) {
    logger.error('Failed to announce the end of the offline replay', { userId: reader.userId, error });
  }
}
