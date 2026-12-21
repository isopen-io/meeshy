/**
 * CE QUE LE SANG OUVRE, EN UNE LISTE VERSIONNÉE (#20362, directive porteur du 2026-11-22).
 *
 * Le rituel du Sang ne recueille plus quatre accords séparés : il recueille UN accord, à la
 * liste entière de ce que le palier ouvre, et la version de cette liste est la preuve de ce
 * qui a été montré (#14402). Changer la liste, c'est changer sa version : un accord donné à
 * une version antérieure ne vaut pas pour la nouvelle.
 *
 * La liste est celle du verrou (`RELATION_BLOOD_LOCKED_FEATURES`) : ce qu'on accepte au
 * rituel est exactement ce qui ne se coupe plus entre Sangs. Elle se présente par GROUPES,
 * dans le même ordre sur les trois clients.
 *
 * Elle nomme aussi ce que le mode fantôme NE RETIENT PAS entre Sangs (#25220, directive
 * porteur #25217) : les six traces de `TRACE_KINDS`. La version du 2026-11-22 les taisait ;
 * un accord donné à cette version ne couvre pas la liste d'aujourd'hui et se redonne.
 *
 * Les clients natifs recopient cette liste dans un fichier qui ne porte qu'elle ;
 * `__tests__/blood-bundle-says-what-ghost-mode-does-not-hold.test.ts` les tient au mot près.
 */
import type { RelationFeature } from './relation-levels.js';
import { TRACE_KINDS, type TraceKind } from './trace-visibility.js';

export const BLOOD_BUNDLE_VERSION = '2026-12-21' as const;

export type BloodBundleGroupKey = 'location' | 'device' | 'listening' | 'gestures' | 'health';

export type BloodBundleGroup = {
  readonly key: BloodBundleGroupKey;
  readonly features: readonly RelationFeature[];
};

export const BLOOD_BUNDLE_GROUPS: readonly BloodBundleGroup[] = [
  { key: 'location', features: ['location.live', 'location.history', 'location.proximity'] },
  { key: 'device', features: ['device.battery', 'device.battery.pull', 'device.unreachable', 'device.call', 'safety.inactivity'] },
  { key: 'listening', features: ['listening.category', 'listening.title'] },
  { key: 'gestures', features: ['talkie', 'bring', 'together'] },
  { key: 'health', features: ['health.fall'] },
];

export const BLOOD_BUNDLE_FEATURES: readonly RelationFeature[] = BLOOD_BUNDLE_GROUPS.flatMap((group) => group.features);

export const BLOOD_BUNDLE_UNHELD_TRACES: readonly TraceKind[] = TRACE_KINDS;

export const isCurrentBloodBundle = (version: unknown): boolean => version === BLOOD_BUNDLE_VERSION;
