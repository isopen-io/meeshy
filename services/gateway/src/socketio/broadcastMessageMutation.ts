import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type {
  MessageDeletedEventData,
  MessageExpiredEventData,
  MessagePinnedEventData,
  MessageUnpinnedEventData,
} from '@meeshy/shared/types/socketio-events';
import type { buildMessageEditedCore } from './messageEditedPayload';
import {
  emitConversationPreviewUpdate,
  type PreviewEmitIO,
  type PreviewPrisma,
} from './emitConversationPreviewUpdate';
import type { Anonymized, ServerEmitTarget } from './serverEmit';
import type { QueuedVariantFor } from './queuedEventContract';
import {
  messageReadership,
  blockedReaderKeys,
  emitEditedToReaders,
  type MessageReadership,
} from './editedAudience';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { commonQuoteVariant, NO_SEALED_QUOTE, sealedForEveryone, sealedQuoteReaders, sealedQuoteVariant, UNRESOLVED_QUOTE, type SealedQuoteAudience } from './quotedEphemeralAudience';
import { planEditedDelivery, withEditedQuote, type EditedQuote } from './editedQuote';
import { offlineSignedPayload } from './offlineSignedPayload';
import type { LiveAudienceAddress } from './offlineParticipantQueue';
import { queueSigningFields } from './editedOfflineSigning';
import { stripClientMessageId } from './utils/message-ack-shaping';
import { conversationAudienceRooms, loadLiveAudience } from './conversationAudienceRooms';
import { readershipAudienceRooms } from './readershipAudienceRooms';

// Ce relais ne lit rien lui-même : il transmet le prisma de l'aperçu tel quel.
// Le dériver plutôt que le redéclarer est ce qui empêche les deux listes de
// modèles de diverger.
/**
 * #9646 — l'édition d'un message protégé relit sa protection et ses
 * destinataires admis (`readerSignedPlanForMessageId`).
 */
type MutationPrisma = PreviewPrisma & Pick<PrismaClient, 'participant' | 'conversationShareLink' | 'message' | 'userMessageDeletion'>;

/**
 * Ce qu'il faut pour NOMMER l'audience d'une mutation — rien de plus.
 *
 * `MutationPrisma` est le client des familles qui déplacent l'APERÇU : il porte
 * la relecture de la conversation et de son dernier message. Une épingle n'en a
 * pas besoin, et la lui exiger aurait donné la passe d'aperçu pour obligatoire
 * au prochain transport qui recopierait la forme (le doc-comment de
 * {@link MessageMutationParams} dit pourquoi). Elle a besoin, elle, de la SEULE
 * lecture qui nomme les rooms personnelles de ses lecteurs — `participant`.
 *
 * Deux types, donc deux phrases : « cette mutation bouge la ligne de liste » et
 * « cette mutation doit atteindre qui est SUR la liste » sont deux questions, et
 * elles ne reçoivent pas la même réponse.
 */
type AudiencePrisma = Pick<PrismaClient, 'participant' | 'message' | 'userMessageDeletion'>;

/**
 * The `MeeshySocketIOManager` surface this helper needs, kept structural so it
 * accepts both the production manager and a test double, and so the REST route
 * files never have to import the manager class.
 */
/**
 * Ce que l'enfilage hors ligne d'une mutation reçoit — **un type NOMMÉ, parce
 * qu'il était recopié à deux endroits** : ici et dans la signature de
 * `MeeshySocketIOManager.enqueueOfflineMessageMutation`. Un relais qui recopie
 * champ par champ est un inventaire à tenir à jour, et il retient en silence
 * chaque champ ajouté en amont (cycle 126).
 */
export type MessageMutationQueueParams = {
  conversationId: string;
  actorUserId: string | null | undefined;
  /**
   * #20019 — l'acteur par sa ligne `Participant`, pour les transports qu'un
   * INVITÉ peut emprunter.
   *
   * `authContext.userId` n'est pas toujours un `User.id` : pour un invité de
   * lien partagé il porte un `Participant.id` (CLAUDE.md, § Authentication).
   * Les deux rôles se DÉRIVENT séparément — l'exclusion par `actorUserId`
   * compare `p.userId`, celle-ci compare `p.id` — et recopier l'un dans
   * l'autre ne sur-exclut personne : les deux espaces d'id ne se croisent pas,
   * donc une ligne qui ment sur l'identité ne retire rien, elle n'exclut
   * simplement PLUS l'acteur. La file le supporte depuis toujours
   * (`offlineParticipantQueue.ts:106`) ; ce type ne le déclarait pas, et un
   * champ qu'un relais ne déclare pas est un champ que le relais RETIENT en
   * silence (leçon 279).
   */
  actorParticipantId?: string | null;
  messageId: string;
  /**
   * #8562 — la variante d'un lecteur que la charge commune ne peut pas servir.
   *
   * #19939 — DEUX paramètres, comme la file les remet
   * (`offlineParticipantQueue.ts:171`). Il n'en déclarait qu'UN, si bien que ce
   * transport ne POUVAIT pas signer une pièce qui se lit par lecteur : signer
   * exige la ligne `Participant`, que la clé de file ne porte pas (elle vaut
   * `userId ?? id`, donc jamais l'id de participant d'un inscrit).
   *
   * Inoffensif au moment du lot — les trois routes REST d'édition ne chargent
   * pas `attachments`, donc le plan y sort `null` — et c'est précisément ce qui
   * en faisait un piège : le quatrième transport qui chargerait des pièces
   * aurait rouvert la fuite sans qu'aucun type ne le dise.
   */
  resolvePayloadForReader?: (queueKey: string, participantId: string) => Record<string, unknown>;
  /**
   * Les clés de file qui ne doivent RIEN recevoir de cette mutation — les
   * lecteurs dont le plancher d'historique place ce message hors de leur
   * portée. Sans elles, la file PERSISTAIT 48 h, sous la clé d'un invité entré
   * par un lien sans historique, le texte d'un message qu'aucune route ne lui
   * sert.
   */
  excludedQueueKeys?: ReadonlySet<string>;
  /** Identité de déduplication de la file, quand plusieurs occurrences d'un même `eventType` comptent. */
  dedupKey?: string;
  /**
   * #23892 — l'adresse que l'émission vivante de cette mutation a employée.
   *
   * Déclarée par le site qui COMPOSE l'adresse, jamais par le relais : le relais
   * ne sait pas si la lecture d'audience a abouti. Absente, elle vaut
   * `conversation-room` — la valeur qui ARME la file pour un pair connecté mais
   * sorti du salon du fil.
   */
  liveAudience?: LiveAudienceAddress;
} & QueuedVariantFor<
  | 'edited'
  | 'deleted'
  | 'expired'
  | 'pinned'
  | 'unpinned'
  | 'consumed'
  | 'view-once-purged'
  // #20019 — le retrait d'UNE pièce jointe, enfilé par `broadcastAttachmentDeleted`.
  | 'attachment-deleted'
>;

export interface MessageMutationManager {
  getIO(): PreviewEmitIO | null | undefined;
  enqueueOfflineMessageMutation(params: MessageMutationQueueParams): Promise<void>;
  emitUnreadCountsToRecipients?(params: {
    conversationId: string;
    senderId: string | null | undefined;
    about?: string;
  }): Promise<void>;
}

/**
 * Ce que ce transport a le droit de mettre sur le fil, par événement.
 *
 * `broadcastMessageMutation` prenait `payload: Record<string, unknown>` : un
 * sac de clés ne satisfait AUCUN champ du contrat, donc le cliquet de
 * `messageEditedPayload.ts` — qui dérive de `SocketIOMessage` la liste des
 * champs REQUIS et refuse de compiler si le noyau en perd un — n'avait aucune
 * prise sur les TROIS entrées REST. Elles servaient le contrat par ACCIDENT,
 * en étalant la ligne Prisma brute qu'un `include` large rendait assez
 * fournie : les sept clés y étaient, avec la mauvaise VALEUR dans `senderId`
 * (le `Participant.id` de la colonne, là où les clients attendent un
 * `User.id`).
 *
 * Exiger le NOYAU plutôt que le contrat entier est délibéré : les extras que
 * chaque transport sert en propre (`sender`, `translations`,
 * `validatedMentions`, `meta`) restent libres — TypeScript n'applique pas le
 * contrôle des propriétés excédentaires aux clés apportées par étalement — et
 * le lot reste ADDITIF. Ce qui cesse d'être libre, c'est de composer soi-même
 * les champs que le contrat exige.
 */
export type MessageEditedMutationPayload = ReturnType<typeof buildMessageEditedCore>;
export type MessageDeletedMutationPayload = Anonymized<MessageDeletedEventData>;
export type MessageExpiredMutationPayload = Anonymized<MessageExpiredEventData>;
export type MessagePinnedMutationPayload = Anonymized<MessagePinnedEventData>;
export type MessageUnpinnedMutationPayload = Anonymized<MessageUnpinnedEventData>;

type MessageMutationBase<TPayload> = {
  manager: MessageMutationManager | null | undefined;
  conversationId: string;
  actorUserId: string;
  messageId: string;
  payload: TPayload;
  onError?: (error: unknown) => void;
};

/**
 * `authorId` n'existe QUE sur la suppression et sur l'expiration, et la CLÉ y
 * est requise.
 *
 * La clé, pas la VALEUR : le type est `string | null | undefined`, donc il
 * oblige le transport à se prononcer et ne garantit pas qu'il nomme quelqu'un.
 * La distinction a pris du poids avec #16691 — un `authorId` nul ne faisait
 * avant AUCUNE pastille (le gate `!senderId` sortait tôt) ; il en pousse
 * désormais une à TOUS les participants, auteur compris, puisque sans auteur
 * il n'y a personne à exclure. Inoffensif aujourd'hui, les quatre appelants
 * passant une colonne non nulle (`message.senderId`, requise au schéma), et le
 * compte servi restant juste (`computeUnreadCounts` soustrait les messages
 * propres depuis la BASE). Resserrer la valeur en `string` est un lot à part :
 * il faut d'abord prouver les quatre appelants au type.
 *
 * Requis, parce que les deux doivent repousser la pastille de non-lus et que
 * l'exclusion porte sur l'AUTEUR du message.
 * `'expired'` est le transport SERVEUR de la même famille — un message
 * autodestructible échu et brûlé par `ExpiredMessagesCleanupService` plutôt
 * qu'une suppression demandée — et il ne compte pas plus dans le badge qu'une
 * suppression : le message ne compte plus, quelle que soit la main qui l'a
 * retiré.
 *
 * Absent de l'édition, parce qu'éditer ne change aucun compte : redemander le
 * badge y coûterait deux requêtes par frappe validée, pour zéro delta.
 *
 * **Le TYPE du client Prisma dit ce que la mutation doit faire**, plutôt que
 * de laisser un drapeau le décider au corps de la fonction — et il y a DEUX
 * questions, pas une :
 *
 *  - *« cette mutation déplace-t-elle la ligne de LISTE ? »* ⇒ `MutationPrisma`,
 *    qui porte la relecture d'aperçu. Éditer change le texte du dernier
 *    message, supprimer ou expirer change quel message est le dernier.
 *    Épingler n'y change RIEN : ni l'aperçu, ni son ordre, ni son compteur, et
 *    exiger la passe d'aperçu pour l'épingle aurait fait payer à chaque
 *    épinglage une relecture pour zéro delta observable — pire, elle aurait
 *    donné la passe pour obligatoire au prochain transport qui recopierait la
 *    forme ;
 *  - *« cette mutation doit-elle atteindre qui est SUR la liste ? »* ⇒
 *    `AudiencePrisma`, la seule lecture qui nomme les rooms personnelles. La
 *    réponse est OUI pour les cinq familles (#19943), et c'est ce qui donne un
 *    `prisma` à l'épingle sans lui donner la passe d'aperçu.
 */
export type MessageMutationParams =
  | (MessageMutationBase<MessageEditedMutationPayload> & {
      eventType: 'edited';
      prisma: MutationPrisma;
      /**
       * #8562 — les lecteurs pour qui le message CITÉ par ce message est un
       * éphémère déjà échu, avec leur échéance (`loadSealedQuoteAudience`).
       * Ils reçoivent la citation SCELLÉE, et la room ne la leur sert pas.
       * Absente, la charge part sans citation, `replyToId` compris (#26082).
       */
      sealedQuoteAudience?: SealedQuoteAudience;
      /** #26098 — la citation que la charge porte. Posée ICI, d'un bloc avec la ligne d'après laquelle ses pièces se signent. */
      editedQuote?: EditedQuote | null;
      /** #12822 — le message est chiffré au repos : sa nouvelle version part scellée dans la file hors ligne. */
      atRest: boolean;
    })
  | (MessageMutationBase<MessageDeletedMutationPayload> & {
      eventType: 'deleted';
      prisma: MutationPrisma;
      authorId: string | null | undefined;
    })
  | (MessageMutationBase<MessageExpiredMutationPayload> & {
      // Server-initiated twin of 'deleted' (a TTL burn, not a user request) —
      // same audiences, for the same reason: the destroyed message may have
      // been the conversation's last, and its author's unread badge must stop
      // counting it.
      //
      // « Same audiences » a été FAUX d'un cycle à l'autre : #18556 a élargi
      // l'audience de la seule expiration, et son jumeau est resté sur la room
      // de conversation seule pendant que cette phrase promettait l'inverse.
      // #19943 les a réunies. Un commentaire qui énonce une symétrie est une
      // AFFIRMATION : il se mesure contre le code des DEUX moitiés.
      eventType: 'expired';
      prisma: MutationPrisma;
      authorId: string | null | undefined;
    })
  | (MessageMutationBase<MessagePinnedMutationPayload> & { eventType: 'pinned'; prisma: AudiencePrisma })
  | (MessageMutationBase<MessageUnpinnedMutationPayload> & { eventType: 'unpinned'; prisma: AudiencePrisma });

/**
 * L'émission de la room, discriminée sur `eventType`.
 *
 * Elle ne l'était pas : une table `EVENT_NAME[eventType]` d'un côté et
 * `payload` de l'autre sont DEUX unions indépendantes, et rien ne disait qu'on
 * prend le même membre dans les deux. Le cycle 103 a gouverné la CHARGE
 * (`payload` discriminé par `eventType`) et laissé cette moitié-là ouverte,
 * derrière un `emit(event: string, payload: unknown)` qui acceptait n'importe
 * quel couple : un `SocketIOMessage` servi sous `message:deleted` compilait.
 *
 * Le `switch` n'est pas une préférence de style, c'est le seul moyen de
 * CORRÉLER les deux unions — la porte typée refuse de compiler sans lui.
 */
function emitToConversationRoom(
  target: ServerEmitTarget | undefined,
  params: MessageMutationParams,
): void {
  if (!target) return;
  switch (params.eventType) {
    case 'edited':
      target.emit(SERVER_EVENTS.MESSAGE_EDITED, params.payload);
      return;
    case 'deleted':
      target.emit(SERVER_EVENTS.MESSAGE_DELETED, params.payload);
      return;
    case 'expired':
      target.emit(SERVER_EVENTS.MESSAGE_EXPIRED, params.payload);
      return;
    case 'pinned':
      target.emit(SERVER_EVENTS.MESSAGE_PINNED, params.payload);
      return;
    case 'unpinned':
      target.emit(SERVER_EVENTS.MESSAGE_UNPINNED, params.payload);
      return;
  }
}

/**
 * The single REST-side broadcaster for a message edit, delete, pin or unpin.
 *
 * A message mutation has to reach THREE audiences, and every one of them is a
 * separate channel:
 *
 *  1. participants sitting in the conversation → the room emit;
 *  2. participants sitting on the conversation LIST (joined `user:<id>`, no
 *     longer in `conversation:<id>`) → `emitConversationPreviewUpdate`;
 *  3. participants who are OFFLINE right now → the delivery queue, replayed by
 *     `_drainPendingMessages` on their next connection.
 *
 * The WebSocket transport (`MessageHandler.handleMessageEdit` /
 * `handleMessageDelete`) covers all three. The five REST mutation routes each
 * open-coded (1) and (2) and none of them did (3), so an edit or delete made
 * over REST was lost FOREVER for anyone offline at that instant — the exact
 * failure `MessageHandler._enqueueOfflineEventForParticipants` exists to
 * prevent. That gap was invisible precisely because the five sites duplicated
 * the same two-channel block without referencing each other; collapsing them
 * here means a sixth transport cannot silently reopen it.
 *
 * REST is not a secondary path: the iOS SDK edits via `PUT /messages/:messageId`
 * (`routes/messages.ts` — NOT the conversation-scoped sibling) and
 * deletes via `DELETE /conversations/:id/messages/:id` (`MessageService.swift`),
 * so this is the primary mutation transport for the mobile client.
 *
 * Best-effort side channel — never throws. The mutation has already been
 * committed by the time this runs; a broadcast failure must not turn a
 * successful edit into a 500. `onError` lets callers log against the
 * originating request.
 *
 * ── L'ÉPINGLE, sixième transport, arrivée au cycle 130 bis ──────────────────────
 *
 * « Collapsing them here means a sixth transport cannot silently reopen it »,
 * dit le paragraphe ci-dessus. Le sixième transport est arrivé — les deux
 * entrées d'épingle REST — et il a re-codé (1) et (3) à la main plutôt que
 * d'appeler. La phrase disait vrai de ce qu'elle GARDAIT et faux de ce qu'elle
 * PRÉDISAIT : rien n'oblige un nouvel écrivain à passer par ici, et le seul
 * effet d'un helper à peu d'appelants est de documenter que quelques sites
 * appliquent la règle.
 *
 * Ce que la copie manuscrite avait perdu, mesuré :
 *
 *  - **l'émission de room n'était pas gardée.** `io.to(room).emit(...)` LÈVE
 *    quand l'adaptateur ou l'encodeur est en défaut, et l'épingle était déjà
 *    COMMISE en base : la levée remontait au `catch` de la route, qui rendait
 *    500 pour une écriture réussie — puis, la levée ayant sauté la suite,
 *    l'entrée de file hors ligne n'était jamais posée. Un incident cosmétique
 *    emportait la seule garantie DURABLE du chemin (règle du cycle 116) ;
 *  - **la mise en file était détachée sans `.catch`** — la forme que la leçon
 *    230 interdit, et que ce fichier commente à deux endroits.
 */
/**
 * Le couple `(eventType, payload)` de la FILE, narrowé une fois.
 *
 * `broadcastMessageMutation` reçoit une union discriminée et la destructurait :
 * `eventType` et `payload` redevenaient alors deux unions indépendantes, et
 * l'appel à la file ne pouvait plus être vérifié — le même défaut que le
 * cycle 104 a corrigé sur l'ÉMISSION, une couche plus bas et pour la même
 * raison.
 */
function queuedVariant(
  params: MessageMutationParams,
): QueuedVariantFor<'edited' | 'deleted' | 'expired' | 'pinned' | 'unpinned'> {
  switch (params.eventType) {
    case 'edited':
      return { eventType: 'edited', payload: params.payload, atRest: params.atRest };
    case 'deleted':
      return { eventType: 'deleted', payload: params.payload };
    case 'expired':
      return { eventType: 'expired', payload: params.payload };
    case 'pinned':
      return { eventType: 'pinned', payload: params.payload };
    case 'unpinned':
      return { eventType: 'unpinned', payload: params.payload };
  }
}

/**
 * #16689 — `clientMessageId` ne franchit pas ce transport, sur AUCUNE de ses
 * sorties.
 *
 * C'est l'id OPTIMISTE de l'auteur. Les quatre chemins d'ENVOI le retirent déjà
 * de la charge des pairs par ce MÊME helper ; les trois transports REST
 * d'édition l'y laissaient entrer en étalant la ligne Prisma brute, et le type
 * ne pouvait pas le dire — le contrôle des propriétés excédentaires est
 * invisible à travers un spread (§ CLAUDE.md, cycle 106), et c'est par un
 * spread que ces charges se composent.
 *
 * Le retrait se fait ICI, à l'ENTRÉE, et non aux trois sites d'appel : ce
 * transport a SIX sorties pour une même charge — la room, la variante scellée,
 * le plan signé par lecteur, la room personnelle, l'entrée de file et la
 * variante de file par lecteur. Garder le champ à l'entrée les couvre toutes
 * par construction, là où un retrait par appelant est l'« inventaire à tenir à
 * jour » que la leçon 279 décrit : le septième chemin ne l'aurait pas.
 *
 * Le `switch` n'est pas un ornement : destructurer l'union rendrait `eventType`
 * et `payload` à deux unions INDÉPENDANTES, et le couple cesserait d'être
 * corrélé à l'étage même où il vient de l'être (cycle 106). `Omit` est ici une
 * identité de type — aucun payload du contrat ne DÉCLARE ce champ — donc rien
 * ne se rétrécit en aval.
 *
 * L'AUTEUR, lui, garde son id : il le reçoit par la réponse REST, qui compose
 * sa propre charge et ne passe pas par ce transport.
 */
function withSanitizedPayload(params: MessageMutationParams): MessageMutationParams {
  switch (params.eventType) {
    case 'edited':
      return { ...params, payload: stripClientMessageId(params.payload) };
    case 'deleted':
      return { ...params, payload: stripClientMessageId(params.payload) };
    case 'expired':
      return { ...params, payload: stripClientMessageId(params.payload) };
    case 'pinned':
      return { ...params, payload: stripClientMessageId(params.payload) };
    case 'unpinned':
      return { ...params, payload: stripClientMessageId(params.payload) };
  }
}

const withQuotePosed = (params: MessageMutationParams, quote: EditedQuote | null): MessageMutationParams =>
  params.eventType === 'edited'
    ? { ...params, payload: withEditedQuote(params.payload, quote), atRest: quote?.atRest === true || params.atRest }
    : params;

export async function broadcastMessageMutation(rawParams: MessageMutationParams): Promise<void> {
  const bareParams = withSanitizedPayload(rawParams);
  const { manager, conversationId, actorUserId, eventType, messageId, onError } = bareParams;
  if (!manager) return;

  const quote = bareParams.eventType === 'edited' ? bareParams.sealedQuoteAudience ?? UNRESOLVED_QUOTE : NO_SEALED_QUOTE;
  const sealed = sealedQuoteReaders(quote);
  // Le texte d'une édition ne part qu'à ceux qui ont le droit de LIRE le
  // message — voir `readableByBestEffort`. Résolu AVANT le `try` d'émission, et
  // partagé par les DEUX canaux : le direct et la file. Les autres familles de
  // cette fonction (`deleted`, `expired`, `pinned`, `unpinned`) ne portent que
  // des ids, pas de contenu : leur audience ne change pas ici, et c'est une
  // décision — révéler l'EXISTENCE d'un message est une question distincte,
  // suivie par **#17029** (la décision produit : une suppression, une expiration
  // ou une épingle révèlent-elles l'existence d'un message hors du plancher
  // d'historique ?) et par **#18681** (le REJEU de ces familles sans texte,
  // borné par rien). Les NOMMER est le correctif de #20007 : « suivie par sa
  // propre issue » a coûté à l'audit de #19954 une recherche qu'un numéro
  // rendait inutile — un renvoi sans adresse n'est pas un renvoi.
  const readership: MessageReadership =
    bareParams.eventType === 'edited'
      ? await messageReadership(bareParams.prisma, conversationId, messageId, onError)
      : { kind: 'room' };
  const readerBlocked = blockedReaderKeys(readership);
  // #9646 — un message protégé qui porte des pièces : par destinataire, chacun
  // sa variante (scellée ou non) et ses adresses signées.
  //
  // #20305 — le plan vit HORS du `try` d'émission, et en BEST-EFFORT, parce que
  // l'enfilage qui suit en dépend : la file est la TROISIÈME sortie de la même
  // charge, et c'est la plus exposée des trois (son entrée vit 48 h, donc elle
  // SURVIT à la fenêtre pendant laquelle la protection d'une pièce peut
  // changer). Laissé dans le `try`, le plan n'était visible que de l'émission
  // directe : l'enfilage passait la charge GÉNÉRIQUE, donc le `fileUrl` NU
  // d'une pièce liée au lecteur. Et une lecture TOMBÉE y remontait en
  // exception, dont le `catch` ne faisait qu'`onError` — l'enfilage, dans le
  // `try` SUIVANT, écrivait quand même ce qu'on venait de déclarer non
  // adressable.
  const { plan, quote: servedQuote } = bareParams.eventType === 'edited'
    ? await planEditedDelivery(
        bareParams.prisma,
        {
          conversationId,
          messageId,
          attachments: (bareParams.payload as { readonly attachments?: unknown }).attachments,
          quote: bareParams.editedQuote,
        },
        (error) => onError?.(error),
      )
    : { plan: null, quote: null };
  const params = withQuotePosed(bareParams, servedQuote);
  // L'audience ADMISE de l'édition, lue ICI et non au site d'émission : son
  // COMPLÉMENT alimente `blockedKeys`, que la file hors ligne lit aussi (audit
  // adversarial de #20855). Rétrécir la seule liste de rooms laissait l'invité
  // au lien échu recevoir le texte par la room de conversation — toujours
  // amorcée, et jointe sans regarder les liens — et l'attendre 48 h en file.
  //
  // Sa paresse est intacte : `readershipAudienceRooms` ne lit RIEN quand un plan
  // par lecteur gouverne, et rien non plus quand l'événement n'est pas une
  // édition.
  const editedAudience = params.eventType === 'edited' && readership.kind !== 'unknown'
    ? await readershipAudienceRooms({
        prisma: params.prisma,
        conversationId,
        roomBranchServes: plan === null,
        readerBlocked,
        onError,
      })
    : null;
  const blockedKeys = editedAudience?.blocked ?? readerBlocked;
  try {
    const io = manager.getIO();
    if (readership.kind === 'unknown') {
      // Ni qui est bloqué, ni qui est autorisé : rien ne part en direct, et
      // rien n'entre en file (voir l'enfilage plus bas). La relecture de la
      // page sert le texte édité, sous le plancher appliqué côté serveur.
    } else if (params.eventType === 'edited') {
      // Les TROIS sorties de l'édition sont gardées par le MÊME site que le
      // transport socket (`editedAudience.ts`) : une règle retapée à chaque
      // site est une règle qu'un site finira par ne pas avoir.
      //
      // #20824 — la branche de ROOM adresse l'audience VIVANTE, pas la seule
      // room de conversation. Le raisonnement qui tenait l'édition dehors
      // (« ces charges ne portent que des ids, ce qui distingue l'édition,
      // gardée par `readership` ») répondait à une question de SÉCURITÉ et
      // jamais à celle de la COMPLÉTUDE : la portée étroite perdait le lecteur
      // AUTORISÉ revenu sur sa liste, que la file hors ligne ne rattrape pas
      // (elle saute les comptes connectés). Élargir ne fuit pas — `readership`
      // exclut par NOM DE ROOM, donc la room personnelle d'un lecteur bloqué
      // ou sous plancher sort de la même diffusion. La règle, sa raison et sa
      // paresse vivent dans `readershipAudienceRooms`, partagé par les QUATRE, et
      // son COMPLÉMENT est déjà dans `blockedKeys` (#20855).
      emitEditedToReaders({
        io,
        conversationId,
        audienceRooms: editedAudience?.rooms ?? ROOMS.conversation(conversationId),
        payload: commonQuoteVariant(quote, params.payload),
        plan,
        sealed,
        blocked: blockedKeys,
        sealedVariant: (_common, key) => sealedQuoteVariant(quote, key, params.payload),
        sealedForAll: () => sealedForEveryone(quote, params.payload),
        onError,
      });
    } else {
      // #19943 — les QUATRE familles d'ids (`deleted`, `expired`, `pinned`,
      // `unpinned`) partagent une audience, parce qu'elles partagent le
      // problème que #18556 a mesuré sur la seule expiration : `message:new`
      // part en régime PAR LECTEUR dès que le message porte une pièce protégée
      // (`messageNewEmission.emitPerReader`), donc vers des rooms PERSONNELLES
      // que leur titulaire garde en quittant le fil pour la liste. Une mutation
      // adressée à `conversation:<id>` seule ne les atteint pas, et la file
      // hors ligne ne les rattrape pas — elle saute les comptes CONNECTÉS.
      //
      // Élargir n'ouvre aucune surface de confidentialité : ces charges ne
      // portent que des ids, jamais de contenu (c'est ce qui rend l'arbitrage
      // simple, et ce qui le distingue de l'édition, gardée par `readership`).
      //
      // #20007 — le plafond de lecture TRONQUE en le journalisant, il ne JETTE
      // plus : une audience de plus de 2 000 participants ne retombait sur la
      // room de conversation seule, où un lecteur resté sur la LISTE ne reçoit
      // rien. UNE émission, parce que Socket.IO ne dédoublonne que par
      // émission : `to()` prend le tableau entier. Une lecture qui lève rend
      // `targets: []`, et `conversationAudienceRooms` la room de conversation
      // SEULE — le comportement d'avant #18556, jamais rien.
      const audience = await loadLiveAudience(params.prisma, conversationId, { about: messageId, onError });
      emitToConversationRoom(io?.to(conversationAudienceRooms(conversationId, audience)), params);
    }
  } catch (error) {
    onError?.(error);
  }

  // (2) La liste des conversations, sur les deux mutations qui la DÉPLACENT.
  // L'épingle n'en est pas une (cf. `MessageMutationParams`) : elle ne touche ni
  // l'aperçu, ni son ordre, ni son compteur, et le type est ce qui la dispense —
  // aucun drapeau à lire ici, aucun `prisma` à fournir là-bas.
  if (
    params.eventType === 'edited' ||
    params.eventType === 'deleted' ||
    params.eventType === 'expired'
  ) {
    await emitConversationPreviewUpdate(params.prisma, manager.getIO(), conversationId, actorUserId, onError, { about: messageId });
  }

  // (4) La pastille de non-lus, sur une SUPPRESSION ou une EXPIRATION : le
  // message ne compte plus, et sans cette poussée la liste web
  // (`staleTime: Infinity`) le compterait indéfiniment. Le décompte est déjà
  // juste — il ne manquait que de le redemander. Exclusion sur l'AUTEUR, jamais
  // sur l'acteur : un modérateur
  // qui supprime le message d'un autre est lui-même un destinataire à
  // rafraîchir. Cf. `README.md` § « La pastille de non-lus ».
  //
  // Fire-and-forget, comme dans `broadcastLinkMessage` et pour la même raison :
  // l'unité partagée s'annonce « never awaited on the ACK path », et elle coûte
  // jusqu'à deux requêtes. Les attendre les mettrait devant la réponse HTTP de
  // la suppression, pour un canal purement latéral. Le `.catch()` est
  // obligatoire — un rejet non traité termine le process sous le
  // `--unhandled-rejections=throw` par défaut de Node 22 — et le try/catch garde
  // l'APPEL lui-même (un double de manager sans la méthode).
  if (eventType === 'deleted' || eventType === 'expired') {
    try {
      void manager.emitUnreadCountsToRecipients?.({
        conversationId,
        senderId: bareParams.authorId,
        about: messageId,
      })?.catch((error: unknown) => onError?.(error));
    } catch (error) {
      onError?.(error);
    }
  }

  // Fire-and-forget: awaiting this would only add the participant lookup's
  // latency to the response for no observable benefit.
  //
  // DEUX gardes, parce qu'il y a deux façons d'échouer et qu'aucune ne couvre
  // l'autre : le try/catch garde l'APPEL (un double de manager sans la
  // méthode, un `throw` synchrone), le `.catch` garde la PROMESSE RENDUE. Sans
  // le second, une implémentation `async` qui rejette produit un rejet non
  // traité, et Node 22 termine le process sous son
  // `--unhandled-rejections=throw` par défaut — la gateway entière tombée pour
  // un canal dont tout le contrat est d'être best-effort.
  //
  // Ne PAS raisonner « l'implémentation actuelle avale ses erreurs » :
  // `MessageMutationManager` est une interface structurelle, la garantie
  // appartient donc à ce fichier, pas au collaborateur. Le jumeau
  // `broadcastReactionMutation` garde l'appel identique de cette manière.
  //
  // Cette ligne portait « c'était ici la dernière exception de la famille ».
  // C'était une AFFIRMATION, et le balayage du cycle 130 bis l'a mesurée fausse :
  // il en restait QUATORZE dans `services/gateway/src/`, dont deux à cinquante
  // lignes d'ici, sur les deux entrées d'épingle. Une famille se COMPTE, elle
  // ne se conclut pas depuis le site qu'on vient de corriger — c'est la règle
  // du cycle 93 (« un compte est une affirmation ») appliquée à un inventaire
  // de sites. Le cliquet qui la tient désormais :
  // `src/__tests__/detached-promise-catch-sweep.ts`.
  // #20305 — les QUATRE producteurs de `message:edited` signent leur charge
  // enfilée et se taisent sur `PLAN_UNAVAILABLE`. `offlineSignedPayload` compose
  // la base du lecteur PUIS la signature, dans cet ordre et une seule fois : la
  // base porte le scellement de citation, donc signer d'abord laisserait une
  // adresse valide pointant sur ce qu'on vient de retirer. Un SEUL crochet par
  // lecteur en sort — deux (l'un pour le masque, l'autre pour la signature)
  // s'excluraient au site d'appel, et le premier posé gagnerait.
  const signed =
    params.eventType === 'edited'
      ? offlineSignedPayload({
          plan,
          base: (queueKey) => sealedQuoteVariant(quote, queueKey, params.payload) as Record<string, unknown>,
          basePerReader: sealed.size > 0,
        })
      : null;
  try {
    if (readership.kind === 'unknown') return;
    if (signed?.kind === 'withhold') return;
    void Promise.resolve(
      manager.enqueueOfflineMessageMutation({
        conversationId,
        actorUserId: eventType === 'expired' ? null : actorUserId,
        messageId,
        // La file est la TROISIÈME sortie de la même charge, et elle PERSISTE
        // 48 h : sans cette exclusion, le texte d'un message hors du plancher
        // d'un invité l'attendait dans Redis sous sa clé.
        ...(blockedKeys.size > 0 ? { excludedQueueKeys: blockedKeys } : {}),
        // Le couple part CORRÉLÉ (cycle 106) : le destructurer le rendrait à
        // deux unions indépendantes, et la file cesserait d'être gardée à
        // l'étage même où elle vient de l'être.
        ...queuedVariant(params.eventType === 'edited' ? { ...params, payload: commonQuoteVariant(quote, params.payload) } : params),
        ...(signed === null
          ? {}
          : queueSigningFields(signed)),
        // #23892 — les deux branches d'émission de cette unité portent les rooms
        // personnelles : `readershipAudienceRooms` pour `edited`,
        // `conversationAudienceRooms(id, loadLiveAudience(...))` pour les quatre
        // familles d'ids. Le seul repli room-du-fil-seulement de l'édition
        // (`?? ROOMS.conversation(...)`) n'est atteignable que sur
        // `readership.kind === 'unknown'`, où cet enfilage retourne trois lignes
        // plus haut. Un pair connecté hors salon est donc servi en direct.
        liveAudience: 'participant-rooms',
      })
    ).catch((error: unknown) => onError?.(error));
  } catch (error) {
    onError?.(error);
  }
}
