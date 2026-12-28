import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { ConsentValidationService } from '../ConsentValidationService';

const logger = enhancedLogger.child({ module: 'VoiceConsentOfSender' });

export type SenderVoiceConsent = {
  readonly voiceCloning: boolean;
  readonly translatedAudio: boolean;
};

/** Un invité de lien n'a pas de compte, donc aucun accord à lire : sa voix se transcrit, elle ne se clone jamais. */
const GUEST_CONSENT: SenderVoiceConsent = { voiceCloning: false, translatedAudio: true };

/**
 * Ce que l'accord de l'expéditeur permet de faire de sa voix ; `null` = rien ne part. Un accord se prouve par une donnée
 * lue (#4348) : une lecture qui échoue ne prouve rien, donc elle ferme.
 */
export async function voiceConsentOfSender(
  prisma: PrismaClient,
  sender: { readonly id: string; readonly isGuest: boolean },
): Promise<SenderVoiceConsent | null> {
  if (sender.isGuest) return GUEST_CONSENT;
  try {
    const consent = await new ConsentValidationService(prisma).getConsentStatus(sender.id);
    if (!consent.canTranscribeAudio) {
      logger.warn('voice not processed: no consent to transcription', { userId: sender.id });
      return null;
    }
    return { voiceCloning: consent.canUseVoiceCloning, translatedAudio: consent.canGenerateTranslatedAudio };
  } catch (error) {
    logger.error('voice not processed: consent could not be read', { userId: sender.id, error });
    return null;
  }
}
