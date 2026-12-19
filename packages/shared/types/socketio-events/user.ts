/**
 * Le domaine USER : profil propagé en temps réel, permissions et modèle
 * utilisateur transporté sur le socket.
 *
 * @see ../socketio-events.ts — la façade qui garde l'adresse historique.
 */

import type { AccountActivation } from '../account-activation.js';
import type { ServedProfileDecor } from '../profile-decor.js';

/**
 * Payload de `USER_UPDATED` — émis aux user-rooms de tous les contacts
 * (utilisateurs partageant au moins une conversation avec `userId`) quand un
 * profil change (displayName, avatar, banner, username). Delta léger : seuls
 * les champs modifiés sont présents dans `changes`, pas le user complet.
 * Voir tasks/socketio-events-cleanup.md #6.
 *
 * **Exception : les quatre composants du nom voyagent en GROUPE.** Dès que
 * `displayName`, `firstName`, `lastName` OU `username` change, les quatre sont
 * présents. Le nom RENDU par un client est `displayName > « Prénom Nom » >
 * username` ; un client ne stocke que le nom déjà composé, donc un delta
 * partiel (« firstName vaut désormais Bob ») est irrecomposable chez lui — il
 * lui manque toujours les autres composants. Le groupe entier lui permet
 * d'appliquer SON résolveur (`getUserDisplayName` web,
 * `APIConversationUser.name` iOS) sans qu'une quatrième copie de la règle
 * apparaisse côté serveur. La présence de `username` est donc le marqueur du
 * groupe : `avatar`/`banner` changent seuls, le nom jamais.
 *
 * `null` sur `displayName`/`firstName`/`lastName` signifie EFFACÉ, et c'est le
 * seul moyen pour le client de faire retomber le nom sur le composant suivant.
 * `username` est obligatoire côté base, donc jamais `null`.
 *
 * `profileAccentColor` (#19201) : la couleur d'accent de la vitrine, une teinte de
 * `PROFILE_ACCENT_HEXES` ; `null` = retour à l'accent CALCULÉ. Champ ajouté, qu'un ancien
 * client ignore. Il part aussi vers les AUTRES appareils de la personne, pour les repeindre.
 */
export interface UserUpdatedEventData {
  readonly userId: string;
  readonly changes: Readonly<{
    displayName?: string | null;
    avatar?: string | null;
    banner?: string | null;
    username?: string;
    firstName?: string | null;
    lastName?: string | null;
    profileAccentColor?: string | null;
  }>;
}

/**
 * La FICHE d'un pair, poussée sous `USER_UPDATED` à UN lecteur (#24912). Type DISTINCT de
 * `UserUpdatedEventData` : la charge commune, qui part vers tous les co-participants, ne peut pas
 * porter un champ de fiche sans que le compilateur le refuse.
 */
export interface UserFicheUpdatedEventData {
  readonly userId: string;
  readonly changes: ProfileFicheChanges;
}

/**
 * **La FICHE d'un pair, poussée à UN lecteur** (#24912) — les champs que
 * `GET /directory/people/:handle` sert à ce lecteur, composés par les mêmes portes
 * (cercle de la ville et des adresses, présence pour le fuseau, Prisme pour la bio).
 *
 * Ils voyagent en GROUPE, comme le nom : une charge qui en porte un les porte tous,
 * et `null` (ou une liste vide, ou `voicePublic: false`) dit « non servi à toi » —
 * une clé absente dirait « inchangé », et le client garderait une ville que le
 * cercle vient de lui fermer. `voicePublic` marque le groupe. Jamais une charge
 * commune : cette part ne part que vers l'audience de `USER_PROFILE_CHANGED`, une
 * room personnelle à la fois. Champs ajoutés, qu'un ancien client ignore.
 */
export type ProfileFicheChanges = {
  readonly bio: string | null;
  readonly bioLanguage: string | null;
  readonly bioTranslation: { readonly language: string; readonly text: string } | null;
  readonly languages: readonly string[];
  readonly profileDecor: ServedProfileDecor | null;
  readonly voicePublic: boolean;
  readonly voiceSampleUrl: string | null;
  readonly voiceSampleDurationMs: number | null;
  readonly voiceQuality: number | null;
  readonly city: string | null;
  readonly addresses: readonly ProfileFicheAddress[];
  readonly lockedAddresses: readonly ProfileFicheLockedAddresses[];
  readonly timezone: string | null;
};

/** Une adresse servie à ce lecteur : jamais sa position ni ses clics (`ServedAddress`, `utils/profile-addresses`). */
export type ProfileFicheAddress = {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly glyph: string;
  readonly trackedPath?: string;
};

/** Ce qui reste fermé à ce lecteur, compté par cercle qui l'ouvrirait (`LockedAddressCount`). */
export type ProfileFicheLockedAddresses = { readonly circle: string; readonly count: number };

/**
 * Payload de `USER_PROFILE_CHANGED` (#19384) — la fiche de `userId` a changé
 * (bio, ville, langues, voix, décor, adresses). AUCUN contenu : chaque lecteur
 * a sa propre fiche, découpée par son cercle, et la revalide par
 * `GET /directory/people/:handle` avec `If-None-Match`. AUCUNE horloge non plus :
 * le signal part à chaque geste silencieux du sujet, et une heure exacte dirait
 * à quelle seconde il était actif — `If-None-Match` suffit à écarter un signal
 * déjà lu. Audience : liés de niveau Connaissance ou plus et partenaires de
 * conversations directes, hors blocage.
 */
export interface UserProfileChangedEventData {
  readonly userId: string;
}

/**
 * Payload de `USER_IDENTITY_UPDATED` (#23310) — l'identité de `userId` (pseudo, nom
 * affiché, avatar, contour) a changé, et `identityVersion` est sa NOUVELLE version,
 * celle que `GET /users/identities` sert (`identityVersion()`, `utils/person-identity.ts`).
 * Le delta de liste se règle sur `Conversation.updatedAt` : une conversation dont seule
 * l'identité d'un participant change n'y est jamais resservie, d'où ce signal. Il ne
 * porte aucun champ d'identité : le client compare la version à celle qu'il garde et
 * relit par lot ce qui diffère. Audience : celle de `USER_PROFILE_CHANGED`.
 */
export interface UserIdentityUpdatedEventData {
  readonly userId: string;
  readonly identityVersion: string;
}

export interface UserPermissions {
  readonly canAccessAdmin: boolean;
  readonly canManageUsers: boolean;
  readonly canManageGroups: boolean;
  readonly canManageConversations: boolean;
  readonly canViewAnalytics: boolean;
  readonly canModerateContent: boolean;
  readonly canViewAuditLogs: boolean;
  readonly canManageNotifications: boolean;
  readonly canManageTranslations: boolean;
}

/**
 * User type for Socket.IO communications
 * Aligned with schema.prisma User model
 */
export interface SocketIOUser {
  readonly id: string;
  readonly userId?: string; // User.id when sender is a Participant (post Participant model migration)
  readonly username: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly email: string;
  readonly phoneNumber?: string;
  readonly displayName?: string;
  readonly avatar?: string;
  readonly banner?: string;  // Profile banner/cover image
  readonly profileAccentColor?: string | null;  // #19201 : accent de la vitrine, null = automatique
  readonly bio?: string;
  readonly role: string;
  readonly permissions?: UserPermissions;
  readonly isOnline: boolean;
  readonly lastActiveAt: Date;
  readonly timezone?: string;  // IANA format (e.g., "America/New_York")

  // Blocked users
  readonly blockedUserIds?: readonly string[];

  // Language preferences
  readonly systemLanguage: string;
  readonly regionalLanguage: string;
  readonly customDestinationLanguage?: string;
  /**
   * Locale appareil persistée par le gateway (Prisme Linguistique étendu —
   * 4e priorité). Normalisée en ISO 639-1 par `normalizeLanguageCode`.
   * Source du write : header `X-Device-Locale` envoyé par les clients
   * (iOS `Locale.current.identifier`, web `navigator.language`).
   */
  readonly deviceLocale?: string;
  readonly autoTranslateEnabled: boolean;

  // Account status
  readonly isActive: boolean;
  readonly deactivatedAt?: Date;
  readonly deletedAt?: Date;
  readonly deletedBy?: string;

  // Verification statuses
  readonly emailVerifiedAt?: Date;
  readonly phoneVerifiedAt?: Date;
  readonly twoFactorEnabledAt?: Date;
  /** Délai de grâce de l'adresse (#8238) — calculé par la passerelle, jamais par un client. */
  readonly activation?: AccountActivation;

  // Pending contact changes (awaiting verification)
  readonly pendingEmail?: string;
  readonly pendingPhone?: string;

  // Security fields
  readonly failedLoginAttempts?: number;
  readonly lockedUntil?: Date;
  readonly lockedReason?: string;
  readonly lastPasswordChange?: Date;
  readonly passwordResetAttempts?: number;
  readonly lastPasswordResetAttempt?: Date;

  // Login tracking
  readonly lastLoginIp?: string;
  readonly lastLoginLocation?: string;
  readonly lastLoginDevice?: string;

  // E2EE / Signal Protocol
  readonly encryptionPreference?: 'disabled' | 'optional' | 'always';
  readonly signalIdentityKeyPublic?: string;  // Base64 encoded
  readonly signalRegistrationId?: number;
  readonly signalPreKeyBundleVersion?: number;
  readonly lastKeyRotation?: Date;

  // Transcription settings (on-device)
  readonly autoTranscriptionEnabled?: boolean;  // Auto-transcribe audio/video when no transcription exists

  // Voice profile
  readonly voiceProfileConsentAt?: Date;
  readonly ageVerificationConsentAt?: Date;
  readonly birthDate?: Date;
  readonly voiceCloningEnabledAt?: Date;
  readonly voiceProfileUpdateNotifiedAt?: Date;

  // Metadata
  readonly profileCompletionRate?: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;

  /**
   * Nature du participant quand cet objet décrit l'AUTEUR d'un message plutôt
   * qu'un compte (`Participant.type`). C'est le discriminant qui fait foi pour
   * « cette personne a-t-elle un compte ? » — `isAnonymous` et `isMeeshyer`
   * ci-dessous ne sont que des replis hérités. Lire par `isAnonymousSender`
   * (`utils/sender-identity.ts`), jamais champ par champ.
   */
  readonly type?: 'user' | 'anonymous' | 'bot';

  // Compatibility flags
  readonly isAnonymous?: boolean;
  readonly isMeeshyer?: boolean;
}

// ===== TYPES DE CONFIGURATION =====

export interface UserLanguageConfig {
  readonly systemLanguage: string;
  readonly regionalLanguage: string;
  readonly customDestinationLanguage?: string;
  readonly autoTranslateEnabled: boolean;
}
