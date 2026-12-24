import { transformTranslationsToArray } from '../../../utils/translation-transformer';
import { resolveAnonymousSenderIdentity } from '@meeshy/shared/utils/participant-helpers';
import { mapMessageProtectionFields } from '../../conversations/messages-list-query';
import { quotesCaptureNotice, servedQuotedMessage } from '../../../services/messaging/servedQuotedMessage';
import { servedSideContent } from '../../../services/attachments/mediaSideContent';
import { servedLinkMetadata } from '../../../services/messaging/linkTrackingAuthor';
import { attachmentReplyToFromMetadata } from '../../../services/messaging/attachmentReplySnapshot';
import type { EphemeralReaderResolution } from '../../conversations/ephemeralReaderDeadlines';

/**
 * Extracts sender info from unified Participant model
 */
function extractSenderInfo(sender: any) {
  if (!sender) return { id: 'unknown', username: 'unknown', isMeeshyer: false };

  if (sender.type === 'user' && sender.user) {
    return {
      id: sender.user.id,
      username: sender.user.username,
      firstName: sender.user.firstName,
      lastName: sender.user.lastName,
      displayName: sender.user.displayName,
      avatar: sender.user.avatar,
      isMeeshyer: true
    };
  }

  // Auteur SANS COMPTE : le nom DONNÉ au formulaire d'entrée prime en
  // displayName, le pseudo `ano_…` descend en username (handle) — chacun à sa
  // place, comme pour un inscrit. Le profil de session (email/birthday) ne
  // sort jamais : seule l'identité résolue est recopiée.
  const identity = resolveAnonymousSenderIdentity(sender);
  return {
    id: sender.id,
    username: identity.username,
    firstName: sender.anonymousSession?.profile?.firstName?.trim() || identity.displayName,
    lastName: sender.anonymousSession?.profile?.lastName?.trim() || '',
    displayName: identity.displayName,
    avatar: sender.avatar,
    isMeeshyer: false
  };
}

/**
 * Formate un message avec sender unifié pour l'affichage
 *
 * Ne recopie PAS `status` — dernier reste du défaut que ce cycle a fermé sur le
 * formateur jumeau. Son unique appelant (`retrieval.ts`) le nourrit de
 * `getConversationMessages`, dont l'`include` ne charge que `sender` : le champ
 * valait TOUJOURS `[]`, et `messageSchema` ne le déclarant pas,
 * `fast-json-stringify` le retirait juste après. Construit, jamais rempli,
 * jamais servi.
 *
 * Le retirer ferme aussi le piège, exactement comme pour `statusEntries` :
 * `status` est une forme d'ACCUSÉ NOMINATIF, et qui le déclarerait au schéma
 * pour « réparer » son absence le publierait sans le gate `showReadReceipts`
 * qu'appliquent les cinq lecteurs de `MessageReadStatusService`.
 */
export function formatMessageWithUnifiedSender(message: any) {
  const senderInfo = extractSenderInfo(message.sender);

  return {
    id: message.id,
    content: message.content,
    originalLanguage: message.originalLanguage || 'fr',
    createdAt: message.createdAt,
    sender: senderInfo,
    translations: transformTranslationsToArray(
      message.id,
      message.translations as Record<string, any>
    )
  };
}

/**
 * Formate un message d'un lien de partage avec ses relations (pièces jointes,
 * réactions, message cité).
 *
 * `sender` porte l'identité de l'auteur QUEL QUE SOIT son type — inscrit comme
 * anonyme. C'est le seul champ qu'un client lit (`message.sender?.username`
 * dans `MessageNameDate` / `MessageHeader`), et c'est déjà la forme que sert
 * `GET /links/:identifier` sur le MÊME lien via `formatMessageWithUnifiedSender`.
 * `isMeeshyer` distingue les deux cas.
 *
 * Ce formateur a longtemps mis `sender: null` pour un auteur anonyme et rangé
 * son nom dans un `anonymousSender` que `messageSchema` ne déclarait pas : le
 * champ était retiré à la sérialisation, et les messages des invités — la
 * population majoritaire d'un lien partagé — arrivaient SANS AUCUNE identité.
 * `anonymousSender` n'est pas rétabli : il n'a aucun lecteur (ni web, ni iOS) et
 * ouvrirait une seconde voie nominative vers une donnée que `sender` sert déjà.
 *
 * `deletedAt` n'est pas recopié : `getConversationMessagesWithDetails` filtre
 * `deletedAt: null`, la valeur est donc constante par construction.
 *
 * #4885 — `getConversationMessagesWithDetails` charge la ligne `Message`
 * ENTIÈRE (`include` sans `select` racine), donc `isViewOnce`/`isBlurred`/
 * `effectFlags`/`expiresAt` sont déjà dans `message` : ce formateur ne les
 * recopiait pas, et `messageSchema` (`routes/links/types.ts`) ne les
 * déclarait pas. Un message à vue unique / flouté / éphémère lu via un lien
 * de partage arrivait donc SANS AUCUN de ses drapeaux — la population la
 * plus exposée (visiteurs sans compte) était aussi la seule à n'avoir aucun
 * moyen de savoir qu'un message est protégé.
 */
/**
 * Les pièces d'un message de lien, passées par la loi UNIQUE du contenu latéral
 * (#20017).
 *
 * Trois choses sortent sous protection — la transcription ORIGINALE, la
 * description et ses traductions — et deux restent, chacune pour sa raison :
 *
 * - **l'ADRESSE du fichier** (`fileUrl`, `thumbnailUrl`) a sa propre loi, plus
 *   forte : la route qui la sert re-juge le droit du lecteur à chaque appel.
 *   C'est l'arbitrage écrit de #19978, et il vaut ici mot pour mot.
 * - **les MOTS des pistes traduites**, et c'est une dette, pas un choix :
 *   `messageAttachmentSchema.translations.additionalProperties.required` vaut
 *   `['type', 'transcription', 'createdAt']`, et `fast-json-stringify` LÈVE sur
 *   une requise absente — la page ENTIÈRE en 500, pas la pièce. Mesuré sur ce
 *   chemin, pas hérité : le chemin de la CITATION a pu les retirer (#20018)
 *   parce que SON schéma ne les déclare pas. Suivi : #20015.
 */
function servedLinkAttachments(attachments: unknown): unknown[] {
  if (!Array.isArray(attachments)) return [];
  return attachments.map((att) => {
    // #21818 — le porteur et le chiffrement de la pièce sont lus pour la loi, pas servis.
    const { message: _carrier, isEncrypted: _isEncrypted, encryptionMode: _encryptionMode, ...row } = (att ?? {}) as Record<string, unknown>;
    return { ...row, ...servedSideContent(att as Parameters<typeof servedSideContent>[0]) };
  });
}

export type LinkQuotedReaders = {
  readonly deadlines: ReadonlyMap<string, EphemeralReaderResolution>;
  readonly now: Date;
};

export function formatLinkMessageWithDetails(message: any, readers?: LinkQuotedReaders) {
  // #10286 — la carte de liens suivis d'un invité anonyme n'en sort pas.
  const servedMetadata = servedLinkMetadata(message.metadata, message.sender);
  return {
    id: message.id,
    content: message.content,
    originalLanguage: message.originalLanguage || 'fr',
    messageType: message.messageType,
    isEdited: message.isEdited,
    editedAt: message.editedAt,
    replyToId: message.replyToId,
    createdAt: message.createdAt,
    updatedAt: message.updatedAt,
    ...mapMessageProtectionFields(message),
    // Messages système : leur sens vit dans `metadata` (rendu localisé côté
    // client), jamais dans le texte. Clés ABSENTES sur un message ordinaire.
    ...(message.messageSource ? { messageSource: message.messageSource } : {}),
    ...(message.senderId ? { senderId: message.senderId } : {}),
    ...(servedMetadata ? { metadata: servedMetadata } : {}),
    sender: extractSenderInfo(message.sender),
    // #20017 — la loi du CONTENU LATÉRAL, sur la porte la plus exposée du
    // dépôt : un visiteur de lien n'a pas de compte. La ligne brute partait
    // telle quelle, et le schéma ne la retient pas — `messageAttachmentSchema`
    // DÉCLARE `transcription` et `translations`, sa description dit même
    // « with their Prisme transcription/translations ».
    //
    // `message` est le PORTEUR, chargé sous chaque pièce pour cette seule loi
    // (`MESSAGE_SIDE_PROTECTION_SELECT`) : il est retiré de ce qui est servi,
    // même geste que `cleanAttachmentsForApi`.
    attachments: servedLinkAttachments(message.attachments),
    replyTo: message.replyTo ? formatReplyToMessage(message.replyTo, message.metadata, readers) : null,
    reactions: message.reactions || [],
    translations: transformTranslationsToArray(
      message.id,
      message.translations as Record<string, any>
    )
  };
}

/**
 * Formate le message répondu (replyTo)
 *
 * Même règle d'identité que le message racine : `sender` porte l'auteur cité,
 * anonyme comme inscrit. Une citation dont l'auteur est un invité s'affichait
 * autrement sans nom.
 *
 * Ne recopie ni les pièces jointes ni les réactions du message cité — une
 * citation ne rend que son texte et son auteur.
 *
 * #4952 — `getConversationMessagesWithDetails` charge la ligne CITÉE en
 * entier (`include`, pas `select`) : `replyTo.content` d'un message à vue
 * unique / flouté / chiffré partait donc EN CLAIR vers la population la plus
 * exposée d'un lien de partage — les visiteurs sans compte. `servedQuotedMessage`
 * (site UNIQUE partagé avec la liste REST et `message:new` socket, cf.
 * `services/messaging/servedQuotedMessage.ts`) remplace le texte par le
 * placeholder et sert les quatre drapeaux dont la protection se DÉCLARE — les
 * autres routes du dépôt les affichent déjà pour le message RACINE
 * (`mapMessageProtectionFields`, `#4885`), la citation n'a aucune raison d'en
 * savoir moins.
 *
 * #6164 — `citingMetadata` est le `metadata` du message QUI CITE, jamais celui
 * du message cité : l'instantané de la PIÈCE NOMMÉE y est gravé, et c'est le
 * seul fait de la citation que ce formateur peut servir sans recopier les
 * pièces jointes. La NATURE figée suffit à dire « une photo » ; l'ancre suffit
 * à sauter. Clé ABSENTE quand la réponse vise le message entier — c'est le cas
 * de toutes les citations d'avant ce lot, et rien n'y change.
 */
function formatReplyToMessage(replyTo: any, citingMetadata?: unknown, readers?: LinkQuotedReaders) {
  const guarded = servedQuotedMessage(replyTo, {
    includeTranslations: false,
    attachmentReplyTo: attachmentReplyToFromMetadata(citingMetadata),
    // #8562 — l'échéance de CE lecteur ; sans elle, l'heure brute ne sort pas.
    ephemeralReader: readers ? { resolution: readers.deadlines.get(replyTo.id), now: readers.now } : undefined,
  });
  return {
    id: replyTo.id,
    content: guarded['content'] !== undefined ? guarded['content'] : replyTo.content,
    originalLanguage: replyTo.originalLanguage || 'fr',
    messageType: replyTo.messageType,
    createdAt: quotesCaptureNotice(replyTo) ? undefined : replyTo.createdAt,
    sender: quotesCaptureNotice(replyTo) ? null : extractSenderInfo(replyTo.sender),
    isViewOnce: Boolean(replyTo.isViewOnce),
    isBlurred: Boolean(replyTo.isBlurred),
    isEncrypted: Boolean(replyTo.isEncrypted),
    effectFlags: replyTo.effectFlags ?? 0,
    ...(guarded['deletedAt'] ? { deletedAt: guarded['deletedAt'] } : {}),
    ...(guarded['attachmentReplyTo'] ? { attachmentReplyTo: guarded['attachmentReplyTo'] } : {})
  };
}
