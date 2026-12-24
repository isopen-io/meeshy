import { servedMessageLifetimeFor } from '@meeshy/shared/utils/message-lifetime';
import type { Message } from '@meeshy/shared/types/index';
import { e2eeUpgradeRequired } from '../services/e2ee/e2ee-upgrade-required';
import { hasPerReaderEphemeralDeadline } from '@meeshy/shared/utils/ephemeral-countdown';
import { servedMessageSender } from '@meeshy/shared/utils/participant-helpers';
import { resolveWireSenderId } from './messageEditedPayload';
import { stickerFromMetadata } from '../services/stickers/messageSticker';
import { servedQuotedMessage } from '../services/messaging/servedQuotedMessage';
import { attachmentReplyToFromMetadata } from '../services/messaging/attachmentReplySnapshot';
import { accountIdentityVersion, authorProfileDecor, type AuthorAccount } from '../services/appearance/authorProfileDecor';

/**
 * Source UNIQUE de la charge utile `message:new`.
 *
 * L'événement a DEUX émetteurs — `MessageHandler.broadcastNewMessage` (transport
 * socket `message:send`) et `MeeshySocketIOManager._broadcastNewMessage`
 * (transport REST/ZMQ : `POST /conversations/:id/messages`, retour du
 * traducteur, messages d'agent, routes de lien) — et un seul décodeur par
 * client. Chacun construisait sa charge utile À LA MAIN, dans son fichier, et
 * les deux commentaires jumeaux qui s'en avertissaient (« tout champ ajouté ici
 * doit être répliqué à la main… et inversement — c'est la 3e fois que cette
 * duplication cause un bug de parité ») n'ont gardé, chacun, que l'exemplaire
 * qui les portait.
 *
 * Ce qu'ils avaient fini par ne plus dire du même message :
 *
 * | famille | socket | REST/ZMQ |
 * |---|---|---|
 * | enveloppe E2EE (`isEncrypted`, `encryptionMode`, `encryptedContent`, `encryptionMetadata`, `encryptedPayload`) | servie | **absente** |
 * | plafond de vue-unique (`maxViewOnceCount`) | servi | **absent** |
 * | provenance de transfert (`forwardedFromId`, `forwardedFromConversationId`) | servie | **absente** |
 * | réponse à un post (`storyReplyToId`) | servie | **absente** |
 * | `messageSource`, `updatedAt` | **absents** | servis |
 * | pseudo d'un expéditeur SANS COMPTE | **absent** | servi |
 *
 * La colonne perdante n'est pas la moins fréquentée : le chemin REST est celui
 * de TOUT envoi non éligible au socket-first côté iOS — pièce jointe, **DM
 * chiffré**, **vue-unique**, éphémère, message à effets. Autrement dit, les
 * familles de champs que ce producteur-là omettait sont exactement celles des
 * messages qu'il est seul à porter. Et comme `MessageProcessor` écrit
 * `content: ''` pour un message chiffré (le texte vit dans `encryptedContent`),
 * un destinataire recevait en temps réel une bulle **vide**, sans même le
 * drapeau qui lui aurait dit qu'elle était chiffrée.
 *
 * Les champs GARDÉS hors de cette unité sont ceux dont la forme diffère
 * délibérément d'un transport à l'autre — ils restent des paramètres, avec leur
 * raison écrite au site d'appel :
 *
 * - `replyTo` : passthrough BRUT côté socket, sender RECONSTRUIT et APLATI côté
 *   REST. Les fusionner changerait la forme consommée par un client sans
 *   certitude sur lequel des deux en dépend.
 * - `translations` : chaque chemin les obtient par sa propre voie (relecture
 *   Mongo côté socket, transformation directe côté REST).
 *
 * `attachments` a QUITTÉ cette liste (#7070) : les deux appelants le
 * construisent désormais par la MÊME fonction (`serializeMessageAttachmentsForSocket`,
 * `serializeAttachmentForSocket.ts`), sur le MÊME argument (`message.attachments`)
 * — le chemin socket tenait jusque-là une boucle privée jumelle, supprimée par
 * ce lot. Il reste un PARAMÈTRE plutôt qu'un champ de cette unité, et c'est
 * une dette assumée : l'absorber ici retirerait à `MessageHandler.handleMessageEdit`
 * la seule voie qui lui conserve le type Prisma exact de son `select` (#7028).
 *
 * Toute famille de champs DÉRIVÉE DE LA LIGNE MESSAGE appartient à cette unité,
 * jamais au site d'appel : c'est la seule disposition où « ajouter un champ »
 * ne peut plus vouloir dire « l'ajouter à un seul des deux transports ».
 * `message-new-producer-parity.test.ts` confronte les deux productions réelles
 * et tombe si un producteur regagne un champ que l'autre n'a pas.
 */
export type MessageNewPayloadInputs = {
  /** ObjectId normalisé — les deux chemins le résolvent avant d'appeler. */
  readonly conversationId: string;
  /** Tableau au format API (`MessageTranslation[]`), jamais la carte Mongo. */
  readonly translations: unknown;
  /** Forme propre au transport (cf. en-tête). */
  readonly attachments: unknown;
  /** Forme propre au transport (cf. en-tête). */
  readonly replyTo: unknown;
  /**
   * #26334 — les destinataires de CETTE charge lisent-ils l'échéance ? Vrai pour
   * celle des autres membres ; l'auteur lit la sienne par `withAuthorLifetime`.
   * Tu, elle vaut `null` : « on attend ».
   */
  readonly readsDeadline?: boolean;
};

/**
 * Expéditeur aplati pour le fil.
 *
 * `username` replie sur le `displayName` d'un participant ANONYME : un invité de
 * lien partagé n'a aucune ligne `User`, et son pseudo est la seule chose qui
 * puisse tenir lieu de handle — sans ce repli, la bulle temps réel affiche un
 * « @ » vide.
 *
 * Type de retour INFÉRÉ pour la même raison que celui de `buildMessageNewPayload` :
 * annoter `type: string` élargirait l'union `'user' | 'anonymous' | 'bot'` du
 * contrat `SocketIOMessage`, et l'émission REST cesserait d'être vérifiée.
 */
function buildSenderPayload(message: Message) {
  if (!message.sender) return undefined;
  // #10120 — un invité y porte le nom DONNÉ, son pseudo `ano_…` en handle :
  // la forme de la liste des messages, et rien du profil de session.
  const participant = servedMessageSender(message.sender);
  const user = participant.user;
  return {
    id: participant.id,
    displayName: participant.nickname || participant.displayName,
    avatar: participant.avatar || user?.avatar,
    type: participant.type,
    userId: participant.userId,
    username: user?.username
      ?? (participant.type === 'anonymous' ? participant.username ?? participant.displayName : undefined),
    firstName: user?.firstName || '',
    lastName: user?.lastName || '',
    // #10713 — le contour équipé de l'auteur, résolu au registre ; clé absente sans lui.
    ...authorProfileDecor(user as AuthorAccount),
    // #23242 — la version de l'identité du compte, quand la jointure la porte entière.
    ...accountIdentityVersion(user),
  };
}

/**
 * Enveloppe E2EE prête à déchiffrer.
 *
 * Le FAIT du chiffrement, c'est la présence du chiffré — le drapeau seul ne
 * suffit pas, et le chiffré sans le MODE ne dit pas sous quel régime déchiffrer.
 * Les trois voyagent donc ensemble ou pas du tout.
 */
function buildEncryptedPayload(message: Message): Record<string, unknown> | undefined {
  if (!message.isEncrypted || message.encryptionMode !== 'e2ee' || !message.encryptedContent) {
    return undefined;
  }
  const metadata = typeof message.encryptionMetadata === 'object' && message.encryptionMetadata
    ? message.encryptionMetadata as Record<string, unknown>
    : {};
  return { ciphertext: message.encryptedContent, ...metadata };
}

/**
 * Le type de retour est INFÉRÉ, pas annoté en `Record<string, unknown>` : le
 * chemin REST étale ce résultat dans son littéral puis l'émet sur un `emit`
 * typé `message:new`. Une annotation large ferait perdre au littéral son type
 * exact et l'émission cesserait d'être vérifiée — la garde que
 * `stripClientMessageId`, générique et préservant, avait été écrit pour ne pas
 * casser.
 */
export function buildMessageNewPayload(
  message: Message,
  inputs: MessageNewPayloadInputs
) {
  // `Message` ne déclare ni `clientMessageId` ni `effectFlags` ; ils sont lus à
  // travers ce sac de clés. La lecture est GARDÉE plutôt que crue : sans garde,
  // les deux champs partaient sur le fil en `unknown`, c'est-à-dire qu'aucun
  // producteur ne promettait le type que les décodeurs clients attendent — ce
  // que le contrat honnête de `SocketIOMessage` (cycle 101) fait constater au
  // compilateur.
  const raw = message as unknown as Record<string, unknown>;

  return {
    id: message.id,
    conversationId: inputs.conversationId,
    // Résolution PARTAGÉE avec `message:edited` — la même bulle doit être
    // « la mienne » quel que soit l'événement qui l'a touchée en dernier. La
    // règle (et le repli sur le `Participant.id` d'un expéditeur anonyme) est
    // écrite une seule fois, sur `resolveWireSenderId`.
    senderId: resolveWireSenderId(message),
    content: message.content,
    originalLanguage: message.originalLanguage || 'fr',
    messageType: message.messageType || 'text',
    messageSource: message.messageSource || undefined,
    // #21177 — l'origine du texte ; absente quand inconnue (aucun marqueur).
    ...(message.origin ? { origin: message.origin } : {}),
    // Phase 4 §6.2 — voyage jusqu'aux appareils de l'EXPÉDITEUR, et à eux
    // seuls : `stripClientMessageId` le retire du payload des pairs juste avant
    // l'émission. Sans lui, une ligne optimiste ne peut être promue que par la
    // réponse HTTP, et reste bloquée en « envoi » quand celle-ci se perd.
    clientMessageId: typeof raw['clientMessageId'] === 'string' ? raw['clientMessageId'] : undefined,
    isBlurred: Boolean(message.isBlurred),
    isViewOnce: Boolean(message.isViewOnce),
    maxViewOnceCount: message.maxViewOnceCount ?? undefined,
    effectFlags: typeof raw['effectFlags'] === 'number' ? raw['effectFlags'] : 0,
    // #7451 — la DURÉE voyage, l'ÉCHÉANCE non.
    //
    // `message:new` est une diffusion de ROOM : une seule charge utile pour
    // tous les lecteurs. Or l'échéance d'un éphémère est PAR DESTINATAIRE
    // (`D(u) = sa première réception + la durée`), et `Message.expiresAt` porte
    // désormais l'heure INTERNE de destruction — le plafond de rétention tant
    // que personne n'a reçu. La servir ici afficherait « ce message disparaît
    // dans 7 jours » sous un éphémère de trente secondes, sur TOUS les écrans.
    //
    // Le client décompte donc depuis SA réception locale, et `message:countdown-started`
    // lui porte l'échéance serveur dès qu'elle existe — vers sa room PERSONNELLE,
    // la seule adresse où une valeur par lecteur a un sens.
    //
    // Un message NON éphémère garde sa colonne : c'est la grâce de vue unique.
    ephemeralDuration: message.ephemeralDuration ?? undefined,
    // Flamme-œil (#8302) : pas de durée, mais la colonne est le plafond de
    // rétention — même règle, rien ne part.
    expiresAt: hasPerReaderEphemeralDeadline({
      ephemeralDuration: message.ephemeralDuration,
      effectFlags: typeof raw['effectFlags'] === 'number' ? raw['effectFlags'] : 0,
    })
      ? undefined
      : message.expiresAt || undefined,
    ...servedMessageLifetimeFor(raw as Parameters<typeof servedMessageLifetimeFor<Date>>[0], { readsDeadline: inputs.readsDeadline ?? false }),
    isEdited: Boolean(message.isEdited),
    deletedAt: message.deletedAt || undefined,
    createdAt: message.createdAt || new Date(),
    updatedAt: message.updatedAt || new Date(),
    validatedMentions: message.validatedMentions ?? [],
    translations: inputs.translations,
    sender: buildSenderPayload(message),
    attachments: inputs.attachments,
    replyToId: message.replyToId || undefined,
    // La PROTECTION et les TRADUCTIONS du message cité sont DÉRIVÉES DE LA
    // LIGNE (cf. en-tête), donc elles appartiennent à cette unité : la forme du
    // `replyTo` reste propre au transport, ce qu'il a le DROIT de transporter
    // ne l'est pas. Le producteur REST/ZMQ reconstruisait sa citation champ par
    // champ sans un seul champ de protection : répondre à un message à vue
    // unique republiait son texte EN CLAIR dans la bulle temps réel, alors que
    // le même fil rechargé par REST affichait « 👁️ 💬 ».
    // #6164 — la PIÈCE NOMMÉE voyage avec la citation, et elle est DÉRIVÉE DE
    // LA LIGNE (`metadata` du message QUI CITE, jamais du message cité), donc
    // elle appartient à cette unité comme `sticker` dix lignes plus bas. Sans
    // elle, la bulle temps réel désigne le média représentatif et le même fil
    // rechargé par REST en désigne un autre : la citation SAUTE de la vignette
    // 3 à la vignette 1 au premier rafraîchissement.
    replyTo: message.replyTo
      ? {
          ...(inputs.replyTo as Record<string, unknown>),
          ...servedQuotedMessage({ ...message.replyTo, lifetimeEndsAt: (message.replyTo as { lifetimeEndsAt?: Date | null }).lifetimeEndsAt ?? null }, {
            attachmentReplyTo: attachmentReplyToFromMetadata(message.metadata),
          }),
        }
      : inputs.replyTo,
    storyReplyToId: message.storyReplyToId || undefined,
    forwardedFromId: message.forwardedFromId || undefined,
    forwardedFromConversationId: message.forwardedFromConversationId || undefined,
    // Sticker (#4823) — hissé depuis `metadata.sticker` ICI, et chez aucun des
    // deux producteurs : c'est une famille DÉRIVÉE DE LA LIGNE MESSAGE (cf.
    // en-tête), et `location` a montré ce que coûte un hoist recopié par
    // transport. iOS rend la décoration animée depuis ce champ ; sans lui le
    // destinataire ne voit que le PNG de repli jusqu'au rechargement REST.
    sticker: stickerFromMetadata(message.metadata) ?? undefined,
    isEncrypted: message.isEncrypted,
    encryptionMode: message.encryptionMode,
    encryptedContent: message.encryptedContent,
    encryptionMetadata: message.encryptionMetadata,
    encryptedPayload: buildEncryptedPayload(message),
    e2eeUpgradeRequired: e2eeUpgradeRequired(message),
  };
}
