/**
 * LE BRING — un son FORCÉ sur le téléphone de l'autre, pour l'urgence extrême
 * (#13936, décision porteur D-3 du 2026-10-31, #13945).
 *
 * UN contrat, lu par la passerelle et par les trois clients :
 *
 * - `GET  /api/v1/bring/:userId` → {@link BringAvailability} : le bouton existe-t-il,
 *   et combien en reste-t-il aujourd'hui ? `available: false` ⇒ le bouton DISPARAÎT
 *   (« Bring indisponible »), sans dire pourquoi.
 * - `POST /api/v1/bring/:userId` → {@link BringSent} (201) ; refus codés par
 *   {@link BRING_ERROR_CODES}. Corps optionnel {@link BringSendBody} : un message prêt (#26042).
 * - `DELETE /api/v1/bring/:bringId` → arrêt, par le destinataire (un geste) ou par
 *   l'expéditeur (annulation) ; propagé à TOUS les appareils des deux. Corps optionnel
 *   {@link BringStopBody} : le destinataire peut répondre une phrase prête (#26024, #26042) ; sans réponse, il arrête sans rien dire.
 * - Le message et la réponse s'écrivent aussi dans la conversation privée, sous l'indicateur
 *   `BringMessageMetadata` (`../utils/bring-message.ts`).
 * - Un message envoyé par l'app peut NOMMER le Bring qu'il porte ({@link BringSendLink}, #26050) : la passerelle pose
 *   alors le même indicateur, ou laisse le message sans lui.
 * - Socket, room `user:<id>` : `bring:ring` ({@link BringRingEventData}) chez le
 *   destinataire, `bring:stopped` ({@link BringStoppedEventData}) chez les DEUX.
 * - Push : {@link BRING_PUSH_TYPES} dans `data.type`, charge {@link BringPushData}.
 * - Réglage par personne : `GET|PUT /api/v1/relations/:userId/settings`
 *   ({@link RelationPersonSettings}) — `bringBlocked: true` coupe le Bring de cette
 *   personne vers moi.
 *
 * Les règles, que les clients ne recalculent pas : ouvert dès FRIEND (niveau
 * effectif), quota PAR JOUR calendaire du destinataire et par paire orientée
 * (`RELATION_THRESHOLDS.bring.perDay`), disponible par défaut, bloquable par
 * personne, il PASSE Ne pas déranger, les heures calmes et le réglage « sons » :
 * c'est une catégorie à part, comme la sonnerie d'appel.
 *
 * Zod retire les champs inconnus : un client plus ancien lit une passerelle plus
 * récente, et chaque champ ajouté plus tard l'est en ADDITIF.
 */
import { z } from 'zod';

/** La durée pendant laquelle un Bring sonne au plus, et la vie de son push. */
export const BRING_RING_WINDOW_MS = 120_000;

/** Le son du Bring sur iOS : la sonnerie d'appel du bundle principal (30 s au plus). */
export const BRING_IOS_SOUND = 'Ringtone.caf';

export const BRING_ERROR_CODES = {
  /**
   * N'est plus servi depuis #14677 : un blocage se sert en `NOT_ALLOWED`, que
   * rien ne distingue d'un niveau insuffisant. Gardé pour qu'un client le lise
   * encore comme « indisponible » face à une passerelle plus ancienne.
   */
  BLOCKED: 'BRING_BLOCKED',
  /** Pas de lien d'au moins Ami, compte bloqué ou introuvable — 403, sans distinction. */
  NOT_ALLOWED: 'BRING_NOT_ALLOWED',
  /** Le quota du jour est atteint — 429. */
  QUOTA_EXCEEDED: 'BRING_QUOTA_EXCEEDED',
  /** Le Bring n'existe plus (déjà arrêté, expiré) ou n'est pas le mien — 404. */
  NOT_FOUND: 'BRING_NOT_FOUND',
  /**
   * L'envoi n'a pas sonné parce qu'un arrêt l'a devancé (#23953) — 404, comme `NOT_FOUND`, pour qu'un client
   * d'avant garde sa lecture. Un client qui le connaît se TAIT : l'expéditeur vient d'annuler, rien n'a échoué.
   * Il ne dit pas QUI a arrêté : un blocage posé à cet instant se lit de même, sans rien annoncer au bloqué.
   */
  CANCELLED: 'BRING_CANCELLED',
  /** Le compteur du quota est injoignable : on ne sonne pas sans compter — 503. */
  UNAVAILABLE: 'BRING_UNAVAILABLE',
  /** Le service est coupé sur cette passerelle (`BRING_ENABLED`) — 403, le même pour tous. */
  DISABLED: 'BRING_DISABLED',
} as const;
export type BringErrorCode = (typeof BRING_ERROR_CODES)[keyof typeof BRING_ERROR_CODES];

/**
 * Qui a arrêté : le destinataire (un geste, ou un blocage qu'il pose) ou
 * l'expéditeur (une annulation, ou un blocage qu'il pose). Aucune raison ne dit
 * « bloqué » : un blocage n'est jamais annoncé au bloqué, il n'en reçoit RIEN. Le
 * serveur n'émet rien à l'expiration : chaque client cesse de sonner à `expiresAt`.
 */
export const BRING_STOP_REASONS = ['recipient', 'sender'] as const;
export type BringStopReason = (typeof BRING_STOP_REASONS)[number];

/**
 * Les messages PRÊTS qu'un Bring porte (#26042). Des identifiants, jamais un texte libre : chaque lecteur lit la
 * phrase dans SA langue (`../utils/bring-phrases.ts`, la seule table).
 */
export const BRING_MESSAGES = ['call_me', 'need_help', 'where_are_you'] as const;
export type BringMessage = (typeof BRING_MESSAGES)[number];

/**
 * Ce que le DESTINATAIRE répond en arrêtant (#26024, #26042, #26050). Un `reply` de l'expéditeur est accepté et sans effet.
 * Absent : un arrêt simple, ou un client d'avant — jamais le signe d'un blocage.
 */
export const BRING_STOP_REPLIES = [
  'ok', 'available', 'coming', 'operational', 'yo_bro', 'yo_sis', 'yep',
  'call_you_back', 'five_minutes', 'not_now', 'call_me', 'where_are_you',
] as const;
export type BringStopReply = (typeof BRING_STOP_REPLIES)[number];

/** Un identifiant qu'on ne connaît pas (encore) se lit ABSENT : il ne fait jamais manquer une sonnerie ni un arrêt. */
const servedMessage = z.enum(BRING_MESSAGES).optional().catch(undefined);
const servedStopReply = z.enum(BRING_STOP_REPLIES).optional().catch(undefined);

/**
 * Les corps, optionnels, de l'envoi et de l'arrêt. Ils ne se refusent JAMAIS (#26042) : absent, illisible ou
 * inconnu, le geste aboutit sans phrase — une urgence ne se refuse pas pour un mot.
 */
export const bringSendBodySchema = z.object({ message: servedMessage }).catch({});
export type BringSendBody = { readonly message?: BringMessage };
export const bringStopBodySchema = z.object({ reply: servedStopReply }).catch({});
export type BringStopBody = { readonly reply?: BringStopReply };

/** Après la fin de la sonnerie, le temps d'écrire le message qui la porte ou y répond (#26050). */
export const BRING_LINK_GRACE_MS = 10 * 60_000;

/**
 * Les deux champs facultatifs d'un envoi de message (#26050), REST et socket ; leur valeur est le `bringId`.
 * `bringSent` : la bulle de départ, de qui a fait sonner. `bringReplyTo` : la réponse, de qui l'a reçu. Rien d'autre
 * ne voyage, et surtout pas la phrase. Jamais refusés : malformés, étrangers ou trop tardifs, le message part sans
 * indicateur, et rien ne le dit.
 */
export type BringSendLink = { readonly bringSent?: unknown; readonly bringReplyTo?: unknown };

/** Les types de push (`data.type`) : la sonnerie, et son arrêt silencieux. */
export const BRING_PUSH_TYPES = { RING: 'bring', STOPPED: 'bring_stopped' } as const;

/**
 * `perDay` / `remainingToday` : `null` = illimité (Atome). `resetsAt` : minuit du
 * jour calendaire du DESTINATAIRE (son fuseau, UTC à défaut). Quand
 * `available` est faux, `remainingToday` vaut 0 et rien ne dit pourquoi.
 */
export const bringAvailabilitySchema = z.object({
  userId: z.string(),
  available: z.boolean(),
  perDay: z.number().int().nonnegative().nullable(),
  remainingToday: z.number().int().nonnegative().nullable(),
  resetsAt: z.string(),
});
export type BringAvailability = z.infer<typeof bringAvailabilitySchema>;

export const bringSentSchema = z.object({
  bringId: z.string(),
  toUserId: z.string(),
  sentAt: z.string(),
  expiresAt: z.string(),
  perDay: z.number().int().nonnegative().nullable(),
  remainingToday: z.number().int().nonnegative().nullable(),
  message: servedMessage,
});
export type BringSent = z.infer<typeof bringSentSchema>;

export const bringRingEventSchema = z.object({
  bringId: z.string(),
  fromUserId: z.string(),
  toUserId: z.string(),
  sentAt: z.string(),
  expiresAt: z.string(),
  message: servedMessage,
});
export type BringRingEventData = z.infer<typeof bringRingEventSchema>;

export const bringStoppedEventSchema = z.object({
  bringId: z.string(),
  fromUserId: z.string(),
  toUserId: z.string(),
  reason: z.enum(BRING_STOP_REASONS),
  reply: servedStopReply,
  stoppedAt: z.string(),
});
export type BringStoppedEventData = z.infer<typeof bringStoppedEventSchema>;

/** Les réglages par personne (`/relations/:userId/settings`) : `./relation-person-settings.ts`. */
export * from './relation-person-settings.js';

/**
 * Le `data` des pushes du Bring (APNs et FCM : `Record<string, string>`).
 *
 * - `bring` — iOS : alerte `interruption-level: time-sensitive` (ou `critical` quand
 *   l'entitlement est accordé), son {@link BRING_IOS_SOUND}, catégorie `BRING`, expirée
 *   à `expiresAt`. Android : DATA-ONLY haute priorité, TTL = la fenêtre — le client
 *   lève son service au premier plan sur le flux `USAGE_ALARM` ; `title`, `body` et
 *   `stopLabel` voyagent dans `data`, localisés à la langue du destinataire. Avec un message prêt, `body` EST la
 *   phrase et `message` son identifiant — absents quand le destinataire masque l'aperçu (`showPreview: false`).
 * - `bring_stopped` — iOS : alerte `passive` (ni son ni écran) qui REMPLACE la bannière par
 *   son `apns-collapse-id: bring-<id>`, même app tuée ; Android : data-only. Chaque appareil
 *   du destinataire cesse de sonner et retire la bannière `bringId`.
 */
export const bringPushDataSchema = z.object({
  type: z.literal(BRING_PUSH_TYPES.RING),
  bringId: z.string(),
  fromUserId: z.string(),
  fromName: z.string(),
  fromAvatar: z.string(),
  sentAt: z.string(),
  expiresAt: z.string(),
  title: z.string(),
  body: z.string(),
  stopLabel: z.string(),
  message: servedMessage,
});
export type BringPushData = z.infer<typeof bringPushDataSchema>;

export const bringStoppedPushDataSchema = z.object({
  type: z.literal(BRING_PUSH_TYPES.STOPPED),
  bringId: z.string(),
  reason: z.enum(BRING_STOP_REASONS),
  reply: servedStopReply,
});
export type BringStoppedPushData = z.infer<typeof bringStoppedPushDataSchema>;
