/**
 * LE MODE DE DÉPLACEMENT — « mes Sangs voient si je marche, roule ou suis immobile » (#18742, TEL-06 du
 * catalogue `docs/specs/cercles/etat-du-telephone.md`). Même forme qu'« en appel » (#18753) et que le
 * sommeil déduit (#18740).
 *
 * 1. C'est l'APPAREIL qui lit le mode (`CMMotionActivity` sur iOS, Activity Recognition sur Android) et
 *    qui décide qu'il a changé (une confiance basse ne part pas) ; il rapporte
 *    `POST /me/device/motion { mode, since }` au changement confirmé, puis rappelle le même mode avant
 *    l'expiration tant qu'il dure. Le serveur ne déduit RIEN : il valide, juge, range le DERNIER état
 *    (Redis scellé, aucun historique) et relaie ;
 * 2. chaque Sang autorisé (`device.motion`, Sang, équipe #16623 comprise) reçoit dans `user:<lecteur>`
 *    `motion:updated` avec l'état servi (début arrondi à la minute) ; `motion:cleared` le retire. AUCUN
 *    push, aucune ligne `Notification`, aucune annonce SyncPill : changer de mode n'est pas un événement ;
 * 3. « AU VOLANT » (ACT-02, #18754) n'est PAS une seconde donnée : ni iOS ni Android ne distinguent le
 *    conducteur du passager, et iOS ne nomme pas la Concentration active. C'est une PRÉSENTATION du mode
 *    `automotive`, côté clients (« En voiture depuis 12 min », « Awa est peut-être au volant » au geste
 *    d'appel). Aucune feature de loi ne la porte.
 *
 * Jamais un message de conversation. Les modes sont un ensemble FERMÉ : un mode inconnu est refusé
 * à la montée ; à la descente, un client ignore un état dont il ne connaît pas le mode.
 */
import { z } from 'zod';

export const MOTION_MODES = ['walking', 'cycling', 'automotive', 'transit', 'stationary'] as const;
export type MotionMode = (typeof MOTION_MODES)[number];

export type MotionConfig = {
  /** Sans rappel de l'appareil depuis ce délai, un état EN MOUVEMENT n'est plus servi ni gardé. */
  readonly movingTtlMinutes: number;
  /** Idem pour `stationary` : on reste immobile longtemps sans que l'appareil ait à le redire. */
  readonly stationaryTtlMinutes: number;
  /** Le pas d'arrondi du début servi (et de l'expiration). */
  readonly servedStepMinutes: number;
  /** Un début plus ancien que ce délai est refusé. */
  readonly maxReportAgeMinutes: number;
  /** La dérive d'horloge tolérée vers le futur (le début est ramené à l'instant du rapport). */
  readonly maxFutureSkewMinutes: number;
};

export const MOTION_CONFIG: MotionConfig = {
  movingTtlMinutes: 30,
  stationaryTtlMinutes: 360,
  servedStepMinutes: 1,
  maxReportAgeMinutes: 1440,
  maxFutureSkewMinutes: 5,
};

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });

/** Le rapport de l'appareil : un mode et son début — rien d'autre (ni confiance, ni vitesse, ni position). */
export const motionReportSchema = z.object({ mode: z.enum(MOTION_MODES), since: instant }).strict();
export type MotionReport = z.infer<typeof motionReportSchema>;

/** L'état servi à UN lecteur : le mode, son début arrondi à la minute et quand il cesse d'être servi. */
export const motionStateSchema = z.object({ userId: objectId, mode: z.enum(MOTION_MODES), since: instant, expiresAt: instant });
export type MotionState = { readonly userId: string; readonly mode: MotionMode; readonly since: string; readonly expiresAt: string };

/** `motion:updated` — l'état servi au lecteur, qui REMPLACE le précédent. */
export const motionUpdatedEventDataSchema = z.object({ userId: objectId, state: motionStateSchema });
export type MotionUpdatedEventData = { readonly userId: string; readonly state: MotionState };

/** `motion:cleared` — le mode ne vous est plus servi : il disparaît. */
export const motionClearedEventDataSchema = z.object({ userId: objectId });
export type MotionClearedEventData = { readonly userId: string };

export const motionSnapshotSchema = z.object({ items: z.array(motionStateSchema) });
export type MotionSnapshot = { readonly items: readonly MotionState[] };

/**
 * L'accusé d'un rapport : `recorded: false` quand rien n'a été rangé — autre appareil que le téléphone
 * suivi, partage coupé, compte inutilisable, rapport hors d'ordre.
 */
export type MotionReportAck = { readonly recorded: boolean };

/** La coupure GLOBALE de l'émetteur : « ne plus partager mon mode de déplacement », Sangs compris. */
export const motionEmitterSettingsUpdateSchema = z.object({ sharingEnabled: z.boolean() }).strict();
export type MotionEmitterSettings = { readonly sharingEnabled: boolean };

/** Réglage PAR PERSONNE : seul un accord stocké ouvre le mode ; refusable à tout niveau, Sang compris (hors pacte, aucun verrou). */
export const motionPersonSettingsUpdateSchema = z.object({ shared: z.boolean() }).strict();
export type MotionPersonSettings = { readonly userId: string; readonly shared: boolean };
