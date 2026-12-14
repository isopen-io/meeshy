/**
 * Le domaine LOCATION : partage de position en direct — démarrage, mises à
 * jour, arrêt (charges client ET diffusions serveur).
 *
 * @see ../socketio-events.ts — la façade qui garde l'adresse historique.
 */

// ===== LOCATION SHARING EVENTS =====

/** Les réseaux qu'un appareil déclare — la SEULE liste : le schéma de la passerelle en dérive. */
export const LIVE_DEVICE_NETWORKS = ['wifi', 'cellular', 'offline'] as const;

/** Le réseau de l'appareil de l'expéditeur, tel qu'il le déclare. */
export type LiveDeviceNetwork = (typeof LIVE_DEVICE_NETWORKS)[number];

/**
 * L'ÉTAT DU TÉLÉPHONE de l'expéditeur, publié avec sa position en direct
 * (#23812) pour la carte et les stickers vivants.
 *
 * - Chaque champ est optionnel : l'appareil ne publie que ce qu'il sait.
 * - Une mise à jour FUSIONNE : elle remplace les champs qu'elle porte et garde
 *   les autres. Un champ invalide est retiré seul ; il ne refuse jamais la
 *   position qui l'accompagne.
 * - Ce qui part est minimal : la batterie est un entier arrondi par le serveur
 *   au palier de 5 %, jamais au pourcent.
 * - `reportedAtMs` est posé par le SERVEUR à la réception (époque en ms) : un
 *   état resservi garde la date où il a été publié, il ne passe pas pour frais.
 */
export interface LiveDeviceState {
  /** 0 à 100, multiple de 5. */
  readonly battery?: number;
  readonly charging?: boolean;
  readonly network?: LiveDeviceNetwork;
  /** Quand le serveur a reçu ce dernier état ; ignoré s'il vient d'un client. */
  readonly reportedAtMs?: number;
}

export interface LocationLiveStartData {
  readonly conversationId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly durationMinutes: number;
  readonly device?: LiveDeviceState;
}

export interface LocationLiveStartedEventData {
  readonly conversationId: string;
  readonly userId: string;
  readonly username: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly durationMinutes: number;
  readonly expiresAt: Date;
  readonly startedAt: Date;
  /** Le DERNIER état connu de l'appareil, absent si l'expéditeur n'en publie pas. */
  readonly device?: LiveDeviceState;
}

export interface LocationLiveUpdateData {
  readonly conversationId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly altitude?: number;
  readonly accuracy?: number;
  readonly speed?: number;
  readonly heading?: number;
  readonly device?: LiveDeviceState;
}

export interface LocationLiveUpdatedEventData {
  readonly conversationId: string;
  readonly userId: string;
  readonly latitude: number;
  readonly longitude: number;
  readonly altitude?: number;
  readonly accuracy?: number;
  readonly speed?: number;
  readonly heading?: number;
  readonly timestamp: Date;
  /** Le DERNIER état connu : une mise à jour qui n'en porte pas garde le précédent. */
  readonly device?: LiveDeviceState;
}

export interface LocationLiveStopData {
  readonly conversationId: string;
}

export interface LocationLiveStoppedEventData {
  readonly conversationId: string;
  readonly userId: string;
  readonly stoppedAt: Date;
}
