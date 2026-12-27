/**
 * LES RÉGLAGES LUS EN UNE RÉPONSE (#26646), chaque bloc étant EXACTEMENT le `data` de sa route unitaire.
 *
 * 1. `GET /me/device/settings?domains=battery,sleep,…` ({@link DeviceSettingsView}) : ce que MES
 *    appareils partagent, tel que l’écran Moi le lit (douze routes unitaires).
 * 2. `GET /relations/:userId/settings?include=battery,sleep,…` ({@link RelationSettingsBlocks}) : ce que
 *    JE règle pour UNE personne. `include` AJOUTE `domains` et `accessLevel` à la réponse existante ;
 *    sans lui, rien ne change.
 *
 * Un nom inconnu est ignoré. Un bloc refusé, limité ou en panne est ABSENT, jamais vide : le client relit
 * alors la route unitaire de ce bloc. Une passerelle plus ancienne répond 4xx au premier, et 200 SANS
 * `domains` au second : c'est l'absence du champ qui décide du repli.
 *
 * Aucun schéma zod ici : le web lit les listes de noms sans embarquer de validateur.
 */
import type { ActivityConsentSettings, ActivityPersonSettings } from './activity.js';
import type { BatteryEmitterSettings, BatteryPersonSettings } from './battery.js';
import type { BloodLocationSettingsReading } from './blood-location.js';
import type { CallAvailabilityMine, CallAvailabilityPersonSettings } from './call-availability.js';
import type { FallConsentSettings, FallPersonSettings } from './fall-detection.js';
import type { InactivityCheckPersonSettings, InactivityCheckSettings } from './inactivity-check.js';
import type { LocalTimeEmitterSettings } from './local-time.js';
import type { MotionEmitterSettings, MotionPersonSettings } from './motion.js';
import type { PhoneCallEmitterSettings, PhoneCallPersonSettings } from './phone-call.js';
import type { PhoneReachabilityEmitterSettings, PhoneReachabilityPersonSettings } from './phone-reachability.js';
import type { RelationBloodLockFields } from './relation-person-settings.js';
import type { RelationLevel } from './relation.js';
import type { SleepConsentSettings, SleepPersonSettings } from './sleep.js';
import type { SosSettings } from './sos.js';
import type { UnwellConsentSettings, UnwellPersonSettings } from './unwell.js';

/** Mes réglages d'appareil, par domaine : la route unitaire est nommée à droite. */
export type DeviceSettingsBlocks = {
  /** `GET /me/device/activity/settings` */
  readonly activity: ActivityConsentSettings;
  /** `GET /me/device/battery/settings` */
  readonly battery: BatteryEmitterSettings;
  /** `GET /me/device/call/settings` */
  readonly call: PhoneCallEmitterSettings;
  /** `GET /me/call-availability` : un ÉTAT qui expire, pas un réglage. */
  readonly 'call-availability': CallAvailabilityMine;
  /** `GET /me/health/fall/settings` */
  readonly fall: FallConsentSettings;
  /** `GET /me/device/motion/settings` */
  readonly motion: MotionEmitterSettings;
  /** `GET /me/device/reachability/settings` */
  readonly reachability: PhoneReachabilityEmitterSettings;
  /** `GET /me/device/sleep/settings` */
  readonly sleep: SleepConsentSettings;
  /** `GET /me/sos/settings` */
  readonly sos: SosSettings;
  /** `GET /me/device/time-zone/settings` */
  readonly 'time-zone': LocalTimeEmitterSettings;
  /** `GET /me/health/unwell/settings` */
  readonly unwell: UnwellConsentSettings;
  /** `GET /me/wellness/settings` */
  readonly wellness: InactivityCheckSettings;
};
export type DeviceSettingsDomain = keyof DeviceSettingsBlocks;

export const DEVICE_SETTINGS_DOMAINS = [
  'activity',
  'battery',
  'call',
  'call-availability',
  'fall',
  'motion',
  'reachability',
  'sleep',
  'sos',
  'time-zone',
  'unwell',
  'wellness',
] as const satisfies readonly DeviceSettingsDomain[];

/** Le `data` de `GET /me/device/settings`. */
export type DeviceSettingsView = { readonly domains: Partial<DeviceSettingsBlocks> };

/** Mes réglages pour UNE personne : `GET /relations/:userId/<domaine>/settings`, sauf mention contraire. */
export type RelationSettingsBlocks = {
  readonly activity: ActivityPersonSettings & RelationBloodLockFields;
  readonly battery: BatteryPersonSettings & RelationBloodLockFields;
  /** `GET /me/location/blood-settings?userId=` : absent tant que la position du Sang ne m'est pas ouverte. */
  readonly 'blood-location': BloodLocationSettingsReading;
  readonly 'call-availability': CallAvailabilityPersonSettings;
  readonly fall: FallPersonSettings & RelationBloodLockFields;
  readonly inactivity: InactivityCheckPersonSettings & RelationBloodLockFields;
  readonly motion: MotionPersonSettings & RelationBloodLockFields;
  readonly 'phone-call': PhoneCallPersonSettings & RelationBloodLockFields;
  readonly 'phone-reachability': PhoneReachabilityPersonSettings & RelationBloodLockFields;
  readonly sleep: SleepPersonSettings & RelationBloodLockFields;
  readonly unwell: UnwellPersonSettings & RelationBloodLockFields;
};
export type RelationSettingsDomain = keyof RelationSettingsBlocks;

export const RELATION_SETTINGS_DOMAINS = [
  'activity',
  'battery',
  'blood-location',
  'call-availability',
  'fall',
  'inactivity',
  'motion',
  'phone-call',
  'phone-reachability',
  'sleep',
  'unwell',
] as const satisfies readonly RelationSettingsDomain[];

/** Ce que `?include=` ajoute au `data` de `GET /relations/:userId/settings`. */
export type RelationSettingsInclusion = {
  /** Le niveau auquel la loi juge les outils de cercle de la paire : celui de `GET /relations/:userId`. */
  readonly accessLevel?: RelationLevel;
  readonly domains?: Partial<RelationSettingsBlocks>;
};
