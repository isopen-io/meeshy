/**
 * L'ACTIVATION d'un nouveau contact prouvé (#26844) : le site unique où les deux
 * familles de routes écrivent `User.email` et `User.phoneNumber`, avec tout ce
 * qui part à côté — l'événement de sécurité, le cache d'identité, l'avis au
 * contact déjà vérifié, l'arrivée annoncée et l'engagement crédité. Un contact
 * changé par l'équipe s'écrit ailleurs (`services/admin/team-contact-change`), et
 * s'annonce par ici (`prepareTeamContactNotices`).
 */
import type { FastifyReply } from 'fastify';
import type { Prisma, PrismaClient, User } from '@meeshy/shared/prisma/client';
import { authUserCacheKey } from '../../middleware/auth';
import { deferAfterResponse } from '../../utils/after-response';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { revokePasswordResetTokensForEmailChange, revokeRecoveryForPhoneChange } from '../../utils/password-reset-revocation';
import { sendBadRequest } from '../../utils/response';
import { withRetry } from '../../utils/write-conflict-retry';
import { getCacheStore } from '../CacheStore';
import { maskEmail } from '../PhonePasswordResetService';
import { scheduleContactJoinedAnnouncement } from '../notifications/contact-joined';
import type { NotificationService } from '../notifications/NotificationService';
import { creditContactProof } from './contact-proof-engagement';
import { contactChangeToAnnounce, emailBeforeHold, eraseEndedHoldAddresses, eraseKeptAddresses, recordContactReplacement, type ContactHolder, type ContactProof } from './contact-replacement';
import { contactReplacementText, type ContactAlertType, type ContactChangeKind, type ContactChannel } from './contact-replacement-texts';
import { inContactTurn } from './contact-turns';
import { sendPhoneCheckUnavailable } from './phone-check-unavailable';
import { PhoneNumberBusy, PhoneNumberLockUnavailable, numberHeldElsewhere, withPhoneNumberLock } from './phone-number-lock';

const logger = enhancedLogger.child({ module: 'ContactChangeActivation' });

export type ContactNotifier = Pick<NotificationService, 'createNotification'>;

export type ContactChange = {
  readonly channel: ContactChannel;
  /** Le compte tel qu'il était AVANT le changement : c'est l'ancien contact qu'on prévient. */
  readonly holder: ContactHolder;
  readonly value: string;
  readonly proof: ContactProof;
  /** La langue du titulaire, pour l'avis. */
  readonly language: string;
};

/** Ce qu'un avis dit : `null` quand le numéro a été retiré sans être remplacé. */
type AnnouncedChange = Pick<ContactChange, 'channel' | 'holder' | 'language'> & { readonly value: string | null };

const activatedFields = (channel: ContactChannel, value: string, now: Date) =>
  channel === 'email'
    ? { email: value, emailVerifiedAt: now, pendingEmail: null, pendingEmailVerificationToken: null, pendingEmailVerificationExpiry: null }
    : { phoneNumber: value, phoneVerifiedAt: now, pendingPhoneNumber: null, pendingPhoneVerificationCode: null, pendingPhoneVerificationExpiry: null };

type ContactChangeDeps = { readonly prisma: PrismaClient; readonly notifications?: ContactNotifier | null };

/** La demande telle qu'elle a été LUE : sa valeur et le secret stocké. Rien ne s'écrit pour une autre. */
type PendingRequest = {
  readonly channel: ContactChannel;
  readonly userId: string;
  readonly value: string;
  readonly storedSecret: string | null;
};

const stillPending = ({ channel, userId, value, storedSecret }: PendingRequest) =>
  channel === 'email'
    ? { id: userId, pendingEmail: value, pendingEmailVerificationToken: storedSecret ?? null }
    : { id: userId, pendingPhoneNumber: value, pendingPhoneVerificationCode: storedSecret ?? null };

const prismaCodeOf = (error: unknown): unknown => (error as { readonly code?: unknown } | null)?.code;
const REQUEST_GONE = 'P2025';
const VALUE_TAKEN = 'P2002';

/**
 * Un nouveau secret pour CETTE demande : la preuve qu'elle porte ne passe à
 * aucune autre. Faux quand elle n'est plus en attente, et rien n'est écrit.
 *
 * La transaction n'est pas décorative : le connecteur MongoDB de Prisma lit la
 * ligne filtrée PUIS l'écrit par son identifiant ; elle seule refuse ce qui a
 * changé entre les deux (P2034, rejoué).
 */
export async function renewContactRequest(
  prisma: Pick<PrismaClient, '$transaction'>,
  request: PendingRequest,
  renewed: { readonly secret: string; readonly expiresAt: Date },
): Promise<boolean> {
  const data = request.channel === 'email'
    ? { pendingEmailVerificationToken: renewed.secret, pendingEmailVerificationExpiry: renewed.expiresAt }
    : { pendingPhoneVerificationCode: renewed.secret, pendingPhoneVerificationExpiry: renewed.expiresAt };
  try {
    await withRetry(() => prisma.$transaction((tx) => tx.user.update({ where: stillPending(request), data, select: { id: true } })));
    return true;
  } catch (error) {
    if (prismaCodeOf(error) === REQUEST_GONE) return false;
    throw error;
  }
}

type RefusedActivation = 'request-gone' | 'value-taken' | 'phone-check-unavailable';
export type ContactActivation = { readonly kind: 'activated'; readonly user: User } | { readonly kind: RefusedActivation };

type WrittenActivation = { readonly kind: 'activated'; readonly user: User; readonly addresses: readonly string[] } | { readonly kind: RefusedActivation };

export async function activateContactChange(
  deps: ContactChangeDeps,
  change: ContactChange & Pick<PendingRequest, 'storedSecret'>,
): Promise<ContactActivation> {
  const activation = change.channel === 'phone' ? await activateNumber(deps.prisma, change) : await writeActivation(deps.prisma, change);
  if (activation.kind !== 'activated') return activation;
  await settleContactChange(deps, change, activation.addresses);
  return { kind: 'activated', user: activation.user };
}

/** Un numéro vérifié n'a qu'un titulaire : la question se pose sous le verrou du numéro, et dans la transaction qui l'écrit (#26845). */
async function activateNumber(prisma: PrismaClient, change: ContactChange & Pick<PendingRequest, 'storedSecret'>): Promise<WrittenActivation> {
  try {
    return await withPhoneNumberLock(change.value, () => writeActivation(prisma, change));
  } catch (error) {
    if (error instanceof PhoneNumberBusy) return { kind: 'value-taken' };
    if (error instanceof PhoneNumberLockUnavailable) return { kind: 'phone-check-unavailable' };
    throw error;
  }
}

async function writeActivation(prisma: PrismaClient, change: ContactChange & Pick<PendingRequest, 'storedSecret'>): Promise<WrittenActivation> {
  const { channel, holder, value, proof, storedSecret } = change;
  try {
    // Dans la MÊME écriture, révoquer ce que l'ancien contact a reçu pour
    // réinitialiser le compte (#6661).
    const written = await inContactTurn(holder.id, () => withRetry(() => prisma.$transaction(async (tx) => {
      if (channel === 'phone' && (await numberHeldElsewhere(tx, value, holder.id))) return null;
      const now = new Date();
      const user = await tx.user.update({
        where: stillPending({ channel, userId: holder.id, value, storedSecret }),
        data: activatedFields(channel, value, now),
      });
      await (channel === 'email' ? revokePasswordResetTokensForEmailChange(tx, holder.id) : revokeRecoveryForPhoneChange(tx, holder.id));
      await recordContactReplacement(tx, { channel, holder, proof, now });
      return { user, addresses: await addressesOfChange(tx, change) };
    })));
    return written ? { kind: 'activated', ...written } : { kind: 'value-taken' };
  } catch (error) {
    if (prismaCodeOf(error) === REQUEST_GONE) return { kind: 'request-gone' };
    if (prismaCodeOf(error) === VALUE_TAKEN) return { kind: 'value-taken' };
    throw error;
  }
}

const REFUSALS = {
  email: { 'request-gone': 'No pending email change', 'value-taken': 'This email address is no longer available' },
  phone: { 'request-gone': 'No pending phone change', 'value-taken': 'This phone number is no longer available' },
} as const satisfies Record<ContactChannel, Record<Exclude<RefusedActivation, 'phone-check-unavailable'>, string>>;

/** Les refus que ces routes rendaient déjà, dits de la même façon quand ils se découvrent à l'écriture. */
export function sendContactRequestRefusal(reply: FastifyReply, channel: ContactChannel, refusal: RefusedActivation, language = 'fr'): void {
  if (refusal === 'phone-check-unavailable') return sendPhoneCheckUnavailable(reply, language);
  sendBadRequest(reply, REFUSALS[channel][refusal]);
}

/**
 * Ce qui SUIT l'écriture du contact, une fois la transaction validée. Rien ici ne
 * fait échouer le changement. `addresses` : celles à prévenir, lues avec
 * l'écriture (`addressesOfChange`).
 */
export async function settleContactChange({ prisma, notifications }: ContactChangeDeps, change: ContactChange, addresses: readonly string[]): Promise<void> {
  const { channel, holder } = change;
  await forgetServedIdentity(holder.id);
  const kind = contactChangeToAnnounce(change);
  deferAfterResponse(async () => {
    await Promise.all([
      kind ? informOfContactChange(notifications, change, kind, addresses) : undefined,
      eraseAfter(channel)(prisma, holder.id),
    ]);
  }, 'contact-change-notice');
  // « X a rejoint Meeshy » (#8105) : un identifiant NEUVEMENT vérifié.
  scheduleContactJoinedAnnouncement(prisma, holder.id);
  creditContactProof({ prisma }, holder.id, channel === 'email' ? 'profile.email_verified' : 'profile.phone_verified');
}

/**
 * Un contact changé par l'équipe s'annonce comme celui que la personne change :
 * dans l'app, et à l'adresse vérifiée d'avant. À appeler AVANT l'écriture, qui
 * lève l'attente et son adresse avec elle, et dans sa transaction (`tx`) ; la
 * fonction rendue s'appelle une fois celle-ci validée.
 */
export async function prepareTeamContactNotices(
  { prisma, notifications }: ContactChangeDeps,
  tx: Prisma.TransactionClient,
  changes: ReadonlyArray<AnnouncedChange>,
): Promise<() => Promise<void>> {
  const notices = await Promise.all(changes.map(async (change) => ({ change, addresses: await addressesToInform(tx, change) })));
  return async () => {
    await Promise.all([...new Set(changes.map(({ holder }) => holder.id))].map(forgetServedIdentity));
    changes.forEach(({ channel, holder }) =>
      deferAfterResponse(() => eraseAfter(channel)(prisma, holder.id), 'kept-address-erasure'));
    notices.forEach(({ change, addresses }) =>
      deferAfterResponse(() => informOfContactChange(notifications, change, 'team', addresses), 'team-contact-change-notice'));
  };
}

/** Seul un changement d'adresse peut terminer l'attente d'une adresse ; un numéro n'efface que celles d'une attente déjà finie. */
const eraseAfter = (channel: ContactChannel) => (channel === 'email' ? eraseKeptAddresses : eraseEndedHoldAddresses);

async function forgetServedIdentity(userId: string): Promise<void> {
  try {
    await getCacheStore().del(authUserCacheKey(userId));
  } catch (error) {
    logger.warn('cache d’identité non vidé', { error });
  }
}

const maskContact = (channel: ContactChannel, value: string): string =>
  (channel === 'email' ? maskEmail(value) : `${'•'.repeat(6)}${value.slice(-2)}`).replace(/[^\p{L}\p{N}@.•*_+-]/gu, '*');

/** Les adresses à prévenir : la vérifiée d'avant CE changement, et celle d'avant l'attente en cours. Jamais la nouvelle. */
async function addressesToInform(prisma: Pick<PrismaClient, 'securityEvent'>, { channel, holder, value }: AnnouncedChange): Promise<readonly string[]> {
  const current = holder.emailVerifiedAt ? holder.email : null;
  const before = await emailBeforeHold(prisma, { channel, holder }).catch((error: unknown) => {
    logger.error('adresse d’avant l’attente illisible', error as Error);
    return null;
  });
  return [...new Set([current, before])].filter((address): address is string => address !== null && !(channel === 'email' && address === value));
}

/** À lire DANS la transaction du changement : un autre peut effacer ces adresses dès qu'elle est validée. */
export const addressesOfChange = async (tx: Pick<PrismaClient, 'securityEvent'>, change: ContactChange): Promise<readonly string[]> =>
  (contactChangeToAnnounce(change) ? addressesToInform(tx, change) : []);

/**
 * Le contact déjà vérifié l'apprend : un e-mail (`addressesToInform`) et une
 * alerte dans l'app, jamais de SMS. Sans adresse vérifiée, l'alerte part seule.
 * Aucun envoi ne dépend d'un autre, ni le changement d'aucun d'eux.
 *
 * L'alerte part en priorité `normal` : `high` enverrait en plus l'e-mail
 * immédiat des notifications, à l'adresse ACTUELLE du compte.
 */
async function informOfContactChange(
  notifications: ContactNotifier | null | undefined,
  { channel, holder, value, language }: AnnouncedChange,
  kind: ContactChangeKind,
  addresses: readonly string[],
): Promise<void> {
  const text = contactReplacementText(language, channel)[kind];
  const alertType: ContactAlertType = `${channel}_${kind}`;
  const details = value === null ? contactReplacementText(language, 'phone').teamRemoved : text.notice.replace('{value}', () => maskContact(channel, value));

  const sendMail = async (to: string) => {
    const { EmailService } = await import('../EmailService');
    const sent = await new EmailService().sendSecurityAlertEmail({ to, name: holder.username, alertType, details, language });
    if (!sent.success) throw new Error(sent.error ?? 'envoi refusé');
  };
  const notify = async () => {
    await notifications?.createNotification({
      userId: holder.id,
      type: 'security_alert',
      priority: 'normal',
      title: text.title,
      content: details,
      context: {},
      metadata: { action: 'view_details' },
      lang: language,
    });
  };

  const outcomes = await Promise.allSettled([notify(), ...addresses.map(sendMail)]);
  outcomes.forEach((outcome) => {
    if (outcome.status === 'rejected') logger.error('avis de changement de contact non envoyé', { channel, kind, error: outcome.reason });
  });
}
