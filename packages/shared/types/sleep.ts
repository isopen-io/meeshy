/**
 * LE SOMMEIL DÉDUIT — « mes Proches savent si je dors » (#18740, TEL-04 du catalogue
 * `docs/specs/cercles/etat-du-telephone.md`). Même forme qu'« en appel » (#18753).
 *
 * 1. C'est l'APPAREIL qui déduit (charge nocturne + inactivité) ou que la personne corrige à la main ;
 *    il rapporte `POST /me/device/sleep { state, since, source }`. Le serveur ne déduit RIEN : il
 *    valide, juge, range le dernier état (Redis scellé, 16 h au plus, aucun historique) et relaie ;
 * 2. le rythme du sommeil peut révéler une donnée de santé (art. 9 par inférence — analyse de
 *    conformité du 2026-11-30) : rien n'est collecté ni servi sans l'ACCORD EXPLICITE et versionné
 *    de la personne, PROPRE au sommeil (`User.sleepSharingConsentedAt`, `SLEEP_CONSENT_VERSION`,
 *    jamais celui de la chute), refusé sous `SLEEP_CONSENT_MINIMUM_AGE` ans déclarés. Puis, personne
 *    par personne, seul un accord STOCKÉ ouvre — au Proche comme au Sang ;
 * 3. chaque lecteur autorisé (`device.sleep`, dès Proche) reçoit dans `user:<lecteur>`
 *    `sleep:updated` avec l'état servi (le début arrondi aux 5 minutes), l'annonce `woke` seulement
 *    quand il est en conversation avec l'émetteur (SyncPill), au plus une par nuit ; `sleep:cleared`
 *    retire l'état. AUCUN push : on ne réveille pas quelqu'un pour dire qu'un autre dort.
 *
 * Le sommeil MESURÉ (SAN-03, #14160) n'est PAS dans ce contrat. Jamais un message de conversation.
 * Les schémas DESCENDANTS tolèrent une annonce ou une source inconnue.
 */
import { z } from 'zod';

export const SLEEP_STATES = ['asleep', 'awake'] as const;
export type SleepStateValue = (typeof SLEEP_STATES)[number];

/** D'où vient l'état : déduit par l'appareil, ou corrigé à la main. */
export const SLEEP_SOURCES = ['inferred', 'manual'] as const;
export type SleepSource = (typeof SLEEP_SOURCES)[number];

export const SLEEP_ANNOUNCEMENT_KINDS = ['woke'] as const;
export type SleepAnnouncementKind = (typeof SLEEP_ANNOUNCEMENT_KINDS)[number];

export type SleepConfig = {
  /** Sans rappel de l'appareil depuis ce délai, l'état n'est plus servi ni gardé (16 h, TTL dur). */
  readonly stateTtlMinutes: number;
  /** « Réveillé·e depuis » s'éteint au plus ce délai après son début. */
  readonly awakeServedMinutes: number;
  /** Une correction manuelle l'emporte sur l'inférence pendant ce délai. */
  readonly manualHoldMinutes: number;
  /** Le pas d'arrondi du début servi (et de l'expiration). */
  readonly servedStepMinutes: number;
  /** Un début plus ancien que ce délai est refusé. */
  readonly maxReportAgeMinutes: number;
  /** La dérive d'horloge tolérée vers le futur. */
  readonly maxFutureSkewMinutes: number;
  /** Une annonce de réveil par émetteur dans cette fenêtre, au plus : une par nuit. */
  readonly wakeAnnounceWindowMinutes: number;
};

export const SLEEP_CONFIG: SleepConfig = {
  stateTtlMinutes: 960,
  awakeServedMinutes: 720,
  manualHoldMinutes: 480,
  servedStepMinutes: 5,
  maxReportAgeMinutes: 1440,
  maxFutureSkewMinutes: 5,
  wakeAnnounceWindowMinutes: 720,
};

/** La version du texte d'accord du sommeil : un texte changé se reconsent (le client compare `consentVersion`). */
export const SLEEP_CONSENT_VERSION = '2026-11-30';

/** Sous cet âge DÉCLARÉ, l'accord est refusé (`SLEEP_CONSENT_MINOR`) : art. 8 RGPD, seuil français. */
export const SLEEP_CONSENT_MINIMUM_AGE = 15;

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });

/** Le rapport de l'appareil : un état, son début, sa source — rien d'autre (ni charge, ni durée, ni mesure). */
export const sleepReportSchema = z.object({ state: z.enum(SLEEP_STATES), since: instant, source: z.enum(SLEEP_SOURCES) }).strict();
export type SleepReport = z.infer<typeof sleepReportSchema>;

export const sleepAnnouncementSchema = z.object({ kind: z.enum(SLEEP_ANNOUNCEMENT_KINDS), at: instant });
export type SleepAnnouncement = { readonly kind: SleepAnnouncementKind; readonly at: string };

/** L'état servi à UN lecteur : l'état, son début arrondi, sa source et quand il cesse d'être servi. */
export const sleepStateSchema = z.object({
  userId: objectId,
  state: z.enum(SLEEP_STATES),
  since: instant,
  source: z.enum(SLEEP_SOURCES).catch('inferred'),
  expiresAt: instant,
});
export type SleepState = {
  readonly userId: string;
  readonly state: SleepStateValue;
  readonly since: string;
  readonly source: SleepSource;
  readonly expiresAt: string;
};

const tolerantAnnouncement = sleepAnnouncementSchema.optional().catch(undefined);

/** `sleep:updated` — l'état servi au lecteur, qui REMPLACE le précédent. */
export const sleepUpdatedEventDataSchema = z.object({ userId: objectId, state: sleepStateSchema, announcement: tolerantAnnouncement });
export type SleepUpdatedEventData = { readonly userId: string; readonly state: SleepState; readonly announcement?: SleepAnnouncement };

/** `sleep:cleared` — l'état ne vous est plus servi : il disparaît. */
export const sleepClearedEventDataSchema = z.object({ userId: objectId });
export type SleepClearedEventData = { readonly userId: string };

export const sleepSnapshotSchema = z.object({ items: z.array(sleepStateSchema) });
export type SleepSnapshot = { readonly items: readonly SleepState[] };

/**
 * L'accusé d'un rapport : `recorded: false` quand rien n'a été rangé — sans accord, autre appareil
 * qu'un téléphone suivi pour une inférence, inférence tenue par une correction, rapport périmé.
 */
export type SleepReportAck = { readonly recorded: boolean };

/** L'accord GLOBAL et explicite (avec la version lue), ou son retrait (200, jamais 409 : il efface tout). */
export const sleepConsentUpdateSchema = z.union([
  z.object({ consented: z.literal(true), version: z.string().min(1).max(32) }).strict(),
  z.object({ consented: z.literal(false) }).strict(),
]);
export type SleepConsentUpdate = z.infer<typeof sleepConsentUpdateSchema>;
export type SleepConsentSettings = { readonly consentedAt: string | null; readonly consentVersion: string | null; readonly currentVersion: string };

/** Réglage PAR PERSONNE : seul un accord stocké ouvre, au Proche comme au Sang ; le retrait est toujours possible. */
export const sleepPersonSettingsUpdateSchema = z.object({ shared: z.boolean() }).strict();
export type SleepPersonSettings = { readonly userId: string; readonly shared: boolean };
