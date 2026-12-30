/**
 * Magic Link Service - Passwordless authentication by a link already delivered
 *
 * Mints the login link embedded in the digest email, and opens the session of
 * whoever presents a link. ASKING for a link lives in
 * `auth/account-from-email.ts` (#8033), with its own quotas.
 *
 * Security Features:
 * - SHA-256 hashed tokens
 * - Single-use tokens
 * - Device tracking (IP, location, browser)
 * - Security event logging
 * - Automatic session creation with full context
 */

import { SessionOpeningRefusedError } from '../errors/custom-errors';
import crypto from 'crypto';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CacheStore } from './CacheStore';
import type { RequestContext } from './GeoIPService';
import { createSession, initSessionService, generateSessionToken, type SessionData } from './SessionService';
import { signSessionToken } from './auth/session-jwt';
import { proveEmailAddress } from './auth/email-address-proof';
import { isContactRecoveryHeld } from './auth/contact-replacement';
import { resolveAccountActivation } from './auth/account-activation';
import { scheduleContactJoinedAnnouncement } from './notifications/contact-joined';
import { mintPendingTwoFactorChallenge } from './auth/pending-two-factor';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { unsetOrNull } from '../utils/prisma-unset';
import { servedProfileAccentColor } from '@meeshy/shared/utils/profile-accent';
import { getJwtSecret } from '../utils/secrets';
import { AUTO_TRANSLATE_PREFERENCE_SELECT, resolveAutoTranslateEnabled } from '../utils/auto-translate-preference';
import { linkConfirmation, linkDeviceVerdict, type LinkAccountIdentity, type LinkConfirmationIntent } from './auth/link-device-binding';

const logger = enhancedLogger.child({ module: 'MagicLinkService' });

/**
 * L'état du second facteur d'un compte, en TROIS valeurs — pas deux (#4534).
 *
 * `absent` et `required` se lisent ; `indeterminate` est le troisième cas que
 * les booléens escamotent : le champ n'a pas été projeté, ou porte autre chose
 * qu'une date. On ne SAIT alors pas si le compte est protégé, et le sens sûr
 * est le refus. Une garde qui replierait ce cas sur « pas de second facteur »
 * rouvrirait le contournement le jour où quelqu'un retire `twoFactorEnabledAt`
 * du `select` — sans qu'aucun témoin ne rougisse.
 */
export type SecondFactorState = 'absent' | 'required' | 'indeterminate';

export function resolveSecondFactor(twoFactorEnabledAt: unknown): SecondFactorState {
  if (twoFactorEnabledAt === null) return 'absent';
  if (twoFactorEnabledAt instanceof Date) {
    return Number.isNaN(twoFactorEnabledAt.getTime()) ? 'indeterminate' : 'required';
  }
  if (typeof twoFactorEnabledAt === 'string') {
    return Number.isNaN(Date.parse(twoFactorEnabledAt)) ? 'indeterminate' : 'required';
  }
  return 'indeterminate';
}

export interface MagicLinkValidation {
  token: string;
  requestContext: RequestContext;
  /** #10872 — le secret de l'appareil qui présente le lien. */
  linkDeviceSecret?: string;
  /** #10872 — l'utilisateur a vu le compte cible et dit oui. */
  confirmed?: boolean;
}

export interface IssueLoginTokenOptions {
  /** Token lifetime in minutes. Defaults to 24h (1440 min) for proactively-sent links. */
  ttlMinutes?: number;
}

const DIGEST_TOKEN_TTL_MINUTES = 24 * 60; // 24h — proactive email, opened with delay

export type MagicLinkServiceOptions = {
  /** L'horloge de la preuve d'adresse et du délai de grâce (#8238) — injectée par les témoins. */
  readonly now?: () => Date;
};

export class MagicLinkService {
  private readonly now: () => Date;

  constructor(
    private prisma: PrismaClient,
    private cache: CacheStore,
    options: MagicLinkServiceOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
    // Initialize session service with prisma
    initSessionService(prisma);
  }

  /**
   * Issue a passwordless-login token for an ALREADY-KNOWN user, without sending
   * an email. Used by flows that already resolved the user and already own the
   * delivery channel (e.g. the notification digest email embeds the link itself).
   *
   * Returns the RAW token (to embed in a URL), or null on failure so the caller
   * can gracefully fall back to an unauthenticated link. An address replaced
   * without the password gives null too, for 48 h (#26844).
   *
   * It does NOT revoke the user's other unused tokens: an earlier digest may
   * still be waiting in the inbox. The short (24h) TTL bounds accumulation;
   * each token stays single-use.
   */
  async issueLoginTokenForUser(
    userId: string,
    options?: IssueLoginTokenOptions
  ): Promise<string | null> {
    try {
      if (await isContactRecoveryHeld(this.prisma, { userId, channel: 'email' })) return null;

      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      const ttlMinutes = options?.ttlMinutes ?? DIGEST_TOKEN_TTL_MINUTES;
      const expiresAt = new Date(Date.now() + ttlMinutes * 60 * 1000);

      await this.prisma.magicLinkToken.create({
        data: {
          userId,
          tokenHash,
          expiresAt,
          rememberDevice: false
        }
      });

      return rawToken;
    } catch (error) {
      logger.error('Error issuing login token', error as Error);
      return null;
    }
  }

  /**
   * Validate magic link token and create session
   * Returns user and session data or error
   */
  async validateMagicLink(
    validation: MagicLinkValidation
  ): Promise<{
    success: boolean;
    error?: string;
    user?: any;
    token?: string;
    sessionToken?: string;
    session?: SessionData;
    rememberDevice?: boolean; // Retrieved from server-side storage
    /**
     * Branche EXCLUSIVE de la session complète (#4534) : quand elle vaut
     * `true`, ni `token`, ni `sessionToken`, ni `session` ne sont rendus —
     * aucun accès n'est accordé avant que le second facteur soit vérifié.
     */
    requires2FA?: boolean;
    /** Jeton d'étape 2, à présenter à `POST /auth/login/2fa` avec le code. */
    twoFactorToken?: string;
    /**
     * #10872 — branche EXCLUSIVE : le lien n'a pas été consommé, aucune
     * session n'existe ; `account` est le compte que le oui ouvrirait.
     */
    requiresConfirmation?: boolean;
    account?: LinkAccountIdentity;
    /** #10879 — ce que le oui fera, et l'adresse du compte, MASQUÉE. */
    intent?: LinkConfirmationIntent;
    maskedEmail?: string;
  }> {
    const { token, requestContext } = validation;

    try {
      // 1. Hash the submitted token
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');

      // 2. Find token in database
      const magicLinkToken = await this.prisma.magicLinkToken.findUnique({
        where: { tokenHash },
        include: {
          user: {
            select: {
              id: true,
              username: true,
              firstName: true,
              lastName: true,
              email: true,
              phoneNumber: true,
              displayName: true,
              bio: true,
              avatar: true,
              banner: true,
              profileAccentColor: true,
              role: true,
              systemLanguage: true,
              regionalLanguage: true,
              customDestinationLanguage: true,
              isActive: true,
              createdAt: true,
              updatedAt: true,
              emailVerifiedAt: true,
              emailReleasedAt: true,
              phoneTransferredAt: true,
              phoneVerifiedAt: true,
              twoFactorEnabledAt: true,
              ...AUTO_TRANSLATE_PREFERENCE_SELECT
            }
          }
        }
      });

      // 3. Validate token exists
      if (!magicLinkToken) {
        logger.warn('Invalid token submitted');
        return { success: false, error: 'Invalid or expired link. Please request a new one.' };
      }

      // 4. Check if already used
      if (magicLinkToken.usedAt) {
        logger.warn('Token already used');
        await this.logSecurityEvent(magicLinkToken.userId, 'MAGIC_LINK_REUSE_ATTEMPT', 'MEDIUM', {
          ipAddress: requestContext.ip
        });
        return { success: false, error: 'This link has already been used. Please request a new one.' };
      }

      // 5. Check if revoked
      if (magicLinkToken.isRevoked) {
        logger.warn('Token revoked');
        return { success: false, error: 'This link is no longer valid. Please request a new one.' };
      }

      // 6. Check expiry (1 minute)
      if (magicLinkToken.expiresAt < new Date()) {
        logger.warn('Token expired');
        await this.logSecurityEvent(magicLinkToken.userId, 'MAGIC_LINK_EXPIRED', 'LOW', {
          ipAddress: requestContext.ip,
          expiredAt: magicLinkToken.expiresAt.toISOString()
        });
        return { success: false, error: 'This link has expired. Please request a new one.' };
      }

      const user = magicLinkToken.user;

      // Reject deactivated/banned accounts. Tokens can outlive the check made at
      // issuance (especially the 24h digest token), so re-verify here — the
      // single gate covering every login link.
      if (!user.isActive) {
        logger.warn('Token for inactive user');
        await this.logSecurityEvent(magicLinkToken.userId, 'MAGIC_LINK_REUSE_ATTEMPT', 'MEDIUM', {
          ipAddress: requestContext.ip
        });
        return { success: false, error: 'This link is no longer valid. Please request a new one.' };
      }

      // 6 bis. #10872 — le lien du digest n'est lié à aucun appareil : il ne
      // se consomme qu'après le oui de l'utilisateur, à qui l'on a montré le
      // compte cible. Avant, RIEN n'est écrit (Login CSRF).
      const verdict = linkDeviceVerdict({
        boundHash: null,
        presentedSecret: validation.linkDeviceSecret,
        confirmed: validation.confirmed === true,
      });
      if (verdict === 'confirmation-required') {
        return {
          success: false,
          requiresConfirmation: true,
          ...linkConfirmation(user, { intent: 'sign-in', email: user.email }),
          error: 'Confirm the account before signing in.'
        };
      }

      // 7. Mark token as used — par une écriture CONDITIONNELLE (#10475) : la
      // lecture de `usedAt` (étape 4) ne suffit pas, deux validations
      // concurrentes la passaient toutes deux et ouvraient chacune une session.
      // Seule celle dont l'écriture gagne continue ; la condition relit aussi
      // la révocation. `usedAt` d'un lien frais est ABSENT du document
      // (`create` ne l'écrit pas) : `unsetOrNull`, jamais `usedAt: null` seul.
      const consumed = await this.prisma.magicLinkToken.updateMany({
        where: { id: magicLinkToken.id, isRevoked: false, ...unsetOrNull('usedAt') },
        data: { usedAt: new Date() }
      });
      if (consumed.count !== 1) {
        logger.warn('Token consumed concurrently');
        await this.logSecurityEvent(magicLinkToken.userId, 'MAGIC_LINK_REUSE_ATTEMPT', 'MEDIUM', {
          ipAddress: requestContext.ip
        });
        return { success: false, error: 'This link has already been used. Please request a new one.' };
      }

      // 7 bis. Le lien a été ouvert depuis la boîte : l'adresse est PROUVÉE
      // (#8238, absorbe #8236) — lien interactif ET lien du résumé, avant le
      // second facteur, et même passé le délai de grâce. Site unique :
      // `./auth/email-address-proof`.
      const provenAt = this.now();
      const { newlyProven } = await proveEmailAddress(
        {
          prisma: this.prisma,
          cache: this.cache,
          announce: (userId) => scheduleContactJoinedAnnouncement(this.prisma, userId),
        },
        { userId: user.id, now: provenAt, known: { emailVerifiedAt: user.emailVerifiedAt } }
      );
      const emailVerifiedAt = newlyProven ? provenAt : user.emailVerifiedAt;

      // 8. Le second facteur, quand le compte en porte un (#4534)
      //
      // Ce site rendait `token` ET `sessionToken` INCONDITIONNELLEMENT : un
      // compte protégé par un second facteur était entièrement joignable par
      // un lien reçu PAR E-MAIL, c'est-à-dire exactement le scénario contre
      // lequel ce facteur existe. `twoFactorEnabledAt` était déjà chargé
      // (quelqu'un a su qu'il faudrait le regarder) et rien ne le lisait.
      //
      // La garde vit dans le SERVICE, pas dans la route : `validateMagicLink`
      // est le passage unique des DEUX producteurs de lien — la demande
      // interactive et le lien de 24 h glissé dans l'e-mail de digest
      // (`issueLoginTokenForUser`). Même raison que la revérification de
      // `isActive` douze lignes plus haut.
      //
      // Le lien est déjà consommé à ce stade, et c'est voulu : il a prouvé la
      // possession de la boîte, il ne se rejoue pas pour émettre un second
      // jeton d'étape 2. Celui-ci vit cinq minutes et se represente autant de
      // fois qu'il faut pour saisir le code.
      const secondFactor = resolveSecondFactor(user.twoFactorEnabledAt);

      if (secondFactor === 'indeterminate') {
        logger.error('État du second facteur indéterminé — session refusée');
        await this.logSecurityEvent(user.id, 'MAGIC_LINK_2FA_INDETERMINATE', 'HIGH', {
          ipAddress: requestContext.ip
        });
        return { success: false, error: 'An error occurred. Please try again.' };
      }

      if (secondFactor === 'required') {
        const twoFactorToken = await mintPendingTwoFactorChallenge({ prisma: this.prisma, userId: user.id });

        await this.logSecurityEvent(user.id, 'MAGIC_LINK_2FA_REQUIRED', 'LOW', {
          ipAddress: requestContext.ip,
          geoLocation: requestContext.geoData?.location
        });

        logger.info('Second facteur requis — aucune session ouverte');

        // Ce que la réponse PARTIELLE transporte est aussi ce qu'elle NE
        // transporte pas : ni jeton, ni session, ni le profil complet. Le
        // porteur du lien n'a encore prouvé que la possession de la boîte —
        // il n'a pas à en recevoir le rôle, le téléphone ni la biographie.
        return {
          success: true,
          requires2FA: true,
          twoFactorToken,
          user: {
            id: user.id,
            username: user.username,
            email: user.email,
            firstName: user.firstName,
            lastName: user.lastName,
            displayName: user.displayName || `${user.firstName} ${user.lastName}`,
            avatar: user.avatar
          },
          rememberDevice: magicLinkToken.rememberDevice
        };
      }

      // 9. Créer la session AVANT de signer — l'ordre est le correctif (#4264)
      //
      // Ce site signait son JWT douze lignes plus haut, avec son PROPRE
      // `require('jsonwebtoken')` et une charge à deux champs : pas de `role`,
      // là où les quatre autres sites d'émission en posent un. Une divergence
      // de forme entre deux jetons du même service, invisible parce qu'aucun
      // appelant ne lisait `role` — jusqu'à ce qu'un jour l'un le lise.
      //
      // Signer d'abord rendait surtout IMPOSSIBLE de nommer la session : elle
      // n'existait pas encore. Le mode de panne change et c'est voulu — si
      // `createSession` échoue, aucun JWT n'est plus fabriqué du tout, au lieu
      // d'un jeton signé puis jeté avec l'erreur. Le lien magique rejoint le
      // site unique d'émission plutôt que d'en reproduire une moitié.
      const sessionToken = generateSessionToken();
      const session = await createSession({
        userId: user.id,
        token: sessionToken,
        requestContext,
        loginMethod: 'magic_link'
      });

      // 10. Signer le JWT, rattaché à la session qui vient de naître
      const jwtSecret = getJwtSecret();
      const jwtToken = signSessionToken({
        user: { id: user.id, username: user.username, role: user.role },
        secret: jwtSecret,
        sessionId: session.id
      });

      // 11. Update user's last login info
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          lastActiveAt: new Date(),
          lastLoginAt: new Date(),
          lastLoginIp: requestContext.ip,
          lastLoginLocation: requestContext.geoData?.location || null,
          lastLoginDevice: requestContext.deviceInfo?.type || null
        }
      });

      // 12. Log security event
      await this.logSecurityEvent(user.id, 'MAGIC_LINK_LOGIN_SUCCESS', 'LOW', {
        ipAddress: requestContext.ip,
        geoLocation: requestContext.geoData?.location,
        deviceType: requestContext.deviceInfo?.type
      });

      logger.info('Login successful');

      // 13. Return user data (convert to SocketIOUser format)
      const socketIOUser = {
        id: user.id,
        username: user.username,
        firstName: user.firstName,
        lastName: user.lastName,
        email: user.email,
        phoneNumber: user.phoneNumber,
        displayName: user.displayName || `${user.firstName} ${user.lastName}`,
        bio: user.bio,
        avatar: user.avatar,
        banner: user.banner ?? null,
        profileAccentColor: servedProfileAccentColor(user.profileAccentColor),
        role: user.role,
        isOnline: true,
        lastActiveAt: new Date(),
        systemLanguage: user.systemLanguage,
        regionalLanguage: user.regionalLanguage,
        customDestinationLanguage: user.customDestinationLanguage,
        autoTranslateEnabled: resolveAutoTranslateEnabled(user),
        isActive: user.isActive,
        createdAt: user.createdAt,
        updatedAt: user.updatedAt,
        emailVerifiedAt,
        phoneVerifiedAt: user.phoneVerifiedAt,
        twoFactorEnabledAt: user.twoFactorEnabledAt ?? null,
        activation: resolveAccountActivation({ ...user, emailVerifiedAt }, this.now())
      };

      return {
        success: true,
        user: socketIOUser,
        token: jwtToken,
        sessionToken,
        session,
        rememberDevice: magicLinkToken.rememberDevice // Retrieved from server-side storage
      };

    } catch (error) {
      if (error instanceof SessionOpeningRefusedError) throw error;
      logger.error('Error validating token', error as Error);
      return { success: false, error: 'An error occurred. Please try again.' };
    }
  }

  /**
   * Log security event
   */
  private async logSecurityEvent(
    userId: string,
    eventType: string,
    severity: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL',
    metadata: Record<string, any>
  ): Promise<void> {
    try {
      await this.prisma.securityEvent.create({
        data: {
          userId,
          eventType,
          severity,
          status: 'SUCCESS',
          metadata,
          ipAddress: metadata.ipAddress,
          geoLocation: metadata.geoLocation,
          createdAt: new Date()
        }
      });
    } catch (error) {
      logger.error('Error logging security event', error as Error);
    }
  }
}
