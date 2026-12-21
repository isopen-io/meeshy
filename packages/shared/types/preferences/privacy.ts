/**
 * Privacy Preferences Schema
 * Paramètres de confidentialité et visibilité utilisateur
 */

import { z } from 'zod';

export const PrivacyPreferenceSchema = z.object({
  // Visibilité de l'utilisateur
  showOnlineStatus: z.boolean().default(true),
  showLastSeen: z.boolean().default(true),
  showReadReceipts: z.boolean().default(true),
  showTypingIndicator: z.boolean().default(true),

  // MODE FANTÔME (#25120, directive porteur 2026-12-20) — quatre traces de plus,
  // RÉCIPROQUES. SANS défaut stocké : un défaut écrirait `true` à la première
  // écriture de la catégorie et romprait l'héritage qui reproduit le
  // comportement d'avant (remise ← `showReadReceipts`, présence dans la
  // conversation ← `showOnlineStatus`, consommation d'un média ← lecture).
  // Lues par `sharesTrace` (`utils/trace-visibility.ts`), jamais à la main.
  showDeliveryReceipts: z.boolean().optional(),
  showStoryViews: z.boolean().optional(),
  showConversationPresence: z.boolean().optional(),
  showMediaConsumption: z.boolean().optional(),

  // Réciprocité de la source des transferts — OPT-OUT (défaut `true`).
  // Bilatérale : la source d'un transfert n'est servie que si son AUTEUR et
  // son LECTEUR l'autorisent tous deux. Un seul refus masque, dans les deux
  // sens : qui se cache ne voit pas. Porte le nom de l'auteur d'origine ET
  // celui du groupe public source.
  // Règle : `packages/shared/utils/forward-source-visibility.ts`.
  showForwardSource: z.boolean().default(true),

  // Contrôle des communications
  allowContactRequests: z.boolean().default(true),
  allowGroupInvites: z.boolean().default(true),
  // « Appels hors contacts » — OPT-OUT (défaut `true`) : tout le monde peut
  // faire sonner, seul celui qui coupe le réglage ne sonne que pour ses amis
  // acceptés. Porte de sonnerie : `services/gateway/src/services/calls/callRingPolicy.ts`.
  acceptCallsFromNonContacts: z.boolean().default(true),
  // Clé RETIRÉE (#8073) : les `false` qu'elle porte n'ont jamais été un choix —
  // la bascule iOS était grisée et la synchronisation du bloc entier écrivait le
  // défaut. Encore acceptée pour que les applications déjà publiées, qui la
  // soumettent dans chaque bloc `privacy`, ne soient pas refusées par la
  // validation stricte ; plus aucun code ne la lit.
  allowCallsFromNonContacts: z.boolean().optional(),

  // Données et analytics
  saveMediaToGallery: z.boolean().default(false),
  /**
   * `false` par défaut depuis #4578, et ce n'est pas un durcissement gratuit.
   *
   * Cette préférence est GARDÉE par `analyticsConsentAt`
   * (`ConsentValidationService.validatePrivacyPreferences`) — un consentement
   * DÉDIÉ depuis #4709 (2026-09-02), enfant direct de `dataProcessingConsentAt`
   * dans `CONSENT_PARENT` (`@meeshy/shared/types/consents`), et plus une
   * simple retombée du consentement général : le porteur a tranché que
   * « le consentement à l'analytique est REQUIS », distinctement. Elle n'a
   * toujours AUCUN lecteur d'usage dans le dépôt — mesuré : hors schémas,
   * tests et interface, les seules occurrences sont la garde elle-même. Sa
   * valeur stockée est donc la seule chose qui existe, et un défaut `true`
   * faisait affirmer par le système, pour un compte qui n'a rien consenti,
   * exactement ce que la garde refuse. L'état PAR DÉFAUT violait le modèle de
   * consentement.
   *
   * Conséquence directe, mesurée sur staging : la catégorie `privacy`
   * était INACCESSIBLE à un compte neuf — un `PATCH {"profileVisibility":"private"}` était
   * refusé en nommant ce champ-ci.
   *
   * Un consentement s'accorde, il ne se présume pas : c'est aussi ce que le
   * RGPD attend d'un traitement analytique.
   */
  allowAnalytics: z.boolean().default(false),
  shareUsageData: z.boolean().default(false),

  // Blocage et filtrage
  blockScreenshots: z.boolean().default(false),
  hideProfileFromSearch: z.boolean().default(false),
  // « Prévenir mes contacts quand je reviens sur Meeshy » (#8285) — OPT-OUT
  // (défaut `true`, décision porteur 2026-09-27). Coupé, ou `showOnlineStatus`
  // coupé, rien ne part. Lue par `services/gateway/…/contact-recently-active.ts`.
  notifyContactsOnReturn: z.boolean().default(true),
  // « Joindre ma ville à mes publications » — OPT-OUT (défaut `true`, annoncé par
  // les CGU § « Localisation des publications »). La ville d'origine (grille
  // ~10 km, jamais la position précise) accompagne chaque publication et la place
  // sur la carte quand l'auteur ne nomme aucun lieu. Lue par
  // `services/gateway/…/location/postOriginPosition.ts`.
  attachCityToPublications: z.boolean().default(true),
  // « Laisser Meeshy créer des Connaissances automatiquement » (#14406, RGPD
  // art. 21). SANS défaut : il dépend de l'âge déclaré (activé pour un majeur
  // ou un âge inconnu, désactivé pour un mineur déclaré) et se résout à la
  // lecture par `autoAcquaintanceEnabled` (`utils/auto-acquaintance-preference.ts`).
  // Un client ne l'envoie que si l'utilisateur l'a réglé.
  autoAcquaintance: z.boolean().optional(),
  // « Montrer mes chiffres à mes Proches » (#19371) — messages et traductions sur
  // ma fiche, vus du Proche et au-dessus. SANS défaut stocké : l'absence de choix
  // se lit par `profileFiguresShared` (`utils/profile-figures.ts`).
  showProfileFigures: z.boolean().optional(),

  // Encryption et sécurité
  encryptionPreference: z.enum(['disabled', 'optional', 'always']).default('optional'),
  autoEncryptNewConversations: z.boolean().default(false),
  showEncryptionStatus: z.boolean().default(true),
  warnOnUnencrypted: z.boolean().default(false),

  /**
   * Le canal de COMPATIBILITÉ ASCENDANTE, déclaré (#4589).
   *
   * Les sept blocs de préférences du SDK iOS le portent
   * (`PreferenceModels.swift`), et iOS encode le bloc ENTIER comme corps de
   * requête (`UserPreferencesManager`, `try encoder.encode(privacy)`). Il
   * arrivait donc sur chaque écriture, et le mode *strip* de Zod le retirait :
   * mesuré sur staging le 2026-08-31, un `PATCH {"extras":{"sonde":"4589"}}`
   * rendait `success: true` et la relecture ne rendait RIEN. Le canal de
   * compatibilité ascendante d'iOS n'a jamais fonctionné.
   *
   * Le déclarer a deux effets, et le second est celui qui compte : il rend au
   * client son aller-retour, et il permet à la frontière de REFUSER tout le
   * reste (`.strict()` dans `submittedFrom`) sans casser les trois clients.
   * Une porte de sortie nommée est ce qui autorise à fermer les autres.
   *
   * Facultatif et SANS défaut : il ne doit apparaître dans un document servi
   * que si quelque chose y a été stocké — sinon les sept catégories gagneraient
   * un `extras: {}` que ni le web ni Android n'attendent.
   */
  extras: z.record(z.string(), z.unknown()).optional(),
});

export type PrivacyPreference = z.infer<typeof PrivacyPreferenceSchema>;

export const PRIVACY_PREFERENCE_DEFAULTS: PrivacyPreference = {
  showOnlineStatus: true,
  showLastSeen: true,
  showReadReceipts: true,
  showTypingIndicator: true,
  showForwardSource: true,
  allowContactRequests: true,
  allowGroupInvites: true,
  acceptCallsFromNonContacts: true,
  saveMediaToGallery: false,
  allowAnalytics: false,
  shareUsageData: false,
  blockScreenshots: false,
  hideProfileFromSearch: false,
  notifyContactsOnReturn: true,
  attachCityToPublications: true,
  encryptionPreference: 'optional',
  autoEncryptNewConversations: false,
  showEncryptionStatus: true,
  warnOnUnencrypted: false
};
