/**
 * LE NUMÉRO D'UN COMPTE QUI REVIENT (#26845).
 *
 * Désactivé ou supprimé, un compte ne tient plus son numéro : quelqu'un d'autre
 * a pu le vérifier depuis. Il revient alors sans lui ; sinon il le retrouve
 * vérifié. La relecture et la réactivation se font sous le verrou du numéro.
 *
 * Quand ce verrou n'est pas pris, le compte revient quand même, son numéro à
 * vérifier de nouveau : jamais deux titulaires, jamais une personne laissée dehors.
 *
 * Un compte qui revient sans son numéro vérifié perd d'abord ce que ce numéro
 * avait ouvert de sa récupération. Encore inactif, il ne peut rien rouvrir entre
 * cette révocation et son retour.
 *
 * @module services/auth/returning-number
 */

import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

import { enhancedLogger } from '../../utils/logger-enhanced';
import { revokeRecoveryForPhoneChange } from '../../utils/password-reset-revocation';
import { PhoneNumberLockUnavailable, numberHeldElsewhere, withPhoneNumberLock } from './phone-number-lock';

const logger = enhancedLogger.child({ module: 'ReturningNumber' });

/** Ce que la réactivation écrit du numéro, à étaler dans son `data`. */
export type ReturningNumber = Pick<Prisma.UserUpdateInput, 'phoneNumber' | 'phoneCountryCode' | 'phoneVerifiedAt' | 'phoneTransferredAt'>;

const KEPT: ReturningNumber = {};
/** Daté comme un transfert : sans numéro, le compte a un délai entier pour prouver son adresse (`account-activation`). */
const leftToItsHolder = (): ReturningNumber =>
  ({ phoneNumber: null, phoneCountryCode: null, phoneVerifiedAt: null, phoneTransferredAt: new Date() });
const TO_VERIFY_AGAIN: ReturningNumber = { phoneVerifiedAt: null };

export async function returnWithOwnNumber<T>(
  prisma: Pick<PrismaClient, 'user' | 'passwordResetToken' | 'phonePasswordResetToken'>,
  userId: string,
  reactivate: (number: ReturningNumber) => Promise<T>,
): Promise<T> {
  const account = await prisma.user.findUnique({
    where: { id: userId },
    select: { isActive: true, phoneNumber: true, phoneVerifiedAt: true },
  });
  if (!account || account.isActive || !account.phoneNumber || !account.phoneVerifiedAt) return reactivate(KEPT);

  const { phoneNumber } = account;
  const returnWithout = async (number: ReturningNumber) => {
    await revokeRecoveryForPhoneChange(prisma, userId);
    return reactivate(number);
  };
  try {
    return await withPhoneNumberLock(phoneNumber, async () =>
      (await numberHeldElsewhere(prisma, phoneNumber, userId)) ? returnWithout(leftToItsHolder()) : reactivate(KEPT));
  } catch (error) {
    if (!(error instanceof PhoneNumberLockUnavailable)) throw error;
    logger.warn('numéro non contrôlé au retour du compte, à vérifier de nouveau', { userId });
    return returnWithout(TO_VERIFY_AGAIN);
  }
}
