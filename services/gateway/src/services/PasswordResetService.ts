/**
 * Password Reset Service - Production-Ready Implementation
 *
 * Security Features:
 * - SHA-256 hashed tokens
 * - Constant-time comparison
 * - Distributed locking (Redis)
 * - Account lockout (10 attempts/24h)
 * - CAPTCHA verification
 * - Password history (last 10 passwords)
 * - 2FA verification (if enabled)
 * - Geolocation anomaly detection
 * - Session invalidation
 * - Comprehensive security logging
 */

import crypto from 'crypto';
import axios from 'axios';
import { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { CacheStore } from './CacheStore';
import { EmailService } from './EmailService';
import { GeoIPService } from './GeoIPService';
import { enhancedLogger } from '../utils/logger-enhanced';
import { hashPassword, verifyPassword } from '../utils/password-hash';
import { claimAttempt, releaseAttempt } from '../utils/attempt-slots';
import { unsetOrNull } from '../utils/prisma-unset';
import { validatePasswordStrength } from '../utils/password-strength';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../utils/recipient-language';
import { emailProofFields, settleEmailAddressProof } from './auth/email-address-proof';
import { isContactRecoveryHeld } from './auth/contact-replacement';
import { scheduleContactJoinedAnnouncement } from './notifications/contact-joined';
import { isAccountLocked } from './LoginAttemptService';
import { retireDevicesAfterSessionEnd } from './e2ee/device-retirement';
import { retirePushTokensAfterSessionEnd } from './pushTokenSessions';
import { emailSecretLink } from '../utils/email-secret-link';
import {
  createResetSecondFactorAttempts,
  RESET_SECOND_FACTOR_MAX_ATTEMPTS,
  type ResetSecondFactorAttempts
} from './auth/reset-second-factor-attempts';
import { takeSecondFactor, withSecondFactor, type SecondFactorStores, type TakenSecondFactor } from './auth/second-factor';

// Logger dédié pour PasswordResetService
const logger = enhancedLogger.child({ module: 'PasswordResetService' });


const TOKEN_EXPIRY_MINUTES = 15;
const MAX_RESET_ATTEMPTS_24H = 10;
const MAX_REQUESTS_PER_EMAIL = 3;
const MAX_REQUESTS_PER_IP = 5;
const REQUEST_WINDOW_SECONDS = 3600;
const PASSWORD_HISTORY_COUNT = 10;
const RESET_ABUSE_LOCK_REASON = 'PASSWORD_RESET_ABUSE';

/**
 * Le préfixe d'un jeton LIVRÉ PAR E-MAIL (#6642).
 *
 * `completePasswordReset` reçoit deux jetons du même format : celui que
 * `requestPasswordReset` dépose dans la boîte, et celui que
 * `PhonePasswordResetService.verifyCode` rend après un code SMS. Le premier
 * prouve la possession de l'adresse, le second celle du téléphone — seul le
 * premier a le droit de poser `emailVerifiedAt`.
 *
 * Le canal est lié au SECRET, pas à une colonne : le préfixe fait partie de la
 * chaîne hachée, donc un jeton SMS ne se « promeut » pas en l'y ajoutant (son
 * hash ne désignerait plus aucune ligne), et `.` n'appartient pas à l'alphabet
 * base64url — aucun jeton SMS ne commence ainsi par hasard. Les clients
 * transportent le jeton tel quel.
 */
const EMAIL_LINK_TOKEN_PREFIX = 'email.';

export interface PasswordResetRequest {
  email: string;
  captchaToken?: string; // Optional - rate limiting provides protection
  deviceFingerprint?: string;
  ipAddress: string;
  userAgent: string;
}

export interface PasswordResetCompletion {
  token: string;
  newPassword: string;
  confirmPassword: string;
  twoFactorCode?: string;
  deviceFingerprint?: string;
  ipAddress: string;
  userAgent: string;
}

/**
 * Pourquoi un `POST /auth/reset-password` est refusé (#10866) — servi en `code`
 * à côté du texte historique (`error`, inchangé pour les clients déjà
 * publiés) : l'écran distingue le lien mort, le mot de passe refusé et le code
 * 2FA faux sans lire une phrase anglaise.
 */
export type PasswordResetRefusalCode =
  | 'RESET_PASSWORD_MISMATCH'
  | 'RESET_PASSWORD_WEAK'
  | 'RESET_PASSWORD_REUSED'
  | 'RESET_TOKEN_INVALID'
  | 'ACCOUNT_LOCKED'
  | 'TWO_FACTOR_REQUIRED'
  | 'TWO_FACTOR_INVALID'
  | 'TWO_FACTOR_ATTEMPTS_EXHAUSTED'
  | 'RESET_UNAVAILABLE';

type PasswordResetCompletionResult =
  | { success: true; message: string; userId: string; error?: undefined; code?: undefined }
  | { success: false; error: string; code: PasswordResetRefusalCode; message?: undefined; userId?: undefined };

type SecondFactorHolder = RecipientLanguagePrefs & {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
};

const INVALID_RESET_TOKEN = 'Invalid or expired reset token';
const RESET_FAILED = 'An error occurred while resetting your password. Please try again.';

const refuse = (code: PasswordResetRefusalCode, error: string): PasswordResetCompletionResult => ({
  success: false,
  error,
  code
});

export class PasswordResetService {
  constructor(
    private prisma: PrismaClient,
    private cache: CacheStore,
    private emailService: EmailService,
    private geoIPService: GeoIPService,
    private captchaSecret: string,
    private secondFactorAttempts: ResetSecondFactorAttempts = createResetSecondFactorAttempts()
  ) {}

  /**
   * Request password reset - Step 1
   */
  async requestPasswordReset(
    request: PasswordResetRequest
  ): Promise<{ success: boolean; message: string }> {
    const { email, captchaToken, deviceFingerprint, ipAddress, userAgent } = request;

    logger.info('[PasswordResetService] 📧 réinitialisation demandée', { email, ipAddress, bypassCaptcha: process.env.BYPASS_CAPTCHA });

    try {
      // 1. Verify CAPTCHA (optional - rate limiting middleware handles most protection)
      if (captchaToken) {
        const isCaptchaValid = await this.verifyCaptcha(captchaToken, ipAddress);
        logger.info(`[PasswordResetService] 📧 CAPTCHA valid isCaptchaValid=${isCaptchaValid}`);
        if (!isCaptchaValid) {
          logger.info('[PasswordResetService] ❌ CAPTCHA invalid - returning generic response');
          // Return generic response (don't reveal CAPTCHA failure)
          return this.genericSuccessResponse();
        }
      } else {
        logger.info('[PasswordResetService] 📧 No CAPTCHA token - relying on rate limiting');
      }

      // 2. Rate limiting
      const isRateLimited = await this.checkRateLimit(email, ipAddress);
      logger.info(`[PasswordResetService] 📧 Rate limited isRateLimited=${isRateLimited}`);
      if (isRateLimited) {
        logger.info('[PasswordResetService] ❌ Rate limited - returning generic response');
        await this.logSecurityEvent(null, 'RATE_LIMIT_EXCEEDED', 'MEDIUM', {
          email,
          ipAddress,
          type: 'password_reset_request'
        });
        return this.genericSuccessResponse();
      }

      // 3. Find user by email (case-insensitive)
      const user = await this.prisma.user.findFirst({
        where: {
          email: { equals: email.toLowerCase().trim(), mode: 'insensitive' },
          isActive: true
        },
        select: {
          id: true,
          email: true,
          emailVerifiedAt: true,
          password: true,
          lockedUntil: true,
          passwordResetAttempts: true,
          lastPasswordResetAttempt: true,
          firstName: true,
          lastName: true,
          ...RECIPIENT_LANG_SELECT
        }
      });

      // 4. User not found - return generic response
      if (!user) {
        logger.info('[PasswordResetService] ❌ User not found - returning generic response');
        return this.genericSuccessResponse();
      }

      // 4 bis. Une adresse remplacée sans mot de passe attend 48 h (#26844)
      if (await isContactRecoveryHeld(this.prisma, { userId: user.id, channel: 'email' })) {
        return this.genericSuccessResponse();
      }

      // Le hash ne sert qu'à SAVOIR si le compte en a un : seul ce booléen en
      // sort (témoin : `PasswordResetService.passwordless.test.ts`). `user` reste
      // lié à sa requête — le balayage du cadrage (#4642) remonte
      // `recipientLanguage(user)` jusqu'à `RECIPIENT_LANG_SELECT` par cette liaison.
      const hasPassword = user.password !== null;

      // 5. Une adresse NON vérifiée reçoit la réinitialisation NORMALE (#8238,
      // précision porteur 2026-09-27) : l'USAGE du lien prouve l'adresse
      // (`completePasswordReset`), il n'y a donc rien à garder ici. La garde
      // de #6642 (adresse non vérifiée + mot de passe ⇒ aucun lien) est levée.
      logger.info(`[PasswordResetService] ✅ Reset link admitted hasPassword=${hasPassword}`);

      // 6. Check account lockout
      const isLocked = await this.checkAccountLockout(user.id);
      if (isLocked) {
        await this.logSecurityEvent(user.id, 'PASSWORD_RESET_LOCKED_ACCOUNT', 'HIGH', {
          email: user.email,
          ipAddress
        });
        return this.genericSuccessResponse();
      }

      // 7. Check reset attempts in 24h
      const resetCount = await this.getResetAttemptsCount(user.id);
      if (resetCount >= MAX_RESET_ATTEMPTS_24H) {
        // Lock account for suspicious activity
        await this.lockAccount(user.id, RESET_ABUSE_LOCK_REASON);
        await this.logSecurityEvent(user.id, 'PASSWORD_RESET_ABUSE', 'CRITICAL', {
          resetCount,
          ipAddress
        });
        return this.genericSuccessResponse();
      }

      // 8. Acquire distributed lock
      const lockAcquired = await this.acquireLock(user.id);
      if (!lockAcquired) {
        // Another request is processing
        return this.genericSuccessResponse();
      }

      try {
        // 9. Revoke existing tokens
        await this.revokeExistingTokens(user.id);

        // 10. Generate secure token — le canal voyage DANS le secret haché
        const token = `${EMAIL_LINK_TOKEN_PREFIX}${crypto.randomBytes(32).toString('base64url')}`;
        const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

        // 11. Get geolocation
        const geoData = await this.geoIPService.lookup(ipAddress);

        // 12. Create reset token in database
        await this.prisma.passwordResetToken.create({
          data: {
            userId: user.id,
            tokenHash,
            expiresAt: new Date(Date.now() + TOKEN_EXPIRY_MINUTES * 60 * 1000),
            ipAddress,
            userAgent,
            deviceFingerprint,
            geoLocation: geoData?.location || null
          }
        });

        // 13. Update user reset attempts
        await this.prisma.user.update({
          where: { id: user.id },
          data: {
            passwordResetAttempts: { increment: 1 },
            lastPasswordResetAttempt: new Date()
          }
        });

        // 14. Log security event
        await this.logSecurityEvent(user.id, 'PASSWORD_RESET_REQUEST', 'MEDIUM', {
          email: user.email,
          ipAddress,
          geoLocation: geoData?.location || null
        });

        // 15. Send reset email (with unhashed token)
        await this.emailService.sendPasswordResetEmail({
          to: user.email,
          name: `${user.firstName} ${user.lastName}`,
          resetLink: emailSecretLink({ base: process.env.FRONTEND_URL || 'https://meeshy.me', path: '/reset-password', secret: { token } }),
          expiryMinutes: TOKEN_EXPIRY_MINUTES,
          language: recipientLanguage(user, 'en'),
          intent: hasPassword ? 'reset' : 'set'
        });

      } finally {
        // 16. Release lock
        await this.releaseLock(user.id);
      }

      return this.genericSuccessResponse();

    } catch (error) {
      logger.error('[PasswordResetService] Error in requestPasswordReset', error);
      // Return generic response even on error
      return this.genericSuccessResponse();
    }
  }

  /**
   * Complete password reset - Step 2
   */
  /**
   * `userId` is present on success ONLY, and exists for one reason: the
   * transaction below invalidates EVERY session of that user, and the caller is
   * the only layer that can also cut their live Socket.IO channels
   * (`disconnectRevokedSessions`). Without it the route has no idea whose
   * sockets to close, and a reset password left an intruder's socket streaming.
   * It is never echoed to the client — the route returns `message` alone.
   */
  async completePasswordReset(
    request: PasswordResetCompletion
  ): Promise<PasswordResetCompletionResult> {
    const {
      token,
      newPassword,
      confirmPassword,
      twoFactorCode,
      ipAddress
    } = request;

    try {
      // 1. Validate passwords match
      if (newPassword !== confirmPassword) {
        return refuse('RESET_PASSWORD_MISMATCH', 'Passwords do not match');
      }

      // 2. Validate password strength
      const passwordValidation = validatePasswordStrength(newPassword);
      if (!passwordValidation.isValid) {
        return refuse('RESET_PASSWORD_WEAK', `Password requirements: ${passwordValidation.errors.join(', ')}`);
      }

      // 3. Hash submitted token
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

      // 4. Find token in database (with constant-time comparison via hash)
      const resetToken = await this.prisma.passwordResetToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              password: true,
              emailVerifiedAt: true,
              twoFactorSecret: true,
              twoFactorEnabledAt: true,
              ...RECIPIENT_LANG_SELECT
            }
          }
        }
      });

      if (!resetToken) {
        await this.logSecurityEvent(null, 'PASSWORD_RESET_INVALID_TOKEN', 'MEDIUM', {
          ipAddress,
          tokenHash: tokenHash.substring(0, 8) // Log first 8 chars only
        });
        return refuse('RESET_TOKEN_INVALID', INVALID_RESET_TOKEN);
      }

      // 5. Check token expiry
      if (resetToken.expiresAt < new Date()) {
        await this.logSecurityEvent(resetToken.userId, 'PASSWORD_RESET_EXPIRED_TOKEN', 'LOW', {
          ipAddress
        });
        return refuse('RESET_TOKEN_INVALID', INVALID_RESET_TOKEN);
      }

      // 6. Check if token already used
      if (resetToken.usedAt) {
        await this.logSecurityEvent(resetToken.userId, 'PASSWORD_RESET_TOKEN_REUSE', 'HIGH', {
          ipAddress,
          originalUse: resetToken.usedAt.toISOString()
        });
        return refuse('RESET_TOKEN_INVALID', INVALID_RESET_TOKEN);
      }

      // 7. Check if token is revoked
      if (resetToken.isRevoked) {
        await this.logSecurityEvent(resetToken.userId, 'PASSWORD_RESET_REVOKED_TOKEN', 'MEDIUM', {
          ipAddress,
          revokedReason: resetToken.revokedReason
        });
        return refuse('RESET_TOKEN_INVALID', INVALID_RESET_TOKEN);
      }

      const user = resetToken.user;

      // 8. Check account lockout
      const isLocked = await this.checkAccountLockout(user.id);
      if (isLocked) {
        return refuse('ACCOUNT_LOCKED', 'Account is locked. Please contact support.');
      }

      // 9. Verify 2FA if enabled — chaque code consomme un essai du JETON,
      // réservé avant la vérification (#10866).
      if (user.twoFactorEnabledAt && !twoFactorCode) {
        return refuse('TWO_FACTOR_REQUIRED', '2FA code required');
      }
      const secondFactor = user.twoFactorEnabledAt && twoFactorCode
        ? await this.checkSecondFactor({ resetTokenId: resetToken.id, user, twoFactorCode, ipAddress })
        : { taken: null };
      if ('refusal' in secondFactor) return secondFactor.refusal;

      // 10 à 13. Un nouveau mot de passe qui ne s'écrit pas rend le code : la
      // personne garde le sien à l'écran pour en choisir un autre.
      const { geoData, provenAt, mailboxProof } = await withSecondFactor(this.factors(), secondFactor.taken, () =>
        this.writeNewPassword({ resetTokenId: resetToken.id, user, request }));

      // #12543 — les appareils chiffrés des sessions fermées cessent d'être destinataires.
      await retireDevicesAfterSessionEnd(this.prisma, { userId: user.id }, (error) =>
        logger.warn('e2ee devices not retired after password reset; the sweep will', { error }));
      // #9616 — les jetons push des sessions fermées cessent de réveiller leurs appareils.
      await retirePushTokensAfterSessionEnd(this.prisma, { userId: user.id }, (error) =>
        logger.warn('push tokens not retired after password reset; the send gate will', { error }));

      if (mailboxProof.emailVerifiedAt) {
        await settleEmailAddressProof(
          {
            prisma: this.prisma,
            cache: this.cache,
            announce: (userId) => scheduleContactJoinedAnnouncement(this.prisma, userId),
          },
          { userId: user.id, now: provenAt, newlyProven: true }
        );
      }

      // 14. Log successful reset
      await this.logSecurityEvent(user.id, 'PASSWORD_RESET_SUCCESS', 'MEDIUM', {
        ipAddress,
        geoLocation: geoData?.location || null
      });

      // 15. Send confirmation email
      await this.emailService.sendPasswordChangedEmail({
        to: user.email,
        name: `${user.firstName} ${user.lastName}`,
        timestamp: new Date().toISOString(),
        ipAddress,
        location: geoData?.location || 'Unknown',
        language: recipientLanguage(user, 'en')
      });

      return {
        success: true,
        message: 'Password reset successfully. All sessions have been invalidated.',
        userId: user.id
      };

    } catch (error) {
      if (error instanceof ResetPasswordReused) {
        return refuse('RESET_PASSWORD_REUSED', 'Password was used recently. Please choose a different password.');
      }
      if (error instanceof ResetTokenAlreadyConsumed || isWriteConflict(error)) {
        return refuse('RESET_TOKEN_INVALID', INVALID_RESET_TOKEN);
      }
      logger.error('[PasswordResetService] Error in completePasswordReset', error);
      return refuse('RESET_UNAVAILABLE', RESET_FAILED);
    }
  }

  // =====================================
  // HELPER METHODS
  // =====================================

  /**
   * Étapes 10 à 13 : l'historique, l'alerte d'anomalie, puis l'écriture du mot
   * de passe avec la consommation du jeton et la fermeture des sessions.
   */
  private async writeNewPassword(params: {
    resetTokenId: string;
    user: SecondFactorHolder & { emailVerifiedAt: Date | null };
    request: PasswordResetCompletion;
  }) {
    const { resetTokenId, user, request: { token, newPassword, deviceFingerprint, ipAddress, userAgent } } = params;

    // 10. Check password history (prevent reuse)
    const isPasswordUnique = await this.checkPasswordHistory(user.id, newPassword);
    if (!isPasswordUnique) {
      throw new ResetPasswordReused();
    }

    // 11. Detect anomalies
    const geoData = await this.geoIPService.lookup(ipAddress);
    const anomaly = await this.detectAnomalies(
      user.id,
      deviceFingerprint || '',
      geoData?.location || ''
    );

    if (anomaly.isAnomaly) {
      await this.logSecurityEvent(user.id, 'SUSPICIOUS_PASSWORD_RESET', 'CRITICAL', {
        reason: anomaly.reason,
        ipAddress,
        geoLocation: geoData?.location || null
      });
      // Send security alert email
      await this.emailService.sendSecurityAlertEmail({
        to: user.email,
        name: `${user.firstName} ${user.lastName}`,
        alertType: 'Suspicious password reset detected',
        details: anomaly.reason || 'Anomaly detected',
        language: recipientLanguage(user, 'en')
      });
    }

    // 12. Hash new password — coût UNIQUE du dépôt (`utils/password-hash`)
    const hashedPassword = await hashPassword(newPassword);

    // 13. Transaction: Update password, invalidate sessions, mark token used.
    // Un lien DÉPOSÉ dans la boîte prouve qu'on la possède (#6642) : il pose
    // `emailVerifiedAt` s'il manquait, sans quoi un compte qui vient de définir
    // son premier mot de passe redeviendrait muet à sa prochaine demande. Un
    // jeton du parcours SMS ne prouve que le téléphone (`EMAIL_LINK_TOKEN_PREFIX`).
    // Le fragment vient du site UNIQUE de la preuve d'adresse par e-mail
    // (#8238, `./auth/email-address-proof`).
    const provenAt = new Date();
    const mailboxProof = token.startsWith(EMAIL_LINK_TOKEN_PREFIX) ? emailProofFields(user, provenAt) : {};
    await this.prisma.$transaction(async (tx) => {
      // #10475 — le jeton se consomme D'ABORD, par une écriture
      // CONDITIONNELLE : deux réinitialisations concurrentes passaient toutes
      // deux la lecture de `usedAt` (étape 4) et écrivaient chacune un mot de
      // passe. Celle qui perd annule sa transaction avant toute autre écriture.
      // `usedAt` d'un jeton frais est ABSENT du document : `unsetOrNull`.
      const consumed = await tx.passwordResetToken.updateMany({
        where: { id: resetTokenId, isRevoked: false, ...unsetOrNull('usedAt') },
        data: { usedAt: new Date() }
      });
      if (consumed.count !== 1) throw new ResetTokenAlreadyConsumed();

      // Update password
      await tx.user.update({
        where: { id: user.id },
        data: {
          ...mailboxProof,
          password: hashedPassword,
          lastPasswordChange: new Date(),
          passwordResetAttempts: 0,
          failedLoginAttempts: 0,
          lockedUntil: null,
          lockedReason: null,
          lastLoginAt: new Date(),
          lastLoginIp: ipAddress,
          lastLoginLocation: geoData?.location || null,
          lastLoginDevice: deviceFingerprint || null
        }
      });

      // Add to password history
      await tx.passwordHistory.create({
        data: {
          userId: user.id,
          passwordHash: hashedPassword,
          changedVia: 'RESET',
          ipAddress,
          userAgent
        }
      });

      // Invalidate all user sessions
      await tx.userSession.updateMany({
        where: { userId: user.id, isValid: true },
        data: {
          isValid: false,
          invalidatedAt: new Date(),
          invalidatedReason: 'PASSWORD_RESET'
        }
      });
    });

    return { geoData, provenAt, mailboxProof };
  }

  /**
   * Le code 2FA d'une réinitialisation (#10866). L'essai est RÉSERVÉ avant la
   * vérification — un rang atomique par jeton — et rendu quand le code est
   * juste. Au-delà du plafond, ou au dernier code faux, le jeton est révoqué :
   * il faut redemander un lien. Un compteur muet refuse (fail-closed).
   */
  private async checkSecondFactor(params: {
    resetTokenId: string;
    user: SecondFactorHolder;
    twoFactorCode: string;
    ipAddress: string;
  }): Promise<{ readonly refusal: PasswordResetCompletionResult } | { readonly taken: TakenSecondFactor | null }> {
    const { resetTokenId, user, twoFactorCode, ipAddress } = params;
    const rank = await this.secondFactorAttempts.reserve(resetTokenId);
    if (rank === null) {
      logger.error('[PasswordResetService] Second-factor attempt counter unavailable — reset refused');
      return { refusal: refuse('RESET_UNAVAILABLE', RESET_FAILED) };
    }
    if (rank > RESET_SECOND_FACTOR_MAX_ATTEMPTS) {
      await this.revokeAfterSecondFactorFailures({ resetTokenId, user, ipAddress });
      return { refusal: this.secondFactorExhausted() };
    }

    const code = await this.takeResetCode(user.id, twoFactorCode);
    if (code.accepted) {
      await this.secondFactorAttempts.release(resetTokenId);
      return { taken: code.taken };
    }

    await this.logSecurityEvent(user.id, 'TWO_FA_FAILED', 'HIGH', {
      context: 'password_reset',
      attempt: rank,
      ipAddress
    });
    if (rank < RESET_SECOND_FACTOR_MAX_ATTEMPTS) {
      return { refusal: refuse('TWO_FACTOR_INVALID', 'Invalid 2FA code') };
    }
    await this.revokeAfterSecondFactorFailures({ resetTokenId, user, ipAddress });
    return { refusal: this.secondFactorExhausted() };
  }

  private secondFactorExhausted(): PasswordResetCompletionResult {
    return refuse('TWO_FACTOR_ATTEMPTS_EXHAUSTED', 'Too many invalid 2FA codes. Please request a new reset link.');
  }

  /** Révoque le jeton UNE fois ; seul l'appel qui le révoque journalise et prévient le titulaire. */
  private async revokeAfterSecondFactorFailures(params: {
    resetTokenId: string;
    user: SecondFactorHolder;
    ipAddress: string;
  }): Promise<void> {
    const { resetTokenId, user, ipAddress } = params;
    const revoked = await this.prisma.passwordResetToken.updateMany({
      where: { id: resetTokenId, isRevoked: false },
      data: { isRevoked: true, revokedReason: 'TWO_FACTOR_FAILURES' }
    });
    if (revoked.count !== 1) return;

    await this.logSecurityEvent(user.id, 'PASSWORD_RESET_2FA_ATTEMPTS_EXHAUSTED', 'HIGH', {
      ipAddress,
      maxAttempts: RESET_SECOND_FACTOR_MAX_ATTEMPTS
    });
    try {
      await this.emailService.sendSecurityAlertEmail({
        to: user.email,
        name: `${user.firstName} ${user.lastName}`,
        alertType: 'Password reset link disabled',
        details: `A password reset link for your account was disabled after ${RESET_SECOND_FACTOR_MAX_ATTEMPTS} invalid two-factor codes. If this was not you, your mailbox may be compromised.`,
        language: recipientLanguage(user, 'en')
      });
    } catch (error) {
      logger.error('[PasswordResetService] Failed to send 2FA exhaustion alert', error);
    }
  }

  private genericSuccessResponse() {
    return {
      success: true,
      message: 'If an account exists with this email, a password reset link has been sent.'
    };
  }

  private async verifyCaptcha(token: string, ipAddress: string): Promise<boolean> {
    // Check if CAPTCHA bypass is enabled (development only)
    if (process.env.BYPASS_CAPTCHA === 'true') {
      logger.info('[PasswordResetService] ✅ CAPTCHA bypassed (development mode)');
      return true;
    }

    try {
      const response = await axios.post(
        'https://hcaptcha.com/siteverify',
        new URLSearchParams({
          secret: this.captchaSecret,
          response: token,
          remoteip: ipAddress
        }),
        {
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
        }
      );

      return response.data.success === true;
    } catch (error) {
      logger.error('[PasswordResetService] CAPTCHA verification failed', error);
      return false;
    }
  }

  /** Même geste que `consumeSend` (`auth/account-from-email.ts`) : un refus ne débite rien. */
  private async checkRateLimit(email: string, ipAddress: string): Promise<boolean> {
    const ipScope = `ratelimit:password-reset:ip:${ipAddress}`;
    const ipRank = await claimAttempt(this.cache, ipScope, MAX_REQUESTS_PER_IP, REQUEST_WINDOW_SECONDS);
    if (ipRank === null) return true;

    const emailScope = `ratelimit:password-reset:email:${email.toLowerCase().trim()}`;
    if ((await claimAttempt(this.cache, emailScope, MAX_REQUESTS_PER_EMAIL, REQUEST_WINDOW_SECONDS)) !== null) return false;

    await releaseAttempt(this.cache, ipScope, ipRank).catch((error: unknown) =>
      logger.warn('[PasswordResetService] essai de l’IP non rendu', { error })
    );
    return true;
  }

  private async checkAccountLockout(userId: string): Promise<boolean> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { lockedUntil: true, lockedReason: true }
    });

    if (!user) return false;

    // Le verrou de connexion ne ferme pas la réinitialisation : c'est la porte
    // qui rend le compte à son titulaire. Seul l'abus de réinitialisation la ferme.
    if (isAccountLocked(user.lockedUntil)) {
      return user.lockedReason === RESET_ABUSE_LOCK_REASON;
    }

    // Auto-unlock if expired
    if (user.lockedUntil) {
      await this.prisma.user.update({
        where: { id: userId },
        data: {
          lockedUntil: null,
          lockedReason: null,
          passwordResetAttempts: 0,
          failedLoginAttempts: 0
        }
      });
      return false;
    }

    return false;
  }

  private async getResetAttemptsCount(userId: string): Promise<number> {
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const count = await this.prisma.passwordResetToken.count({
      where: {
        userId,
        createdAt: { gte: twentyFourHoursAgo }
      }
    });

    return count;
  }

  private async lockAccount(userId: string, reason: string): Promise<void> {
    const lockUntil = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours

    await this.prisma.user.update({
      where: { id: userId },
      data: {
        lockedUntil: lockUntil,
        lockedReason: reason
      }
    });

    await this.logSecurityEvent(userId, 'ACCOUNT_LOCKED', 'CRITICAL', {
      reason,
      lockUntil: lockUntil.toISOString()
    });
  }

  private async acquireLock(userId: string): Promise<boolean> {
    const lockKey = `lock:password-reset:${userId}`;
    const lockValue = crypto.randomUUID();

    try {
      // Atomic SET NX EX via CacheStore.setnx
      const acquired = await this.cache.setnx(lockKey, lockValue, 10);
      return acquired;
    } catch (error) {
      logger.error('[PasswordResetService] Failed to acquire lock', error);
      return false;
    }
  }

  private async releaseLock(userId: string): Promise<void> {
    const lockKey = `lock:password-reset:${userId}`;
    await this.cache.del(lockKey);
  }

  /**
   * `usedAt: null` n'atteignait AUCUN jeton : `create` ne renseigne pas la
   * colonne, elle est donc absente du document de tout jeton encore vierge — soit
   * exactement ceux que cette révocation existe pour annuler. Chaque demande
   * laissait la précédente cliquable jusqu'à son expiration, et `revokedReason:
   * 'NEW_REQUEST'` n'a jamais été écrit. Voir `utils/prisma-unset.ts`.
   */
  private async revokeExistingTokens(userId: string): Promise<void> {
    await this.prisma.passwordResetToken.updateMany({
      where: {
        userId,
        isRevoked: false,
        expiresAt: { gt: new Date() },
        ...unsetOrNull('usedAt')
      },
      data: {
        isRevoked: true,
        revokedReason: 'NEW_REQUEST'
      }
    });
  }

  private async checkPasswordHistory(userId: string, newPassword: string): Promise<boolean> {
    const history = await this.prisma.passwordHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: PASSWORD_HISTORY_COUNT,
      select: { passwordHash: true }
    });

    for (const entry of history) {
      const isMatch = await verifyPassword(newPassword, entry.passwordHash);
      if (isMatch) {
        return false; // Password was used before
      }
    }

    return true; // Password is unique
  }

  private factors(): SecondFactorStores {
    return { prisma: this.prisma, store: this.cache };
  }

  /** Prend le code présenté. Un second facteur éteint entre-temps, ou sans secret, n'a rien à prendre. */
  private async takeResetCode(
    userId: string,
    code: string
  ): Promise<{ readonly accepted: boolean; readonly taken: TakenSecondFactor | null }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        twoFactorSecret: true,
        twoFactorEnabledAt: true
      }
    });
    if (!user?.twoFactorEnabledAt || !user.twoFactorSecret) return { accepted: true, taken: null };

    const taken = await takeSecondFactor(this.factors(), { userId, secret: user.twoFactorSecret, code, acceptsBackupCode: false });
    return { accepted: taken !== null, taken };
  }

  // #5355 — décision produit sur les deux questions laissées ouvertes par
  // #5331 (dette de paramètre mort, résolue en préfixant `_deviceFingerprint`/
  // `_ipAddress`, cette dernière depuis retirée : voir point 2) :
  //
  // 1. Un appareil différent de celui enregistré déclenche l'alerte SEUL,
  //    sans exiger de changement de pays. C'est le cas nominal d'un vol
  //    d'identifiants : le mot de passe est réinitialisé depuis le MÊME pays
  //    que la victime, sur un appareil qu'elle ne reconnaît pas.
  // 2. Une IP différente SEULE n'est PAS comparée — délibérément, donc le
  //    paramètre `ipAddress` est RETIRÉ plutôt que gardé mort : VPN,
  //    itinérance mobile, renouvellement DHCP du FAI en changent une pour un
  //    utilisateur légitime bien plus souvent qu'un attaquant, ce qui en
  //    ferait du bruit garanti sans valeur de signal.
  //
  // Les deux tiennent parce que cette alerte est CONSULTATIVE, jamais un
  // verrou : `isAnomaly: true` envoie un e-mail de sécurité, il ne bloque
  // jamais la réinitialisation (c'est le 2FA, quand il est activé, qui
  // gouverne l'admission). Un faux positif coûte un e-mail, jamais un
  // verrouillage — ce qui justifie un seuil plus sensible que sur une garde
  // bloquante.
  private async detectAnomalies(
    userId: string,
    deviceFingerprint: string,
    geoLocation: string
  ): Promise<{ isAnomaly: boolean; reason?: string }> {
    // `lastLoginIp` n'est PAS chargée : la décision ci-dessus l'exclut comme
    // signal, et une colonne chargée sans être lue finit toujours par se
    // faire relire (piège armé — voir la note de `getConsentStatus` sur le
    // même patron).
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        lastLoginDevice: true,
        lastLoginLocation: true,
        lastActiveAt: true
      }
    });

    if (!user) return { isAnomaly: false };

    // Check for impossible travel
    if (user.lastLoginLocation && geoLocation) {
      const lastCountry = user.lastLoginLocation.split(',')[1]?.trim();
      const currentCountry = geoLocation.split(',')[1]?.trim();

      if (lastCountry && currentCountry && lastCountry !== currentCountry) {
        const lastActive = user.lastActiveAt ? new Date(user.lastActiveAt) : new Date();
        const hoursSinceLastActive = (Date.now() - lastActive.getTime()) / (1000 * 60 * 60);

        if (hoursSinceLastActive < 1) {
          return {
            isAnomaly: true,
            reason: `Impossible travel: ${lastCountry} to ${currentCountry} in ${hoursSinceLastActive.toFixed(1)}h`
          };
        }
      }
    }

    // Unrecognized device (#5355) — no signal on a first-ever reset
    // (`lastLoginDevice` absent) or when the caller sent no fingerprint at
    // all; both would otherwise read as "always different" and alert on
    // every reset.
    if (user.lastLoginDevice && deviceFingerprint && user.lastLoginDevice !== deviceFingerprint) {
      return {
        isAnomaly: true,
        reason: 'Password reset completed from an unrecognized device'
      };
    }

    return { isAnomaly: false };
  }

  private async logSecurityEvent(
    userId: string | null,
    eventType: string,
    severity: string,
    metadata: any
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
          userAgent: metadata.userAgent,
          deviceFingerprint: metadata.deviceFingerprint,
          geoLocation: metadata.geoLocation
        }
      });
    } catch (error) {
      logger.error('[PasswordResetService] Failed to log security event', error);
    }
  }
}

/** Le jeton a été consommé par une AUTRE réinitialisation entre la lecture et l'écriture (#10475). */
class ResetTokenAlreadyConsumed extends Error {}

/** Le nouveau mot de passe a déjà servi à ce compte. */
class ResetPasswordReused extends Error {}

/**
 * #10475 — sur MongoDB, la réinitialisation qui PERD la course ne voit pas
 * toujours `count: 0` : sa transaction peut lever un conflit d'écriture
 * (P2034) sur la ligne du jeton que la gagnante vient de consommer. Rien n'a
 * été écrit, et la réponse est celle d'un jeton déjà consommé.
 */
const isWriteConflict = (error: unknown): boolean =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034';
