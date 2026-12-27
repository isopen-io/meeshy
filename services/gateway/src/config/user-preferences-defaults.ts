/**
 * Default values for user preferences
 * These values are returned when a user has no preferences stored yet
 * They are also used as the base for creating new preferences
 */

import { PRIVACY_PREFERENCE_DEFAULTS } from '@meeshy/shared/types/preferences';

// ========== CONVERSATION PREFERENCES DEFAULTS ==========

/**
 * Every user-settable column of `UserConversationPreferences`, so that
 * spreading this constant produces a COMPLETE default snapshot — both for the
 * "no stored row" GET response and for the reset performed by
 * `DELETE /user-preferences/conversations/:id`. `version` is excluded on
 * purpose: it is protocol state (monotonic broadcast sequence), not a user
 * preference, and a reset must never roll it back.
 */
export interface ConversationPreferencesDefaults {
  isPinned: boolean;
  isMuted: boolean;
  mentionsOnly: boolean;
  isArchived: boolean;
  clearHistoryBefore: Date | null;
  tags: string[];
  categoryId: string | null;
  orderInCategory: number | null;
  customName: string | null;
  reaction: string | null;
  /** `ReadingModePreference` (`@meeshy/shared/types/reading-modes`) : `auto` rend la main à l'orchestrateur. */
  readingMode: string;
  /** `ConversationTranslationDisplay` : `inherit` suit le réglage du compte (#26312). */
  translationDisplay: string;
  /** #10631 — fond et accent personnels ; `null` = Signature + accent calculé. Le reset l'efface comme le reste. */
  appearance: null;
}

export const CONVERSATION_PREFERENCES_DEFAULTS: ConversationPreferencesDefaults = {
  isPinned: false,
  isMuted: false,
  mentionsOnly: false,
  isArchived: false,
  clearHistoryBefore: null,
  tags: [],
  categoryId: null,
  orderInCategory: null,
  customName: null,
  reaction: null,
  readingMode: 'auto',
  translationDisplay: 'inherit',
  appearance: null,
};

// ========== COMMUNITY PREFERENCES DEFAULTS ==========

export interface CommunityPreferencesDefaults {
  isPinned: boolean;
  isMuted: boolean;
  isArchived: boolean;
  isHidden: boolean;
  notificationLevel: 'all' | 'mentions' | 'none';
  customName: string | null;
  categoryId: string | null;
  orderInCategory: number | null;
}

export const COMMUNITY_PREFERENCES_DEFAULTS: CommunityPreferencesDefaults = {
  isPinned: false,
  isMuted: false,
  isArchived: false,
  isHidden: false,
  notificationLevel: 'all',
  customName: null,
  categoryId: null,
  orderInCategory: null,
};

// ========== PRIVACY PREFERENCES DEFAULTS ==========

export interface PrivacyPreferencesDefaults {
  // Profile visibility
  showOnlineStatus: boolean;
  showLastSeen: boolean;
  showReadReceipts: boolean;
  showTypingIndicator: boolean;

  // Réciprocité de la source des transferts (opt-out, défaut `true`).
  // N'a JAMAIS eu de ligne kebab-case : elle est postérieure à la fenêtre de
  // janvier 2026, d'où son absence de `PRIVACY_KEY_MAPPING` ci-dessous.
  showForwardSource: boolean;

  // Contact settings
  allowContactRequests: boolean;
  allowGroupInvites: boolean;

  // Qui peut faire SONNER (#8073) — lue par `services/calls/callRingPolicy.ts`.
  // Postérieure à janvier 2026 : aucune ligne kebab-case héritée.
  acceptCallsFromNonContacts: boolean;

  // Data settings
  saveMediaToGallery: boolean;
  allowAnalytics: boolean;

  // Découvrabilité (#8104) — lue par `services/profile-discoverability.ts`.
  // Postérieure à janvier 2026 : aucune ligne kebab-case héritée.
  hideProfileFromSearch: boolean;

  // « Prévenir mes contacts quand je reviens sur Meeshy » (#8285) — lue par
  // `services/notifications/contact-recently-active.ts`. Postérieure à janvier
  // 2026 : aucune ligne kebab-case héritée.
  notifyContactsOnReturn: boolean;

  // « Joindre ma ville à mes publications » — lue par
  // `services/location/postOriginPosition.ts` via `PostService.createPost`.
  attachCityToPublications: boolean;
}

export const PRIVACY_PREFERENCES_DEFAULTS: PrivacyPreferencesDefaults = {
  // Profile visibility - all enabled by default
  showOnlineStatus: true,
  showLastSeen: true,
  showReadReceipts: true,
  showTypingIndicator: true,

  // Réciprocité de la source des transferts : on AUTORISE par défaut — c'est
  // un opt-out. Un défaut `false` masquerait d'un coup la provenance de tous
  // les transferts du parc, la production ne jouant aucune migration.
  showForwardSource: true,

  // Contact settings - all enabled by default
  allowContactRequests: true,
  allowGroupInvites: true,

  // Le défaut DÉCLARÉ par le schéma partagé, lu et non recopié : ce que
  // l'écran montre est ce que la porte obéit.
  acceptCallsFromNonContacts: PRIVACY_PREFERENCE_DEFAULTS.acceptCallsFromNonContacts,

  // Data settings
  saveMediaToGallery: false, // disabled by default for privacy
  allowAnalytics: false, // #4578 — gardée par un consentement, donc jamais vraie par défaut

  // Trouvable par défaut : se cacher est un OPT-IN.
  hideProfileFromSearch: false,

  // Le défaut DÉCLARÉ par le schéma partagé : OPT-OUT, activé tant que
  // l'utilisateur ne l'a pas coupé — un document sans la clé vaut « activé ».
  notifyContactsOnReturn: PRIVACY_PREFERENCE_DEFAULTS.notifyContactsOnReturn,

  // OPT-OUT, annoncé par les CGU : un document sans la clé vaut « activé ».
  attachCityToPublications: PRIVACY_PREFERENCE_DEFAULTS.attachCityToPublications,
};

/**
 * Les huit clés que l'endpoint `/user-preferences/privacy` a écrites en
 * kebab-case du 12 au 18 janvier 2026, avant son retrait sans reprise de
 * données. Cet ensemble est FIGÉ par l'histoire : aucune préférence créée
 * après cette fenêtre n'a de ligne héritée à retrouver.
 *
 * Il ne dit donc PAS quelles clés le serveur obéit — c'est
 * `PRIVACY_PREFERENCES_DEFAULTS` qui le dit. Les avoir confondus a coûté :
 * `privacy-storage` dérivait d'ici les clés qu'il retenait du document JSON,
 * si bien qu'une préférence neuve était écrite, ré-affichée par son écran, et
 * jetée par toutes les portes de diffusion. Voir
 * `__tests__/unit/services/preferences/forward-source-preference-storage.test.ts`.
 */
export type LegacyPrivacyKey = Extract<
  keyof PrivacyPreferencesDefaults,
  | 'showOnlineStatus'
  | 'showLastSeen'
  | 'showReadReceipts'
  | 'showTypingIndicator'
  | 'allowContactRequests'
  | 'allowGroupInvites'
  | 'saveMediaToGallery'
  | 'allowAnalytics'
>;

/**
 * Mapping between camelCase frontend keys and kebab-case database keys
 */
export const PRIVACY_KEY_MAPPING: Record<LegacyPrivacyKey, string> = {
  showOnlineStatus: 'show-online-status',
  showLastSeen: 'show-last-seen',
  showReadReceipts: 'show-read-receipts',
  showTypingIndicator: 'show-typing-indicator',
  allowContactRequests: 'allow-contact-requests',
  allowGroupInvites: 'allow-group-invites',
  saveMediaToGallery: 'save-media-to-gallery',
  allowAnalytics: 'allow-analytics',
};

/**
 * Reverse mapping for database to frontend
 */
export const PRIVACY_KEY_REVERSE_MAPPING: Record<string, LegacyPrivacyKey> = Object.fromEntries(
  Object.entries(PRIVACY_KEY_MAPPING).map(([k, v]) => [v, k as LegacyPrivacyKey])
) as Record<string, LegacyPrivacyKey>;
