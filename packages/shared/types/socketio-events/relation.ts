/**
 * Le domaine RELATION : le lien entre deux personnes monte, et le rituel du Sang
 * (#13933, cercles de proximité). Noms : `relation-event-names.ts`.
 *
 * Chaque charge nomme `userId` = l'AUTRE personne, du point de vue du destinataire
 * (le serveur émet une charge par destinataire). Aucune charge ne porte de nom, de
 * présence ni de cool-down : le client hydrate la personne par ses propres caches.
 *
 * @see ../socketio-events.ts — la façade qui garde l'adresse historique.
 */
import type { RelationLevel } from '../relation.js';

/** Les trois temps du rituel (corps de `POST /relations/:userId/ritual`). */
export const RELATION_RITUAL_PHASES = ['start', 'hold', 'confirm'] as const;
export type RelationRitualPhase = (typeof RELATION_RITUAL_PHASES)[number];

/**
 * Les quatre partages que le rituel OUVRE pour les deux membres : titre d'écoute, position
 * en direct, historique de position, alerte de proximité. Ils ne se refusent plus un à un
 * au rituel : entrer en Sang vaut accord à tout ce que le Sang ouvre (décision porteur du
 * 2026-12-21, #25261). Le corps à quatre booléens qu'envoient les anciens clients ne scelle
 * plus rien, quelles que soient ses valeurs (`409 RELATION_RITUAL_INVALID`).
 */
export const RELATION_RITUAL_CONSENT_KEYS = ['listeningTitle', 'locationLive', 'locationHistory', 'locationProximity'] as const;
export type RelationRitualConsentKey = (typeof RELATION_RITUAL_CONSENT_KEYS)[number];
export type RelationRitualConsents = Readonly<Record<RelationRitualConsentKey, boolean>>;

/**
 * L'accord UNIQUE au palier Sang (#20362, directive porteur du 2026-11-22) : le rituel ne demande
 * plus quatre interrupteurs mais « j'accepte ce que le Sang ouvre », à la version de la liste qu'on
 * m'a montrée (`BLOOD_BUNDLE_VERSION`, `@meeshy/shared/utils/blood-bundle`). C'est la SEULE
 * confirmation qui scelle un Sang (#25261) : l'accord enregistré est la preuve de la liste
 * montrée, et le corps à quatre booléens (`RelationRitualConsents`) vient de clients qui ne la
 * montrent pas.
 */
export type RelationRitualBundleConsent = { readonly acceptsBloodBundle: true; readonly version: string };
export type RelationRitualConfirmation = RelationRitualConsents | RelationRitualBundleConsent;

export interface RelationLevelRaisedEventData {
  readonly userId: string;
  readonly level: RelationLevel;
  readonly at: string;
}

/**
 * `relation:level-lowered` (#19366) — à la room de L'ACTEUR seulement. `userId` est
 * l'autre ; `grantedByMe` mon nouvel accord ; `effectiveLevel` le lien qui en résulte.
 * Ni cool-down, ni accord de l'autre : ce que mes autres appareils savent déjà lire.
 *
 * Les deux niveaux sont la valeur SERVIE, jamais la ligne brute (#20668, #20679) : vers un
 * compte inutilisable (inactif, supprimé en attente de purge, désactivé), ils valent la vue
 * fermée que rend `GET /relations/:userId` — `PUBLIC` — comme la réponse HTTP de la baisse.
 * Un client les recopie tels quels : il ne reconstitue pas un accord que le serveur a fermé.
 */
export interface RelationLevelLoweredEventData {
  readonly userId: string;
  readonly grantedByMe: RelationLevel;
  readonly effectiveLevel: RelationLevel;
  readonly at: string;
}

/** `user:blocked-by-me` / `user:unblocked-by-me` (#19366) — à la room de L'ACTEUR seulement. */
export interface UserBlockedByMeEventData {
  readonly userId: string;
  readonly at: string;
}

/**
 * La famille de réglages par personne qu'un appareil relit à `relation:settings-changed` (#19397) :
 * `person` → `GET /relations/:userId/settings`, `battery` → `GET /relations/:userId/battery/settings`,
 * `phone-reachability` → `GET /relations/:userId/phone-reachability/settings`.
 */
export const RELATION_SETTINGS_SCOPES = ['person', 'battery', 'phone-reachability'] as const;
export type RelationSettingsScope = (typeof RELATION_SETTINGS_SCOPES)[number];

/**
 * `relation:settings-changed` (#19397) — à la room de L'ACTEUR seulement, après une écriture
 * ACCEPTÉE d'un réglage par personne. `userId` est l'autre. La charge ne porte AUCUNE valeur de
 * réglage : chaque appareil relit la route de `scope`, qui reste la seule source.
 */
export interface RelationSettingsChangedEventData {
  readonly userId: string;
  readonly scope: RelationSettingsScope;
  readonly at: string;
}

export interface RelationRitualStartedEventData {
  readonly token: string;
  readonly userId: string;
  readonly requestId: string;
  readonly expiresAt: string;
  readonly holdWindowMs: number;
}

/** `held` : a tenu l'écran · `confirmed` : a confirmé · `lapsed` : a lâché, le rituel est abandonné. */
export type RelationRitualStage = 'held' | 'confirmed' | 'lapsed';

export interface RelationRitualProgressEventData {
  readonly token: string;
  readonly userId: string;
  readonly stage: RelationRitualStage;
}

export interface RelationRitualCompletedEventData {
  readonly token: string;
  readonly userId: string;
  readonly level: RelationLevel;
  readonly at: string;
}
