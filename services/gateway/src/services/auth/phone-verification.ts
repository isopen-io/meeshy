/**
 * LA VÉRIFICATION DU NUMÉRO PAR SMS — sortie d'`AuthService` (#8238), dont le
 * fichier dépassait le budget de taille avant que la loi du délai de grâce n'y
 * entre. `AuthService` garde ses méthodes publiques, qui délèguent ici.
 *
 * @module services/auth/phone-verification
 */

import crypto from 'crypto';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

import { generateNumericCode } from '../../utils/verification-code';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { redactPhoneForLog } from '../../utils/log-redaction';
import { smsService } from '../SmsService';
import { phoneLookupForms } from '../../utils/phone-lookup';
import { creditContactProof, type ContactProofRecorder } from './contact-proof-engagement';
import { numberHeldElsewhere, withPhoneNumberLock } from './phone-number-lock';

const logger = enhancedLogger.child({ module: 'AuthService' });

export type PhoneVerificationStore = Pick<PrismaClient, 'user'>;

const hashCode = (code: string): string => crypto.createHash('sha256').update(code).digest('hex');

/** `reason` reste côté serveur : la route publique répond comme un succès (énumération des numéros). */
export type PhoneCodeSendResult = {
  readonly success: boolean;
  readonly error?: string;
  readonly reason?: 'unknown' | 'already_verified';
};

/**
 * Send phone verification code via SMS
 * NOTE: This is a placeholder - integrate Twilio/Vonage for production
 */
export async function sendPhoneVerificationCode(
  prisma: PhoneVerificationStore,
  phoneNumber: string,
): Promise<PhoneCodeSendResult> {
  try {
    const cleanPhone = phoneNumber.replace(/\s+/g, '').trim();

    // Find user by phone number
    const user = await prisma.user.findFirst({
      where: {
        phoneNumber: { in: [...phoneLookupForms(phoneNumber)] },
        isActive: true
      }
    });

    if (!user) {
      // Don't reveal if phone exists - but we need a user for verification
      logger.warn(`[AUTH_SERVICE] ⚠️ Numéro non trouvé ${redactPhoneForLog(cleanPhone)}`);
      return { success: false, reason: 'unknown', error: 'Numéro de téléphone non associé à un compte.' };
    }

    // Already verified?
    if (user.phoneVerifiedAt) {
      return { success: false, reason: 'already_verified', error: 'Ce numéro est déjà vérifié.' };
    }

    // Generate 6-digit code
    const code = generateNumericCode();
    const hashedCode = hashCode(code);
    const codeExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Update user with code
    await prisma.user.update({
      where: { id: user.id },
      data: {
        phoneVerificationCode: hashedCode,
        phoneVerificationExpiry: codeExpiry
      }
    });

    // Send SMS via multi-provider SmsService
    const smsResult = await smsService.sendVerificationCode(user.phoneNumber || cleanPhone, code);

    if (!smsResult.success) {
      logger.error('[AUTH_SERVICE] ❌ Échec envoi SMS', smsResult.error);
      return { success: false, error: 'Erreur lors de l\'envoi du SMS.' };
    }

    logger.info(`[AUTH_SERVICE] ✅ SMS envoyé via ${smsResult.provider} - messageId: ${smsResult.messageId}`);
    return { success: true };

  } catch (error) {
    logger.error('[AUTH_SERVICE] ❌ Erreur envoi code SMS', error);
    return { success: false, error: 'Erreur lors de l\'envoi du code.' };
  }
}

/**
 * Verify phone with SMS code
 */
export async function verifyPhoneCode(
  prisma: PrismaClient,
  phoneNumber: string,
  code: string,
  options: { readonly engagement?: ContactProofRecorder } = {},
): Promise<{ success: boolean; error?: string; verifiedUserId?: string }> {
  try {
    const hashedCode = hashCode(code);

    // Find user with matching phone and code
    const user = await prisma.user.findFirst({
      where: {
        phoneNumber: { in: [...phoneLookupForms(phoneNumber)] },
        phoneVerificationCode: hashedCode,
        phoneVerificationExpiry: { gt: new Date() }
      }
    });

    if (!user) {
      // Check if code expired
      const expiredUser = await prisma.user.findFirst({
        where: {
          phoneNumber: { in: [...phoneLookupForms(phoneNumber)] },
          phoneVerificationCode: hashedCode
        }
      });

      if (expiredUser) {
        return { success: false, error: 'Le code a expiré. Veuillez en demander un nouveau.' };
      }
      return { success: false, error: 'Code invalide.' };
    }

    // Already verified?
    if (user.phoneVerifiedAt) {
      return { success: true }; // Already verified
    }

    // Une adresse revendiquée se prouve d'abord : jusque-là, le compte n'est pas
    // ouvert et son numéro ne se vérifie pas (`email-claim`).
    if (!user.isActive && user.claimedEmail) {
      return { success: false, error: 'Confirmez d’abord votre adresse e-mail, puis vérifiez votre numéro.' };
    }

    // Un numéro vérifié n'a qu'un titulaire, et le code ne vérifie que le compte
    // tel qu'il l'a reçu : même numéro, même code, actif (#26845).
    const provenNumber = user.phoneNumber;
    if (!provenNumber) return { success: false, error: 'Code invalide.' };
    const outcome = await withPhoneNumberLock(provenNumber, async () => {
      if (await numberHeldElsewhere(prisma, provenNumber, user.id)) return 'held-elsewhere';
      const written = await prisma.user.updateMany({
        where: { id: user.id, phoneNumber: provenNumber, phoneVerificationCode: hashedCode, isActive: true },
        data: {
          phoneVerifiedAt: new Date(),
          phoneVerificationCode: null,
          phoneVerificationExpiry: null
        }
      });
      return written.count === 1 ? 'verified' : 'account-changed';
    });
    if (outcome === 'held-elsewhere') return { success: false, error: 'Ce numéro est déjà vérifié sur un autre compte.' };
    if (outcome === 'account-changed') return { success: false, error: 'Code invalide.' };

    logger.info(`[AUTH_SERVICE] ✅ Téléphone vérifié userId=${user.id}`);
    creditContactProof({ prisma, engagement: options.engagement }, user.id, 'profile.phone_verified');
    // `verifiedUserId` n'est posé que sur une vérification NEUVE : c'est elle, et
    // elle seule, qui peut annoncer une arrivée aux carnets (#8105).
    return { success: true, verifiedUserId: user.id };

  } catch (error) {
    logger.error('[AUTH_SERVICE] ❌ Erreur vérification téléphone', error);
    return { success: false, error: 'Erreur lors de la vérification.' };
  }
}

/**
 * Check if user phone is verified
 */
export async function isPhoneVerified(prisma: PhoneVerificationStore, userId: string): Promise<boolean> {
  try {
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { phoneVerifiedAt: true }
    });
    return !!user?.phoneVerifiedAt;
  } catch (error) {
    logger.error('[AUTH_SERVICE] Error checking phone verification', error);
    return false;
  }
}
