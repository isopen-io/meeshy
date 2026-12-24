/**
 * Le prédicat PARTAGÉ « ce média a-t-il le droit de voyager ? », extrait pour
 * être réutilisé par TOUTE route d'administration qui liste des pièces
 * jointes brutes (#4333, prolongeant #4157 c.4).
 *
 * ## Ce qu'il ne réinvente pas
 *
 * Il COMPOSE `maskedAttachment` — dont le DOMICILE est
 * `@meeshy/shared/utils/attachment-protection` (#6189), ré-exporté par
 * `services/notifications/notification-preview.ts` (#7093, qui l'a sorti de
 * `NotificationService.ts` avec les autres lois pures d'aperçu) —
 * la MÊME garde que l'éventail de notifications applique déjà (cycle 125,
 * voir `services/gateway/CLAUDE.md` § « La jumelle d'une garde peut être un
 * MÉDIUM »). Une seconde écriture de « ce média est-il masqué ? » ne peut que
 * diverger : c'est exactement la classe de défaut que ce fichier ferme en
 * donnant à la question une réponse UNIQUE, IMPORTÉE d'un module à l'autre.
 *
 * ## Les DEUX niveaux qui déclarent la protection
 *
 * `isViewOnce` / `isBlurred` / `effectFlags` existent à la fois sur `Message`
 * et sur `MessageAttachment` — deux colonnes homonymes, INDÉPENDANTES. Un
 * message à vue unique peut porter une pièce jointe qui, elle, ne déclare
 * rien ; l'inverse est vrai pour un message ordinaire portant une pièce
 * jointe floutée seule. `mediaAttachmentIsProtected` lit les deux : la pièce
 * jointe ELLE-MÊME, et le MESSAGE qui la porte (plus `expiresAt`, `deletedAt`
 * et `lifetimeEndsAt`, qu'aucun `MessageAttachment` ne porte).
 *
 * ## Deux appelants, une seule forme
 *
 * - `routes/admin/users.ts` (`GET /admin/users/:userId/media`, #4157 c.4) :
 *   chaque ROW interrogée est une pièce jointe, avec le message NESTED sous
 *   `.message`.
 * - `routes/admin/content.ts` (`GET /admin/messages`, #4333 bonus) : chaque
 *   ROW interrogée est un MESSAGE, avec ses pièces jointes dans un tableau
 *   `.attachments` — le message ambiant sert alors de contexte à CHACUNE.
 *
 * Les deux formes s'appellent `mediaAttachmentIsProtected(attachment, message)` :
 * seul l'appelant décide qui est « l'attachment » et qui est « le message »
 * pour SA ligne.
 *
 * ## Le jumeau TEXTE (#4388)
 *
 * `messageContentIsProtected`, plus bas, répond à la MÊME question pour le
 * CONTENU d'un message plutôt que pour une pièce jointe — vue unique / flou /
 * effet masquant, expiration consommée, chiffrement. Il vivait jusqu'ici dans
 * `routes/admin/conversation-messages-sovereign.ts`, un fichier de ROUTE, alors
 * que `content.ts` l'importait déjà en second appelant (#4384) : un prédicat
 * partagé défini dans une route est le même défaut qu'un prédicat recopié, il
 * ne s'est simplement pas encore dupliqué. Il est déplacé ici, à côté de son
 * jumeau média, pour la même raison que celui-ci y vit déjà.
 */
import { isWithinMessageLifetime } from '@meeshy/shared/utils/message-lifetime';
import { maskedAttachment } from '../../services/notifications/notification-preview';

/**
 * Fragment de `select` Prisma pour les colonnes de protection PROPRES à
 * `MessageAttachment` — RÉ-EXPORTÉ depuis son domicile, jamais recopié (#7014).
 *
 * Il était DÉFINI ici, dans un module de ROUTE, ce qui le rendait inatteignable
 * au canal SOCKET : l'importer depuis `socketio/` aurait traîné le module de
 * notifications (que ce fichier importe pour `maskedAttachment` —
 * `notification-preview.ts` depuis #7093, `NotificationService.ts` avant lui)
 * dans la couche temps réel. Un prédicat partagé défini dans une route est le même
 * défaut qu'un prédicat recopié — c'est le raisonnement de #4388, appliqué
 * cette fois au `select` plutôt qu'au prédicat. Ses quatre appelants
 * d'administration continuent de l'importer d'ici ; l'OBJET, lui, est le même
 * que celui du socket, et un témoin garde cette identité
 * (`socketio/__tests__/serializeAttachmentForSocket.test.ts`).
 */
export { attachmentProtectionSelect } from '../../services/attachments/attachmentIncludes';

/**
 * Fragment de `select` Prisma pour les colonnes de protection du `Message`
 * qui porte une pièce jointe — les trois mêmes, plus `expiresAt` (éphémère),
 * `deletedAt` (message supprimé) et `lifetimeEndsAt` (durée de vie de la
 * conversation, #26334). À nicher sous `message: { select: ... } }`
 * quand la ligne interrogée EST une pièce jointe (`MessageAttachment`), ou à
 * fusionner directement dans le `select` de `Message` quand la ligne
 * interrogée EST le message.
 */
export const messageProtectionSelect = {
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  expiresAt: true,
  deletedAt: true,
  lifetimeEndsAt: true,
} as const;

/**
 * Fragment de `select` Prisma pour les six colonnes que `messageContentIsProtected`
 * (plus bas) exige de son appelant — les quatre partagées avec le contexte
 * média ci-dessus (`isViewOnce`, `isBlurred`, `effectFlags`, `expiresAt`) plus
 * les deux propres au TEXTE (`isEncrypted`, `encryptionMode`). PAS `deletedAt`
 * ni `lifetimeEndsAt` : ces colonnes ne gouvernent que le contexte MÉDIA ; un
 * message que plus personne ne reçoit relève de `reported-message-reading.ts`. #4388 — déplacé depuis `conversation-messages-sovereign.ts`, qui le
 * composait jusque-là en colonnes individuelles à l'intérieur de son propre
 * `select` littéral, sans nom réutilisable — c'est cette absence de nom qui
 * a laissé `content.ts` reconstruire la même liste à la main (#4384).
 */
export const messageContentProtectionSelect = {
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  expiresAt: true,
  isEncrypted: true,
  encryptionMode: true,
} as const;

export interface AttachmentProtectionFlags {
  readonly isViewOnce?: boolean | null;
  readonly isBlurred?: boolean | null;
  readonly effectFlags?: number | null;
}

export interface MessageProtectionContext extends AttachmentProtectionFlags {
  readonly expiresAt?: Date | string | null;
  readonly deletedAt?: Date | string | null;
  readonly lifetimeEndsAt?: Date | null;
}

/**
 * Le plancher structurel que `messageContentIsProtected` exige de son
 * appelant — les six colonnes que `messageContentProtectionSelect` charge.
 * Le reste de la ligne (Prisma-inféré depuis le `select` du site d'appel)
 * n'a pas besoin d'un type nommé : laisser l'inférence porter le contrat
 * évite un second endroit où la forme peut diverger de la requête qui la
 * produit. #4388 — déplacé depuis `conversation-messages-sovereign.ts`.
 */
export interface MessageProtectionFields {
  readonly isViewOnce: boolean;
  readonly isBlurred: boolean;
  readonly effectFlags: number;
  readonly expiresAt: Date | null;
  readonly isEncrypted: boolean;
  readonly encryptionMode: string | null;
}

/**
 * Plus personne ne reçoit le message qui porte ce média : il a été retiré, ou sa
 * durée de vie est passée. Le NOM du fichier part alors avec ses adresses — c'est
 * un texte de l'auteur, et le message qui le montrait n'est plus servi (#26334).
 */
export const mediaMessageIsGone = (message: MessageProtectionContext | null | undefined, now: Date = new Date()): boolean =>
  message != null && (Boolean(message.deletedAt) || !isWithinMessageLifetime(message, now));

/**
 * `true` si le CONTENU de cette pièce jointe ne doit pas voyager : la ligne
 * reste LISTABLE (id, taille, date, nom) — un administrateur doit pouvoir
 * constater qu'un média existe — mais `fileUrl` / `thumbnailUrl` doivent
 * tomber à `null` chez l'appelant, qui porte seul cette décision de forme.
 */
export function mediaAttachmentIsProtected(
  attachment: AttachmentProtectionFlags,
  message?: MessageProtectionContext | null
): boolean {
  if (message) {
    if (maskedAttachment(message)) return true;
    if (mediaMessageIsGone(message)) return true;
    if (message.expiresAt && new Date(message.expiresAt).getTime() <= Date.now()) return true;
  }
  return maskedAttachment(attachment);
}

/**
 * `true` si le CONTENU d'un message ne doit pas voyager en clair : vue
 * unique / flou / effet masquant (`maskedAttachment`, colonnes homonymes sur
 * `Message`), expiration éphémère déjà consommée, ou message chiffré (le
 * serveur ne détient de toute façon jamais son texte en clair — voir
 * `MessageProcessor.getEncryptionContext`, qui écrit `content: ''` pour tout
 * message chiffré : cette garde est un SIGNAL explicite pour l'admin, pas un
 * retrait de fuite qui n'existait pas).
 *
 * Jumeau TEXTE de `mediaAttachmentIsProtected` ci-dessus — même question, un
 * autre médium. #4384 l'avait fait réutiliser par `content.ts` sans le
 * déplacer ; #4388 achève le geste en le posant à côté de son jumeau média.
 * Ses deux SEULS appelants du dépôt — `content.ts` et
 * `conversation-messages-sovereign.ts` — l'importent désormais d'un module
 * partagé plutôt que l'un de l'autre. L'appelant reste seul juge de la FORME
 * du masquage ; ce prédicat ne rend que le verdict.
 */
export function messageContentIsProtected(message: MessageProtectionFields): boolean {
  if (maskedAttachment(message)) return true;
  if (message.expiresAt && message.expiresAt.getTime() <= Date.now()) return true;
  if (message.isEncrypted === true) return true;
  if (message.encryptionMode) return true;
  return false;
}
