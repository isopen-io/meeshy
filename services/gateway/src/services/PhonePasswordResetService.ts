/**
 * Phone Password Reset Service - SMS-based Password Recovery
 *
 * Security Features:
 * - Identity verification (username + email) before SMS code
 * - SHA-256 hashed SMS codes
 * - Constant-time comparison
 * - Rate limiting (3 lookups/hour, 3 identity attempts, 5 code attempts)
 * - Phone number transfer with audit trail
 * - Comprehensive security logging
 *
 * Flow:
 * 1. Lookup by phone → Returns masked user info
 * 2. Verify identity (username + email) → Sends SMS code
 * 3. Verify SMS code → Returns password reset token
 */

import crypto from 'crypto';
import { generateNumericCode } from '../utils/verification-code';
import { claimAttempt } from '../utils/attempt-slots';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CacheStore } from './CacheStore';
import { SmsService } from './SmsService';
import { GeoIPService } from './GeoIPService';
import { normalizePhoneWithCountry } from '../utils/normalize';
import { enhancedLogger } from '../utils/logger-enhanced';
import { unsetOrNull } from '../utils/prisma-unset';
import { withRetry } from '../utils/write-conflict-retry';
import { isContactRecoveryHeld } from './auth/contact-replacement';
import { informOfPhoneRecoveryLimit, type RecoveryNotifier } from './auth/phone-recovery-notice';
import { claimPhoneRecovery } from './auth/phone-recovery-quota';
import { deferAfterResponse } from '../utils/after-response';

// Logger dédié pour PhonePasswordResetService
const logger = enhancedLogger.child({ module: 'PhonePasswordResetService' });


const CODE_EXPIRY_MINUTES = 10;
const MAX_IDENTITY_ATTEMPTS = 3;
const MAX_CODE_ATTEMPTS = 5;
const MAX_CODE_RESENDS = 3;
const RATE_LIMIT_LOOKUP_PER_HOUR = 5;
const RATE_LIMIT_WINDOW_SECONDS = 3600;

// ============================================================================
// Types & Interfaces
// ============================================================================

export interface PhoneLookupRequest {
  phoneNumber: string;
  countryCode?: string;
  ipAddress: string;
  userAgent: string;
}

export interface PhoneLookupResult {
  success: boolean;
  tokenId?: string;
  maskedUserInfo?: MaskedUserInfo;
  error?: string;
}

export interface MaskedUserInfo {
  displayName: string; // Full name (not masked) - "John Doe"
  username: string;    // Masked: "j******s"
  email: string;       // Masked: "je....n@e*****om"
  avatar?: string;  // Not served at this step (#26845)
}

export interface IdentityVerificationRequest {
  tokenId: string;
  fullUsername: string;
  fullEmail: string;
  ipAddress: string;
  userAgent: string;
}

export interface IdentityVerificationResult {
  success: boolean;
  codeSent?: boolean;
  attemptsRemaining?: number;
  error?: string;
}

export interface CodeVerificationRequest {
  tokenId: string;
  code: string;
  ipAddress: string;
  userAgent: string;
}

export interface CodeVerificationResult {
  success: boolean;
  resetToken?: string;
  error?: string;
}

// ============================================================================
// Masking Helpers (SECURITY CRITICAL)
// These functions return ONLY the characters to display, NOT the full data
// ============================================================================

/**
 * Mask email: "jean@facebook.com" → "je....n@f*****om"
 * Returns only visible characters, not the full email
 */
export function maskEmail(email: string): string {
  if (!email || !email.includes('@')) return '***@***.***';

  const [localPart, domain] = email.toLowerCase().split('@');
  const [domainName, ...tld] = domain.split('.');
  const tldStr = tld.join('.');

  // Local part: first 2 chars + "..." + last char
  let maskedLocal: string;
  if (localPart.length <= 3) {
    maskedLocal = localPart[0] + '***';
  } else {
    maskedLocal = localPart.slice(0, 2) + '....' + localPart.slice(-1);
  }

  // Domain: first char + "*****"
  const maskedDomain = domainName[0] + '*'.repeat(Math.min(5, domainName.length - 1));

  // TLD: last 2 chars only
  const maskedTld = tldStr.length >= 2 ? tldStr.slice(-2) : tldStr;

  return `${maskedLocal}@${maskedDomain}${maskedTld}`;
}

/**
 * Mask username: "toto2025" → "t******5"
 * Returns only first and last characters
 */
export function maskUsername(username: string): string {
  if (!username) return '********';

  if (username.length <= 2) {
    return username[0] + '*';
  }

  const firstChar = username[0];
  const lastChar = username[username.length - 1];
  const middleStars = '*'.repeat(Math.min(6, username.length - 2));

  return `${firstChar}${middleStars}${lastChar}`;
}

/**
 * Mask display name: "John Doe" → "J**n D*e"
 * For each word: first char + stars + last char
 */
export function maskDisplayName(displayName: string | null | undefined): string {
  if (!displayName) return '*** ***';

  const words = displayName.trim().split(/\s+/);

  return words.map(word => {
    if (word.length <= 2) {
      return word[0] + '*';
    }
    const firstChar = word[0];
    const lastChar = word[word.length - 1];
    const middleStars = '*'.repeat(Math.min(2, word.length - 2));
    return `${firstChar}${middleStars}${lastChar}`;
  }).join(' ');
}

// ============================================================================
// Phone Password Reset Service Class
// ============================================================================

export class PhonePasswordResetService {
  constructor(
    private prisma: PrismaClient,
    private cache: CacheStore,
    private smsService: SmsService,
    private geoIPService: GeoIPService,
    /** Lu à l'appel : le service de notifications naît après l'enregistrement des routes. */
    private readonly notifications: () => RecoveryNotifier | null | undefined = () => null
  ) {}

  /** Une place par numéro et par compte (#26845) ; `null` quand il n'en reste plus. Le plafond du jour s'annonce au titulaire. */
  private async claimRecovery(action: 'identity' | 'sms', account: { readonly userId: string; readonly phoneNumber: string | null }) {
    const claim = await claimPhoneRecovery(this.cache, action, account);
    const inform = () => {
      if (!claim.dayReached) return;
      deferAfterResponse(() => informOfPhoneRecoveryLimit({ prisma: this.prisma, cache: this.cache, notifications: this.notifications() }, account.userId), 'phone-recovery-limit');
    };
    if (claim.admitted) return { release: claim.release, inform };
    inform();
    return null;
  }

  /**
   * Step 1: Lookup user by phone number
   * Returns masked user info for identity verification
   */
  async lookupByPhone(request: PhoneLookupRequest): Promise<PhoneLookupResult> {
    const { phoneNumber, countryCode, ipAddress, userAgent } = request;

    logger.info('[PhonePasswordReset] 📱 recherche par numéro', { phoneNumber, countryCode, ipAddress });

    try {
      // 1. Rate limiting by IP
      const isRateLimited = await this.checkLookupRateLimit(ipAddress);
      if (isRateLimited) {
        logger.info('[PhonePasswordReset] ❌ Rate limited');
        await this.logSecurityEvent(null, 'PHONE_RESET_RATE_LIMIT', 'MEDIUM', {
          phoneNumber: this.hashForLog(phoneNumber),
          ipAddress
        });
        return { success: false, error: 'rate_limited' };
      }

      // 2. Normalize phone number
      const normalized = normalizePhoneWithCountry(phoneNumber, countryCode);
      if (!normalized || !normalized.isValid) {
        logger.info('[PhonePasswordReset] ❌ Invalid phone number');
        return { success: false, error: 'invalid_phone' };
      }

      // 3. Le compte qui a vérifié ce numéro, sinon celui qui ne fait que le porter (#26845)
      const where = { phoneNumber: normalized.phoneNumber, isActive: true };
      const select = { id: true, username: true, email: true, displayName: true, phoneVerifiedAt: true } as const;
      const user = await this.prisma.user.findFirst({ where: { ...where, phoneVerifiedAt: { not: null } }, select })
        ?? await this.prisma.user.findFirst({ where, select });

      if (!user) {
        logger.info('[PhonePasswordReset] ❌ User not found');
        // Don't reveal that user doesn't exist
        return { success: false, error: 'user_not_found' };
      }

      // 4. Phone must be verified
      if (!user.phoneVerifiedAt) {
        logger.info('[PhonePasswordReset] ❌ Phone not verified');
        return { success: false, error: 'phone_not_verified' };
      }

      // 4 bis. Un numéro remplacé sans mot de passe attend 48 h (#26844)
      if (await this.phoneHeld(user.id)) {
        return { success: false, error: 'user_not_found' };
      }

      // 5. Get geo location
      const geoData = await this.geoIPService.lookup(ipAddress);

      // 6. Create phone reset token (identity pending)
      const token = await this.prisma.phonePasswordResetToken.create({
        data: {
          userId: user.id,
          codeHash: '', // Will be set when identity is verified
          expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 min to complete flow
          verificationStep: 'IDENTITY_PENDING',
          ipAddress,
          userAgent,
          geoLocation: geoData?.location || null
        }
      });

      // 7. Log security event
      await this.logSecurityEvent(user.id, 'PHONE_RESET_LOOKUP', 'LOW', {
        tokenId: token.id,
        ipAddress
      });

      // 8. Return user info, every field masked
      return {
        success: true,
        tokenId: token.id,
        maskedUserInfo: {
          displayName: maskDisplayName(user.displayName),
          username: maskUsername(user.username),
          email: maskEmail(user.email)
        }
      };

    } catch (error) {
      logger.error('[PhonePasswordReset] Error in lookupByPhone', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Step 2: Verify user identity (username + email)
   * If successful, sends SMS code
   */
  async verifyIdentity(request: IdentityVerificationRequest): Promise<IdentityVerificationResult> {
    const { tokenId, fullUsername, fullEmail, ipAddress, userAgent } = request;

    logger.info('[PhonePasswordReset] 🔐 vérification d\'identité', { tokenId, ipAddress });

    try {
      // 1. Find token
      const token = await this.prisma.phonePasswordResetToken.findUnique({
        where: { id: tokenId },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              email: true,
              phoneNumber: true,
              firstName: true,
              lastName: true
            }
          }
        }
      });

      if (!token) {
        return { success: false, error: 'invalid_token' };
      }

      // 2. Check token status
      if (token.isRevoked || token.usedAt) {
        return { success: false, error: 'token_expired' };
      }

      if (token.expiresAt < new Date()) {
        return { success: false, error: 'token_expired' };
      }

      if (token.verificationStep !== 'IDENTITY_PENDING') {
        return { success: false, error: 'invalid_step' };
      }

      if (await this.phoneHeld(token.userId)) {
        return { success: false, error: 'token_expired' };
      }

      // 2 bis. Par numéro et par compte, à l'heure et au jour (#26845)
      const account = { userId: token.userId, phoneNumber: token.user.phoneNumber };
      const attempt = await this.claimRecovery('identity', account);
      if (!attempt) return { success: false, error: 'rate_limited' };

      // 3. Consume an identity attempt atomically (conditional cap guard — no check-then-act).
      // A separate `if (attempts >= MAX)` read + later `increment` is a TOCTOU: concurrent
      // requests all read the same snapshot, all pass the cap, and each consumes an attempt —
      // amplifying brute-force past MAX. `updateMany` with a `< MAX` filter + `$inc` is a single
      // atomic write per document, so at most MAX consumptions can ever succeed.
      const consumed = await this.prisma.phonePasswordResetToken.updateMany({
        where: { id: token.id, identityAttempts: { lt: MAX_IDENTITY_ATTEMPTS } },
        data: { identityAttempts: { increment: 1 } }
      });

      if (consumed.count === 0) {
        await this.revokeToken(token.id);
        await this.logSecurityEvent(token.userId, 'PHONE_RESET_IDENTITY_BLOCKED', 'HIGH', {
          tokenId: token.id,
          attempts: token.identityAttempts,
          ipAddress,
          userAgent
        });
        return { success: false, error: 'max_attempts_exceeded' };
      }

      // 4. Verify username AND email (case-insensitive)
      const usernameMatch = token.user.username.toLowerCase() === fullUsername.toLowerCase().trim();
      const emailMatch = token.user.email.toLowerCase() === fullEmail.toLowerCase().trim();

      if (!usernameMatch || !emailMatch) {
        attempt.inform();
        // Attempt already consumed atomically above — do not double-count.
        const attemptsRemaining = MAX_IDENTITY_ATTEMPTS - token.identityAttempts - 1;

        await this.logSecurityEvent(token.userId, 'PHONE_RESET_IDENTITY_FAILED', 'MEDIUM', {
          tokenId: token.id,
          attempt: token.identityAttempts + 1,
          usernameMatch,
          emailMatch,
          ipAddress,
          userAgent
        });

        return {
          success: false,
          error: 'identity_mismatch',
          attemptsRemaining
        };
      }

      await attempt.release();
      const sending = await this.claimRecovery('sms', account);
      if (!sending) return { success: false, error: 'rate_limited' };
      sending.inform();

      // 5. Generate SMS code
      const code = this.generateCode();
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');

      // 6. Update token with code and step
      await this.prisma.phonePasswordResetToken.update({
        where: { id: token.id },
        data: {
          codeHash,
          verificationStep: 'CODE_PENDING',
          identityVerifiedAt: new Date(),
          expiresAt: new Date(Date.now() + CODE_EXPIRY_MINUTES * 60 * 1000)
        }
      });

      // 7. Send SMS
      const smsResult = await this.smsService.sendPasswordResetCode(
        token.user.phoneNumber!,
        code
      );

      if (!smsResult.success) {
        logger.error('[PhonePasswordReset] ❌ SMS send failed', smsResult.error);
        return { success: false, error: 'sms_send_failed' };
      }

      // 8. Log security event
      await this.logSecurityEvent(token.userId, 'PHONE_RESET_CODE_SENT', 'MEDIUM', {
        tokenId: token.id,
        smsProvider: smsResult.provider,
        ipAddress,
        userAgent
      });

      logger.info('[PhonePasswordReset] ✅ Identity verified, SMS sent');
      return { success: true, codeSent: true };

    } catch (error) {
      logger.error('[PhonePasswordReset] Error in verifyIdentity', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Step 3: Verify SMS code
   * Returns password reset token if successful
   */
  async verifyCode(request: CodeVerificationRequest): Promise<CodeVerificationResult> {
    const { tokenId, code, ipAddress, userAgent } = request;

    logger.info('[PhonePasswordReset] ✉️ vérification du code', { tokenId, ipAddress });

    try {
      // 1. Find token
      const token = await this.prisma.phonePasswordResetToken.findUnique({
        where: { id: tokenId },
        include: {
          user: {
            select: { id: true, email: true }
          }
        }
      });

      if (!token) {
        return { success: false, error: 'invalid_token' };
      }

      // 2. Check token status
      if (token.isRevoked || token.usedAt) {
        return { success: false, error: 'token_expired' };
      }

      if (token.expiresAt < new Date()) {
        return { success: false, error: 'code_expired' };
      }

      if (token.verificationStep !== 'CODE_PENDING') {
        return { success: false, error: 'invalid_step' };
      }

      // 3. Consume a code attempt atomically (conditional cap guard — no check-then-act).
      // Same TOCTOU class as verifyIdentity: the 6-digit SMS code cap is the primary brute-force
      // defence, so the cap check and the increment MUST be a single atomic write. `updateMany`
      // with a `< MAX` filter guarantees at most MAX consumptions succeed under concurrency.
      const consumed = await this.prisma.phonePasswordResetToken.updateMany({
        where: { id: token.id, codeAttempts: { lt: MAX_CODE_ATTEMPTS } },
        data: { codeAttempts: { increment: 1 } }
      });

      if (consumed.count === 0) {
        await this.revokeToken(token.id);
        await this.logSecurityEvent(token.userId, 'PHONE_RESET_CODE_BLOCKED', 'HIGH', {
          tokenId: token.id,
          attempts: token.codeAttempts,
          ipAddress
        });
        return { success: false, error: 'max_attempts_exceeded' };
      }

      // 4. Verify code (constant-time comparison via hash)
      const codeHash = crypto.createHash('sha256').update(code.trim()).digest('hex');
      const isCodeValid = crypto.timingSafeEqual(
        Buffer.from(codeHash),
        Buffer.from(token.codeHash)
      );

      if (!isCodeValid) {
        // Attempt already consumed atomically above — do not double-count.
        await this.logSecurityEvent(token.userId, 'PHONE_RESET_CODE_FAILED', 'MEDIUM', {
          tokenId: token.id,
          attempt: token.codeAttempts + 1,
          ipAddress
        });

        return { success: false, error: 'invalid_code' };
      }

      // 5. Le jeton SMS se consomme D'ABORD, par une écriture CONDITIONNELLE
      // (#10475) : deux vérifications concurrentes du même code passaient
      // toutes deux la lecture de l'étape 2 et émettaient chacune un jeton de
      // réinitialisation. `usedAt` d'un jeton frais est ABSENT : `unsetOrNull`.
      // Le jeton qu'il ouvre s'écrit dans la MÊME transaction : un changement de
      // numéro concurrent révoque ce jeton SMS (`revokeRecoveryForPhoneChange`),
      // donc l'un des deux se rejoue, et rien ne s'ouvre après le changement.
      const resetToken = crypto.randomBytes(32).toString('base64url');
      const resetTokenHash = crypto.createHash('sha256').update(resetToken).digest('hex');
      const opened = await withRetry(() => this.prisma.$transaction(async (tx) => {
        const completed = await tx.phonePasswordResetToken.updateMany({
          where: { id: token.id, isRevoked: false, verificationStep: 'CODE_PENDING', ...unsetOrNull('usedAt') },
          data: {
            usedAt: new Date(),
            verificationStep: 'COMPLETED'
          }
        });
        if (completed.count !== 1) return false;
        await tx.passwordResetToken.create({
          data: {
            userId: token.userId,
            tokenHash: resetTokenHash,
            expiresAt: new Date(Date.now() + 15 * 60 * 1000), // 15 min
            ipAddress,
            userAgent
          }
        });
        return true;
      }));
      if (!opened) {
        return { success: false, error: 'token_expired' };
      }

      // 6. Log security event
      await this.logSecurityEvent(token.userId, 'PHONE_RESET_SUCCESS', 'MEDIUM', {
        tokenId: token.id,
        method: 'phone',
        ipAddress
      });

      logger.info('[PhonePasswordReset] ✅ Code verified, reset token generated');
      return { success: true, resetToken };

    } catch (error) {
      logger.error('[PhonePasswordReset] Error in verifyCode', error);
      return { success: false, error: 'internal_error' };
    }
  }

  /**
   * Resend SMS code (creates new code, resets expiry)
   */
  async resendCode(tokenId: string, ipAddress: string): Promise<{ success: boolean; error?: string }> {
    try {
      const token = await this.prisma.phonePasswordResetToken.findUnique({
        where: { id: tokenId },
        include: {
          user: {
            select: { id: true, phoneNumber: true }
          }
        }
      });

      if (!token || token.isRevoked || token.usedAt || token.expiresAt <= new Date()) {
        return { success: false, error: 'invalid_token' };
      }

      if (token.verificationStep !== 'CODE_PENDING') {
        return { success: false, error: 'invalid_step' };
      }

      if (await this.phoneHeld(token.userId)) {
        return { success: false, error: 'invalid_token' };
      }

      // Rate limit resend (1 per 60 seconds)
      const resendKey = `ratelimit:phone-reset:resend:${tokenId}`;
      if (!(await this.cache.setnx(resendKey, '1', 60))) return { success: false, error: 'rate_limited' };

      // Chaque renvoi remet les essais à zéro : sans total, un jeton vaut des essais sans fin.
      const resend = await claimAttempt(this.cache, `ratelimit:phone-reset:resends:${tokenId}`, MAX_CODE_RESENDS, RATE_LIMIT_WINDOW_SECONDS);
      if (resend === null) return { success: false, error: 'rate_limited' };

      const sending = await this.claimRecovery('sms', { userId: token.userId, phoneNumber: token.user.phoneNumber });
      if (!sending) return { success: false, error: 'rate_limited' };
      sending.inform();

      // Generate new code
      const code = this.generateCode();
      const codeHash = crypto.createHash('sha256').update(code).digest('hex');

      // Update token
      await this.prisma.phonePasswordResetToken.update({
        where: { id: tokenId },
        data: {
          codeHash,
          codeAttempts: 0, // Reset attempts on resend
          expiresAt: new Date(Date.now() + CODE_EXPIRY_MINUTES * 60 * 1000)
        }
      });

      // Send SMS
      const smsResult = await this.smsService.sendPasswordResetCode(
        token.user.phoneNumber!,
        code
      );

      if (!smsResult.success) {
        await this.cache.del(resendKey);
        return { success: false, error: 'sms_send_failed' };
      }

      await this.logSecurityEvent(token.userId, 'PHONE_RESET_CODE_RESENT', 'LOW', {
        tokenId,
        ipAddress
      });

      return { success: true };
    } catch (error) {
      logger.error('[PhonePasswordReset] Error in resendCode', error);
      return { success: false, error: 'internal_error' };
    }
  }

  // ============================================================================
  // Helper Methods
  // ============================================================================

  /** Relu à chaque envoi : le numéro peut changer entre la recherche et le SMS (#26844). */
  private phoneHeld(userId: string): Promise<boolean> {
    return isContactRecoveryHeld(this.prisma, { userId, channel: 'phone' });
  }

  private generateCode(): string {
    // Cryptographically secure 6-digit code (CWE-338) — single source of truth.
    return generateNumericCode();
  }

  private hashForLog(value: string): string {
    return crypto.createHash('sha256').update(value).digest('hex').substring(0, 8);
  }

  private async checkLookupRateLimit(ipAddress: string): Promise<boolean> {
    const key = `ratelimit:phone-reset:lookup:${ipAddress}`;
    const count = await this.cache.get(key);

    if (count && parseInt(count) >= RATE_LIMIT_LOOKUP_PER_HOUR) {
      return true;
    }

    if (count) {
      await this.cache.set(key, (parseInt(count) + 1).toString(), RATE_LIMIT_WINDOW_SECONDS);
    } else {
      await this.cache.set(key, '1', RATE_LIMIT_WINDOW_SECONDS);
    }

    return false;
  }

  private async revokeToken(tokenId: string): Promise<void> {
    await this.prisma.phonePasswordResetToken.update({
      where: { id: tokenId },
      data: { isRevoked: true }
    });
  }

  private async logSecurityEvent(
    userId: string | null,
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
          // #4859 — `SecurityEvent.userAgent` (schema.prisma) est resté NUL sur
          // chaque événement de ce service : seul `ipAddress` était extrait du
          // côté métadonnées vers sa colonne dédiée.
          userAgent: metadata.userAgent
        }
      });
    } catch (error) {
      logger.error('[PhonePasswordReset] Failed to log security event', error);
    }
  }
}
