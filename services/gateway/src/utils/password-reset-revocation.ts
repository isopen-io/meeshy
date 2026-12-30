/**
 * #6661 — un `PasswordResetToken` encore valide (15 min) prouve la possession
 * de l'adresse pour laquelle il a été ÉMIS. Changer `User.email` ne le
 * révoquait sur aucun des chemins qui écrivent la colonne : le lien déposé
 * dans l'ANCIENNE boîte continuait de réinitialiser le compte après le
 * changement, et depuis #6642 sa consommation pose aussi `emailVerifiedAt` —
 * sur la NOUVELLE adresse, que ce lien ne prouve pas.
 *
 * Appelée dans la MÊME transaction que l'écriture de `email`, jamais après :
 * un jeton révoqué séparément laisserait une fenêtre où la nouvelle adresse
 * est déjà active et l'ancien lien encore valide.
 */
import type { Prisma } from '@meeshy/shared/prisma/client';
import { unsetOrNull } from './prisma-unset';

export const EMAIL_CHANGED_REVOKE_REASON = 'EMAIL_CHANGED';
export const PHONE_CHANGED_REVOKE_REASON = 'PHONE_CHANGED';

export async function revokePasswordResetTokensForEmailChange(
  tx: Pick<Prisma.TransactionClient, 'passwordResetToken'>,
  userId: string
): Promise<void> {
  await revokeResetTokens(tx, userId, EMAIL_CHANGED_REVOKE_REASON);
}

/**
 * La même règle pour le numéro (#26844) : le code parti sur l'ancien ne sert
 * plus, ni le jeton de réinitialisation qu'il a pu ouvrir. Dans la même
 * transaction que l'écriture de `phoneNumber`.
 */
export async function revokeRecoveryForPhoneChange(
  tx: Pick<Prisma.TransactionClient, 'passwordResetToken' | 'phonePasswordResetToken'>,
  userId: string
): Promise<void> {
  await tx.phonePasswordResetToken.updateMany({
    where: { userId, isRevoked: false, expiresAt: { gt: new Date() }, ...unsetOrNull('usedAt') },
    data: { isRevoked: true }
  });
  await revokeResetTokens(tx, userId, PHONE_CHANGED_REVOKE_REASON);
}

async function revokeResetTokens(
  tx: Pick<Prisma.TransactionClient, 'passwordResetToken'>,
  userId: string,
  revokedReason: string
): Promise<void> {
  await tx.passwordResetToken.updateMany({
    where: {
      userId,
      isRevoked: false,
      expiresAt: { gt: new Date() },
      ...unsetOrNull('usedAt')
    },
    data: {
      isRevoked: true,
      revokedReason
    }
  });
}
