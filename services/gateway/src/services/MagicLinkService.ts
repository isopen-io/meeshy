/**
 * Magic Link Service - Passwordless authentication via email
 *
 * Security Features:
 * - SHA-256 hashed tokens
 * - 10 minute token expiry (returned as expiresInSeconds to clients)
 * - Single-use tokens
 * - Rate limiting (3 requests per hour per email, 10 per hour per IP)
 * - Device tracking (IP, location, browser)
 * - Security event logging
 * - Automatic session creation with full context
 */

import { SessionOpeningRefusedError } from '../errors/custom-errors';
import crypto from 'crypto';
import { passwordSettingsUrl, profileEditUrl } from './email/account-identity-block';
import { PrismaClient } from '@meeshy/shared/prisma/client';
import type { CacheStore } from './CacheStore';
import { EmailService } from './EmailService';
import { GeoIPService, RequestContext } from './GeoIPService';
import { createSession, initSessionService, generateSessionToken, type SessionData } from './SessionService';
import { signSessionToken } from './auth/session-jwt';
import { proveEmailAddress } from './auth/email-address-proof';
import { resolveAccountActivation } from './auth/account-activation';
import { scheduleContactJoinedAnnouncement } from './notifications/contact-joined';
import { mintPendingTwoFactorChallenge } from './auth/pending-two-factor';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { unsetOrNull } from '../utils/prisma-unset';
import { servedProfileAccentColor } from '@meeshy/shared/utils/profile-accent';
import { getJwtSecret } from '../utils/secrets';
import { RECIPIENT_LANG_SELECT, recipientLanguage, type RecipientLanguagePrefs } from '../utils/recipient-language';
import { AUTO_TRANSLATE_PREFERENCE_SELECT, resolveAutoTranslateEnabled } from '../utils/auto-translate-preference';
import { EMAIL_LINK_PATHS, emailSecretLink } from '../utils/email-secret-link';
import { linkConfirmation, linkDeviceVerdict, type LinkAccountIdentity, type LinkConfirmationIntent } from './auth/link-device-binding';

const logger = enhancedLogger.child({ module: 'MagicLinkService' });

const TOKEN_EXPIRY_MINUTES = 10; // 10 minutes
// Higher limit in development for testing, strict in production
const MAX_REQUESTS_PER_HOUR = process.env.NODE_ENV === 'production' ? 3 : 20;
// Second, wider bound on the CALLER's address — mirrors
// `PasswordResetService.checkRateLimit`. Without it, a single IP throttled
// only by email could exhaust the magic-link pipeline (SMTP sends, token
// creation) by rotating through distinct addresses, each under its own
// untouched quota.
const MAX_IP_REQUESTS_PER_HOUR = process.env.NODE_ENV === 'production' ? 10 : 50;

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

export interface MagicLinkRequest {
  email: string;
  deviceFingerprint?: string;
  ipAddress: string;
  userAgent: string;
  rememberDevice?: boolean; // Stored server-side for security
  /**
   * OÙ REVENIR une fois connecté (#6742) — `/login?next=` clampé côté client
   * (`safeNextPath`, web-v2), jamais crue ici pour autant : embarquée dans un
   * lien envoyé PAR E-MAIL, elle est reclampée à la sortie
   * (`clampMagicLinkReturnUrl`) avant d'atteindre `sendMagicLinkEmail`.
   */
  returnUrl?: string;
}

/**
 * `returnUrl` clampé à un chemin MÊME-ORIGINE, jamais une URL absolue ni un
 * chemin protocole-relatif (#6742) — même doctrine que le web
 * (`apps/web/src/lib/view/magic-link.ts:safeReturnPath`, la garde qui lit
 * `returnUrl` en sortie du lien de digest, `jobs/notification-digest.ts`).
 * Une valeur suspecte est ABSENTE du lien envoyé, jamais recopiée telle
 * quelle : la valeur vient du CLIENT et n'est jamais crue avant d'être
 * embarquée dans un lien qui quitte l'application.
 */
export function clampMagicLinkReturnUrl(raw: string | null | undefined): string | undefined {
  if (raw === null || raw === undefined || raw === '') return undefined;
  if (!raw.startsWith('/')) return undefined;
  if (raw.startsWith('//')) return undefined;
  if (raw.includes('\\')) return undefined;
  for (const character of raw) {
    const code = character.charCodeAt(0);
    if (character.trim() === '' || code < 0x20 || code === 0x7f) return undefined;
  }
  return raw;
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
    private emailService: EmailService,
    private geoIPService: GeoIPService,
    options: MagicLinkServiceOptions = {}
  ) {
    this.now = options.now ?? (() => new Date());
    // Initialize session service with prisma
    initSessionService(prisma);
  }

  /**
   * Request a magic link to be sent to the user's email
   * Always returns success to prevent email enumeration
   */
  async requestMagicLink(
    request: MagicLinkRequest
  ): Promise<{ success: boolean; message: string; expiresInSeconds?: number; error?: string }> {
    const { email, deviceFingerprint, ipAddress, userAgent, rememberDevice, returnUrl } = request;
    const normalizedEmail = email.toLowerCase().trim();
    const clampedReturnUrl = clampMagicLinkReturnUrl(returnUrl);

    try {
      // 1. Check rate limit
      const isRateLimited = await this.checkRateLimit(normalizedEmail, ipAddress);
      if (isRateLimited) {
        // Rate limiting can be signaled without revealing if email exists
        // because it's checked BEFORE user lookup
        logger.warn('Rate limit exceeded');
        return {
          success: false,
          message: 'Too many requests. Please try again in about an hour.',
          error: 'RATE_LIMITED'
        };
      }

      // 2. Find user by email
      const user = await this.prisma.user.findFirst({
        where: {
          email: { equals: normalizedEmail, mode: 'insensitive' },
          isActive: true
        },
        select: {
          id: true,
          email: true,
          username: true,
          displayName: true,
          firstName: true,
          lastName: true,
          /**
           * LU pour être réduit à un booléen, jamais pour être confronté
           * (#6424). Tant qu'aucun mot de passe n'est posé, cet e-mail est la
           * seule porte du compte — c'est donc le seul endroit où rappeler
           * qu'on peut cesser d'en dépendre, et le savoir demande de lire la
           * colonne. La valeur est convertie deux lignes plus bas et n'est
           * plus jamais référencée : elle ne voyage pas jusqu'au gabarit.
           */
          password: true,
          ...RECIPIENT_LANG_SELECT
        }
      });

      if (!user) {
        // Return success to prevent email enumeration
        logger.info('No user found for email');
        return { success: true, message: 'If an account exists, a login link has been sent.', expiresInSeconds: TOKEN_EXPIRY_MINUTES * 60 };
      }

      // 3. Revoke any existing magic link tokens
      //
      // `usedAt: null` n'atteignait AUCUN lien : `create` ne renseigne pas la
      // colonne, elle est donc absente du document de tout lien encore cliquable.
      // Demander un nouveau lien laissait les précédents valides jusqu'à leur
      // expiration. Jumeau de `PasswordResetService.revokeExistingTokens` ; voir
      // `utils/prisma-unset.ts`.
      await this.prisma.magicLinkToken.updateMany({
        where: {
          userId: user.id,
          isRevoked: false,
          ...unsetOrNull('usedAt')
        },
        data: {
          isRevoked: true,
          revokedReason: 'NEW_REQUEST'
        }
      });

      // 4. Generate token
      const rawToken = crypto.randomBytes(32).toString('base64url');
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');

      // 5. Get geolocation
      const geoData = await this.geoIPService.lookup(ipAddress);

      // 6. Store token
      const expiresAt = new Date(Date.now() + TOKEN_EXPIRY_MINUTES * 60 * 1000);

      await this.prisma.magicLinkToken.create({
        data: {
          userId: user.id,
          tokenHash,
          expiresAt,
          ipAddress,
          userAgent,
          deviceFingerprint,
          geoLocation: geoData?.location || 'Unknown',
          rememberDevice: rememberDevice || false // Store server-side for security
        }
      });

      // 7. Send magic link email
      await this.sendMagicLinkEmail(user, rawToken, geoData?.location || 'Unknown', {
        username: user.username,
        displayName: user.displayName ?? user.username,
        hasPassword: user.password !== null && user.password !== undefined,
      }, clampedReturnUrl);

      // 8. Log security event
      await this.logSecurityEvent(user.id, 'MAGIC_LINK_REQUESTED', 'LOW', {
        ipAddress,
        geoLocation: geoData?.location
      });

      logger.info('Token sent');
      return { success: true, message: 'If an account exists, a login link has been sent.', expiresInSeconds: TOKEN_EXPIRY_MINUTES * 60 };

    } catch (error) {
      logger.error('Error requesting magic link', error as Error);
      // Return success to prevent info leakage
      return { success: true, message: 'If an account exists, a login link has been sent.', expiresInSeconds: TOKEN_EXPIRY_MINUTES * 60 };
    }
  }

  /**
   * Issue a passwordless-login token for an ALREADY-KNOWN user, without sending
   * an email. Used by flows that already resolved the user and already own the
   * delivery channel (e.g. the notification digest email embeds the link itself).
   *
   * Reuses the same hashed-token storage and single-use semantics as
   * requestMagicLink — only the email send + email-enumeration guard are skipped.
   * Returns the RAW token (to embed in a URL), or null on failure so the caller
   * can gracefully fall back to an unauthenticated link.
   *
   * Unlike requestMagicLink it does NOT revoke the user's other unused tokens:
   * the interactive and digest flows share one token pool, and revoking here
   * would silently invalidate a login link the user explicitly requested. The
   * short (24h) TTL bounds accumulation; each token stays single-use.
   */
  async issueLoginTokenForUser(
    userId: string,
    options?: IssueLoginTokenOptions
  ): Promise<string | null> {
    try {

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

      // Reject deactivated/banned accounts. requestMagicLink filters isActive at
      // issuance, but tokens can outlive that check (especially the 24h digest
      // token), so re-verify here — the single gate covering every magic-link
      // path (interactive + proactive digest).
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
   * Check rate limit for magic link requests
   */
  private async checkRateLimit(email: string, ipAddress: string): Promise<boolean> {
    const emailKey = `ratelimit:magic-link:email:${email}`;
    const ipKey = `ratelimit:magic-link:ip:${ipAddress}`;

    try {
      // Check email rate limit
      const emailCount = await this.cache.get(emailKey);
      const count = emailCount ? parseInt(emailCount) : 0;

      if (count >= MAX_REQUESTS_PER_HOUR) {
        return true;
      }

      // Check IP rate limit — see MAX_IP_REQUESTS_PER_HOUR above
      const ipCount = await this.cache.get(ipKey);
      const ipCountNum = ipCount ? parseInt(ipCount) : 0;

      if (ipCountNum >= MAX_IP_REQUESTS_PER_HOUR) {
        return true;
      }

      // Increment counters using set with expiry
      await this.cache.set(emailKey, (count + 1).toString(), 3600); // 1 hour
      await this.cache.set(ipKey, (ipCountNum + 1).toString(), 3600); // 1 hour

      return false;
    } catch (error) {
      logger.error('Rate limit check error', error as Error);
      return false; // Allow on error to not block users
    }
  }

  /**
   * Send magic link email
   */
  private async sendMagicLinkEmail(
    user: { email: string; firstName: string; lastName: string } & RecipientLanguagePrefs,
    token: string,
    location: string,
    /**
     * L'identité SANS son hash (#6424) — le booléen est calculé par l'appelant,
     * qui seul a lu la colonne. Passer l'utilisateur entier ferait voyager le
     * hash jusqu'au gabarit, où rien n'en a l'usage : c'est la question
     * « qu'est-ce qui part À CÔTÉ ? » posée à un argument.
     */
    identite: { username: string; displayName: string; hasPassword: boolean },
    /** Déjà clampé par l'appelant (`clampMagicLinkReturnUrl`) — absent quand la
     * demande n'en portait aucun, ou qu'il sortait de la même origine. */
    returnUrl?: string,
  ): Promise<void> {
    const baseUrl = process.env.FRONTEND_URL || 'https://meeshy.me';
    const magicLinkUrl = emailSecretLink({ base: baseUrl, path: EMAIL_LINK_PATHS.magicLink, secret: { token }, query: returnUrl ? { returnUrl } : {} });

    await this.emailService.sendMagicLinkEmail({
      to: user.email,
      name: user.firstName,
      magicLink: magicLinkUrl,
      location,
      language: recipientLanguage(user, 'fr'),
      identity: {
        ...identite,
        profileUrl: profileEditUrl(baseUrl),
        passwordUrl: passwordSettingsUrl(baseUrl),
      },
    });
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

/**
 * Factory function for creating MagicLinkService
 */
export function createMagicLinkService(
  prisma: PrismaClient,
  cache: CacheStore,
  emailService: EmailService,
  geoIPService: GeoIPService
): MagicLinkService {
  return new MagicLinkService(prisma, cache, emailService, geoIPService);
}
