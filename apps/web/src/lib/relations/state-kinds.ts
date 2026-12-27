import * as relationsEndpoints from '@meeshy/shared/api/endpoints/relations';
import { compareRelationLevel, type RelationLevel } from '@meeshy/shared/types/relation';
import { RELATION_FEATURE_MIN_LEVEL, type RelationFeature } from '@meeshy/shared/utils/relation-levels';

import type { RelationFloors, RelationLink } from '@/lib/api/relations';

/**
 * **LES ÉTATS DE PROCHES, ET LE NIVEAU QUE CHACUN EXIGE** (#26644) — l'adresse unitaire de chaque état, et les outils de
 * la loi des cercles dont UN suffit à l'ouvrir. Les noms sont ceux de `GET /relations/states?kinds=…`.
 */
const STATES = {
  activity: { path: relationsEndpoints.activity, features: ['health.activity'] },
  battery: { path: relationsEndpoints.battery, features: ['device.battery'] },
  'call-availability': { path: relationsEndpoints.callAvailability, features: ['presence.callAvailability'] },
  distances: { path: relationsEndpoints.distances, features: ['location.proximity'] },
  falls: { path: relationsEndpoints.falls, features: ['health.fall'] },
  inactivity: { path: relationsEndpoints.inactivity, features: ['safety.inactivity'] },
  'local-times': { path: relationsEndpoints.localTimes, features: ['device.localTime'] },
  motion: { path: relationsEndpoints.motion, features: ['device.motion'] },
  'now-playing': { path: relationsEndpoints.nowPlaying, features: ['listening.category', 'listening.title'] },
  'phone-calls': { path: relationsEndpoints.phoneCalls, features: ['device.call'] },
  'phone-reachability': { path: relationsEndpoints.phoneReachability, features: ['device.unreachable'] },
  sleep: { path: relationsEndpoints.sleep, features: ['device.sleep'] },
  /* Un Proche DÉSIGNÉ reçoit l'escalade d'un SOS (#21115) : le plus bas des deux planchers ouvre. */
  sos: { path: relationsEndpoints.sos, features: ['safety.sos', 'safety.sos.escalation'] },
  unwell: { path: relationsEndpoints.unwell, features: ['health.unwell'] },
} as const satisfies Readonly<Record<string, { readonly path: string; readonly features: readonly RelationFeature[] }>>;

export type RelationStateKind = keyof typeof STATES;

export const RELATION_STATE_KINDS = Object.keys(STATES) as readonly RelationStateKind[];

/** Ce que JE peux envoyer : mon SOS (mêmes destinataires qu'un SOS reçu) et ma position partagée. */
const OUTGOING = {
  sos: STATES.sos.features,
  location: ['location.temporary', 'location.live'],
} as const satisfies Readonly<Record<string, readonly RelationFeature[]>>;

export type RelationOutgoing = keyof typeof OUTGOING;

export const statePath = (kind: RelationStateKind): string => STATES[kind].path;

const KIND_OF_PATH: ReadonlyMap<string, RelationStateKind> = new Map(RELATION_STATE_KINDS.map((kind) => [statePath(kind), kind]));

export const stateKindOf = (path: string): RelationStateKind | null => KIND_OF_PATH.get(path) ?? null;

export const TOP_RELATION_LEVEL: RelationLevel = 'BLOOD';

/** `GET /relations` ne sert que les 500 premières lignes : à partir d'ici, une absence ne prouve plus rien. */
const TRUSTED_LINKS_MAX = 250;

/** Le plus haut niveau que mes liens atteignent. */
export const reachOf = (links: readonly RelationLink[]): RelationLevel =>
  links.length >= TRUSTED_LINKS_MAX
    ? TOP_RELATION_LEVEL
    : links.reduce<RelationLevel>((top, { effectiveLevel }) => (compareRelationLevel(effectiveLevel, top) > 0 ? effectiveLevel : top), 'PUBLIC');

const opensOne = (features: readonly RelationFeature[], level: RelationLevel, floors: RelationFloors): boolean =>
  features.some((feature) => compareRelationLevel(level, floors[feature] ?? RELATION_FEATURE_MIN_LEVEL[feature]) >= 0);

export const opensState = (kind: RelationStateKind, level: RelationLevel, floors: RelationFloors): boolean => opensOne(STATES[kind].features, level, floors);

export const opensOutgoing = (outgoing: RelationOutgoing, level: RelationLevel, floors: RelationFloors): boolean => opensOne(OUTGOING[outgoing], level, floors);
