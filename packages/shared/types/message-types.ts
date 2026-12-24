 /**
 * Types de messages unifiés pour Meeshy
 * Architecture simplifiée avec 2 types principaux :
 * 1. GatewayMessage - Messages retournés par la Gateway
 * 2. UIMessage - Messages avec détails visuels pour BubbleMessage
 */

import type { MessageType } from './socketio-events.js';
import type { Participant } from './participant.js';
import type { CallSummaryMetadata } from '../utils/call-summary.js';

// ===== 1. MESSAGES GATEWAY (API/Backend) =====

/**
 * Modèles de traduction supportés
 */
export type TranslationModel = 'basic' | 'medium' | 'premium';

/**
 * Statuts de traduction dans l'UI
 * Named UITranslationStatus to avoid conflict with TranslationStatus in status-types.ts
 */
export type UITranslationStatus = 'pending' | 'translating' | 'completed' | 'failed';

/**
 * Type de base pour toutes les réponses de traduction
 * Aligned with schema.prisma MessageTranslation
 * Canonical definition - includes encryption fields for secure conversations
 */
export interface MessageTranslation {
  readonly id: string;
  readonly messageId: string;
  readonly targetLanguage: string;
  readonly translatedContent: string;
  readonly translationModel: TranslationModel;
  readonly confidenceScore?: number;
  readonly createdAt: Date;
  readonly updatedAt?: Date;

  // Encryption fields for secure conversations (server/hybrid modes)
  readonly isEncrypted?: boolean;
  readonly encryptionKeyId?: string;
  readonly encryptionIv?: string;
  readonly encryptionAuthTag?: string;

  // Derived/optional fields
  readonly sourceLanguage?: string;
  readonly cached?: boolean;
  readonly cacheKey?: string;
}

/**
 * Statut de lecture/réception par utilisateur (aligné avec Prisma MessageStatusEntry)
 *
 * AUCUNE liste de messages ne sert cette forme. `include_status=true` ne l'a
 * jamais rendue : le schéma de sortie ne déclare pas `statusEntries`, et
 * fast-json-stringify retire ce qu'il ne déclare pas. Le détail nominatif se
 * lit sur `GET /conversations/:id/statuses`, qui applique le gate
 * `showReadReceipts` — ce qu'une liste de messages ne faisait pas.
 */
export interface MessageStatusEntry {
  readonly id: string;
  readonly messageId: string;
  readonly conversationId: string;
  readonly participantId: string;

  // Statuts de livraison
  readonly deliveredAt?: Date;
  readonly receivedAt?: Date;
  readonly readAt?: Date;

  // Détails de lecture (analytics)
  readonly readDurationMs?: number;
  readonly readDevice?: 'ios' | 'android' | 'web' | 'desktop';
  readonly clientVersion?: string;

  // View-once
  readonly viewedOnceAt?: Date;
  readonly revealedAt?: Date;

  // Timestamps
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/**
 * Progression de consommation média d'un participant sur un attachement précis,
 * exposée dans le détail de statut d'un message (`getMessageReadStatus`).
 *
 * Permet à l'auteur de voir jusqu'où CHAQUE autre participant a écouté un audio
 * ou regardé une vidéo (position en ms + complétion), au-delà de l'agrégat
 * « écouté par tous ». Aligné avec Prisma `AttachmentStatusEntry`.
 *
 * Visibilité : exposé au même titre que les accusés de réception/lecture
 * (`receivedBy`/`readBy`) — pas de filtre de confidentialité supplémentaire.
 *
 * @see schema.prisma — model AttachmentStatusEntry
 */
export interface MessageAttachmentConsumptionParticipant {
  readonly participantId: string;
  readonly displayName: string;
  readonly avatarURL: string | null;
  /** Dernière position de lecture audio (ms), null si jamais écouté */
  readonly lastPlayPositionMs: number | null;
  /** Audio écouté jusqu'au bout */
  readonly listenedComplete: boolean;
  /** Dernière position de visionnage vidéo (ms), null si jamais regardé */
  readonly lastWatchPositionMs: number | null;
  /** Vidéo regardée jusqu'au bout */
  readonly watchedComplete: boolean;
}

/**
 * Consommation média par attachement, regroupée par participant.
 * @see schema.prisma — model AttachmentStatusEntry
 */
export interface MessageAttachmentConsumption {
  readonly attachmentId: string;
  readonly participants: ReadonlyArray<MessageAttachmentConsumptionParticipant>;
}

/**
 * Message retourné par la Gateway
 * Aligné avec le modèle Prisma Message
 *
 * Utilisé pour :
 * - Réception de nouveaux messages via Socket.IO
 * - Chargement de messages d'une conversation
 * - Réponses API
 */
export interface GatewayMessage {
  // ===== IDENTIFIANTS =====
  readonly id: string;
  readonly conversationId: string;
  readonly senderId: string;

  // ===== CONTENU =====
  readonly content: string;
  readonly originalLanguage: string;
  readonly messageType: MessageType;
  readonly messageSource?: 'user' | 'system' | 'ads' | 'app' | 'agent' | 'authority';
  /** #21177 — comment le texte est né ; absent = inconnu (aucun marqueur). @see ./content-origin.ts */
  readonly origin?: string;

  // ===== ÉDITION/SUPPRESSION =====
  readonly isEdited: boolean;
  readonly editedAt?: Date;
  readonly deletedAt?: Date;

  // ===== REPLY/FORWARD =====
  readonly replyToId?: string;
  /** ID du post cité (status/story/reel/post) quand le message répond à un post. Snapshot figé dans `metadata.postReplyTo`. @see schema.prisma */
  readonly storyReplyToId?: string;
  readonly forwardedFromId?: string;
  readonly forwardedFromConversationId?: string;

  // ===== VIEW-ONCE / BLUR / EXPIRATION =====
  /** Message visible une seule fois (disparaît après lecture) */
  readonly isViewOnce?: boolean;
  /** Nombre max de lecteurs uniques (null = tous les membres) */
  readonly maxViewOnceCount?: number;
  /** Destinataires ACTIFS (auteur exclu) qui ont ouvert la vue unique (#7578) */
  readonly viewOnceCount?: number;
  /** Vue unique (#7578) : CE lecteur l'a déjà ouverte — le contenu n'est plus servi */
  readonly consumedByMe?: boolean;
  /** Vue unique (#7578) : tous les destinataires actifs l'ont ouverte — ne retire jamais la bulle */
  readonly isFullyConsumed?: boolean;
  /** Contenu flouté jusqu'à ce que l'utilisateur clique */
  readonly isBlurred?: boolean;
  /** Bitfield for message effects (lifecycle, appearance, persistent) */
  readonly effectFlags?: number;
  /**
   * Échéance SERVIE À CE LECTEUR pour un éphémère (#7451) : `D(lecteur)` pour un
   * destinataire, la plus tardive des `D` connues pour l'expéditeur, absente
   * tant qu'aucun décompte n'a démarré. Ce n'est PAS la colonne `Message.expiresAt`,
   * qui porte l'heure interne de destruction. Pour un message non éphémère,
   * c'est la grâce de vue unique, inchangée.
   */
  readonly expiresAt?: Date;
  /**
   * Durée d'un message éphémère, en secondes (#7451).
   *
   * Servie PARTOUT — REST, `message:new`, push — parce qu'elle est la même pour
   * tout le monde. `expiresAt`, lui, est par lecteur et n'accompagne jamais une
   * diffusion de room : un client qui reçoit la durée sans échéance décompte
   * depuis SA réception locale.
   */
  readonly ephemeralDuration?: number;
  /** #26334 — durée de vie gravée à l'envoi (réglage de la conversation), en secondes. */
  readonly lifetimeSeconds?: number | null;
  /**
   * #26334 — échéance COMMUNE à tous, distincte de {@link expiresAt} : passé ce
   * moment, le message n'est plus servi. Absente ou `null` avec une
   * `lifetimeSeconds` : le minuteur attend la réception (conversation directe).
   */
  readonly lifetimeEndsAt?: Date | null;

  // ===== ÉPINGLAGE =====
  /** Date à laquelle le message a été épinglé (null = non épinglé) */
  readonly pinnedAt?: Date;
  /** ID de l'utilisateur qui a épinglé le message */
  readonly pinnedBy?: string;

  // ===== STATUTS AGRÉGÉS (dénormalisés pour performance) =====
  /** Date de livraison à TOUS les participants */
  readonly deliveredToAllAt?: Date;
  /** Date de lecture par TOUS les participants */
  readonly readByAllAt?: Date;
  /** Nombre de participants ayant reçu le message */
  readonly deliveredCount?: number;
  /** Nombre de participants ayant lu le message */
  readonly readCount?: number;

  // ===== RÉACTIONS (dénormalisées pour performance) =====
  /** Comptage des réactions par emoji: { "❤️": 5, "👍": 3, "🔥": 1 } */
  readonly reactionSummary?: Record<string, number>;
  /** Nombre total de réactions */
  readonly reactionCount?: number;
  /** Emojis auxquels l'utilisateur connecté a réagi (pour affichage instantané sans sync) */
  readonly currentUserReactions?: readonly string[];

  // ===== CHIFFREMENT (E2EE) =====
  readonly isEncrypted?: boolean;
  readonly encryptionMode?: 'e2ee' | 'server' | 'hybrid';

  // ===== MÉTADONNÉES STRUCTURÉES (par type de message) =====
  /**
   * Structured, type-specific payload. For call-summary system messages
   * (`messageSource === 'system'`) this is a {@link CallSummaryMetadata} the
   * client renders into a rich, actionable call bubble. Loosely typed so other
   * structured-message kinds can reuse the field. @see utils/call-summary.ts
   */
  readonly metadata?: CallSummaryMetadata | Record<string, unknown>;

  // ===== TIMESTAMPS =====
  readonly createdAt: Date;
  readonly updatedAt?: Date;

  // ===== RELATIONS =====
  /** Sender resolved as unified Participant */
  readonly sender?: Participant;
  /** Traductions disponibles (optionnel: include_translations=true) */
  readonly translations?: readonly MessageTranslation[];
  /** Message de réponse référencé */
  readonly replyTo?: GatewayMessage;
  /** #9915 — sur un message CITÉ : nombre total de photos et vidéos (les pièces servies sont plafonnées à quatre). */
  readonly visualAttachmentCount?: number;
  /** Réactions (optionnel: include_reactions=true) */
  readonly reactions?: readonly MessageReaction[];
  /** Pièces jointes */
  readonly attachments?: readonly MessageAttachment[];
  /**
   * Statuts par utilisateur — jamais peuplé par une liste de messages (voir
   * `MessageStatusEntry`). Les coches se peignent avec `deliveredCount` /
   * `readCount` / `recipientCount`, qui eux appliquent le gate d'opt-out.
   */
  readonly statusEntries?: readonly MessageStatusEntry[];
}

/**
 * Réaction sur un message
 */
export interface MessageReaction {
  readonly id: string;
  readonly messageId: string;
  readonly participantId: string;
  readonly emoji: string;
  readonly createdAt: Date;
}

/**
 * Pièce jointe d'un message
 */
export interface MessageAttachment {
  readonly id: string;
  readonly messageId: string;
  readonly type: 'image' | 'video' | 'audio' | 'file' | 'location';
  readonly url: string;
  readonly filename?: string;
  readonly mimeType?: string;
  readonly size?: number;
  readonly metadata?: Record<string, unknown>;
  readonly createdAt: Date;
}

// ===== 2. MESSAGES UI (Interface utilisateur) =====

/**
 * État de traduction pour l'interface utilisateur
 */
export interface UITranslationState {
  readonly language: string;           // Langue cible
  readonly content: string;           // Contenu traduit
  readonly status: UITranslationStatus;
  readonly timestamp: Date;
  readonly confidence?: number;       // Score de confiance 0-1
  readonly model?: TranslationModel;
  readonly error?: string;           // Message d'erreur si échec
  readonly fromCache: boolean;       // Indique si traduit depuis le cache
}

/**
 * Statut de lecture pour un utilisateur
 */
export interface ReadStatus {
  readonly userId: string;
  readonly readAt?: Date;
  readonly receivedAt?: Date;
}

/**
 * Message enrichi pour l'interface utilisateur
 * Utilisé par BubbleMessage pour affichage avec états visuels
 */
export interface UIMessage extends GatewayMessage {
  // ===== ÉTATS VISUELS =====
  
  // Traductions avec états UI
  readonly uiTranslations: readonly UITranslationState[];
  
  // États de traduction en cours par langue
  readonly translatingLanguages: readonly string[];
  
  // Affichage actuel
  readonly currentDisplayLanguage: string;
  readonly showingOriginal: boolean;
  
  // ===== MÉTADONNÉES UI =====
  
  // Contenu original conservé
  readonly originalContent: string;
  
  // Statuts de lecture (pour conversations de groupe)
  readonly readStatus?: readonly ReadStatus[];
  
  // Localisation (pour messages géolocalisés)
  readonly location?: string;
  
  // ===== ACTIONS DISPONIBLES =====
  
  // Actions possibles selon les permissions
  readonly canEdit: boolean;
  readonly canDelete: boolean;
  readonly canTranslate: boolean;
  readonly canReply: boolean;
}

// ===== UTILITAIRES DE CONVERSION =====

/**
 * Convertit un GatewayMessage en UIMessage
 */
export function gatewayToUIMessage(
  gatewayMessage: GatewayMessage,
  userLanguage: string,
  userPermissions?: {
    canEdit?: boolean;
    canDelete?: boolean;
    canTranslate?: boolean;
    canReply?: boolean;
  }
): UIMessage {
  // Convertir les traductions Gateway en états UI (gère le cas où translations est undefined)
  const uiTranslations: UITranslationState[] = (gatewayMessage.translations ?? []).map(t => ({
    language: t.targetLanguage,
    content: t.translatedContent,
    status: 'completed' as const,
    timestamp: t.createdAt,
    confidence: t.confidenceScore,
    model: t.translationModel,
    fromCache: t.cached ?? false
  }));

  return {
    ...gatewayMessage,
    uiTranslations,
    translatingLanguages: [],
    currentDisplayLanguage: userLanguage,
    showingOriginal: gatewayMessage.originalLanguage === userLanguage,
    originalContent: gatewayMessage.content,
    canEdit: userPermissions?.canEdit ?? false,
    canDelete: userPermissions?.canDelete ?? false,
    canTranslate: userPermissions?.canTranslate ?? true,
    canReply: userPermissions?.canReply ?? true
  };
}

/**
 * Ajoute un état de traduction en cours à un UIMessage
 */
export function addTranslatingState(
  message: UIMessage,
  targetLanguage: string
): UIMessage {
  const translatingLanguages = message.translatingLanguages.includes(targetLanguage)
    ? message.translatingLanguages
    : [...message.translatingLanguages, targetLanguage];

  // Ajouter ou mettre à jour l'état UI
  const uiTranslations = [...message.uiTranslations];
  const existingIndex = uiTranslations.findIndex(t => t.language === targetLanguage);

  if (existingIndex >= 0) {
    const existing = uiTranslations[existingIndex];
    if (existing) {
      uiTranslations[existingIndex] = {
        language: existing.language,
        content: existing.content,
        timestamp: existing.timestamp,
        fromCache: existing.fromCache,
        status: 'translating',
        confidence: existing.confidence,
        model: existing.model,
        error: existing.error
      };
    }
  } else {
    uiTranslations.push({
      language: targetLanguage,
      content: '',
      status: 'translating',
      timestamp: new Date(),
      fromCache: false
    });
  }

  return {
    ...message,
    translatingLanguages,
    uiTranslations
  };
}

/**
 * Résultat de traduction
 */
export interface TranslationResult {
  readonly content?: string;
  readonly status: 'completed' | 'failed';
  readonly error?: string;
  readonly confidence?: number;
  readonly model?: TranslationModel;
  readonly fromCache?: boolean;
}

/**
 * Met à jour le résultat d'une traduction dans un UIMessage
 */
export function updateTranslationResult(
  message: UIMessage,
  targetLanguage: string,
  result: TranslationResult
): UIMessage {
  const translatingLanguages = message.translatingLanguages.filter(l => l !== targetLanguage);

  const uiTranslations = message.uiTranslations.map(t => {
    if (t.language === targetLanguage) {
      return {
        language: t.language,
        content: result.content || t.content,
        status: result.status,
        timestamp: new Date(),
        fromCache: result.fromCache ?? false,
        confidence: result.confidence ?? t.confidence,
        model: result.model ?? t.model,
        error: result.error
      };
    }
    return t;
  });

  return {
    ...message,
    translatingLanguages,
    uiTranslations
  };
}

/**
 * Obtient le contenu à afficher selon la langue
 */
export function getDisplayContent(message: UIMessage): string {
  if (message.showingOriginal) {
    return message.originalContent;
  }

  const translation = message.uiTranslations.find(
    t => t.language === message.currentDisplayLanguage && t.status === 'completed'
  );

  return translation?.content || message.originalContent;
}

/**
 * Vérifie si une traduction est en cours pour une langue
 */
export function isTranslating(message: UIMessage, targetLanguage: string): boolean {
  return message.translatingLanguages.includes(targetLanguage);
}

/**
 * Vérifie si une traduction est disponible pour une langue
 */
export function hasTranslation(message: UIMessage, targetLanguage: string): boolean {
  return message.uiTranslations.some(
    t => t.language === targetLanguage && t.status === 'completed'
  );
}

// ===== TYPES D'EXPORT =====

// Types legacy pour compatibilité (à supprimer progressivement)
export type Message = GatewayMessage;
export type MessageWithTranslations = GatewayMessage;
export type BubbleStreamMessage = UIMessage;