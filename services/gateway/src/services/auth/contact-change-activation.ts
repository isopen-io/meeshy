/**
 * L'ACTIVATION d'un nouveau contact prouvé (#26844) : le site unique où les deux
 * familles de routes écrivent `User.email` et `User.phoneNumber`, avec tout ce
 * qui part à côté — l'événement de sécurité, le cache d'identité, l'avis au
 * contact déjà vérifié, l'arrivée annoncée et l'engagement crédité.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { authUserCacheKey } from '../../middleware/auth';
import { deferAfterResponse } from '../../utils/after-response';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { revokePasswordResetTokensForEmailChange } from '../../utils/password-reset-revocation';
import { getCacheStore } from '../CacheStore';
import { maskEmail } from '../PhonePasswordResetService';
import { scheduleContactJoinedAnnouncement } from '../notifications/contact-joined';
import type { NotificationService } from '../notifications/NotificationService';
import { creditContactProof } from './contact-proof-engagement';
import { contactChangeToAnnounce, recordContactReplacement, type ContactHolder, type ContactProof } from './contact-replacement';
import { contactReplacementText, type ContactAlertType, type ContactChangeKind, type ContactChannel } from './contact-replacement-texts';

const logger = enhancedLogger.child({ module: 'ContactChangeActivation' });

type ContactNotifier = Pick<NotificationService, 'createNotification'>;

export type ContactChange = {
  readonly channel: ContactChannel;
  /** Le compte tel qu'il était AVANT le changement : c'est l'ancien contact qu'on prévient. */
  readonly holder: ContactHolder;
  readonly value: string;
  readonly proof: ContactProof;
  /** La langue du titulaire, pour l'avis. */
  readonly language: string;
};

const activatedFields = (channel: ContactChannel, value: string, now: Date) =>
  channel === 'email'
    ? { email: value, emailVerifiedAt: now, pendingEmail: null, pendingEmailVerificationToken: null, pendingEmailVerificationExpiry: null }
    : { phoneNumber: value, phoneVerifiedAt: now, pendingPhoneNumber: null, pendingPhoneVerificationCode: null, pendingPhoneVerificationExpiry: null };

type ContactChangeDeps = { readonly prisma: PrismaClient; readonly notifications?: ContactNotifier | null };

export async function activateContactChange(deps: ContactChangeDeps, change: ContactChange) {
  const { channel, holder, value, proof } = change;
  const now = new Date();

  // Dans la MÊME écriture, révoquer les liens de réinitialisation encore
  // valides de l'ancienne adresse (#6661).
  const updated = await deps.prisma.$transaction(async (tx) => {
    const user = await tx.user.update({ where: { id: holder.id }, data: activatedFields(channel, value, now) });
    if (channel === 'email') await revokePasswordResetTokensForEmailChange(tx, holder.id);
    await recordContactReplacement(tx, { channel, holder, proof, now });
    return user;
  });

  await settleContactChange(deps, change);
  return updated;
}

/** Ce qui SUIT l'écriture du contact, une fois la transaction validée. Rien ici ne fait échouer le changement. */
export async function settleContactChange({ prisma, notifications }: ContactChangeDeps, change: ContactChange): Promise<void> {
  const { channel, holder } = change;
  await forgetServedIdentity(holder.id);
  const kind = contactChangeToAnnounce(change);
  if (kind) {
    deferAfterResponse(() => informOfContactChange(notifications, change, kind), 'contact-change-notice');
  }
  // « X a rejoint Meeshy » (#8105) : un identifiant NEUVEMENT vérifié.
  scheduleContactJoinedAnnouncement(prisma, holder.id);
  creditContactProof({ prisma }, holder.id, channel === 'email' ? 'profile.email_verified' : 'profile.phone_verified');
}

async function forgetServedIdentity(userId: string): Promise<void> {
  try {
    await getCacheStore().del(authUserCacheKey(userId));
  } catch (error) {
    logger.warn('cache d’identité non vidé', { error });
  }
}

const maskContact = (channel: ContactChannel, value: string): string =>
  (channel === 'email' ? maskEmail(value) : `${'•'.repeat(6)}${value.slice(-2)}`).replace(/[^\p{L}\p{N}@.•*_+-]/gu, '*');

/**
 * Le contact déjà vérifié l'apprend : un e-mail à l'adresse vérifiée d'AVANT le
 * changement et une alerte dans l'app, jamais de SMS. Les deux envois ne
 * dépendent pas l'un de l'autre, et aucun ne dépend du changement.
 *
 * L'alerte part en priorité `normal` : `high` enverrait en plus l'e-mail
 * immédiat des notifications, à l'adresse ACTUELLE du compte.
 */
async function informOfContactChange(notifications: ContactNotifier | null | undefined, change: ContactChange, kind: ContactChangeKind): Promise<void> {
  const { channel, holder, value, language } = change;
  const text = contactReplacementText(language, channel)[kind];
  const alertType: ContactAlertType = `${channel}_${kind}`;
  const details = text.notice.replace('{value}', () => maskContact(channel, value));

  const sendMail = async () => {
    if (!holder.emailVerifiedAt) return;
    const { EmailService } = await import('../EmailService');
    const sent = await new EmailService().sendSecurityAlertEmail({
      to: holder.email,
      name: holder.username,
      alertType,
      details,
      language,
    });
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

  const outcomes = await Promise.allSettled([sendMail(), notify()]);
  outcomes.forEach((outcome) => {
    if (outcome.status === 'rejected') logger.error('avis de changement de contact non envoyé', { channel, kind, error: outcome.reason });
  });
}
