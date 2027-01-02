/**
 * Les émissions du LIEN entre deux personnes (#13933) : un niveau monté, et les
 * temps du rituel du Sang. Une charge PAR destinataire — chacune nomme l'AUTRE.
 *
 * Aucune émission de baisse, de sortie, de refus ni de blocage ne part vers
 * l'AUTRE, et c'est volontaire (RG-07) : le silence est une propriété du module,
 * pas de ses appelants. Les émissions « by-me » (#19366) n'ont qu'une adresse,
 * la room de l'ACTEUR — ses autres appareils — et leur signature ne prend même
 * pas l'identifiant d'une seconde room. Même patron que `emitMentionCreated.ts` : un `io` optionnel, jamais
 * d'échec — un événement temps réel ne fait pas échouer le geste qu'il annonce.
 */
import {
  ROOMS,
  SERVER_EVENTS,
  type RelationLevelLoweredEventData,
  type RelationSettingsScope,
  type RelationRitualProgressEventData,
  type RelationRitualStartedEventData,
} from '@meeshy/shared/types/socketio-events';
import type { RelationLevel } from '@meeshy/shared/types/relation';
import type { ServerEmitIO } from './serverEmit';

/** La porte d'émission du contrat (`serverEmit.ts`) : le couple (événement, charge) est celui des types partagés. */
export type RelationIo = ServerEmitIO;

export type RelationFastify = {
  readonly socketIOHandler?: { getManager?: () => { getIO?: () => RelationIo | undefined } | null | undefined } | null;
};

export const relationIoOf = (fastify: RelationFastify): RelationIo | undefined =>
  fastify.socketIOHandler?.getManager?.()?.getIO?.();

/** Un événement temps réel ne fait jamais échouer le geste qu'il annonce. */
const safely = (send: () => void): void => {
  try {
    send();
  } catch {
    /* le geste est déjà committé */
  }
};

/** Aux DEUX : chacun reçoit l'identifiant de l'autre. */
export function emitRelationLevelRaised(io: RelationIo | undefined, params: { userA: string; userB: string; level: RelationLevel; at: Date }): void {
  const at = params.at.toISOString();
  safely(() => io?.to(ROOMS.user(params.userA)).emit(SERVER_EVENTS.RELATION_LEVEL_RAISED, { userId: params.userB, level: params.level, at }));
  safely(() => io?.to(ROOMS.user(params.userB)).emit(SERVER_EVENTS.RELATION_LEVEL_RAISED, { userId: params.userA, level: params.level, at }));
}

/** À l'ACTEUR seul (#19366) : ses autres appareils relisent le lien baissé. Jamais à l'autre (RG-07). */
export function emitRelationLevelLowered(
  io: RelationIo | undefined,
  params: { actorId: string; otherId: string; grantedByMe: RelationLevelLoweredEventData['grantedByMe']; effectiveLevel: RelationLevelLoweredEventData['effectiveLevel']; at: Date },
): void {
  const payload: RelationLevelLoweredEventData = {
    userId: params.otherId, grantedByMe: params.grantedByMe, effectiveLevel: params.effectiveLevel, at: params.at.toISOString(),
  };
  safely(() => io?.to(ROOMS.user(params.actorId)).emit(SERVER_EVENTS.RELATION_LEVEL_LOWERED, payload));
}

/** À l'ACTEUR seul (#19366) : ses autres appareils posent ou retirent le blocage. Jamais au bloqué. */
export function emitBlockedByMe(io: RelationIo | undefined, params: { actorId: string; otherId: string; blocked: boolean; at: Date }): void {
  const event = params.blocked ? SERVER_EVENTS.USER_BLOCKED_BY_ME : SERVER_EVENTS.USER_UNBLOCKED_BY_ME;
  safely(() => io?.to(ROOMS.user(params.actorId)).emit(event, { userId: params.otherId, at: params.at.toISOString() }));
}

/**
 * À l'ACTEUR seul (#19397) : ses autres appareils relisent les réglages de `scope` pour cette
 * personne. Aucune valeur de réglage dans la charge ; jamais à l'autre — un retrait ne le prévient pas.
 */
export function emitRelationSettingsChanged(io: RelationIo | undefined, params: { actorId: string; otherId: string; scope: RelationSettingsScope; at: Date }): void {
  safely(() => io?.to(ROOMS.user(params.actorId)).emit(SERVER_EVENTS.RELATION_SETTINGS_CHANGED, { userId: params.otherId, scope: params.scope, at: params.at.toISOString() }));
}

export function emitRitualStarted(io: RelationIo | undefined, params: { toUserId: string; fromUserId: string } & Omit<RelationRitualStartedEventData, 'userId'>): void {
  const { toUserId, fromUserId, ...rest } = params;
  safely(() => io?.to(ROOMS.user(toUserId)).emit(SERVER_EVENTS.RELATION_RITUAL_STARTED, { ...rest, userId: fromUserId }));
}

export function emitRitualProgress(io: RelationIo | undefined, params: { toUserId: string; fromUserId: string } & Omit<RelationRitualProgressEventData, 'userId'>): void {
  const { toUserId, fromUserId, ...rest } = params;
  safely(() => io?.to(ROOMS.user(toUserId)).emit(SERVER_EVENTS.RELATION_RITUAL_PROGRESS, { ...rest, userId: fromUserId }));
}

export function emitRitualCompleted(io: RelationIo | undefined, params: { userA: string; userB: string; token: string; level: RelationLevel; at: Date }): void {
  const at = params.at.toISOString();
  safely(() => io?.to(ROOMS.user(params.userA)).emit(SERVER_EVENTS.RELATION_RITUAL_COMPLETED, { token: params.token, userId: params.userB, level: params.level, at }));
  safely(() => io?.to(ROOMS.user(params.userB)).emit(SERVER_EVENTS.RELATION_RITUAL_COMPLETED, { token: params.token, userId: params.userA, level: params.level, at }));
}
