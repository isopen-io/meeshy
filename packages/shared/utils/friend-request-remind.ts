/**
 * RELANCER UNE DEMANDE D'AMI (#22743, vue Amis v3 — O1, S1).
 *
 * L'émetteur d'une demande en attente peut la relancer : le destinataire est
 * prévenu de nouveau et la demande remonte dans « À répondre ». La règle qui
 * décide QUAND vit ici, et nulle part ailleurs : la passerelle l'applique, les
 * clients l'affichent (« Relancée il y a 2 h », geste inactif jusqu'à
 * `nextRemindAt`).
 *
 * - Une relance attend 24 h après le DERNIER envoi — l'envoi de la demande
 *   compte : il a déjà prévenu le destinataire.
 * - Une demande ne reçoit que trois relances. Au plafond, `nextRemindAt` est
 *   `null` : il n'y a plus de prochaine fois.
 * - Une demande remonte à la date de son dernier envoi (`friendRequestSurfacedAt`) :
 *   c'est la clé de « À répondre », la plus récente d'abord.
 *
 * Même forme que la relance d'une invitation par e-mail
 * (`invitationResendWindow`, `referral-funnel.ts`) ; le délai est plus court
 * parce que le destinataire est déjà sur Meeshy. Rejouée par les trois clients
 * sur `packages/shared/design/friends/friend-request-remind-vectors.json`.
 */

export const FRIEND_REQUEST_REMIND_INTERVAL_HOURS = 24;

export const FRIEND_REQUEST_MAX_REMINDS = 3;

/** Le refus d'une relance trop tôt : la réponse porte `nextRemindAt`. */
export const FRIEND_REQUEST_REMIND_TOO_SOON = 'FRIEND_REQUEST_REMIND_TOO_SOON';

/** Le refus d'une relance au plafond : `nextRemindAt` est `null`. */
export const FRIEND_REQUEST_REMIND_EXHAUSTED = 'FRIEND_REQUEST_REMIND_EXHAUSTED';

export type FriendRequestRemindRefusal = 'too-soon' | 'exhausted';

export type FriendRequestRemindWindow = {
  readonly canRemind: boolean;
  readonly remindsLeft: number;
  /** Quand la relance redevient possible — déjà passée si elle l'est ; `null` au plafond. */
  readonly nextRemindAt: Date | null;
  /** Pourquoi la relance est refusée maintenant ; `null` quand elle est possible. */
  readonly refusal: FriendRequestRemindRefusal | null;
};

export type FriendRequestRemindFacts = {
  /** La création de la demande : son premier envoi. */
  readonly sentAt: Date;
  /** La dernière relance ; `null` ou absente : jamais relancée. */
  readonly remindedAt?: Date | null;
  /** Les relances déjà faites ; `null`, absent ou illisible : zéro. */
  readonly remindCount?: number | null;
};

const HOUR_MS = 3_600_000;

const isDate = (value: Date | null | undefined): value is Date => value instanceof Date && Number.isFinite(value.getTime());

/** Les relances déjà faites, lues sans confiance : jamais négatives, jamais fractionnaires. */
export const friendRequestRemindCount = (remindCount: number | null | undefined): number =>
  typeof remindCount === 'number' && Number.isFinite(remindCount) && remindCount > 0 ? Math.trunc(remindCount) : 0;

/** Le dernier envoi de la demande : sa dernière relance, sinon sa création. C'est la date à laquelle elle remonte. */
export function friendRequestSurfacedAt(facts: Pick<FriendRequestRemindFacts, 'sentAt' | 'remindedAt'>): Date {
  const { sentAt, remindedAt } = facts;
  return isDate(remindedAt) && remindedAt.getTime() > sentAt.getTime() ? remindedAt : sentAt;
}

/** Quand la relance redevient possible, sans horloge : `null` au plafond. */
export function friendRequestNextRemindAt(facts: FriendRequestRemindFacts): Date | null {
  if (friendRequestRemindCount(facts.remindCount) >= FRIEND_REQUEST_MAX_REMINDS) return null;
  return new Date(friendRequestSurfacedAt(facts).getTime() + FRIEND_REQUEST_REMIND_INTERVAL_HOURS * HOUR_MS);
}

export function friendRequestRemindWindow(input: FriendRequestRemindFacts & { readonly now: Date }): FriendRequestRemindWindow {
  const remindsLeft = Math.max(0, FRIEND_REQUEST_MAX_REMINDS - friendRequestRemindCount(input.remindCount));
  const nextRemindAt = friendRequestNextRemindAt(input);
  if (nextRemindAt === null) return { canRemind: false, remindsLeft, nextRemindAt, refusal: 'exhausted' };
  const canRemind = input.now.getTime() >= nextRemindAt.getTime();
  return { canRemind, remindsLeft, nextRemindAt, refusal: canRemind ? null : 'too-soon' };
}
