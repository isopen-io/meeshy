/**
 * LA DISTANCE D'UN SANG — « à 3,2 km » dans l'en-tête d'un direct, la fiche et le profil (#18752, PRX-01 du
 * catalogue `docs/specs/cercles/etat-du-telephone.md`).
 *
 * 1. Le serveur la CALCULE depuis les deux dernières positions du Sang déjà rangées (`BloodLocationPoint`,
 *    #13937) ; aucune coordonnée ne part en plus, et la distance servie est ARRONDIE
 *    (`servedBloodDistance`, `../utils/blood-distance.ts`) ;
 * 2. elle n'est servie à un lecteur que si la position de l'autre lui est déjà ouverte (la porte de la
 *    carte : `location.history`, consentement relu, drapeau, fantôme, coupure de réception, blocage, âge,
 *    équipe #16623) ET que la sienne est ouverte à l'autre : la distance se partage quand les deux
 *    positions se partagent. Aucune feature de loi, aucun consentement de plus, le pacte du Sang inchangé ;
 * 3. `blood-distance:updated` part dans `user:<lecteur>` quand la valeur ARRONDIE change (ou pour
 *    repousser l'expiration) ; `blood-distance:cleared` la retire. AUCUN push, aucune ligne
 *    `Notification`, aucune annonce SyncPill : une distance n'est pas un événement — l'alerte « tout
 *    près » est une autre feature (`location:blood-proximity`, LOC-11) ;
 * 4. le rattrapage : `GET /relations/distances` → `{ items: BloodDistanceState[] }`.
 *
 * Jamais un message de conversation. À la descente, un client ignore un palier qu'il ne connaît pas.
 */
import { z } from 'zod';
import { BLOOD_PROXIMITY_FRESH_MINUTES } from './blood-location.js';

export const BLOOD_DISTANCE_BUCKETS = ['near', 'meters', 'km'] as const;
export type BloodDistanceBucket = (typeof BLOOD_DISTANCE_BUCKETS)[number];

export type BloodDistanceConfig = {
  /** Une position plus ancienne ne sert à aucune distance — la fraîcheur de la proximité du Sang. */
  readonly freshMinutes: number;
  /** Sous ce seuil, « tout près » sans chiffre ; c'est aussi l'incertitude qui garde l'arrondi fin. */
  readonly nearMeters: number;
  /** Au-delà de cette incertitude cumulée des deux positions, aucune distance. */
  readonly maxUncertaintyMeters: number;
  /** Une distance inchangée repart quand son expiration recule d'au moins ce délai. */
  readonly refreshMinutes: number;
  /** Un même compte ne recalcule ses paires qu'une fois par cette fenêtre, quel que soit son rythme de points. */
  readonly recomputeSeconds: number;
  /** Au-delà, le recalcul s'arrête aux Sangs les plus proches. */
  readonly peerLimit: number;
};

export const BLOOD_DISTANCE_CONFIG: BloodDistanceConfig = {
  freshMinutes: BLOOD_PROXIMITY_FRESH_MINUTES,
  nearMeters: 100,
  maxUncertaintyMeters: 1000,
  refreshMinutes: 15,
  recomputeSeconds: 60,
  peerLimit: 50,
};

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });

/** La distance arrondie : `meters` vaut 0 pour `near`, un multiple de 100 sous le kilomètre, de 100 ou 1000 au-delà. */
export const bloodDistanceValueSchema = z.object({ meters: z.number().int().nonnegative(), bucket: z.enum(BLOOD_DISTANCE_BUCKETS) });
export type BloodDistanceValue = { readonly meters: number; readonly bucket: BloodDistanceBucket };

/** L'état servi à UN lecteur : de qui, la distance arrondie, l'âge de la plus ancienne des deux positions, et sa fin. */
export const bloodDistanceStateSchema = z.object({ userId: objectId, distance: bloodDistanceValueSchema, measuredAt: instant, expiresAt: instant });
export type BloodDistanceState = {
  readonly userId: string;
  readonly distance: BloodDistanceValue;
  readonly measuredAt: string;
  readonly expiresAt: string;
};

/** `blood-distance:updated` — la distance servie au lecteur, qui REMPLACE la précédente. */
export const bloodDistanceUpdatedEventDataSchema = z.object({ userId: objectId, state: bloodDistanceStateSchema });
export type BloodDistanceUpdatedEventData = { readonly userId: string; readonly state: BloodDistanceState };

/** `blood-distance:cleared` — la distance ne vous est plus servie : elle disparaît. */
export const bloodDistanceClearedEventDataSchema = z.object({ userId: objectId });
export type BloodDistanceClearedEventData = { readonly userId: string };

export const bloodDistanceSnapshotSchema = z.object({ items: z.array(bloodDistanceStateSchema) });
export type BloodDistanceSnapshot = { readonly items: readonly BloodDistanceState[] };
