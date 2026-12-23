import { ROOMS } from '@meeshy/shared/types/socketio-events';
import { linkMessageEmissions } from './linkMessageEmissions';
import { emitServerEvent, type ServerEmitIO } from './serverEmit';
import type { QueuedPayloadFor } from './queuedEventContract';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { conversationAudienceRooms, loadLiveAudience } from './conversationAudienceRooms';
import type { LiveAudienceAddress } from './offlineParticipantQueue';

/**
 * The `MeeshySocketIOManager` surface this helper needs, kept structural so it
 * accepts both the production manager and a test double, and so the link route
 * file never has to import the manager class.
 */
/**
 * Ce que l'enfilage d'un message de lien reçoit — **un type NOMMÉ, parce qu'il
 * était recopié à deux endroits** : ici et dans la signature de
 * `MeeshySocketIOManager.enqueueOfflineLinkMessage`. Même raison que
 * `MessageMutationQueueParams` (#16964) : un relais qui recopie champ par champ
 * est un inventaire à tenir à jour, et il retient en silence chaque champ ajouté
 * en amont (leçon 279). C'est #23892, en ajoutant `liveAudience`, qui a fait
 * payer la recopie une troisième fois.
 */
export type LinkMessageQueueParams = {
  conversationId: string;
  actorParticipantId: string | null | undefined;
  messageId: string;
  payload: QueuedPayloadFor<'link-message'>;
  /** #12822 — la conversation est chiffrée au repos : l'entrée part scellée. */
  atRest: boolean;
  /**
   * #23892 — l'adresse de l'émission vivante du même message. Le relais ne la
   * DÉCIDE pas : seul `broadcastLinkMessage`, qui compose l'adresse, sait si la
   * lecture d'audience était disponible.
   */
  liveAudience?: LiveAudienceAddress;
};

export interface LinkMessageManager {
  getIO(): ServerEmitIO | null | undefined;
  enqueueOfflineLinkMessage(params: LinkMessageQueueParams): Promise<void>;
  emitUnreadCountsToRecipients(params: {
    conversationId: string;
    senderId: string | null | undefined;
  }): Promise<void>;
  autoDeliverToOnlineRecipients(
    message: { id: string; senderId: string | null },
    conversationId: string
  ): Promise<void>;
}

/**
 * The single broadcaster for a message sent through a share link.
 *
 * A new message has to reach THREE audiences here, plus the one signal it owes
 * back to its own author:
 *
 *  1. participants connected right now → the `conversation:<id>` room emit,
 *     under BOTH `link:message:new` (the envelope the web listens to) and the
 *     canonical `message:new` (the only creation event iOS and Android listen
 *     to) — see `linkMessageEmissions` for why one event was never enough;
 *  2. participants who are OFFLINE right now → the delivery queue, replayed
 *     under those same two events by `_drainPendingMessages` on their next
 *     connection;
 *  3. every recipient's unread badge → `conversation:unread-updated`;
 *  4. the SENDER's own delivery checkmark → `read-status:updated`, emitted after
 *     the online recipients have been marked `received`.
 *
 * (4) is the only obligation here whose beneficiary is the author rather than a
 * recipient, and it is the one both send routes had no way of reaching: the
 * implementation is a method of `MessageHandler` (it needs `io`,
 * `connectedUsers`, the read-status and privacy services), which a route cannot
 * see. Both nominal transports call it — the WS path through
 * `broadcastNewMessage`, the REST/ZMQ path through
 * `MeeshySocketIOManager._broadcastNewMessage` — so a link message was the one
 * kind whose author watched a single checkmark that could never advance, no
 * matter how many recipients were sitting in the conversation.
 *
 * Both share-link send routes open-coded (1) alone, so a message sent through a
 * link — the only send transport an anonymous participant has — simply never
 * arrived for anyone offline at that instant. Nothing replays it on reconnect
 * and the web client does not refetch (`staleTime: Infinity`), so it surfaced
 * only at the next unrelated full refetch of the conversation.
 *
 * (3) is the same failure one level down: the web `link:message:new` handler
 * bumps the conversation's preview and ordering from this event, but it does
 * NOT touch the counter, and nothing else will. The pill therefore kept showing
 * its previous value while the conversation visibly jumped to the top of the
 * list with a new preview — the badge did not go stale, it lied.
 *
 * THREE audiences, not the four `broadcastMessageMutation` fans out to: the
 * conversation-list preview needs no separate channel on this path, because the
 * web `link:message:new` handler bumps the conversation's preview and ordering
 * from this very event. Emitting `conversation:updated` too would cost a DB read
 * per link message for an update the clients already applied. Stated here so a
 * reader does not mistake the absence for the omission it looks like — and note
 * that this argument is exactly what does NOT hold for the badge, which that
 * handler never applies.
 *
 * ## #23834 — l'émission vive adresse l'audience VIVANTE, pas la seule room
 *
 * Ce paragraphe portait, jusqu'à #23834, la phrase « `AuthHandler` joins every
 * conversation room at connection time, so a participant sitting on the list is
 * still IN the room ». **C'est la prémisse que #20989 a mesurée FAUSSE**, et sa
 * réfutation vit dans `reactionAudience.ts` : un client **quitte délibérément**
 * cette room en fermant le fil (`ConversationHandler.handleConversationLeave`,
 * que le SDK iOS émet à la fermeture), et un départ délibéré ne pose **aucun**
 * marqueur d'injoignabilité — les seuls écrivains de `unreachableConversations`
 * sont des ÉCHECS de jonction.
 *
 * Les DEUX canaux manquaient donc le même pair, et il n'y en a pas de
 * troisième : hors de la room pour l'émission vive, `reachableHere` vrai dans
 * `offlineParticipantQueue` donc `continue` pour la file. Ce qui se perdait
 * n'était pas un compteur — c'était **le message**, et seule la réouverture du
 * fil le ramenait, par relecture REST.
 *
 * L'émission passe donc par la loi que cinq jumeaux de cette famille appliquent
 * déjà (`loadLiveAudience` + `conversationAudienceRooms`) : la room du fil PLUS
 * les rooms personnelles des participants vivants, en **une seule** émission
 * par événement, Socket.IO ne dédoublonnant par socket que par émission. Une
 * lecture qui tombe rend la room du fil SEULE — le comportement d'avant ce lot,
 * jamais « personne ».
 *
 * `payload` is the peer-facing body — the cid-stripped `{ message }` envelope.
 * Both payload-bearing audiences MUST receive the same object: a queued replay
 * carrying the author's `clientMessageId` would hand a third party the author's
 * local optimistic id.
 *
 * Best-effort side channel — never throws. The message is already committed by
 * the time this runs; a broadcast failure must not turn a successful send into
 * a 500. `onError` lets callers log against the originating request.
 */
export async function broadcastLinkMessage(params: {
  manager: LinkMessageManager | null | undefined;
  /**
   * #23834 — la lecture qui nomme l'audience VIVANTE. Un `participant.findMany`
   * borné sur `conversationId`, projeté à deux colonnes, qui ne lève pas :
   * absente ou tombée, l'émission replie sur la room du fil seule.
   */
  prisma?: Pick<PrismaClient, 'participant' | 'message' | 'userMessageDeletion'> | null;
  conversationId: string;
  senderParticipantId: string | null | undefined;
  messageId: string;
  /**
   * L'ENVELOPPE `{ message }`, pas le message nu — c'est elle que la room
   * reçoit sous `link:message:new`, elle que la file stocke, et elle que
   * `linkMessageEmissions` déplie en DEUX événements au rejeu (cycle 106).
   */
  payload: QueuedPayloadFor<'link-message'>;
  /**
   * #12822 — la conversation est chiffrée au repos (`server`/`hybrid`) : la
   * file hors ligne scelle l'enveloppe avant Redis. L'enveloppe d'un lien ne
   * porte pas `encryptionMode` ; seul l'appelant, qui a lu le régime, le sait.
   */
  atRest: boolean;
  onError?: (error: unknown) => void;
}): Promise<void> {
  const { manager, prisma, conversationId, senderParticipantId, messageId, payload, atRest, onError } = params;
  if (!manager) return;

  try {
    const audience = prisma
      ? conversationAudienceRooms(
          conversationId,
          await loadLiveAudience(prisma, conversationId, { about: null, onError, scanLabel: 'link-message-broadcast' }),
        )
      : ROOMS.conversation(conversationId);
    const room = manager.getIO()?.to(audience);
    // DEUX events, pas un — cf. `linkMessageEmissions` : `link:message:new`
    // n'est écouté que par le web, et l'envoi par lien est le seul transport
    // d'un participant anonyme.
    if (room) {
      for (const emission of linkMessageEmissions(payload)) {
        emitServerEvent(room, emission);
      }
    }
  } catch (error) {
    onError?.(error);
  }

  // Fire-and-forget: `enqueueOfflineLinkMessage` swallows its own failures, so
  // awaiting it would only add the participant lookup's latency to the 201 for
  // no observable benefit. The try/catch guards the CALL itself (a manager
  // double without the method), not the returned promise; the `.catch` guards
  // the promise, because a rejection with no handler terminates the process
  // under Node 22's default `--unhandled-rejections=throw`.
  try {
    void manager.enqueueOfflineLinkMessage({
      conversationId,
      actorParticipantId: senderParticipantId,
      messageId,
      payload,
      atRest,
      // #23892 — l'adresse se DÉRIVE de la même condition que l'émission
      // ci-dessus. Avec `prisma`, l'audience vivante porte les rooms
      // personnelles et un pair connecté hors salon est servi en direct ; sans
      // lui (aucun appelant de production ne l'omet), l'émission replie sur la
      // room du fil seule et c'est la file qui doit le servir. Recopier
      // `'participant-rooms'` en dur ferait mentir la déclaration sur le repli
      // exact que #23834 a pris soin de garder.
      liveAudience: prisma ? 'participant-rooms' : 'conversation-room',
    })?.catch((error: unknown) => onError?.(error));
  } catch (error) {
    onError?.(error);
  }

  // Same fire-and-forget contract, same two guards, same reason: the badge is a
  // side channel that must never lengthen the 201 nor turn a delivered message
  // into a 500 — and an unhandled rejection would terminate the process under
  // Node 22's default `--unhandled-rejections=throw`.
  try {
    void manager.emitUnreadCountsToRecipients({
      conversationId,
      senderId: senderParticipantId,
    })?.catch((error: unknown) => onError?.(error));
  } catch (error) {
    onError?.(error);
  }

  // Same fire-and-forget contract and the same two guards, for the same two
  // reasons. The receipt reads participants, privacy preferences and the
  // conversation summary before it emits — by far the heaviest of the four, and
  // the least entitled to sit in front of the author's 201.
  //
  // `senderParticipantId` is passed through as the message's `senderId` rather
  // than a `User.id`: `MessageHandler._isSender` matches EITHER representation,
  // and the participant id is the only identity an anonymous author has.
  try {
    void manager.autoDeliverToOnlineRecipients(
      { id: messageId, senderId: senderParticipantId ?? null },
      conversationId
    )?.catch((error: unknown) => onError?.(error));
  } catch (error) {
    onError?.(error);
  }
}
