/**
 * LES ÉTATS DE MES PROCHES EN UNE RÉPONSE (#26659) — `GET /relations/states?kinds=battery,sleep,…`.
 *
 * Un client qui se branche lisait jusqu'à quatorze routes `GET /relations/<état>`. Celle-ci rend les
 * états demandés d'un coup, chaque bloc étant EXACTEMENT le `data` de sa route unitaire : mêmes gardes
 * (niveau, accord de la cible, âge de la mesure, verrou), même registre des lecteurs servis, même quota.
 *
 * - `kinds` absent ⇒ tous les états ; un nom inconnu est ignoré ;
 * - un bloc refusé, limité ou en panne est ABSENT, jamais vide : absent veut dire « pas de réponse »,
 *   `{ items: [] }` veut dire « personne ». Le client garde alors son magasin et relit la route unitaire ;
 * - une passerelle plus ancienne répond 4xx : le client retombe sur les routes unitaires.
 *
 * Aucun schéma zod ici : le web lit la liste des noms sans embarquer de validateur.
 */
import type { ActivitySnapshot } from './activity.js';
import type { BatterySnapshot } from './battery.js';
import type { BloodDistanceSnapshot } from './blood-distance.js';
import type { CallAvailabilitySnapshot } from './call-availability.js';
import type { FallSnapshot } from './fall-detection.js';
import type { InactivitySnapshot } from './inactivity-check.js';
import type { LocalTimeSnapshot } from './local-time.js';
import type { MotionSnapshot } from './motion.js';
import type { NowPlayingSnapshot } from './now-playing.js';
import type { PhoneCallSnapshot } from './phone-call.js';
import type { PhoneReachabilitySnapshot } from './phone-reachability.js';
import type { SleepSnapshot } from './sleep.js';
import type { SosSnapshot } from './sos.js';
import type { UnwellSnapshot } from './unwell.js';

/** Le nom d'un état EST le segment de sa route unitaire : `GET /relations/<nom>`. */
export type RelationStateSnapshots = {
  readonly activity: ActivitySnapshot;
  readonly battery: BatterySnapshot;
  readonly 'call-availability': CallAvailabilitySnapshot;
  readonly distances: BloodDistanceSnapshot;
  readonly falls: FallSnapshot;
  readonly inactivity: InactivitySnapshot;
  readonly 'local-times': LocalTimeSnapshot;
  readonly motion: MotionSnapshot;
  readonly 'now-playing': NowPlayingSnapshot;
  readonly 'phone-calls': PhoneCallSnapshot;
  readonly 'phone-reachability': PhoneReachabilitySnapshot;
  readonly sleep: SleepSnapshot;
  readonly sos: SosSnapshot;
  readonly unwell: UnwellSnapshot;
};
export type RelationStateKind = keyof RelationStateSnapshots;

export const RELATION_STATE_KINDS = [
  'activity',
  'battery',
  'call-availability',
  'distances',
  'falls',
  'inactivity',
  'local-times',
  'motion',
  'now-playing',
  'phone-calls',
  'phone-reachability',
  'sleep',
  'sos',
  'unwell',
] as const satisfies readonly RelationStateKind[];

/** Le `data` de `GET /relations/states`. */
export type RelationStatesView = { readonly states: Partial<RelationStateSnapshots> };
