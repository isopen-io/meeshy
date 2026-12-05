/**
 * LE SOS (#14148, SEC-01) ET SON ACCUSÉ (#21115, VIE-02) — « un appui long prévient mes Sangs, me
 * dit qui l'a vu, et passe à mes Proches si aucun Sang ne répond » (catalogue
 * `docs/specs/cercles/veiller-sur-mes-proches.md`).
 *
 * 1. La personne déclenche (`POST /me/sos`) : sa position et sa batterie, données par elle, partent
 *    vers chaque Sang (`safety.sos`), sans consentement stocké — déclencher EST l'accord, et le mode
 *    fantôme ne coupe pas ce qu'elle déclenche elle-même. Le SOS vit `liveMinutes` (1 h).
 * 2. Chaque lecteur accuse en un geste (« Je l'ai vu », « J'arrive ») ; la personne voit QUI, les
 *    lecteurs ne voient que des COMPTES (un Sang n'apprend pas qui sont les autres).
 * 3. Sans aucun accusé après `escalateAfterSec`, le SOS part vers les Proches que la personne a
 *    désignés (`safety.sos.escalation`) ; après `emergencyNumberAfterSec`, son app propose le
 *    numéro d'urgence du pays (jamais composé à sa place).
 * 4. La fin (`POST /me/sos/end`, avec le code d'annulation s'il est réglé) est annoncée à tous ceux
 *    qui l'ont reçu.
 *
 * Jamais un message de conversation. Les schémas DESCENDANTS tolèrent une raison inconnue.
 */
import { z } from 'zod';

export type SosConfig = {
  /** La durée du partage forcé de la position : au-delà, le SOS expire. */
  readonly liveMinutes: number;
  /** Sans aucun accusé passé ce délai, les Proches désignés le reçoivent (`sos.escalateAfterSec`). */
  readonly escalateAfterSec: number;
  /** Sans aucun accusé passé ce délai, l'app propose le numéro d'urgence (`sos.emergencyNumberAfterSec`). */
  readonly emergencyNumberAfterSec: number;
  /** La dérive d'horloge tolérée vers le futur pour une position rapportée. */
  readonly maxFutureSkewSec: number;
  /** Le nombre maximal de Proches désignés pour l'escalade. */
  readonly maxEscalationContacts: number;
};

export const SOS_CONFIG: SosConfig = {
  liveMinutes: 60,
  escalateAfterSec: 120,
  emergencyNumberAfterSec: 300,
  maxFutureSkewSec: 120,
  maxEscalationContacts: 10,
};

/** Les types des pushs : une alerte qui sonne comme le Bring (hors quota), et sa fin qui la remplace. */
export const SOS_ALERT_PUSH_TYPE = 'sos_alert' as const;
export const SOS_ENDED_PUSH_TYPE = 'sos_ended' as const;

export const SOS_ACK_KINDS = ['seen', 'coming'] as const;
export type SosAckKind = (typeof SOS_ACK_KINDS)[number];

export const SOS_ENDED_REASONS = ['ended', 'expired', 'withdrawn'] as const;
export type SosEndedReason = (typeof SOS_ENDED_REASONS)[number];

/** Par quel chemin un lecteur reçoit le SOS : Sang, ou Proche désigné en escalade. */
export const SOS_VIAS = ['blood', 'escalation'] as const;
export type SosVia = (typeof SOS_VIAS)[number];

const objectId = z.string().regex(/^[0-9a-f]{24}$/i);
const instant = z.iso.datetime({ offset: true });

export const sosPositionSchema = z
  .object({
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    accuracy: z.number().min(0).max(100_000).optional(),
    recordedAt: instant,
  })
  .strict();
export type SosPosition = z.infer<typeof sosPositionSchema>;

export const sosBatterySchema = z.object({ level: z.number().int().min(0).max(100), charging: z.boolean() }).strict();
export type SosBattery = z.infer<typeof sosBatterySchema>;

/** Le déclenchement : discret ou non, et ce que la personne donne d'elle-même. Rien d'autre. */
export const sosTriggerSchema = z
  .object({ discreet: z.boolean().optional(), position: sosPositionSchema.optional(), battery: sosBatterySchema.optional() })
  .strict();
export type SosTrigger = z.infer<typeof sosTriggerSchema>;

/** La position en direct pendant le SOS. */
export const sosPositionUpdateSchema = z.object({ position: sosPositionSchema, battery: sosBatterySchema.optional() }).strict();
export type SosPositionUpdate = z.infer<typeof sosPositionUpdateSchema>;

export const SOS_CANCEL_CODE_PATTERN = /^\d{6,8}$/;
const cancelCode = z.string().regex(SOS_CANCEL_CODE_PATTERN);

/** La fin : le code d'annulation, exigé seulement s'il est réglé. */
export const sosEndSchema = z.object({ code: cancelCode.optional() }).strict();
export type SosEnd = z.infer<typeof sosEndSchema>;

export const sosAckSchema = z.object({ kind: z.enum(SOS_ACK_KINDS) }).strict();
export type SosAckInput = z.infer<typeof sosAckSchema>;

/** Les Proches désignés pour l'escalade (aucun par défaut), et le code d'annulation (ou son retrait). */
export const sosSettingsUpdateSchema = z
  .object({
    escalationUserIds: z.array(objectId).max(SOS_CONFIG.maxEscalationContacts).optional(),
    cancelCode: cancelCode.nullable().optional(),
    /** Le code en cours : exigé pour retirer ou changer le code, ou retirer un Proche désigné, quand un code est réglé. */
    currentCode: cancelCode.optional(),
  })
  .strict();
export type SosSettingsUpdate = z.infer<typeof sosSettingsUpdateSchema>;
export type SosSettings = { readonly escalationUserIds: readonly string[]; readonly hasCancelCode: boolean };

export type SosAck = { readonly userId: string; readonly kind: SosAckKind; readonly at: string };
const sosAckEntrySchema = z.object({ userId: objectId, kind: z.enum(SOS_ACK_KINDS), at: instant });

/** Ce qu'un LECTEUR voit : des comptes d'accusés et le sien, jamais l'identité des autres lecteurs. */
export const sosStateSchema = z.object({
  userId: objectId,
  startedAt: instant,
  expiresAt: instant,
  discreet: z.boolean().catch(false),
  via: z.enum(SOS_VIAS).catch('blood'),
  position: sosPositionSchema.optional().catch(undefined),
  battery: sosBatterySchema.optional().catch(undefined),
  seenCount: z.number().int().min(0),
  comingCount: z.number().int().min(0),
  myAck: z.enum(SOS_ACK_KINDS).nullable().catch(null),
  escalated: z.boolean(),
});
export type SosState = {
  readonly userId: string;
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly discreet: boolean;
  readonly via: SosVia;
  readonly position?: SosPosition;
  readonly battery?: SosBattery;
  readonly seenCount: number;
  readonly comingCount: number;
  readonly myAck: SosAckKind | null;
  readonly escalated: boolean;
};

/** Ce que la PERSONNE en SOS voit : qui a vu, qui arrive, et quand le numéro d'urgence est proposé. */
export type SosOwnState = {
  readonly startedAt: string;
  readonly expiresAt: string;
  readonly discreet: boolean;
  readonly acks: readonly SosAck[];
  readonly escalated: boolean;
  /** `null` dès qu'un accusé est arrivé : le numéro ne sera plus proposé. */
  readonly emergencyNumberDueAt: string | null;
};
export const sosOwnStateSchema = z.object({
  startedAt: instant,
  expiresAt: instant,
  discreet: z.boolean(),
  acks: z.array(sosAckEntrySchema),
  escalated: z.boolean(),
  emergencyNumberDueAt: instant.nullable(),
});

/** `sos:started` / `sos:updated` — à un lecteur, dans `user:<lecteur>`. */
export const sosStartedEventDataSchema = z.object({ userId: objectId, state: sosStateSchema });
export type SosStartedEventData = { readonly userId: string; readonly state: SosState };
export type SosUpdatedEventData = SosStartedEventData;

/** `sos:ended` — fin, expiration, ou plus servi. */
/** `startedAt` nomme l'épisode qui finit : un client ignore la fin d'un épisode qui n'est pas celui qu'il affiche (SOS relancé). */
export const sosEndedEventDataSchema = z.object({ userId: objectId, reason: z.enum(SOS_ENDED_REASONS).catch('withdrawn'), startedAt: instant.optional() });
export type SosEndedEventData = { readonly userId: string; readonly reason: SosEndedReason; readonly startedAt?: string };

/** `sos:ack-received` — à la personne en SOS : qui a accusé, et comment. */
export const sosAckReceivedEventDataSchema = sosAckEntrySchema;
export type SosAckReceivedEventData = SosAck;

/** `sos:emergency-number-due` — à la personne en SOS : le numéro de son pays, à proposer. */
export type SosEmergencyNumberDueEventData = { readonly at: string };

export const sosSnapshotSchema = z.object({ items: z.array(sosStateSchema) });
export type SosSnapshot = { readonly items: readonly SosState[] };

/** L'accusé de `POST /me/sos` : l'état propre, et le nombre de Sangs atteints (0 = aucun Sang n'a pu le recevoir). */
export type SosTriggerAck = { readonly state: SosOwnState; readonly reached: number };
