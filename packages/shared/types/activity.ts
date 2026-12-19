/**
 * MES PAS DU JOUR — mes Sangs voient « 6 400 pas · 4,2 km aujourd'hui » (#18750, SAN-04 du catalogue
 * `docs/specs/cercles/etat-du-telephone.md`). Donnée de santé PAR INFÉRENCE (art. 9 RGPD, analyse de
 * conformité du 2026-11-30, § 2.3) : rien n'est collecté ni servi sans l'ACCORD EXPLICITE, versionné et
 * PROPRE de la personne (`User.activitySharingConsentedAt`, `ACTIVITY_CONSENT_VERSION`, jamais celui de
 * la chute, du sommeil ni du malaise), refusé sous `ACTIVITY_CONSENT_MINIMUM_AGE` ans déclarés. Une fois
 * l'accord donné, chaque Sang est servi par défaut et chacun peut être exclu (`activityShared`, tri-état) ;
 * ni pacte ni verrou.
 *
 * 1. Le podomètre de l'appareil (`CMPedometer`, `TYPE_STEP_COUNTER`) rapporte les pas et, si connue, la
 *    distance du JOUR LOCAL : `POST /me/device/activity { day, steps, distanceMeters?, timezone }` ;
 * 2. le serveur ARRONDIT (pas à la centaine inférieure, distance à 100 m) et ne garde que la valeur
 *    arrondie du jour courant (Redis scellé, jusqu'à minuit local + 2 h, jamais deux jours, aucun
 *    historique, aucune heure par heure) ;
 * 3. chaque Sang autorisé reçoit `activity:updated` dans `user:<lecteur>`, seulement quand la valeur
 *    ARRONDIE change ; `activity:cleared` retire l'état.
 *
 * AUCUN push, aucune annonce SyncPill, aucune ligne `Notification`. « Immobile depuis » n'est pas ici :
 * c'est l'état `stationary` + `since` du mode de déplacement (`motion.ts`, TEL-06).
 */
import { z } from 'zod';
import { canonicalTimeZone } from '../utils/local-time.js';

export type ActivityConfig = {
  /** Au-delà, le rapport est absurde (400). */
  readonly maxSteps: number;
  /** Au-delà (300 km), le rapport est absurde (400). */
  readonly maxDistanceMeters: number;
  /** Les pas se gardent à la centaine INFÉRIEURE. */
  readonly stepsGranularity: number;
  /** La distance se garde à 100 m près. */
  readonly distanceGranularityMeters: number;
  /** L'état survit à minuit local de ce délai, puis disparaît ; c'est aussi la tolérance du jour rapporté autour de minuit. */
  readonly graceAfterMidnightMinutes: number;
  /** Plafond absolu de vie d'un état depuis son dernier changement : jamais deux jours. */
  readonly maxStateHours: number;
  /**
   * La valeur SERVIE n'avance qu'une fois par fenêtre (audit #18750) : sans quoi chaque centaine de pas,
   * horodatée, dessine chez le lecteur la courbe de la journée — l'heure du lever et du coucher comprises.
   */
  readonly publishEveryMinutes: number;
};

export const ACTIVITY_CONFIG: ActivityConfig = {
  maxSteps: 200_000,
  maxDistanceMeters: 300_000,
  stepsGranularity: 100,
  distanceGranularityMeters: 100,
  graceAfterMidnightMinutes: 120,
  maxStateHours: 26,
  publishEveryMinutes: 120,
};

/** La version du texte d'accord : un texte changé se reconsent (le client compare `consentVersion`). */
export const ACTIVITY_CONSENT_VERSION = '2026-12-04';

/** Sous cet âge DÉCLARÉ, l'accord est refusé (`ACTIVITY_CONSENT_MINOR`) : art. 8 RGPD, seuil français. */
export const ACTIVITY_CONSENT_MINIMUM_AGE = 15;

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });
const DAY_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
const isCalendarDay = (value: string): boolean => DAY_SHAPE.test(value) && new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value;
const day = z.string().refine(isCalendarDay, { message: 'Jour illisible' });
const timeZone = z.string().max(64).refine((value) => canonicalTimeZone(value) !== null, { message: 'Fuseau inconnu' });

/** Le rapport de l'appareil : le jour local, ses pas, sa distance si l'appareil la connaît, son fuseau — rien d'autre. */
export const activityReportSchema = z.object({
  day,
  steps: z.number().int().min(0).max(ACTIVITY_CONFIG.maxSteps),
  distanceMeters: z.number().int().min(0).max(ACTIVITY_CONFIG.maxDistanceMeters).optional(),
  timezone: timeZone,
}).strict();
export type ActivityReport = z.infer<typeof activityReportSchema>;

/** L'accusé du rapport : `recorded` quand la valeur ARRONDIE rangée a changé ; les valeurs rangées, arrondies (la valeur servie aux Sangs suit à cadence grossière). */
export type ActivityReportAck = { readonly recorded: boolean; readonly steps: number; readonly distanceMeters?: number };

/** L'accord GLOBAL et explicite (avec la version lue), ou son retrait (200, jamais 409 : il efface tout). */
export const activityConsentUpdateSchema = z.union([
  z.object({ consented: z.literal(true), version: z.string().min(1).max(32) }).strict(),
  z.object({ consented: z.literal(false) }).strict(),
]);
export type ActivityConsentUpdate = z.infer<typeof activityConsentUpdateSchema>;
export type ActivityConsentSettings = { readonly consentedAt: string | null; readonly consentVersion: string | null; readonly currentVersion: string };

/** Réglage PAR PERSONNE : servi par défaut au Sang une fois l'accord global donné, et retirable (jamais verrouillé). */
export const activityPersonSettingsUpdateSchema = z.object({ shared: z.boolean() }).strict();
export type ActivityPersonSettings = { readonly userId: string; readonly shared: boolean };

/** L'état servi à UN Sang : le jour, les valeurs arrondies, le dernier changement à la minute, la fin de service. */
export const activityStateSchema = z.object({
  userId: objectId,
  day,
  steps: z.number().int().min(0),
  distanceMeters: z.number().int().min(0).optional(),
  updatedAt: instant,
  expiresAt: instant,
});
export type ActivityState = {
  readonly userId: string;
  readonly day: string;
  readonly steps: number;
  readonly distanceMeters?: number;
  readonly updatedAt: string;
  readonly expiresAt: string;
};

/** `activity:updated` — à un Sang, dans `user:<lecteur>`, quand la valeur arrondie change. */
export const activityUpdatedEventDataSchema = z.object({ userId: objectId, state: activityStateSchema });
export type ActivityUpdatedEventData = { readonly userId: string; readonly state: ActivityState };

/** `activity:cleared` — l'état ne vous est plus servi (accord ou accès retiré) : il disparaît. L'expiration est silencieuse. */
export const activityClearedEventDataSchema = z.object({ userId: objectId });
export type ActivityClearedEventData = { readonly userId: string };

export const activitySnapshotSchema = z.object({ items: z.array(activityStateSchema) });
export type ActivitySnapshot = { readonly items: readonly ActivityState[] };
