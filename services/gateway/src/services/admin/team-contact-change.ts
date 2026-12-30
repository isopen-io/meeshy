import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { normalizeEmail } from '../../utils/normalize';
import { revokePasswordResetTokensForEmailChange, revokeRecoveryForPhoneChange } from '../../utils/password-reset-revocation';
import { withRetry } from '../../utils/write-conflict-retry';
import { recordTeamContactChange, type ContactChannel } from '../auth/contact-replacement';
import { readDeclaredPhone } from '../auth/declared-phone';
import { numberHeldElsewhere, withPhoneNumberLock } from '../auth/phone-number-lock';

/**
 * UN CONTACT CHANGÉ PAR L'ÉQUIPE (#26844) — ce qui s'écrit AVEC lui, dans la même
 * transaction : son état vérifié, la demande en attente effacée, les liens et les
 * codes de réinitialisation de l'ancien contact révoqués (#6661), et l'attente du
 * canal levée, pour que le titulaire s'en serve aussitôt.
 *
 * L'état vérifié SUIT le contact remplacé. À la place d'un contact vérifié, le
 * nouveau l'est aussi : le remplacer demande toujours une preuve
 * (`services/auth/contact-replacement`). À la place d'un contact jamais vérifié,
 * il ne le devient pas, l'équipe ne l'a pas prouvé (spec 2026-10-04 § 7). Un
 * numéro vérifié n'a qu'un titulaire (#26845) : déjà vérifié ailleurs, il est
 * posé sans l'être.
 *
 * Resoumettre la même valeur ne touche à rien.
 */
export type TeamContactChanges = Readonly<Partial<Record<ContactChannel, { readonly wasVerified: boolean }>>>;

type TypedNumber = { readonly phoneNumber?: string | null; readonly phoneCountryCode?: string | null };

/**
 * Le numéro tel que l'équipe le tape, écrit comme partout (`+33…`), avec son pays.
 * Sans indicatif, il se lit avec le pays saisi, puis celui du compte. Aucun pays ne
 * se suppose : le numéro reste alors tel quel, et `writeTeamContacts` ne le vérifie
 * pas, comme toute saisie qui n'est pas un numéro.
 */
export async function numberTypedByTeam(store: Pick<PrismaClient, 'user'>, userId: string, typed: TypedNumber): Promise<TypedNumber> {
  if (typed.phoneNumber === undefined) return {};
  const phoneNumber = typed.phoneNumber?.trim();
  if (!phoneNumber) return { phoneNumber: typed.phoneNumber };
  const phoneCountryCode = typed.phoneCountryCode
    ?? (await store.user.findUnique({ where: { id: userId }, select: { phoneCountryCode: true } }))?.phoneCountryCode;
  const readable = phoneNumber.startsWith('+') || Boolean(phoneCountryCode);
  return (readable && readDeclaredPhone({ phoneNumber, phoneCountryCode })) || { phoneNumber };
}

const isInternational = (phoneNumber: string): boolean => readDeclaredPhone({ phoneNumber })?.phoneNumber === phoneNumber;

export async function teamContactChanges(
  store: Pick<PrismaClient, 'user'>,
  userId: string,
  next: { readonly email?: string; readonly phoneNumber?: string | null },
): Promise<TeamContactChanges> {
  if (next.email === undefined && next.phoneNumber === undefined) return {};
  const current = await store.user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerifiedAt: true, phoneNumber: true, phoneVerifiedAt: true },
  });
  const emailChanges = next.email !== undefined && normalizeEmail(current?.email ?? '') !== next.email;
  const phoneChanges = next.phoneNumber !== undefined && (current?.phoneNumber ?? '').trim() !== (next.phoneNumber ?? '').trim();
  return {
    ...(emailChanges ? { email: { wasVerified: Boolean(current?.emailVerifiedAt) } } : {}),
    ...(phoneChanges ? { phone: { wasVerified: Boolean(current?.phoneVerifiedAt) } } : {}),
  };
}

export async function writeTeamContacts<T>(
  prisma: PrismaClient,
  { userId, changes, phoneNumber }: { readonly userId: string; readonly changes: TeamContactChanges; readonly phoneNumber?: string | null },
  write: (tx: Prisma.TransactionClient, contactFields: Prisma.UserUpdateInput) => Promise<T>,
): Promise<T> {
  const { email, phone } = changes;
  const commit = (phoneStaysVerified: boolean) => withRetry(() => prisma.$transaction(async (tx) => {
    const now = new Date();
    const written = await write(tx, {
      ...(email ? { emailVerifiedAt: email.wasVerified ? now : null, pendingEmail: null, pendingEmailVerificationToken: null, pendingEmailVerificationExpiry: null } : {}),
      ...(phone ? { phoneVerifiedAt: phoneStaysVerified ? now : null, pendingPhoneNumber: null, pendingPhoneVerificationCode: null, pendingPhoneVerificationExpiry: null } : {}),
    });
    if (email) {
      await revokePasswordResetTokensForEmailChange(tx, userId);
      await recordTeamContactChange(tx, { userId, channel: 'email', now });
    }
    if (phone) {
      await revokeRecoveryForPhoneChange(tx, userId);
      await recordTeamContactChange(tx, { userId, channel: 'phone', now });
    }
    return written;
  }));

  if (!phone?.wasVerified || !phoneNumber || !isInternational(phoneNumber)) return commit(false);
  return withPhoneNumberLock(phoneNumber, async () => commit(!(await numberHeldElsewhere(prisma, phoneNumber, userId))));
}
