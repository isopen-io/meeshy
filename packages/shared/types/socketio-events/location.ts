/**
 * Le domaine LOCATION : partage de position en direct — démarrage, mises à
 * jour, arrêt (charges client ET diffusions serveur).
 *
 * @see ../socketio-events.ts — la façade qui garde l'adresse historique.
 */

// ===== LOCATION SHARING EVENTS =====

/** Le réseau de l'appareil de l'expéditeur, tel qu'il le déclare. */
export type LiveDeviceNetwork = 'wifi' | 'cellular' | 'offline';

/**
 * L'ÉTAT DU TÉLÉPHONE de l'expéditeur, publié avec sa position en direct
 * (#23812) pour la carte et les stickers vivants. Chaque champ est optionnel :
 * l'appareil ne publie que ce qu'il sait. Ce qui part est minimal — la batterie
 * par paliers de 5 %, arrondie par le serveur, jamais au pourcent.
 */
export interface LiveDeviceState {
  /** 0 à 100, multiple de 5. */
  readonly battery?: number;
  readonly charging?: boolean;
  readonly network?: LiveDeviceNetwork;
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
