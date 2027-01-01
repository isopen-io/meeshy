/**
 * QUI PEUT PARLER À QUI par le talkie (#13935, D-4) — jugé à l'ouverture d'une
 * prise de parole, puis REJUGÉ en arrière-plan pendant qu'elle dure
 * (`talkieRelay.ts`). Un fragment ne relit que la coupure (`talkieCut.ts`) : le
 * chemin critique ne touche jamais la base.
 *
 * ## L'ordre des verdicts
 *
 * 1. la LOI (`resolveRelationAccess`, feature `talkie`) sur le niveau du site
 *    unique (`niveauEffectif`) : dès Proche, rien si l'un a bloqué l'autre, aucun
 *    refus d'âge. Le consentement qu'elle exige est la PRÉFÉRENCE DE RÉCEPTION du
 *    destinataire (#14407), active par défaut, coupée pour cette personne
 *    (`talkieBlockedAt`) ou pour tous (`notification.talkieEnabled`) ⇒
 *    `TALKIE_BLOCKED` ; tout autre refus ⇒ `TALKIE_NOT_ALLOWED`, indistincts ;
 * 2. la paire a une conversation directe CHIFFRÉE DE BOUT EN BOUT et la voix n'est
 *    PAS scellée sur l'appareil ⇒ `TALKIE_E2EE_CONVERSATION` (E10, #14408) : rien de
 *    clair ne passe à côté d'une conversation que les deux ont chiffrée. Une voix
 *    scellée (#13949) passe : le serveur ne voit que des octets qu'il ne lit pas.
 *    À l'inverse, une voix scellée dans une paire SANS conversation chiffrée ⇒
 *    `TALKIE_INVALID` : sa clé ne voyage que par le relais des signaux E2EE, lié à
 *    une conversation chiffrée, donc le destinataire ne pourrait pas la déchiffrer ;
 * 3. la présence du destinataire n'est pas servie à l'émetteur (masquée, ou hors du
 *    niveau), ou il est en APPEL, en heures calmes, ou sans appareil connecté ⇒
 *    `TALKIE_FALLBACK_VOICE` : l'émetteur envoie un message vocal. Le même code dans
 *    tous ces cas : il ne dit rien qu'on ne voie déjà ; les heures calmes sont le
 *    « Ne pas déranger » posé, sinon la nuit de la politique (#14482), tous deux à
 *    l'heure de l'appareil du destinataire (`timezone` puis UTC à défaut pour la nuit).
 *    Entre deux Sangs, la nuit de la politique ne tait rien : le Sang ouvre tout
 *    (décision porteur 2027-01-01) ; un « Ne pas déranger » posé, lui, se respecte ;
 * 4. (#17142) quand la SEULE indisponibilité est l'absence de socket, et que le
 *    destinataire a gardé ses pushs et un jeton actif (PushToTalk, APNs ou FCM), la
 *    prise de parole s'ouvre en mode `waking` : un push le réveille, sa voix l'attend.
 *    Appel, heures calmes et présence masquée gardent le repli : ces gardes
 *    passent AVANT le réveil. Un jeton ne suffit pas (#17249) : il faut que son
 *    TRANSPORT parte (APNs complet pour PushToTalk ou APNs, FCM pour Android). Sinon le
 *    repli, et le refus porte `wakeMiss`, la cause que le journal nomme. Une voix
 *    DÉJÀ réveillée (`held`, #18034) a envoyé son push : son rejugement ne relit pas
 *    les jetons — une lecture lente ou en panne ne coupe plus une voix légitime.
 *
 * Les étapes 2 et 3 ne se jugent qu'APRÈS la loi : un inconnu n'apprend ni le
 * chiffrement d'une paire, ni la disponibilité de quelqu'un. Le chiffrement et la
 * présence servie se LISENT ensemble ; le verdict, lui, garde l'ordre ci-dessus.
 *
 * Une lecture qui échoue FERME (`TALKIE_UNAVAILABLE`) : une voix ne part pas sur
 * un doute.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { NOTIFICATION_PREFERENCE_DEFAULTS, type NotificationPreference } from '@meeshy/shared/types/preferences/notification';
import { TALKIE_ERROR_CODES, TALKIE_FALLBACK_VOICE_MESSAGE, type TalkieErrorCode } from '@meeshy/shared/types/talkie';
import { declaredAgeClass } from '@meeshy/shared/utils/age';
import { PHOTO_ALERT_POLICY } from '@meeshy/shared/utils/game/photo-alert-policy';
import { canonicalTimeZone } from '@meeshy/shared/utils/local-time';
import { isWithinDnd } from '@meeshy/shared/utils/notification-dnd';
import { type RelationAccessReason } from '@meeshy/shared/utils/relation-access';
import { resolveRelationAccessWithReception } from '@meeshy/shared/utils/relation-emitter-consent';
import { bloodBundleAcceptedOf } from '../relations/relationConsent';
import { isBlockedBetween } from '../../utils/blocking';
import { niveauEffectif } from '../friendship';
import { END_TO_END_DIRECT_CONVERSATION } from '../conversations/directPair';
import { accountParticipantIds, LIVE_CALL_PARTICIPATION } from '../calls/liveCallParticipations';
import { isUsableAccount } from '../relations/usableAccount';
import { minuteOfDayInTimezone } from '../game/gameClock';

export type TalkieGateDb = Pick<
  PrismaClient,
  'user' | 'friendRequest' | 'userRelation' | 'relationFeatureSetting' | 'userPreferences' | 'participant' | 'callParticipant'
>;

/**
 * La cause EXACTE d'un refus, pour le journal du serveur seulement (#17131) : le client ne
 * reçoit que `code` et `message` (`talkieRelay.ts`), qui ne disent rien qu'on ne voie déjà.
 */
export type TalkieRefusalCause =
  | 'account'
  | `relation-${Exclude<RelationAccessReason, 'consent'>}`
  | 'consent'
  | 'e2ee'
  | 'sealed-without-e2ee'
  | 'presence-masked'
  | 'in-call'
  | 'not-connected'
  | 'dnd'
  | 'quiet-hours';

/** Pourquoi personne n'est réveillé (#17249) — pour le journal du serveur seulement, comme `cause`. */
export type TalkieWakeMiss =
  | 'push-disabled'
  | 'recipient-push-off'
  | 'no-token'
  | 'apns-not-configured'
  | 'fcm-not-configured'
  | 'lookup-failed';

export type TalkieRefusal = {
  readonly ok: false;
  readonly code: TalkieErrorCode;
  readonly message: string;
  readonly cause?: TalkieRefusalCause;
  readonly wakeMiss?: TalkieWakeMiss;
};
/** `pushtotalk` : un jeton PushToTalk iOS est enregistré ; `push` : un jeton APNs ou FCM ordinaire. */
export type TalkieWakeChannel = 'pushtotalk' | 'push';
/** Le canal qui PEUT partir, ou la raison pour laquelle aucun ne le peut ; `null` ⇒ aucun jeton. */
export type TalkieWakeLookup = TalkieWakeChannel | { readonly miss: TalkieWakeMiss } | null;
export type TalkieWaking = { readonly ok: true; readonly delivery: 'waking'; readonly channel: TalkieWakeChannel };
export type TalkieVerdict = { readonly ok: true; readonly delivery?: undefined } | TalkieWaking | TalkieRefusal;

const OPEN: TalkieVerdict = { ok: true };
const refuse = (code: TalkieErrorCode, message: string): TalkieRefusal => ({ ok: false, code, message });
const because = (refusal: TalkieRefusal, cause: TalkieRefusalCause): TalkieRefusal => ({ ...refusal, cause });
export const TALKIE_NOT_ALLOWED: TalkieRefusal = refuse(TALKIE_ERROR_CODES.NOT_ALLOWED, 'Talkie indisponible');
const BLOCKED = refuse(TALKIE_ERROR_CODES.BLOCKED, 'Talkie indisponible');
const E2EE = refuse(TALKIE_ERROR_CODES.E2EE_CONVERSATION, 'Le talkie n’est pas chiffré de bout en bout : il est indisponible dans une conversation chiffrée');
const SEALED_WITHOUT_E2EE = refuse(TALKIE_ERROR_CODES.INVALID, 'Charge illisible');
const FALLBACK = refuse(TALKIE_ERROR_CODES.FALLBACK_VOICE, TALKIE_FALLBACK_VOICE_MESSAGE);
export const TALKIE_UNAVAILABLE: TalkieRefusal = refuse(TALKIE_ERROR_CODES.UNAVAILABLE, 'Talkie momentanément indisponible');

/** Le repli vocal d'un destinataire indisponible, sa cause dans l'ordre où on la lit. */
function unavailability(busy: boolean, connected: boolean, quietCause: TalkieRefusalCause | null): TalkieRefusalCause | null {
  if (busy) return 'in-call';
  if (!connected) return 'not-connected';
  return quietCause;
}

type RecipientClock = { readonly deviceTimeZone: string | null; readonly timezone: string | null };

/**
 * L'heure du destinataire : `deviceTimeZone` suit ses voyages, `timezone` date de son inscription.
 * Un fuseau illisible cède au suivant, puis UTC.
 */
const recipientZone = ({ deviceTimeZone, timezone }: RecipientClock): string | null =>
  [deviceTimeZone, timezone].map((zone) => (zone ? canonicalTimeZone(zone) : null)).find((zone) => zone !== null) ?? null;

/** La nuit de la politique, à l'heure du destinataire — jamais dans `dndUtcOffsetMinutes`, figé. */
function isPolicyNight(now: Date, recipient: RecipientClock): boolean {
  const hour = Math.floor(minuteOfDayInTimezone(now, recipientZone(recipient)) / 60);
  const { nightFromHour, nightToHour } = PHOTO_ALERT_POLICY.push;
  return nightFromHour > nightToHour ? hour >= nightFromHour || hour < nightToHour : hour >= nightFromHour && hour < nightToHour;
}

const PARTY_SELECT = { id: true, role: true, isActive: true, deletedAt: true, deactivatedAt: true, birthDate: true, deviceTimeZone: true, timezone: true } as const;

/** Un compte qui peut parler ou être parlé : actif, ni supprimé, ni désactivé. */
const usable = isUsableAccount;

async function notificationPrefsOf(prisma: Pick<PrismaClient, 'userPreferences'>, userId: string): Promise<NotificationPreference> {
  const row = await prisma.userPreferences.findUnique({ where: { userId }, select: { notification: true } });
  return { ...NOTIFICATION_PREFERENCE_DEFAULTS, ...((row?.notification ?? {}) as Partial<NotificationPreference>) };
}

/**
 * La paire partage-t-elle un tête-à-tête chiffré de bout en bout ? La définition est celle
 * de la règle de la paire (`END_TO_END_DIRECT_CONVERSATION`, #18036) : non obsolète, et que
 * le serveur ne lit pas (`e2ee` en toute casse, ou tout mode inconnu).
 */
export async function pairHasE2eeDirectConversation(prisma: Pick<PrismaClient, 'participant'>, a: string, b: string): Promise<boolean> {
  const mine = await prisma.participant.findMany({
    where: { userId: a, isActive: true, conversation: { is: END_TO_END_DIRECT_CONVERSATION } },
    select: { conversationId: true },
  });
  if (mine.length === 0) return false;
  const shared = await prisma.participant.findFirst({
    where: { userId: b, isActive: true, conversationId: { in: mine.map((m) => m.conversationId) } },
    select: { id: true },
  });
  return shared !== null;
}

/** Le destinataire est-il dans un appel en cours ? Lu par ses `Participant.id` (clé indexée, #10831). */
async function inActiveCall(prisma: Pick<PrismaClient, 'participant' | 'callParticipant'>, userId: string): Promise<boolean> {
  const participantIds = await accountParticipantIds(prisma, userId);
  if (participantIds.length === 0) return false;
  const live = await prisma.callParticipant.findFirst({
    where: { participantId: { in: participantIds }, ...LIVE_CALL_PARTICIPATION, callSession: { is: { status: 'active' } } },
    select: { id: true },
  });
  return live !== null;
}

export type TalkieGateDeps = {
  readonly prisma: TalkieGateDb;
  readonly now: () => Date;
  readonly recipientConnected: (userId: string) => Promise<boolean>;
  /** La présence du destinataire est-elle SERVIE à l'émetteur (`resolvePresenceVisibility`) ? */
  readonly presenceServed: (viewer: { readonly userId: string; readonly role: string }, targetId: string) => Promise<boolean>;
  /** Le canal par lequel réveiller le destinataire, ou pourquoi aucun ne part (#17142, #17249). Absent : jamais de réveil. */
  readonly wakeChannel?: (userId: string) => Promise<TalkieWakeLookup>;
};

const PUSH_OFF = { miss: 'recipient-push-off' } as const;
const NO_TOKEN = { miss: 'no-token' } as const;
const LOOKUP_FAILED = { miss: 'lookup-failed' } as const;

/** Un doute sur les jetons ne réveille personne et n'empêche rien : le repli vocal, sa cause nommée. */
async function wakeOf(
  wakeChannel: NonNullable<TalkieGateDeps['wakeChannel']>,
  userId: string,
  pushEnabled: boolean,
): Promise<TalkieWakeChannel | { readonly miss: TalkieWakeMiss }> {
  if (!pushEnabled) return PUSH_OFF;
  const found = await wakeChannel(userId).catch((): TalkieWakeLookup => LOOKUP_FAILED);
  return found ?? NO_TOKEN;
}

export async function judgeTalkie(
  deps: TalkieGateDeps,
  fromUserId: string,
  toUserId: string,
  options: { readonly sealed: boolean; readonly held?: TalkieWakeChannel } = { sealed: false },
): Promise<TalkieVerdict> {
  const { prisma } = deps;
  const [blocked, level, sender, recipient, setting, prefs] = await Promise.all([
    isBlockedBetween(prisma, fromUserId, toUserId),
    niveauEffectif(prisma, fromUserId, toUserId),
    prisma.user.findUnique({ where: { id: fromUserId }, select: PARTY_SELECT }),
    prisma.user.findUnique({ where: { id: toUserId }, select: PARTY_SELECT }),
    prisma.relationFeatureSetting.findUnique({
      where: { ownerId_otherId: { ownerId: toUserId, otherId: fromUserId } },
      select: { talkieBlockedAt: true, bloodBundleAcceptedAt: true, bloodBundleVersion: true },
    }),
    notificationPrefsOf(prisma, toUserId),
  ]);
  if (!usable(sender) || !usable(recipient)) return because(TALKIE_NOT_ALLOWED, 'account');

  const now = deps.now();
  const verdict = resolveRelationAccessWithReception({
    viewerId: fromUserId,
    targetId: toUserId,
    grantedByViewer: level,
    grantedByTarget: level,
    sharesCommunity: false,
    blockedEitherWay: blocked,
    viewerMinor: declaredAgeClass(sender.birthDate, now),
    targetMinor: declaredAgeClass(recipient.birthDate, now),
    viewerRole: sender.role,
    targetRole: recipient.role,
    feature: 'talkie',
    cut: prefs.talkieEnabled === false || Boolean(setting?.talkieBlockedAt),
    bloodBundleAccepted: bloodBundleAcceptedOf(setting),
  });
  if (!verdict.allowed) {
    return verdict.reason === 'consent' ? because(BLOCKED, 'consent') : because(TALKIE_NOT_ALLOWED, `relation-${verdict.reason}`);
  }

  // Le chiffrement de la paire et la présence servie se lisent ENSEMBLE (#17094) : le
  // verdict garde son ordre, l'ouverture n'attend plus la somme des deux lectures.
  const [encrypted, presenceShown] = await Promise.all([
    pairHasE2eeDirectConversation(prisma, fromUserId, toUserId),
    deps.presenceServed({ userId: fromUserId, role: sender.role }, toUserId),
  ]);
  if (encrypted && !options.sealed) return because(E2EE, 'e2ee');
  if (!encrypted && options.sealed) return because(SEALED_WITHOUT_E2EE, 'sealed-without-e2ee');

  // La disponibilité (appel, heures calmes, appareils connectés) n'est lue que si la
  // présence du destinataire est SERVIE à l'émetteur : sinon le même repli, quel que soit
  // l'état — le talkie ne devient pas un oracle de la présence que la cible a masquée.
  if (!presenceShown) return because(FALLBACK, 'presence-masked');
  const [busy, connected] = await Promise.all([inActiveCall(prisma, toUserId), deps.recipientConnected(toUserId)]);
  // UNE règle d'heures calmes : le « Ne pas déranger » posé quand il l'est, sinon la nuit de la politique,
  // que le Sang traverse. Le niveau est celui du LIEN : les outils d'équipe ne font pas deux Sangs.
  const quietCause: TalkieRefusalCause | null = prefs.dndEnabled
    ? (isWithinDnd(prefs, now, recipient.deviceTimeZone) ? 'dnd' : null)
    : (level !== 'BLOOD' && isPolicyNight(now, recipient) ? 'quiet-hours' : null);
  const cause = unavailability(busy, connected, quietCause);
  if (cause === null) return OPEN;
  if (cause !== 'not-connected' || quietCause !== null) return because(FALLBACK, cause);
  if (options.held) return { ok: true, delivery: 'waking', channel: options.held };
  const { wakeChannel } = deps;
  if (!wakeChannel) return because(FALLBACK, cause);
  const wake = await wakeOf(wakeChannel, toUserId, prefs.pushEnabled !== false);
  return typeof wake === 'string' ? { ok: true, delivery: 'waking', channel: wake } : { ...because(FALLBACK, cause), wakeMiss: wake.miss };
}
