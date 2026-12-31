/**
 * Phone Transfer Service - Transfer phone number during registration
 *
 * When a user registers with a phone number that already belongs to another account,
 * this service handles the verification and transfer process.
 *
 * Flow:
 * 1. Registration detects phone belongs to another user
 * 2. User requests phone transfer verification → SMS sent to phone
 * 3. User enters code → Phone transferred to new account
 * 4. If user skips/fails → Account created without phone
 *
 * Security Features:
 * - SMS verification required
 * - SHA-256 hashed codes
 * - Rate limiting (5 attempts per code; SMS per number and per requester)
 * - Atomic transfer with audit trail
 */

import crypto from 'crypto';
import { generateNumericCode } from '../utils/verification-code';
import { claimAttempt } from '../utils/attempt-slots';
import { revokeRecoveryForPhoneChange } from '../utils/password-reset-revocation';
import { calculateProfileCompletionRate } from '../utils/profile-completion';
import { withRetry } from '../utils/write-conflict-retry';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CacheStore } from './CacheStore';
import { SmsService } from './SmsService';
import { maskEmail, maskUsername, maskDisplayName } from './PhonePasswordResetService';
import { addressesOfChange, settleContactChange } from './auth/contact-change-activation';
import { CONTACT_HOLDER_SELECT, hasVerifiedContact, recordContactReplacement, type ContactProof } from './auth/contact-replacement';
import { informFormerHolder, type FormerHolderNotices } from './auth/phone-former-holder';
import { PhoneNumberLockUnavailable, numberHeldElsewhere, withPhoneNumberLock } from './auth/phone-number-lock';
import { claimTransferSms } from './auth/phone-transfer-quota';
import { PHONE_TRANSFER_CODE_MINUTES, phoneTransferSmsLanguage } from './auth/phone-transfer-sms';
import { authUserCacheKey } from '../middleware/auth';
import { getSharedNotificationService } from './notifications/notification-service-registry';
import { RECIPIENT_LANG_SELECT, recipientLanguages } from '../utils/recipient-language';
import { compareFullNames, type NameSimilarity } from '../utils/name-similarity';
import { enhancedLogger } from '../utils/logger-enhanced';

// Logger dédié pour PhoneTransferService
const logger = enhancedLogger.child({ module: 'PhoneTransferService' });


const CODE_EXPIRY_MINUTES = PHONE_TRANSFER_CODE_MINUTES;
const MAX_CODE_RESENDS = 3;
const MAX_CODE_ATTEMPTS = 5;
const RESEND_COUNT_TTL_SECONDS = 3600;
const DORMANT_ACCOUNT_THRESHOLD_DAYS = 180;
/** Autant que la preuve d'une inscription, prise avant elle : la marque « servie » lui survit toujours. */
const USED_PROOF_TTL_SECONDS = 30 * 60;

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface PhoneTransferInitRequest {
  phoneNumber: string;
  phoneCountryCode: string;
  newUserId: string;
  /** La langue de ce compte : celle du SMS quand aucune langue du titulaire n'a de texte. */
  language: string;
  ipAddress: string;
  userAgent: string;
}

export interface PhoneTransferInitResult {
  success: boolean;
  transferId?: string;
  maskedOwnerInfo?: {
    displayName: string;
    username: string;
    email: string;
  };
  error?: string;
}

export interface PhoneTransferVerifyRequest {
  transferId: string;
  code: string;
  ipAddress: string;
  /** Le compte de la SESSION qui confirme : le seul à pouvoir recevoir le numéro. */
  callerUserId: string;
  /** Ce qui a admis le changement de contact de ce compte (`admitContactReplacement`). */
  proof: ContactProof;
  /** Sa langue, pour l'avis au contact déjà vérifié. */
  language: string;
}

export interface PhoneTransferVerifyResult {
  success: boolean;
  transferred?: boolean;
  error?: string;
}

// Interfaces for registration flow (account NOT yet created)

export interface PhoneTransferForRegistrationInitRequest {
  phoneNumber: string;
  phoneCountryCode: string;
  pendingUsername: string;
  pendingEmail: string;
  /** La langue de la personne qui s'inscrit : celle du SMS quand aucune langue du titulaire n'a de texte. */
  language: string;
  ipAddress: string;
  userAgent: string;
}

export interface PhoneTransferForRegistrationInitResult {
  success: boolean;
  transferId?: string;
  error?: string;
}

export interface PhoneTransferVerifyForRegistrationRequest {
  transferId: string;
  code: string;
  ipAddress: string;
}

export interface PhoneTransferVerifyForRegistrationResult {
  success: boolean;
  verified?: boolean;
  transferToken?: string; // Token to use in /register call
  error?: string;
}

/** La preuve prise par UNE inscription : le numéro qu'elle porte est le seul que le compte pourra recevoir. */
export type RegistrationPhoneProof = {
  readonly transferId: string;
  readonly tokenHash: string;
  readonly fromUserId: string;
  readonly phoneNumber: string;
  readonly phoneCountryCode: string;
};

type NumberMove = {
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly phoneNumber: string;
  readonly phoneCountryCode: string;
  readonly method: 'registration_transfer' | 'registration_verified_transfer';
  readonly ipAddress: string;
  /** Le changement de contact d'un compte EXISTANT ; `null` pour un compte qui naît avec ce numéro. */
  readonly contactChange: { readonly proof: ContactProof; readonly language: string } | null;
};

const hashToken = (token: string): string => crypto.createHash('sha256').update(token).digest('hex');
const usedProofKey = (transferId: string): string => `phone-transfer-used:${transferId}`;

// ============================================================================
// Phone Transfer Service Class
// ============================================================================

export class PhoneTransferService {
  constructor(
    private prisma: PrismaClient,
    private cache: CacheStore,
    private smsService: SmsService,
    private notices: FormerHolderNotices = {}
  ) {}

  /**
   * Check if phone belongs to another user and return masked info.
   *
   * Quand une identité (prénom/nom) est fournie, compare avec le titulaire
   * actuel : un compte dormant (> 180 jours d'inactivité) dont l'identité
   * matche ou ressemble déclenche `recoverySuggested` — le client oriente
   * alors vers la récupération de compte plutôt que le transfert de numéro.
   */
  async checkPhoneOwnership(
    phoneNumber: string,
    identity?: { firstName?: string; lastName?: string }
  ): Promise<{
    exists: boolean;
    ownerId?: string;
    maskedInfo?: { displayName: string; username: string; email: string };
    dormant?: boolean;
    dormantSince?: string | null;
    nameSimilarity?: NameSimilarity | null;
    recoverySuggested?: boolean;
  }> {
    const owner = await this.prisma.user.findFirst({
      where: {
        phoneNumber,
        isActive: true,
        phoneVerifiedAt: { not: null },
      },
      select: {
        id: true,
        displayName: true,
        username: true,
        email: true,
        firstName: true,
        lastName: true,
        lastActiveAt: true,
        phoneVerifiedAt: true,
      },
    });

    // Phone must be verified to transfer
    if (!owner?.phoneVerifiedAt) {
      return { exists: false };
    }

    const dormantThreshold = Date.now() - DORMANT_ACCOUNT_THRESHOLD_DAYS * 24 * 60 * 60 * 1000;
    const dormant = owner.lastActiveAt
      ? owner.lastActiveAt.getTime() < dormantThreshold
      : false;

    const nameSimilarity: NameSimilarity | null =
      identity && (identity.firstName || identity.lastName)
        ? compareFullNames(
            { firstName: identity.firstName ?? '', lastName: identity.lastName ?? '' },
            { firstName: owner.firstName ?? '', lastName: owner.lastName ?? '' }
          )
        : null;

    return {
      exists: true,
      ownerId: owner.id,
      maskedInfo: {
        displayName: maskDisplayName(owner.displayName),
        username: maskUsername(owner.username),
        email: maskEmail(owner.email),
      },
      dormant,
      dormantSince: dormant && owner.lastActiveAt ? owner.lastActiveAt.toISOString() : null,
      nameSimilarity,
      recoverySuggested:
        dormant && (nameSimilarity === 'exact' || nameSimilarity === 'similar'),
    };
  }

  /**
   * Initiate phone transfer - sends SMS code to existing owner's phone
   */
  async initiateTransfer(request: PhoneTransferInitRequest): Promise<PhoneTransferInitResult> {
    const { phoneNumber, phoneCountryCode, newUserId, language: requesterLanguage, ipAddress, userAgent } = request;

    logger.info('[PhoneTransfer] 📱 transfert demandé', { phoneNumber, newUserId, ipAddress });

    try {
      // 1. Find current owner
      const currentOwner = await this.prisma.user.findFirst({
        where: {
          phoneNumber,
          isActive: true,
          phoneVerifiedAt: { not: null },
        },
        select: {
          id: true,
          displayName: true,
          username: true,
          email: true,
          ...RECIPIENT_LANG_SELECT,
        },
      });

      if (!currentOwner) {
        logger.info('[PhoneTransfer] ❌ No verified owner found for this phone');
        return { success: false, error: 'phone_not_found' };
      }
      if (currentOwner.id === newUserId) {
        logger.info('[PhoneTransfer] le demandeur porte déjà ce numéro', { newUserId });
        return { success: false, error: 'phone_not_found' };
      }

      const sending = await claimTransferSms(this.cache, phoneNumber, { toUserId: newUserId, ipAddress });
      if (!sending.admitted) return { success: false, error: 'rate_limited' };

      // 2. Generate SMS code
      const language = phoneTransferSmsLanguage([...recipientLanguages(currentOwner), requesterLanguage]);
      const code = this.generateCode();
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');

      // 4. Create transfer token using Redis (temporary, no need for DB model)
      const transferId = crypto.randomBytes(16).toString('hex');
      const transferData = {
        fromUserId: currentOwner.id,
        toUserId: newUserId,
        phoneNumber,
        phoneCountryCode,
        codeHash,
        language,
        createdAt: Date.now(),
        ipAddress,
        userAgent,
      };

      // Store in Redis with 10 min expiry
      await this.cache.set(
        `phone-transfer:${transferId}`,
        JSON.stringify(transferData),
        CODE_EXPIRY_MINUTES * 60
      );

      // 5. Send SMS
      const smsResult = await this.smsService.sendPhoneTransferCode(phoneNumber, code, language);

      if (!smsResult.success) {
        logger.error('[PhoneTransfer] ❌ SMS send failed', smsResult.error);
        await this.cache.del(`phone-transfer:${transferId}`);
        await sending.release();
        return { success: false, error: 'sms_send_failed' };
      }

      // 6. Log security event on current owner
      await this.logSecurityEvent(currentOwner.id, 'PHONE_TRANSFER_INITIATED', 'MEDIUM', {
        requestedBy: newUserId,
        ipAddress,
      });

      logger.info('[PhoneTransfer] ✅ Transfer initiated, SMS sent');
      return {
        success: true,
        transferId,
        maskedOwnerInfo: {
          displayName: maskDisplayName(currentOwner.displayName),
          username: maskUsername(currentOwner.username),
          email: maskEmail(currentOwner.email),
        },
      };
    } catch (error) {
      logger.error('[PhoneTransfer] Error in initiateTransfer', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Verify SMS code and complete the transfer
   */
  async verifyAndTransfer(request: PhoneTransferVerifyRequest): Promise<PhoneTransferVerifyResult> {
    const { transferId, code, ipAddress, callerUserId, proof, language } = request;

    logger.info('[PhoneTransfer] ✉️ vérification du transfert', { transferId, ipAddress });

    try {
      // 1. Get transfer data from Redis
      const transferDataRaw = await this.cache.get(`phone-transfer:${transferId}`);
      if (!transferDataRaw) {
        return { success: false, error: 'transfer_expired' };
      }

      const transferData = JSON.parse(transferDataRaw);
      if (transferData.toUserId !== callerUserId) {
        return { success: false, error: 'transfer_expired' };
      }

      // 2. Take one attempt
      const attempt = await this.claimCodeAttempt(transferId, transferData.codeHash);
      if (attempt === null) {
        await this.cache.del(`phone-transfer:${transferId}`);
        return { success: false, error: 'max_attempts_exceeded' };
      }

      // 3. Verify code
      const codeHash = crypto.createHash('sha256').update(code.trim()).digest('hex');
      const isValid = crypto.timingSafeEqual(
        Buffer.from(codeHash),
        Buffer.from(transferData.codeHash)
      );

      if (!isValid) {
        await this.logSecurityEvent(transferData.toUserId, 'PHONE_TRANSFER_CODE_FAILED', 'MEDIUM', {
          transferId,
          attempt,
          ipAddress,
        });

        return { success: false, error: 'invalid_code' };
      }

      // 4. Move the number, once
      if (!(await this.takeProof(transferId))) return { success: false, error: 'transfer_expired' };
      const moved = await this.moveNumber({
        fromUserId: transferData.fromUserId,
        toUserId: transferData.toUserId,
        phoneNumber: transferData.phoneNumber,
        phoneCountryCode: transferData.phoneCountryCode,
        method: 'registration_transfer',
        ipAddress,
        contactChange: { proof, language },
      }).catch(async (error: unknown) => {
        await this.giveProofBack(transferId);
        throw error;
      });

      // 5. Clean up Redis
      await this.cache.del(`phone-transfer:${transferId}`);
      if (!moved) return { success: false, error: 'transfer_expired' };

      logger.info('[PhoneTransfer] ✅ Phone transferred successfully');
      return { success: true, transferred: true };
    } catch (error) {
      logger.error('[PhoneTransfer] Error in verifyAndTransfer', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Cancel a pending transfer
   */
  async cancelTransfer(transferId: string): Promise<void> {
    await this.cache.del(`phone-transfer:${transferId}`);
  }

  /**
   * Resend SMS code for transfer
   */
  async resendCode(
    transferId: string,
    ipAddress: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      // 1. Get transfer data
      const transferDataRaw = await this.cache.get(`phone-transfer:${transferId}`);
      if (!transferDataRaw) {
        return { success: false, error: 'transfer_expired' };
      }

      const transferData = JSON.parse(transferDataRaw);

      // 2. Rate limit resend (1 per 60 seconds)
      const resendKey = `ratelimit:phone-transfer:resend:${transferId}`;
      if (!(await this.cache.setnx(resendKey, '1', 60))) return { success: false, error: 'rate_limited' };

      const resend = await claimAttempt(this.cache, `ratelimit:phone-transfer:resends:${transferId}`, MAX_CODE_RESENDS, RESEND_COUNT_TTL_SECONDS);
      if (resend === null) return { success: false, error: 'rate_limited' };

      const sending = await claimTransferSms(this.cache, transferData.phoneNumber, transferData);
      if (!sending.admitted) return { success: false, error: 'rate_limited' };

      // 3. Generate new code
      const code = this.generateCode();
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');

      // 4. Update transfer data
      transferData.codeHash = codeHash;
      await this.cache.set(
        `phone-transfer:${transferId}`,
        JSON.stringify(transferData),
        CODE_EXPIRY_MINUTES * 60
      );

      // 5. Send SMS
      const smsResult = await this.smsService.sendPhoneTransferCode(transferData.phoneNumber, code, transferData.language ?? 'fr');

      if (!smsResult.success) {
        await this.cache.del(resendKey);
        await sending.release();
        return { success: false, error: 'sms_send_failed' };
      }

      await this.logSecurityEvent(transferData.toUserId, 'PHONE_TRANSFER_CODE_RESENT', 'LOW', {
        transferId,
        ipAddress,
      });

      return { success: true };
    } catch (error) {
      logger.error('[PhoneTransfer] Error in resendCode', error);
      return { success: false, error: 'internal_error' };
    }
  }

  // ============================================================================
  // Registration Flow Methods (account NOT yet created)
  // ============================================================================

  /**
   * Initiate phone transfer for registration - account does NOT exist yet
   * Sends SMS to verify phone ownership before creating the account
   */
  async initiateTransferForRegistration(
    request: PhoneTransferForRegistrationInitRequest
  ): Promise<PhoneTransferForRegistrationInitResult> {
    const { phoneNumber, phoneCountryCode, pendingUsername, pendingEmail, language: requesterLanguage, ipAddress, userAgent } = request;

    logger.info('[PhoneTransfer] 📱 transfert demandé à l\'inscription', { phoneNumber, username: pendingUsername, ipAddress });

    try {
      // 1. Find current owner
      const currentOwner = await this.prisma.user.findFirst({
        where: {
          phoneNumber,
          isActive: true,
          phoneVerifiedAt: { not: null },
        },
        select: {
          id: true,
          displayName: true,
          username: true,
          email: true,
          ...RECIPIENT_LANG_SELECT,
        },
      });

      if (!currentOwner) {
        logger.info('[PhoneTransfer] ❌ No verified owner found for this phone');
        return { success: false, error: 'phone_not_found' };
      }

      const sending = await claimTransferSms(this.cache, phoneNumber, { ipAddress });
      if (!sending.admitted) return { success: false, error: 'rate_limited' };

      // 2. Generate SMS code
      const language = phoneTransferSmsLanguage([...recipientLanguages(currentOwner), requesterLanguage]);
      const code = this.generateCode();
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');

      // 3. Create transfer token using Redis
      // For registration flow, we store pending registration data instead of newUserId
      const transferId = crypto.randomBytes(16).toString('hex');
      const transferData = {
        type: 'registration', // Mark as registration flow
        fromUserId: currentOwner.id,
        phoneNumber,
        phoneCountryCode,
        pendingUsername,
        pendingEmail,
        codeHash,
        language,
        verified: false,
        createdAt: Date.now(),
        ipAddress,
        userAgent,
      };

      // Store in Redis with 10 min expiry
      await this.cache.set(
        `phone-transfer:${transferId}`,
        JSON.stringify(transferData),
        CODE_EXPIRY_MINUTES * 60
      );

      // 4. Send SMS
      const smsResult = await this.smsService.sendPhoneTransferCode(phoneNumber, code, language);

      if (!smsResult.success) {
        logger.error('[PhoneTransfer] ❌ SMS send failed', smsResult.error);
        await this.cache.del(`phone-transfer:${transferId}`);
        await sending.release();
        return { success: false, error: 'sms_send_failed' };
      }

      // 5. Log security event on current owner
      await this.logSecurityEvent(currentOwner.id, 'PHONE_TRANSFER_REGISTRATION_INITIATED', 'MEDIUM', {
        pendingUsername,
        ipAddress,
      });

      logger.info('[PhoneTransfer] ✅ Registration transfer initiated, SMS sent');
      return {
        success: true,
        transferId,
      };
    } catch (error) {
      logger.error('[PhoneTransfer] Error in initiateTransferForRegistration', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Verify SMS code for registration transfer
   * Does NOT execute the transfer - just verifies and returns a token
   * The actual transfer happens when /register is called with the transferToken
   */
  async verifyForRegistration(
    request: PhoneTransferVerifyForRegistrationRequest
  ): Promise<PhoneTransferVerifyForRegistrationResult> {
    const { transferId, code, ipAddress } = request;

    logger.info('[PhoneTransfer] ✉️ vérification du transfert à l\'inscription', { transferId, ipAddress });

    try {
      // 1. Get transfer data from Redis
      const transferDataRaw = await this.cache.get(`phone-transfer:${transferId}`);
      if (!transferDataRaw) {
        return { success: false, error: 'transfer_expired' };
      }

      const transferData = JSON.parse(transferDataRaw);

      // 2. Verify this is a registration transfer
      if (transferData.type !== 'registration') {
        return { success: false, error: 'invalid_transfer_type' };
      }

      // 3. Take one attempt
      if ((await this.claimCodeAttempt(transferId, transferData.codeHash)) === null) {
        await this.cache.del(`phone-transfer:${transferId}`);
        return { success: false, error: 'max_attempts_exceeded' };
      }

      // 4. Verify code
      const codeHash = crypto.createHash('sha256').update(code.trim()).digest('hex');
      const isValid = crypto.timingSafeEqual(
        Buffer.from(codeHash),
        Buffer.from(transferData.codeHash)
      );

      if (!isValid) {
        return { success: false, error: 'invalid_code' };
      }

      // 5. Mark as verified and generate transfer token
      // The transfer token is used to prove verification when calling /register
      const transferToken = crypto.randomBytes(32).toString('hex');
      const transferTokenHash = crypto.createHash('sha256').update(transferToken).digest('hex');

      // Update transfer data with verified status and token
      transferData.verified = true;
      transferData.transferTokenHash = transferTokenHash;
      transferData.verifiedAt = Date.now();

      // Extend expiry for 30 minutes to allow registration completion
      await this.cache.set(
        `phone-transfer:${transferId}`,
        JSON.stringify(transferData),
        30 * 60 // 30 minutes
      );

      // Also store the transfer token → transferId mapping for quick lookup
      await this.cache.set(
        `phone-transfer-token:${transferTokenHash}`,
        transferId,
        30 * 60
      );

      logger.info('[PhoneTransfer] ✅ Registration transfer verified');
      return {
        success: true,
        verified: true,
        transferToken, // Return raw token to frontend
      };
    } catch (error) {
      logger.error('[PhoneTransfer] Error in verifyForRegistration', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Prend la preuve AVANT de créer le compte : une seule inscription l'obtient, et
   * seulement pour le numéro qu'elle porte. `null` ⇒ aucun compte à créer. Une
   * inscription sans numéro recevra celui de la preuve. Lève
   * `PhoneNumberLockUnavailable` quand la preuve n'a pas pu être lue ou prise :
   * elle se représente telle quelle.
   */
  async claimRegistrationProof(transferToken: string, phoneNumber: string | null): Promise<RegistrationPhoneProof | null> {
    const { valid, transferId, fromUserId, phoneCountryCode, phoneNumber: provenNumber } = await this.getTransferDataByToken(transferToken);
    if (!valid || !transferId || !fromUserId || !provenNumber) return null;
    if (phoneNumber !== null && phoneNumber !== provenNumber) return null;
    if (!(await this.takeProof(transferId))) return null;
    return { transferId, tokenHash: hashToken(transferToken), fromUserId, phoneNumber: provenNumber, phoneCountryCode: phoneCountryCode ?? '' };
  }

  /** L'inscription n'a créé aucun compte : la preuve ressert, sans second SMS. */
  async releaseRegistrationProof(proof: RegistrationPhoneProof): Promise<void> {
    await this.giveProofBack(proof.transferId);
  }

  /**
   * Pose sur le compte qui vient de naître le numéro de la preuve qu'il a prise.
   * Un échec laisse ce compte sans numéro ; il n'est jamais rejoué avec la même preuve.
   */
  async executeRegistrationTransfer(
    proof: RegistrationPhoneProof,
    newUserId: string,
    ipAddress: string
  ): Promise<{ success: boolean; error?: string }> {
    try {
      const moved = await this.moveNumber({
        fromUserId: proof.fromUserId,
        toUserId: newUserId,
        phoneNumber: proof.phoneNumber,
        phoneCountryCode: proof.phoneCountryCode,
        method: 'registration_verified_transfer',
        ipAddress,
        contactChange: null,
      });

      await this.cache.del(`phone-transfer:${proof.transferId}`);
      await this.cache.del(`phone-transfer-token:${proof.tokenHash}`);
      if (!moved) return { success: false, error: 'phone_held_elsewhere' };

      logger.info('[PhoneTransfer] ✅ Registration transfer executed successfully');
      return { success: true };
    } catch (error) {
      logger.error('[PhoneTransfer] Error in executeRegistrationTransfer', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Get transfer data by token (for validation in register)
   */
  async getTransferDataByToken(
    transferToken: string
  ): Promise<{
    valid: boolean;
    transferId?: string;
    phoneNumber?: string;
    phoneCountryCode?: string;
    fromUserId?: string;
  }> {
    const tokenHash = hashToken(transferToken);
    const transferId = await this.readProof(`phone-transfer-token:${tokenHash}`);
    const transferDataRaw = transferId && await this.readProof(`phone-transfer:${transferId}`);
    if (!transferId || !transferDataRaw) return { valid: false };

    const transferData = JSON.parse(transferDataRaw);
    if (!transferData.verified || transferData.transferTokenHash !== tokenHash) return { valid: false };

    return {
      valid: true,
      transferId,
      phoneNumber: transferData.phoneNumber,
      phoneCountryCode: transferData.phoneCountryCode,
      fromUserId: transferData.fromUserId,
    };
  }

  // ============================================================================
  // Helper Methods
  // ============================================================================

  /** Un magasin qui ne répond pas n'est pas une preuve inconnue. */
  private async readProof(key: string): Promise<string | null> {
    try {
      return await this.cache.getStrict(key);
    } catch (error) {
      throw new PhoneNumberLockUnavailable('phone transfer proof not read', { cause: error });
    }
  }

  /** Une prise dont la réponse s'est perdue est rendue, à condition d'être celle-ci. */
  private async takeProof(transferId: string): Promise<boolean> {
    const key = usedProofKey(transferId);
    const claim = crypto.randomUUID();
    try {
      return await this.cache.setnxStrict(key, claim, USED_PROOF_TTL_SECONDS);
    } catch (error) {
      await this.cache.delIfStrict(key, claim).catch(() => logger.warn('[PhoneTransfer] preuve non rendue, elle expirera seule'));
      throw new PhoneNumberLockUnavailable('phone transfer proof not taken', { cause: error });
    }
  }

  private async giveProofBack(transferId: string): Promise<void> {
    try {
      await this.cache.del(usedProofKey(transferId));
    } catch (error) {
      logger.warn('[PhoneTransfer] preuve non rendue', error);
    }
  }

  /**
   * LE SEUL endroit où un numéro change de compte. Rend `false` sans rien écrire
   * quand l'état lu ne l'admet plus (`writeNumberMove`). L'ancien titulaire l'apprend
   * (`auth/phone-former-holder`). Un compte existant qui le reçoit suit la loi des
   * contacts (`auth/contact-replacement`, #26844) ; un compte qui naît avec lui
   * n'est pas concerné.
   */
  private async moveNumber(move: NumberMove): Promise<boolean> {
    const { fromUserId, phoneNumber } = move;
    const moved = await withPhoneNumberLock(phoneNumber, () => withRetry(() => this.writeNumberMove(move)));
    if (!moved) return false;
    if (moved.released) {
      await this.forgetServedIdentity(fromUserId);
      informFormerHolder(this.prisma, { userId: fromUserId, phoneNumber }, this.notices);
    }
    if (moved.received) {
      const notifications = this.notices.notifications ?? getSharedNotificationService();
      await settleContactChange({ prisma: this.prisma, notifications }, moved.received.change, moved.received.addresses);
    }
    return true;
  }

  /**
   * En une transaction, sous le verrou du numéro : l'ancien titulaire perd CE
   * numéro — pas un autre qu'il aurait posé depuis —, le nouveau le reçoit vérifié.
   * Rend ce que le compte qui le reçoit doit apprendre, et si l'ancien titulaire
   * portait encore ce numéro. Rend `null` sans rien écrire quand le titulaire est
   * déjà le receveur, quand un troisième compte porte ce numéro, ou quand le
   * receveur porte un numéro vérifié qu'aucune preuve ne permet de remplacer.
   */
  private writeNumberMove(move: NumberMove) {
    const { fromUserId, toUserId, phoneNumber, phoneCountryCode, method, ipAddress, contactChange } = move;
    return this.prisma.$transaction(async (tx) => {
      if (fromUserId === toUserId || await numberHeldElsewhere(tx, phoneNumber, fromUserId, toUserId)) return null;
      const receiver = await tx.user.findUniqueOrThrow({
        where: { id: toUserId },
        select: { ...CONTACT_HOLDER_SELECT, avatar: true, bio: true },
      });
      if (contactChange?.proof === 'none' && hasVerifiedContact('phone', receiver)) return null;

      const now = new Date();
      const released = await tx.user.updateMany({
        where: { id: fromUserId, phoneNumber },
        data: {
          phoneNumber: null,
          phoneCountryCode: null,
          phoneVerifiedAt: null,
          phoneVerificationCode: null,
          phoneVerificationExpiry: null,
          phoneTransferredAt: now,
        },
      });
      await tx.user.update({
        where: { id: toUserId },
        data: {
          phoneNumber,
          phoneCountryCode,
          phoneVerifiedAt: now,
          phoneTransferredFromUserId: fromUserId,
          phoneTransferredAt: now,
          profileCompletionRate: calculateProfileCompletionRate({ ...receiver, phoneNumber }),
        },
      });
      // Le numéro que chacun quitte n'ouvre plus sa récupération.
      const change = contactChange && { channel: 'phone' as const, holder: receiver, value: phoneNumber, ...contactChange };
      if (change) {
        await revokeRecoveryForPhoneChange(tx, toUserId);
        await recordContactReplacement(tx, { ...change, now });
      }
      const received = change && { change, addresses: await addressesOfChange(tx, change) };

      const phoneHash = this.hashForLog(phoneNumber);
      if (released.count > 0) {
        await revokeRecoveryForPhoneChange(tx, fromUserId);
        await tx.securityEvent.create({
          data: {
            userId: fromUserId,
            eventType: 'PHONE_TRANSFERRED_OUT',
            severity: 'HIGH',
            status: 'SUCCESS',
            description: 'Phone number transferred to new account during registration',
            metadata: { toUserId, phoneHash, method },
            ipAddress,
          },
        });
      }
      await tx.securityEvent.create({
        data: {
          userId: toUserId,
          eventType: 'PHONE_TRANSFERRED_IN',
          severity: 'MEDIUM',
          status: 'SUCCESS',
          description: 'Phone number transferred from existing account during registration',
          metadata: { fromUserId, phoneHash, method },
          ipAddress,
        },
      });
      return { received, released: released.count > 0 };
    });
  }

  private async forgetServedIdentity(userId: string): Promise<void> {
    try {
      await this.cache.del(authUserCacheKey(userId));
    } catch (error) {
      logger.warn('[PhoneTransfer] identité servie non oubliée', error);
    }
  }

  private claimCodeAttempt(transferId: string, codeHash: string): Promise<number | null> {
    return claimAttempt(this.cache, `phone-transfer-attempt:${transferId}:${codeHash.slice(0, 12)}`, MAX_CODE_ATTEMPTS, CODE_EXPIRY_MINUTES * 60);
  }

  private generateCode(): string {
    // Cryptographically secure 6-digit code (CWE-338) — single source of truth.
    return generateNumericCode();
  }

  private hashForLog(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex').substring(0, 8);
  }

  private async logSecurityEvent(
    userId: string,
    eventType: string,
    severity: string,
    metadata: Record<string, any>
  ): Promise<void> {
    try {
      await this.prisma.securityEvent.create({
        data: {
          userId,
          eventType,
          severity,
          status: 'SUCCESS',
          description: `${eventType} event`,
          metadata,
          ipAddress: metadata.ipAddress,
        },
      });
    } catch (error) {
      logger.error('[PhoneTransfer] Failed to log security event', error);
    }
  }
}
