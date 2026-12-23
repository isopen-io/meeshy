/**
 * Les métadonnées des notifications de cercle et d'état du téléphone : retour d'un contact,
 * connaissance, batterie, téléphone injoignable, « Tout va bien ? », alerte d'inactivité et partage
 * de position. Elles vivent ici pour que `notification.ts` tienne sous son budget (#4532) ;
 * `notification.ts` les réexporte, rien ne change pour qui les importe.
 */
import type { BringStopReply } from './bring.js';
import type { BaseNotificationMetadata } from './notification-base-metadata.js';

/**
 * Metadata pour contact_recently_active (#8285) — « X était sur Meeshy
 * récemment ». `userId` est la personne revenue : le toucher ouvre son profil.
 * Aucune heure de connexion ne voyage — la notification dit « récemment »,
 * jamais « à 14 h 02 ».
 */
export interface ContactRecentlyActiveNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
}

/**
 * Metadata pour relation_acquaintance (#13932) — la Connaissance née toute seule.
 * `userId` est l'AUTRE personne : le toucher ouvre son profil. Aucun compte
 * d'interactions ne voyage : la notification dit le résultat, pas la mesure.
 */
export interface RelationAcquaintanceNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly relationLevel: 'ACQUAINTANCE';
  readonly origin: 'auto-acquaintance';
}

/**
 * Metadata pour device_battery (#14147) — la batterie d'un Proche ou d'un Sang.
 * `userId` est l'ÉMETTEUR : le toucher ouvre son profil. Seul le palier se range :
 * ni le niveau (il n'est que dans le corps), ni l'appareil, ni l'estimation, ni
 * l'heure du relevé. La ligne expire avec l'état (24 h) : aucun historique.
 */
export interface DeviceBatteryNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly batteryKind: 'critical' | 'probably-off' | 'back-on' | 'charging' | 'recharged' | 'ask' | 'answer';
  /** « Tu as la charge ? » (`batteryKind: 'ask'`) : la demande à laquelle répondre (Oui / Non). */
  readonly askId?: string;
  /** `ask` : le niveau du DEMANDEUR, posé sur son avatar dans la modale. `answer` : celui du destinataire. */
  readonly level?: number;
  readonly charging?: boolean;
  /** `answer` : ce que le destinataire a répondu. */
  readonly answer?: 'yes' | 'no';
}

/**
 * Metadata pour device_unreachable (#18737) — le téléphone d'un Proche ou d'un Sang.
 * `userId` est l'ÉMETTEUR : le toucher ouvre son profil. Seuls le genre et la cause probable se
 * rangent ; l'heure du dernier signe de vie n'est que dans le corps. La ligne expire avec l'état.
 */
export interface DeviceUnreachableNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly reachabilityKind: 'unreachable' | 'reachable';
  readonly cause?: 'battery' | 'network';
}

/**
 * Metadata pour wellness_check (#18738) — adressée à SOI : le toucher, ou l'action « Je vais bien »,
 * répond par `POST /me/wellness/ok`. Rien d'autre ne se range.
 */
export interface WellnessCheckNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'none';
  readonly wellnessCheck: true;
}

/**
 * Metadata pour inactivity_alert (#18738) — `userId` est la personne restée inactive : le toucher
 * ouvre son profil, où la dernière position et la dernière batterie se lisent si elles sont déjà
 * partagées. Ni position ni batterie ne se rangent dans la notification.
 */
export interface InactivityAlertNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly inactivityKind: 'alert' | 'responded';
}

/**
 * Metadata pour location_share_started (#19204). `userId` est l'ÉMETTEUR : le toucher ouvre sa
 * carte. Seule la durée choisie se range : ni position, ni précision, ni autre destinataire.
 * La ligne expire au terme du partage.
 */
export interface LocationShareStartedNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly durationMinutes: number;
}

/**
 * Metadata pour location_share_requested (#19204). `userId` est le DEMANDEUR : le toucher ouvre
 * le partage vers lui. Aucune position ne voyage : il n'en a pas, il en demande une.
 */
export interface LocationShareRequestedNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly requestKind: 'extend' | 'reask';
}

/**
 * Metadata pour location_ask et location_ask_answered (#23174). `userId` est l'AUTRE personne (le
 * demandeur, ou celui qui a répondu) ; `askId` est la cible des actions Oui / Non. Aucune coordonnée.
 */
export interface LocationAskNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly askId?: string;
  readonly answer?: 'yes' | 'no';
}

/**
 * Metadata pour wellbeing_ask, wellbeing_answered, call_ask, call_ask_answered (#25268).
 * `userId` est l'AUTRE personne : le toucher ouvre sa carte, « Appeler » l'appelle. `askId` sert
 * aux actions de la notification de demande. `via: 'bring'` ne s'écrit plus depuis #26042
 * ({@link BringReplyNotificationMetadata}) ; des lignes d'avant le portent encore.
 */
export interface RelationCheckNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly kind: 'wellbeing' | 'call';
  readonly askId?: string;
  readonly answer?: 'fine' | 'available' | 'not-now';
  readonly via?: 'ask' | 'bring';
}

/**
 * Metadata d'une RÉPONSE à un Bring (#26042), de type `wellbeing_answered` : le toucher ouvre la conversation privée
 * (`context.conversationId`), ou la carte de `userId` quand il n'y en a pas. `kind` et `answer` restent pour les
 * clients d'avant, qui lisent « va bien ».
 */
export interface BringReplyNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_conversation' | 'view_profile';
  readonly userId: string;
  readonly kind: 'wellbeing';
  readonly answer?: 'fine';
  readonly via: 'bring';
  readonly bringId: string;
  /** Absente quand la conversation est chiffrée de bout en bout : le serveur n'apprend pas la réponse. */
  readonly reply?: BringStopReply;
}

/**
 * Metadata pour blood_proximity (#20540). `userId` est l'AUTRE Sang : le toucher ouvre sa carte.
 * Seule la distance arrondie à 50 m se range ({@link bloodProximityNotificationMetadata}) : ni
 * coordonnée, ni précision, ni heure du point.
 */
export interface BloodProximityNotificationMetadata extends BaseNotificationMetadata {
  readonly action: 'view_profile';
  readonly userId: string;
  readonly distanceMeters: number;
}
