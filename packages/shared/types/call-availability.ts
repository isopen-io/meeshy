/**
 * « DISPO POUR UN APPEL » — je dis à mes Amis que je peux être appelé·e, et le statut s'éteint tout seul
 * (#18743, TEL-07 du catalogue `docs/specs/cercles/etat-du-telephone.md`). Une intention DÉCLARÉE, jamais
 * déduite : le geste vaut accord, aucun accord global n'est demandé. Ouvert dès Ami (`presence.callAvailability`),
 * chacun excluable par personne (`RelationFeatureSetting.callAvailabilityShared`), coupé par le mode fantôme.
 *
 * 1. Pose MANUELLE, une durée FERMÉE : `PUT /me/call-availability { until: 'hour' | 'evening', timezone }` —
 *    « 1 h », ou « ce soir », jusqu'à minuit LOCAL de l'émetteur et jamais plus de 12 h. Je l'éteins par
 *    `DELETE /me/call-availability`, et je relis mon état sur tous mes appareils par `GET /me/call-availability` ;
 * 2. le serveur garde l'état courant seul (Redis scellé, jusqu'à la fin annoncée, aucun historique) ;
 * 3. chaque lecteur autorisé reçoit `call-availability:updated` dans `user:<lecteur>` (début tronqué à la minute,
 *    fin arrondie à la minute supérieure), l'annonce SyncPill s'il est en conversation avec l'émetteur, et un push
 *    « Awa est dispo pour un appel » à la pose ; `call-availability:cleared` le retire. L'expiration est silencieuse.
 *
 * Jamais un message de conversation. Les schémas DESCENDANTS tolèrent une annonce ou une raison inconnue.
 */
import { z } from 'zod';
import { canonicalTimeZone } from '../utils/local-time.js';

export type CallAvailabilityConfig = {
  /** « 1 h ». */
  readonly hourMinutes: number;
  /** « Ce soir » s'arrête à minuit local, et jamais plus de ce délai après la pose. */
  readonly eveningMaxMinutes: number;
  /** Au-delà de ce nombre de poses poussées sur 24 h glissantes, le statut se sert sans push (anti-abus). */
  readonly maxPushesPerDay: number;
};

export const CALL_AVAILABILITY_CONFIG: CallAvailabilityConfig = {
  hourMinutes: 60,
  eveningMaxMinutes: 720,
  maxPushesPerDay: 3,
};

export const CALL_AVAILABILITY_DURATIONS = ['hour', 'evening'] as const;
export type CallAvailabilityDuration = (typeof CALL_AVAILABILITY_DURATIONS)[number];

/** Les types du push : la pose, et la fin manuelle qui remplace la bannière livrée (même fil). Aucune ligne `Notification`. */
export const CALL_AVAILABILITY_PUSH_TYPE = 'call_availability' as const;
export const CALL_AVAILABILITY_ENDED_PUSH_TYPE = 'call_availability_ended' as const;

/** `ended` : éteint à la main ; `withdrawn` : le statut ne vous est plus servi (exclusion, lien, blocage, mode fantôme). L'expiration est silencieuse. */
export const CALL_AVAILABILITY_CLEARED_REASONS = ['ended', 'withdrawn'] as const;
export type CallAvailabilityClearedReason = (typeof CALL_AVAILABILITY_CLEARED_REASONS)[number];

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });
const timeZone = z.string().max(64).refine((value) => canonicalTimeZone(value) !== null, { message: 'Fuseau inconnu' });

/** La pose : une durée FERMÉE et le fuseau IANA de l'appareil (pour « ce soir »), rien d'autre — ni texte, ni heure libre. */
export const callAvailabilitySetSchema = z.object({ until: z.enum(CALL_AVAILABILITY_DURATIONS), timezone: timeZone }).strict();
export type CallAvailabilitySet = z.infer<typeof callAvailabilitySetSchema>;

/** Réglage PAR PERSONNE : servi par défaut dès Ami, et `false` exclut cette personne (jamais verrouillé). */
export const callAvailabilityPersonSettingsUpdateSchema = z.object({ shared: z.boolean() }).strict();
export type CallAvailabilityPersonSettings = { readonly userId: string; readonly shared: boolean };

export const callAvailabilityAnnouncementSchema = z.object({ kind: z.literal('available'), at: instant });
export type CallAvailabilityAnnouncement = { readonly kind: 'available'; readonly at: string };

/** Le statut servi à UN lecteur : depuis quand (à la minute), et jusqu'à quand (minute supérieure). */
export const callAvailabilityStateSchema = z.object({ userId: objectId, since: instant, until: instant });
export type CallAvailabilityState = { readonly userId: string; readonly since: string; readonly until: string };

/** `call-availability:updated` — dans `user:<lecteur>` ; l'annonce seulement s'il est en conversation avec l'émetteur. */
export const callAvailabilityUpdatedEventDataSchema = z.object({
  userId: objectId,
  state: callAvailabilityStateSchema,
  announcement: callAvailabilityAnnouncementSchema.optional().catch(undefined),
});
export type CallAvailabilityUpdatedEventData = { readonly userId: string; readonly state: CallAvailabilityState; readonly announcement?: CallAvailabilityAnnouncement };

/** `call-availability:cleared` — éteint à la main, ou le statut ne vous est plus servi : il disparaît. */
export const callAvailabilityClearedEventDataSchema = z.object({
  userId: objectId,
  reason: z.enum(CALL_AVAILABILITY_CLEARED_REASONS).optional().catch(undefined),
});
export type CallAvailabilityClearedEventData = { readonly userId: string; readonly reason?: CallAvailabilityClearedReason };

/** `GET /relations/call-availability` — le rattrapage à la connexion. */
export const callAvailabilitySnapshotSchema = z.object({ items: z.array(callAvailabilityStateSchema) });
export type CallAvailabilitySnapshot = { readonly items: readonly CallAvailabilityState[] };

/**
 * L'accusé de la pose : `recorded: false` quand un statut était déjà posé (sa fin est remplacée, rien n'est
 * repoussé ni réannoncé) ; `servedCount`, le nombre de personnes qui le voient.
 */
export type CallAvailabilitySetAck = { readonly recorded: boolean; readonly since: string; readonly availableUntil: string; readonly servedCount: number };

/** L'accusé de l'extinction : `cleared: false` quand aucun statut n'était posé. */
export type CallAvailabilityClearAck = { readonly cleared: boolean };

/** `GET /me/call-availability` — MON statut, relu sur chacun de mes appareils. */
export type CallAvailabilityMine = { readonly available: boolean; readonly since: string | null; readonly availableUntil: string | null };
