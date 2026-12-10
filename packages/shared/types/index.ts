/**
 * Types partagés Meeshy - Index principal
 * 
 * Centralise tous les types utilisés à travers l'application
 * Gateway, Frontend, et Translator
 */

// ===== UNIFIED PARTICIPANT TYPES =====
export {
  ParticipantTypeEnum,
  type ParticipantType,
  ParticipantPermissionsSchema,
  type ParticipantPermissions,
  AnonymousSessionDetailsSchema,
  AnonymousProfileSchema,
  type AnonymousProfile,
  AnonymousRightsOverrideSchema,
  ParticipantEntryCapabilitiesSchema,
  type ParticipantEntryCapabilities,
  ParticipantEntryLinkSchema,
  type ParticipantEntryLink,
  AnonymousSessionSchema,
  type AnonymousSession,
  ParticipantSchema,
  type Participant,
  DEFAULT_USER_PERMISSIONS,
  DEFAULT_ANONYMOUS_PERMISSIONS,
} from './participant.js';

// Export des types unifies Phase 1
export * from './conversation.js';
export * from './conversation-preview.js';
export * from './conversation-card.js';
export * from './world.js';
export * from './guest-attachment-kinds.js';
export * from './user.js';
export * from './anonymous.js';
export * from './api-responses.js';
export * from './api-schemas.js';
export * from './migration-utils.js';

// Message types are now consolidated - export only UIMessage and GatewayMessage to avoid conflicts with conversation.ts
export type { UIMessage, GatewayMessage, MessageAttachmentConsumption, MessageAttachmentConsumptionParticipant } from './message-types.js';
export { gatewayToUIMessage, getDisplayContent, isTranslating, hasTranslation } from './message-types.js';

// Export des types unifiés Phase 2 - Messaging
export * from './messaging.js';

// Export des types unifiés Phase 4 - Tracking Links
export * from './tracking-link.js';

// Lien d'invitation (#7794, #7797) — aperçu du groupe et statistiques du lien
export * from './share-link-stats.js';

// Écrans d'affichage d'un contenu, portés par les événements de portée (#10483)
export * from './content-surfaces.js';
export * from './content-reach.js';
export * from './social-events-v2.js';
export * from './playback-qoe.js';
// Le point de départ du Jeu servi à l'administration (#17363, #20617)
export * from './game-baseline.js';

// Sticker porté par un message (#4823) — descripteur dédié, hissé depuis `metadata.sticker`
export * from './message-sticker.js';
export * from './sticker-definition.js';
export * from './sticker-pack.js';
export * from './sticker-pack-asset.js';

// Favori de message (#7377) — étoile personnelle, liste et paramètres
export * from './message-star.js';

// Export des types unifiés Phase 5 - Attachments
export * from './attachment.js';
export * from './upload-limits.js';

// ===== ORIGINE D'UN CONTENU, NATURE D'UN AUDIO, PLAFONDS DE CAPTURE (#21177, #21184) =====
export * from './content-origin.js';
export * from './capture-limits.js';
// V2: Remplacé par attachment-audio.js qui utilise JSON intégré dans MessageAttachment
// export * from './attachment-transcription.js';

// Export des types unifiés Phase 6 - Video Calls
export * from './video-call.js';
export * from './call-rules.js';
export * from './call-recording.js';
export * from './call-controls.js';
export * from './call-preview.js';
export * from './call-live-frame.js';

// Cadres de gloire (#10146, #10148) — la loi d'usage des cadres et le moteur de packs à domaines
export * from './frame-usage.js';
export * from './glory-atmospheres.js';
export * from './content-pack.js';
export * from './content-pack-index.js';
export * from './glory-frame-pack.js';
export * from './glory-frame-atlas.js';
export * from './pack-ownership.js';
export * from './pack-availability.js';
export * from './pack-unlock.js';
export * from './pack-registry-override.js';
export * from './pack-presence.js';
export * from './lens-format.js';
export * from './lens-pack.js';
export * from './lens-partner.js';

// Export des types unifiés Phase 7 - Audio Effects Timeline
export * from './audio-effects-timeline.js';

// Export des types posts/stories/statuts
export * from './post.js';
export * from './post-viewer-state.js';

// **Le contrat de SCÈNE, atteignable par l'index comme tout le reste.**
// Il était joignable uniquement par chemin profond
// (`@meeshy/shared/types/canvas-v3`), que cinq fichiers web importaient déjà —
// donc utilisé, mais invisible à qui parcourt la surface du paquet. Un contrat
// qu'on ne trouve pas se réinvente : `Post.storyEffects` est encore `unknown`
// ci-dessus, et chaque consommateur revalide pour son compte.
export * from './canvas-v3.js';

// Export des types communauté
export * from './community.js';

// Export des types réactions
export * from './reaction.js';

// Export des types mentions
export * from './mention.js';

// Export des types d'engagement (streaks/badges — catalogue des axes, #5530)
export * from './engagement.js';
// Barème réglable et état par conversation « N (M) 🔥 » (#8906)
export * from './engagement-scale.js';
export * from './engagement-operations.js';
export * from './engagement-act-streaks.js';

// Export des types références de post (Prisme des références — parité Swift)
export type {
  PostReferenceDisplay,
  PostReference,
  ReferenceAccess,
  ComposerReference,
  PostReferenceInput,
} from './post-reference.js';

// Export des types d'erreurs
export * from './errors.js';

// Export des types signalement
export * from './report.js';

// Export des types encryption (E2EE / Signal Protocol)
export * from './encryption.js';

// Export des types de sécurité (sessions, tokens, events)
export * from './security.js';

// Export des types Magic Link (authentification sans mot de passe)
export * from './magic-link.js';
export * from './account-activation.js';
export * from './device-seniority.js';

// Export des types Signal Protocol database (pre-key bundles, conversation keys)
export * from './signal-database.js';

// Export des types DMA interopérabilité (WhatsApp, Messenger)
export * from './dma.js';

// Export des nouveaux types audio intégrés (JSON dans MessageAttachment)
export * from './attachment-audio.js';

// V2: Supprimé - utiliser attachment-audio.js à la place
// Export des types transcription audio et clonage vocal (DEPRECATED - utiliser attachment-audio.js)
// export * from './audio-transcription.js';

// V2: Supprimé - utiliser attachment-audio.js à la place
// Export des types pour les audios traduits (DEPRECATED - utiliser attachment-audio.js)
// export * from './translated-audio.js';

// Export des types suppression de messages
export * from './message-deletion.js';

// Export des types message effect flags (bitfield)
export * from './message-effect-flags.js';

// Export des types notifications complètes (Structure Groupée V2)
export {
  // Enums
  NotificationTypeEnum,

  // Type unions
  type NotificationType,
  type NotificationPriority,

  // Main interfaces (Structure Groupée)
  type NotificationActor,
  type NotificationContext,
  type NotificationState,
  type NotificationDelivery,
  type NotificationMetadata,
  type Notification,

  // Type guards (metadata discriminated unions)
  isMessageNotification,
  isMentionNotification,
  isReactionNotification,
  isCallNotification,
  isFriendRequestNotification,
  isMemberEventNotification,
  isSystemNotification,

  // DTOs
  type CreateNotificationDTO,
  type UpdateNotificationDTO,

  // Filters and pagination
  type NotificationFilters,
  type NotificationResponse,
  type NotificationCounts,

  // Utility functions
  isNotificationExpired,
  isNotificationUnread,
} from './notification.js';

// Les préférences de notification et leurs règles d'envoi (extraites de
// `notification.ts`, budget de taille #4532).
export {
  type NotificationPreference,
  type CreateNotificationPreferenceDTO,
  type UpdateNotificationPreferenceDTO,
  isDNDActive,
  isNotificationTypeEnabled,
  shouldSendNotification,
  getDefaultNotificationPreferences,
} from './notification-preferences.js';

// Le média inline d'une bannière — hérité par `NotificationContext` (#7003).
export type { NotificationAttachmentWire } from './notification-attachment-wire.js';
export type { NotificationContentDetail, NotificationContentCategory } from './notification-content-detail.js';

// Legacy aliases for backwards compatibility
export type { Notification as PrismaNotification } from './notification.js';
export type { NotificationType as PrismaNotificationType } from './notification.js';

// Export des types Voice API
export * from './voice-api.js';

// ===== UTILITAIRES PARTAGÉS =====
export * from '../utils/index.js';

// ===== TYPES CANONIQUES NORMALISÉS =====
// Export sélectif des nouveaux types normalisés pour éviter les conflits
// Ces types sont les versions canoniques - utiliser ces types pour les nouveaux développements

// Status types (exports sélectifs pour éviter conflits avec les types existants)
export {
  type ProcessStatus,
  type TranslationStatus as CanonicalTranslationStatus,
  type DeliveryStatus as CanonicalDeliveryStatus,
  type EntityStatus,
  type UserStatus,
  type ServiceHealthStatus,
  type VisibilityStatus,
  type VerificationStatus,
  PROCESS_STATUS_ALIASES,
  DELIVERY_STATUS_ORDER,
  normalizeProcessStatus,
  toUITranslationStatus,
  isDeliveryStatusBetter,
  aggregateHealthStatus,
} from './status-types.js';

// Role types (exports sélectifs pour éviter conflits avec UserRole existant)
export {
  GlobalUserRole,
  type GlobalUserRoleType,
  MemberRole,
  type MemberRoleType,
  type WritePermissionLevel,
  GLOBAL_ROLE_HIERARCHY,
  MEMBER_ROLE_HIERARCHY,
  WRITE_PERMISSION_HIERARCHY,
  globalRoleLevel,
  hasMinimumRole,
  hasMinimumMemberRole,
  normalizeGlobalRole,
  isGlobalUserRole,
  isMemberRole,
  isGlobalAdmin,
  isGlobalModerator,
  isMemberAdmin,
  isMemberModerator,
  isMemberCreator,
  // Unified role resolution
  getEffectiveRole,
  getEffectiveRoleLevel,
  hasModeratorPrivileges,
  // Legacy alias — use MemberRoleType instead
  type ConversationRole,
} from './role-types.js';

// Re-import GlobalUserRole and GLOBAL_ROLE_HIERARCHY as values for legacy aliases below
import { GlobalUserRole, GLOBAL_ROLE_HIERARCHY } from './role-types.js';

// Delivery queue types
export * from './delivery-queue.js';

// Action types (pas de conflits majeurs)
export * from './action-types.js';

// ===== ÉVÉNEMENTS SOCKET.IO =====
export * from './socketio-events.js';

// Import pour éviter les conflits de noms
import type { MessageTranslationCache, SocketIOUser, TranslationData, UserPermissions, MessageType } from './socketio-events.js';

// Ré-export des types essentiels
export type { TranslationData, MessageTranslationCache, SocketIOUser };

// ===== ENUM DES RÔLES UNIFORMES =====
/**
 * Rôles globaux des utilisateurs (aligné avec schema.prisma User.role)
 * @deprecated Use GlobalUserRole instead
 * @see shared/schema.prisma ligne 35
 */
export const UserRoleEnum = GlobalUserRole;
/** @deprecated Use GlobalUserRole instead */
export type UserRoleEnum = GlobalUserRole;

// Legacy API types removed - use api-responses.ts instead

// ===== TYPES POUR LES MESSAGES - LEGACY (DEPRECATED) =====
// Ces types sont remplacés par ceux dans conversation.ts
// Gardés pour rétrocompatibilité temporaire

// Importation des types de messages consolidés
import type { Message as ConsolidatedMessage, MessageWithTranslations as ConsolidatedMessageWithTranslations } from './conversation.js';
import type { GuestAttachmentKind } from './guest-attachment-kinds.js';

// Alias pour rétrocompatibilité
export type Message = ConsolidatedMessage;
export type MessageWithTranslations = ConsolidatedMessageWithTranslations;

export interface BubbleTranslation {
  language: string;
  content: string;
  status: 'pending' | 'translating' | 'completed';
  timestamp: Date;
  confidence: number; // 0-1 pour la qualité de traduction
  translationModel?: 'basic' | 'medium' | 'premium'; // Modèle utilisé pour cette traduction
  cached?: boolean; // Indique si la traduction vient du cache
}

// NotificationType est maintenant exporté depuis notification.ts
// Les anciennes valeurs legacy (message, group_invite, etc.) sont maintenant
// mappées vers les nouvelles valeurs dans NotificationTypeEnum

/**
 * Message traduit (legacy, utiliser MessageWithTranslations à la place)
 * @deprecated Utilisez les types de message-types.ts
 */
export interface TranslatedMessage {
  // Core message properties
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;
  readonly content: string;
  readonly originalLanguage: string;
  readonly messageType: MessageType;
  readonly isEdited: boolean;
  readonly editedAt?: Date;
  readonly deletedAt?: Date;
  readonly replyToId?: string;
  readonly createdAt: Date;
  readonly updatedAt?: Date;
  readonly timestamp: Date;
  /** @deprecated Use Participant type for sender */
  readonly sender?: SocketIOUser;
  /** @deprecated Use Participant type */
  readonly anonymousSender?: unknown;
  
  // Translation-specific properties
  readonly translation?: BubbleTranslation;
  readonly originalContent?: string;
  readonly translatedContent?: string;
  readonly targetLanguage?: string;
  readonly isTranslated?: boolean;
  readonly isTranslating?: boolean;
  readonly showingOriginal?: boolean;
  readonly translationError?: string;
  readonly translationFailed?: boolean;
  readonly translations?: readonly TranslationData[];
}

/**
 * Traduction simple
 */
export interface Translation {
  readonly language: string;
  readonly content: string;
  readonly flag: string;
  readonly createdAt: Date;
}

// Notification est maintenant exporté depuis notification.ts
// L'interface unifiée supporte à la fois la structure plate (Prisma) et imbriquée (frontend)

export type UserRole = GlobalUserRole;

/** @deprecated Use GLOBAL_ROLE_HIERARCHY instead */
export const ROLE_HIERARCHY: Readonly<Record<string, number>> = GLOBAL_ROLE_HIERARCHY;

export const DEFAULT_PERMISSIONS: Readonly<Record<string, UserPermissions>> = {
  [UserRoleEnum.BIGBOSS]: {
    canAccessAdmin: true,
    canManageUsers: true,
    canManageGroups: true,
    canManageConversations: true,
    canViewAnalytics: true,
    canModerateContent: true,
    canViewAuditLogs: true,
    canManageNotifications: true,
    canManageTranslations: true,
  },
  [UserRoleEnum.ADMIN]: {
    canAccessAdmin: true,
    canManageUsers: true,
    canManageGroups: true,
    canManageConversations: true,
    canViewAnalytics: true,
    canModerateContent: true,
    canViewAuditLogs: true,
    canManageNotifications: true,
    canManageTranslations: false,
  },
  [UserRoleEnum.MODERATOR]: {
    canAccessAdmin: true,
    canManageUsers: false,
    canManageGroups: true,
    canManageConversations: true,
    canViewAnalytics: false,
    canModerateContent: true,
    canViewAuditLogs: false,
    canManageNotifications: false,
    canManageTranslations: false,
  },
  [UserRoleEnum.AUDIT]: {
    canAccessAdmin: true,
    canManageUsers: false,
    canManageGroups: false,
    canManageConversations: false,
    canViewAnalytics: true,
    canModerateContent: false,
    canViewAuditLogs: true,
    canManageNotifications: false,
    canManageTranslations: false,
  },
  [UserRoleEnum.ANALYST]: {
    canAccessAdmin: true,
    canManageUsers: false,
    canManageGroups: false,
    canManageConversations: false,
    canViewAnalytics: true,
    canModerateContent: false,
    canViewAuditLogs: false,
    canManageNotifications: false,
    canManageTranslations: false,
  },
  [UserRoleEnum.USER]: {
    canAccessAdmin: false,
    canManageUsers: false,
    canManageGroups: false,
    canManageConversations: false,
    canViewAnalytics: false,
    canModerateContent: false,
    canViewAuditLogs: false,
    canManageNotifications: false,
    canManageTranslations: false,
  },
  [UserRoleEnum.AGENT]: {
    canAccessAdmin: false,
    canManageUsers: false,
    canManageGroups: false,
    canManageConversations: false,
    canViewAnalytics: false,
    canModerateContent: false,
    canViewAuditLogs: false,
    canManageNotifications: false,
    canManageTranslations: false,
  },
  // Aliases ne sont pas inclus car ils retournent les mêmes valeurs string que les rôles principaux
};

// ===== TYPES POUR LES CONVERSATIONS - LEGACY (DEPRECATED) =====
// Ces types sont remplacés par ceux dans conversation.ts
// Gardés pour rétrocompatibilité temporaire

// Importation des types unifiés depuis conversation.ts
import type {
  Conversation as UnifiedConversation,
  ConversationParticipant as UnifiedConversationParticipant,
  ThreadMember as UnifiedThreadMember
} from './conversation.js';

// Export des types unifies (plus de duplication)
// Note: These types are deprecated - use Participant from participant.ts instead
export type ThreadMember = UnifiedThreadMember;
export type Conversation = UnifiedConversation;
export type ConversationParticipant = UnifiedConversationParticipant;

/**
 * Membre d'un groupe
 */
export interface GroupMember {
  readonly id: string;
  readonly groupId: string;
  readonly userId: string;
  readonly joinedAt: Date;
  readonly role: GlobalUserRole;
  readonly user: SocketIOUser;
}

/**
 * Informations du créateur d'un groupe
 */
export interface GroupCreatorInfo {
  readonly id: string;
  readonly username: string;
  readonly displayName: string;
  readonly avatar?: string | null;
}

/**
 * Groupe de conversations (Community)
 * Aligné avec le modèle Prisma Community et les réponses API
 */
export interface Group {
  readonly id: string;
  readonly identifier?: string;
  readonly name: string;
  readonly description?: string;
  readonly avatar?: string | null;
  readonly isPrivate: boolean;
  readonly maxMembers?: number;
  readonly createdBy?: string;
  readonly isActive?: boolean;
  readonly createdAt: Date | string;
  readonly updatedAt: Date | string;
  readonly members: readonly GroupMember[] | unknown[];
  readonly conversations: readonly Conversation[] | string[];
  readonly creator?: GroupCreatorInfo;
  readonly _count?: {
    readonly members: number;
    readonly Conversation?: number;
    readonly conversations?: number;
  };
}

/**
 * Informations du créateur d'un lien
 */
export interface LinkCreatorInfo {
  readonly id: string;
  readonly username: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly displayName: string;
  readonly avatar?: string;
}

/**
 * Statistiques d'un lien de conversation
 */
export interface ConversationLinkStats {
  readonly totalParticipants: number;
  readonly memberCount: number;
  readonly anonymousCount: number;
  readonly languageCount: number;
  readonly spokenLanguages: readonly string[];
}

/**
 * Lien de partage de conversation
 */
export interface ConversationLink {
  readonly id: string;
  readonly conversationId: string;
  readonly linkId: string;
  readonly name?: string;
  readonly description?: string;
  readonly maxUses?: number;
  readonly currentUses: number;
  readonly maxConcurrentUsers?: number;
  readonly currentConcurrentUsers: number;
  readonly maxUniqueSessions?: number;
  readonly currentUniqueSessions: number;
  readonly expiresAt?: Date;
  readonly isActive: boolean;
  readonly allowAnonymousMessages: boolean;
  readonly allowAnonymousFiles: boolean;
  readonly allowAnonymousImages: boolean;
  /** Familles ouvertes aux invités (#10001) — `null`/absent : aucune restriction par famille. @see guest-attachment-kinds.ts */
  readonly allowedAttachmentKinds?: readonly GuestAttachmentKind[] | null;
  readonly allowViewHistory: boolean;
  readonly requireNickname: boolean;
  readonly requireEmail: boolean;
  readonly allowedCountries: readonly string[];
  readonly allowedLanguages: readonly string[];
  readonly allowedIpRanges: readonly string[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly conversation: Conversation;
  readonly creator?: LinkCreatorInfo;
  readonly stats?: ConversationLinkStats;
}


/**
 * Modes d'authentification
 */
export type AuthMode = 'welcome' | 'login' | 'register' | 'join';


// ValidationError is exported from messaging.ts via `export * from './messaging.js'`

// ===== CONSTANTES =====
// Réexporter les langues supportées depuis le module centralisé (60+ langues avec capacités)
export {
  // Types
  SUPPORTED_LANGUAGES,
  type SupportedLanguageInfo,
  type SupportedLanguageCode,
  type TTSEngine,
  type STTEngine,
  type LanguageRegion,
  type LanguageStats,

  // Fonctions de recherche
  getLanguageInfo,
  getLanguageName,
  getLanguageFlag,
  getLanguageColor,
  getLanguageTranslateText,
  isSupportedLanguage,
  getSupportedLanguageCodes,
  filterSupportedLanguages,

  // Fonctions de filtrage par capacité
  getLanguagesWithTTS,
  getLanguagesWithSTT,
  getLanguagesWithVoiceCloning,
  getLanguagesWithTranslation,
  getLanguagesByRegion,
  getAfricanLanguages,
  getMMSTTSLanguages,

  // Statistiques
  getLanguageStats,

  // Constantes
  MAX_MESSAGE_LENGTH,
  TOAST_SHORT_DURATION,
  TOAST_LONG_DURATION,
  TOAST_ERROR_DURATION,
  TYPING_CANCELATION_DELAY,
} from '../utils/languages.js';

// Maintenir la compatibilité avec l'ancien type LanguageCode
export interface LanguageCode {
  code: string;
  name: string;
  flag: string;
  translateText: string;
}


// TranslationModel is now exported from message-types.ts (via conversation.ts)
// MessageType is now exported from socketio-events.ts


// ===== TYPES POUR MISE À JOUR UTILISATEUR =====

/**
 * Requête de mise à jour utilisateur
 */
export interface UpdateUserRequest {
  readonly firstName?: string;
  readonly lastName?: string;
  readonly displayName?: string;
  readonly email?: string;
  readonly phoneNumber?: string;
  readonly systemLanguage?: string;
  readonly regionalLanguage?: string;
  readonly customDestinationLanguage?: string;
  readonly autoTranslateEnabled?: boolean;
}

/**
 * Réponse de mise à jour utilisateur
 */
export interface UpdateUserResponse {
  readonly success: boolean;
  readonly data?: Partial<SocketIOUser>;
  readonly error?: string;
  readonly message?: string;
}

// ===== TYPES POUR LES REQUÊTES =====

/**
 * Requête de création de conversation
 */
export interface CreateConversationRequest {
  readonly type: 'direct' | 'group' | 'public' | 'global' | 'broadcast';
  readonly name?: string;
  readonly title?: string; // Alias pour name
  readonly description?: string;
  readonly isPrivate?: boolean;
  readonly maxMembers?: number;
  readonly participantIds?: readonly string[];
  readonly participants?: readonly string[]; // Alias pour la rétrocompatibilité
  readonly communityId?: string;
  readonly identifier?: string;
  /** Tête-à-tête seulement (#12966) : obtenir ou créer celui que le serveur lit, à côté d'un tête-à-tête chiffré de bout en bout. */
  readonly plaintext?: boolean;
  /** Le mode de chiffrement choisi à la création ; absent : `server` (le serveur chiffre toujours au repos). */
  readonly encryptionMode?: 'server' | 'hybrid' | 'e2ee';
}

/**
 * Requête d'envoi de message.
 *
 * Compile-time shape for the "send a message" payload used by web, iOS, and
 * the gateway. The runtime source of truth is `SendMessageRequestSchema` in
 * `./messages.ts` — the Zod schema validates incoming requests on the wire
 * and enforces the `clientMessageId` regex contract shared with the iOS
 * `ClientMessageId` helper.
 *
 * `clientMessageId` is **mandatory**: the gateway uses
 * `(conversationId, clientMessageId)` as a unique key to dedup retried sends
 * from the offline queue (Phase 4 of the offline-queue spec).
 */
export interface SendMessageRequest {
  readonly clientMessageId: string;
  readonly content: string;
  readonly originalLanguage?: string;
  readonly messageType?: string;
  readonly replyToId?: string;
  readonly forwardedFromId?: string;
  readonly forwardedFromConversationId?: string;
  readonly attachmentIds?: readonly string[];
  /**
   * Les mentionnés que l'ÉMETTEUR nomme. `POST /messages` les déclare et les
   * honore depuis toujours ; ce contrat-ci ne les portait pas, si bien qu'aucun
   * client typé ne pouvait les poser — jumeau REST de l'omission qui, sur le
   * transport socket, faisait perdre toute mention d'une conversation chiffrée.
   */
  readonly mentionedUserIds?: readonly string[];
}

// Re-export the Zod schema + inferred runtime type from messages.ts so callers
// can validate payloads with `SendMessageRequestSchema.parse()` without needing
// a deeper subpath import. We deliberately rename the inferred type to
// `ValidatedSendMessageRequest` to avoid colliding with the interface above —
// the interface stays the canonical TS type for clients, the schema is the
// canonical runtime validator for the gateway.
export {
  SendMessageRequestSchema,
  type SendMessageRequest as ValidatedSendMessageRequest,
} from './messages.js';

// ===== RE-EXPORTS POUR RÉTROCOMPATIBILITÉ =====
export type {
  SocketIOMessage,
  SocketIOMessageSender,
  SocketIOUser as User,
  SocketIOResponse as SocketResponse,
  MessageTranslationCache as TranslationCache,
  UserLanguageConfig,
  ConnectionStatus,
  ConnectionDiagnostics,
  UserPermissions
} from './socketio-events.js';

// ===== AGENT TYPES =====
export type { AgentType } from './agent.js';
export { AGENT_TYPES, SCAN_STALE_MS, isScanActive } from './agent.js';

// ===== LA LENTILLE — modes de lecture + pont ✦ (contrat §3.1-3.3, C-010) =====
export * from './reading-modes.js';
export * from './conversation-bridge.js';
export * from './contact-card.js';
export * from './relation.js';
export * from './relation-level-response.js';
export * from './relation-circles-summary.js';
export * from './story-highlight.js';
export * from './bring.js';
export * from './talkie.js';
// Les schémas zod de l'écoute et de la position partagée ne passent pas par le
// baril : chaque `z.object` y est un effet de bord que le bundler web ne secoue pas.
export * from './now-playing-constants.js';
export type {
  NowPlayingUpdatePayload,
  NowPlayingAck,
  NowPlayingClearAck,
  NowPlayingChangedEventData,
  NowPlayingClearedEventData,
  NowPlayingSnapshot,
} from './now-playing.js';
// La batterie des Proches (#14147) : mêmes raisons, les schémas restent hors du baril.
export * from './battery-constants.js';
export type {
  BatteryReport,
  BatteryReportAck,
  BatteryPullPayload,
  BatteryPullAck,
  BatteryPullRequestedEventData,
  BatteryAnnouncement,
  BatteryServedPhase,
  BatteryReaderState,
  BatteryChangedEventData,
  BatteryClearedEventData,
  BatterySnapshot,
  BatteryEmitterSettings,
  BatteryEmitterSettingsUpdate,
  BatteryPersonSettings,
  BatteryPersonSettingsUpdate,
} from './battery.js';
// Mon profil synchronisé entre mes appareils (#18924) : les types seuls, le schéma reste hors du baril.
export type { OwnProfileField, OwnProfileSnapshot, ProfileUpdatedEventData } from './own-profile-sync.js';
export {
  INACTIVITY_DELAY_HOURS,
  INACTIVITY_CHECK_CONFIG,
  INACTIVITY_ANNOUNCEMENT_KINDS,
  WELLNESS_CHECK_NOTIFICATION_TYPE,
  INACTIVITY_ALERT_NOTIFICATION_TYPE,
} from './inactivity-check.js';
export type {
  InactivityDelayHours,
  InactivityCheckConfig,
  InactivityAnnouncement,
  InactivityAnnouncementKind,
  InactivityAlertState,
  InactivityAlertEventData,
  InactivityClearedEventData,
  InactivitySnapshot,
  InactivityCheckSettings,
  InactivityCheckSettingsUpdate,
  InactivityCheckPersonSettings,
  InactivityLastPosition,
  InactivityLastBattery,
  WellnessOkAck,
} from './inactivity-check.js';
export { PHONE_CALL_ANNOUNCEMENT_KINDS, PHONE_CALL_CONFIG } from './phone-call.js';
export type {
  PhoneCallAnnouncement,
  PhoneCallAnnouncementKind,
  PhoneCallConfig,
  PhoneCallState,
  PhoneCallStartedEventData,
  PhoneCallEndedEventData,
  PhoneCallSnapshot,
  PhoneCallAck,
  PhoneCallReport,
  PhoneCallEmitterSettings,
  PhoneCallPersonSettings,
} from './phone-call.js';
export { LOCAL_TIME_ANNOUNCEMENT_KINDS } from './local-time.js';
export type {
  LocalTimeAnnouncement,
  LocalTimeAnnouncementKind,
  LocalTimeState,
  LocalTimeUpdatedEventData,
  LocalTimeClearedEventData,
  LocalTimeSnapshot,
  LocalTimeAck,
  LocalTimeReport,
  LocalTimeEmitterSettings,
} from './local-time.js';
export {
  SLEEP_ANNOUNCEMENT_KINDS,
  SLEEP_CONFIG,
  SLEEP_CONSENT_MINIMUM_AGE,
  SLEEP_CONSENT_VERSION,
  SLEEP_SOURCES,
  SLEEP_STATES,
} from './sleep.js';
export type {
  SleepAnnouncement,
  SleepAnnouncementKind,
  SleepClearedEventData,
  SleepConfig,
  SleepConsentSettings,
  SleepConsentUpdate,
  SleepPersonSettings,
  SleepReport,
  SleepReportAck,
  SleepSnapshot,
  SleepSource,
  SleepState,
  SleepStateValue,
  SleepUpdatedEventData,
} from './sleep.js';
export { CIRCLE_SIGNAL_CLEARED_PUSH_TYPE, CIRCLE_SIGNAL_PUSH_TYPE, UNWELL_CLEARED_REASONS, UNWELL_CONFIG, UNWELL_CONSENT_MINIMUM_AGE, UNWELL_CONSENT_VERSION } from './unwell.js';
export type { UnwellAnnouncement, UnwellClearAck, UnwellClearedEventData, UnwellClearedReason, UnwellConfig, UnwellConsentSettings, UnwellConsentUpdate } from './unwell.js';
export type { UnwellDeclare, UnwellDeclareAck, UnwellDeclaredEventData, UnwellPersonSettings, UnwellSnapshot, UnwellState } from './unwell.js';
export { CALL_AVAILABILITY_CLEARED_REASONS, CALL_AVAILABILITY_CONFIG, CALL_AVAILABILITY_DURATIONS, CALL_AVAILABILITY_ENDED_PUSH_TYPE, CALL_AVAILABILITY_PUSH_TYPE } from './call-availability.js';
export type { CallAvailabilityAnnouncement, CallAvailabilityClearAck, CallAvailabilityClearedEventData, CallAvailabilityClearedReason, CallAvailabilityConfig, CallAvailabilityDuration } from './call-availability.js';
export type { CallAvailabilityMine, CallAvailabilityPersonSettings, CallAvailabilitySet, CallAvailabilitySetAck, CallAvailabilitySnapshot, CallAvailabilityState, CallAvailabilityUpdatedEventData } from './call-availability.js';
export { ACTIVITY_CONFIG, ACTIVITY_CONSENT_MINIMUM_AGE, ACTIVITY_CONSENT_VERSION } from './activity.js';
export type { ActivityClearedEventData, ActivityConfig, ActivityConsentSettings, ActivityConsentUpdate, ActivityPersonSettings, ActivityReport, ActivityReportAck } from './activity.js';
export type { ActivitySnapshot, ActivityState, ActivityUpdatedEventData } from './activity.js';
export { MOTION_CONFIG, MOTION_MODES } from './motion.js';
export type {
  MotionClearedEventData,
  MotionConfig,
  MotionEmitterSettings,
  MotionMode,
  MotionPersonSettings,
  MotionReport,
  MotionReportAck,
  MotionSnapshot,
  MotionState,
  MotionUpdatedEventData,
} from './motion.js';
export { BLOOD_DISTANCE_BUCKETS, BLOOD_DISTANCE_CONFIG } from './blood-distance.js';
export type {
  BloodDistanceBucket,
  BloodDistanceClearedEventData,
  BloodDistanceConfig,
  BloodDistanceSnapshot,
  BloodDistanceState,
  BloodDistanceUpdatedEventData,
  BloodDistanceValue,
} from './blood-distance.js';
export {
  FALL_CLEARED_REASONS,
  FALL_CONSENT_MINIMUM_AGE,
  FALL_CONSENT_VERSION,
  FALL_DETECTION_CONFIG,
  SAFETY_ALERT_CLEARED_PUSH_TYPE,
  SAFETY_ALERT_PUSH_TYPE,
} from './fall-detection.js';
export type {
  FallAnnouncement,
  FallClearedEventData,
  FallClearedReason,
  FallConsentSettings,
  FallConsentUpdate,
  FallDetectedEventData,
  FallDetectionConfig,
  FallOkAck,
  FallPersonSettings,
  FallReport,
  FallReportAck,
  FallSnapshot,
  FallState,
} from './fall-detection.js';
export { SOS_ACK_KINDS, SOS_ALERT_PUSH_TYPE, SOS_CONFIG, SOS_ENDED_PUSH_TYPE, SOS_ENDED_REASONS, SOS_VIAS } from './sos.js';
export type * from './sos.js';
export * from './phone-reachability-constants.js';
export type {
  PhoneReachabilityAnnouncement,
  PhoneReachabilityState,
  PhoneReachabilityChangedEventData,
  PhoneReachabilityClearedEventData,
  PhoneReachabilitySnapshot,
  PhoneAliveAck,
  PhoneReachabilityEmitterSettings,
  PhoneReachabilityEmitterSettingsUpdate,
  PhoneReachabilityPersonSettings,
  PhoneReachabilityPersonSettingsUpdate,
} from './phone-reachability.js';
export * from './shared-location-constants.js';
export * from './nearby-density.js';
export * from './blood-location.js';
export * from './contact-exchange.js';
export type {
  SharedLocationPosition,
  SharedLocationStartPayload,
  SharedLocationUpdatePayload,
  SharedLocationAck,
  SharedLocationStopAck,
  SharedLocationChangedEventData,
  SharedLocationEndedEventData,
  SharedLocationSnapshot,
} from './shared-location.js';
// « Tu es où ? » (#23174, #23175) : constantes et types seuls, les schémas restent hors du baril.
export { LOCATION_ASK_TTL_SECONDS, LOCATION_ASK_ANSWERS, LOCATION_ASK_GONE } from './location-ask.js';
export type {
  LocationAskAnswer,
  LocationAskErrorCode,
  LocationAskPosition,
  LocationAskServedPosition,
  LocationAskPayload,
  LocationAskAnswerPayload,
  LocationAsker,
  LocationAskedEventData,
  LocationAskAnsweredEventData,
  LocationAskAck,
  LocationAskAnswerAck,
} from './location-ask.js';
// La fin d'un partage de position portée à l'appareil suspendu (#19463)
export * from './shared-location-live-activity.js';

// ===== LA CAPTURE D'UN CONTENU QUI DISPARAÎT (#9617) =====
export * from './content-capture.js';

// Traduction calculée par un membre et partagée scellée (#9899)
export * from './shared-translation.js';

// ===== CE QUE CHAQUE PERSONNE DE LA LISTE DES VUES A FAIT (#9727) =====
export type { PostViewerEngagement, PostViewerRow } from './publication-viewers.js';
