import { PrismaClient } from '@meeshy/shared/prisma/client';
import crypto from 'crypto';
import { generateNumericCode } from '../utils/verification-code';
import { SocketIOUser } from '@meeshy/shared/types';
import { RequestContext } from './GeoIPService';
import { EmailService } from './EmailService';
import {
  createSession,
  generateSessionToken,
  validateSession,
  getUserSessions,
  invalidateSession,
  invalidateAllSessions,
  logout as logoutSession,
  endCurrentSession,
  initSessionService,
  SessionData,
  type CurrentSessionRef
} from './SessionService';
import { enhancedLogger } from '../utils/logger-enhanced';
import { redactEmailForLog, redactIdentifierForLog, redactPhoneForLog } from '../utils/log-redaction';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../utils/recipient-language';
import { resolveAutoTranslateEnabled } from '../utils/auto-translate-preference';
import {
  MAX_FAILED_LOGIN_ATTEMPTS,
  isAccountLocked,
  recordFailedLoginAttempt,
  reserveLoginAttempt,
  releaseLoginAttempt,
  clearFailedLoginAttempts,
  lockIsVisibleTo
} from './LoginAttemptService';
import { ActivationRequiresEmailProofError, PasswordNotSetError, SessionOpeningRefusedError, UserLockedError } from '../errors/custom-errors';
import type { GlobalMembershipSocketManager } from './conversations/ensureGlobalConversationMembership';
import { servedUserPermissions } from './admin/served-permissions';
import {
  signSessionToken,
  verifySessionToken,
  TOKEN_TTL,
  type SessionBoundTokenPayload,
} from './auth/session-jwt';
import {
  mintPendingTwoFactorChallenge,
  pendingTwoFactorWhere,
  clearPendingTwoFactor,
  restorePendingTwoFactor,
} from './auth/pending-two-factor';
import { SessionLookupUnavailableError } from './auth/session-admission';
import { AUTH_USER_SELECT } from './auth/auth-user-projection';
import { readLoginIdentifier } from '../utils/login-identifier';
import {
  registerAccount,
  type RegisterData,
  type RegisterResult,
} from './auth/registration.service';
import type { AfterResponse } from '../utils/after-response';
import { verifyPassword } from '../utils/password-hash';
import { getCacheStore, type CacheStore } from './CacheStore';
import {
  startAccountFromEmail,
  type AccountFromEmailInput,
  type AccountFromEmailOutcome,
} from './auth/account-from-email';
import { verifyEmailProof, type EmailProof, type EmailProofResult } from './auth/email-proof.service';
import { emailCodeLink, mintEmailCodePair, verificationTtlMinutes } from './auth/email-code';
import { giveBackSecondFactor, takeSecondFactor, withSecondFactor, type SecondFactorStores } from './auth/second-factor';
import { isPhoneVerified, sendPhoneVerificationCode, verifyPhoneCode, type PhoneCodeSendResult } from './auth/phone-verification';
import { isActivationBlocked, resolveAccountActivation } from './auth/account-activation';

// Logger dédié pour AuthService
const logger = enhancedLogger.child({ module: 'AuthService' });

const ACCOUNT_LOCKED_MESSAGE = 'Compte temporairement verrouillé après trop de tentatives. Réessayez plus tard.';

export interface LoginCredentials {
  username: string;
  password: string;
}

/**
 * La charge d'inscription et son résultat sont DÉFINIS avec la règle qui les
 * consomme (`./auth/registration.service`), et ré-exportés ici pour les
 * appelants historiques — routes, `InitService`, création par un
 * administrateur.
 */
export type { RegisterData, RegisterResult } from './auth/registration.service';

/**
 * Charge utile d'un JWT — DÉFINIE dans `./auth/session-jwt`, ré-exportée ici
 * pour les appelants historiques. Depuis #4264 elle porte `sid`, l'identifiant
 * de la ligne `UserSession` qui a émis le jeton : sans lui, `POST /refresh` ne
 * pouvait que COMPTER les sessions valides d'un compte, jamais refuser celle
 * qu'on venait de révoquer.
 */
export type TokenPayload = SessionBoundTokenPayload;

export interface AuthResult {
  user: SocketIOUser;
  sessionToken: string;
  session: SessionData;
  requires2FA?: boolean; // True if 2FA verification is needed
  twoFactorToken?: string; // Temporary token for 2FA flow
  usedBackupCode?: boolean; // True when completeAuthWith2FA consumed a backup code rather than a TOTP code
}

export type AuthServiceOptions = {
  /**
   * Ce qu'il faut du manager Socket.IO pour annoncer une arrivée dans le
   * salon global — voir `GlobalMembershipSocketManager`. Résolu
   * PARESSEUSEMENT, comme `ExpiredMessagesCleanupService` : le manager
   * n'existe pas encore quand les routes s'enregistrent, et une capture
   * retiendrait `null` pour toujours. Absent = pas de socket, l'ajout reste
   * persisté.
   */
  readonly resolveSocketManager?: () => GlobalMembershipSocketManager | null | undefined;
  /**
   * Le magasin qui compte les envois de code par adresse et par IP (#8033).
   * Absent ⇒ le singleton `getCacheStore()`, résolu à l'appel.
   */
  readonly accountThrottle?: Pick<CacheStore, 'setnx' | 'del'>;
  /** L'horloge du délai de grâce (#8238) — injectée par les témoins. Absente ⇒ l'horloge murale. */
  readonly now?: () => Date;
};

export class AuthService {
  private prisma: PrismaClient;
  private jwtSecret: string;
  private emailService: EmailService;
  private frontendUrl: string;
  private readonly resolveSocketManager?: () => GlobalMembershipSocketManager | null | undefined;
  private readonly accountThrottle?: Pick<CacheStore, 'setnx' | 'del'>;
  private readonly now: () => Date;

  constructor(prisma: PrismaClient, jwtSecret: string, options: AuthServiceOptions = {}) {
    this.prisma = prisma;
    this.jwtSecret = jwtSecret;
    this.resolveSocketManager = options.resolveSocketManager;
    this.accountThrottle = options.accountThrottle;
    this.now = options.now ?? (() => new Date());
    this.emailService = new EmailService();
    this.frontendUrl = process.env.NEXT_PUBLIC_FRONTEND_URL || process.env.FRONTEND_URL || 'http://localhost:3100';

    // Initialize SessionService with the same prisma client
    initSessionService(prisma);
  }

  /**
   * Generate a secure random token and return both raw and hashed versions
   */
  private generateVerificationToken(): { raw: string; hash: string } {
    const rawToken = crypto.randomBytes(32).toString('hex');
    const hashedToken = crypto.createHash('sha256').update(rawToken).digest('hex');
    return { raw: rawToken, hash: hashedToken };
  }

  /**
   * Le compte qu'une saisie faite de chiffres désigne (#26845) : celui dont c'est exactement le pseudo, sinon celui
   * qui a VÉRIFIÉ ce numéro. `null` quand aucun des deux n'existe : le numéro n'est alors que saisi sur un compte.
   */
  private async accountNamedByNumber(typed: string, phoneNumber: string) {
    const select = { ...AUTH_USER_SELECT, password: true } as const;
    return (await this.prisma.user.findFirst({ where: { username: typed, isActive: true }, select }))
      ?? (await this.prisma.user.findFirst({ where: { phoneNumber, phoneVerifiedAt: { not: null }, isActive: true }, select }));
  }

  /**
   * Authentifier un utilisateur avec username/password
   * @param credentials - Username/email/phone et password
   * @param requestContext - Contexte de la requête (IP, user agent, géolocalisation)
   * @returns AuthResult avec user, sessionToken et session data, ou null si échec
   */
  async authenticate(credentials: LoginCredentials, requestContext?: RequestContext): Promise<AuthResult | null> {
    try {
      const { text: normalizedIdentifier, phoneNumber } = readLoginIdentifier(credentials.username);

      logger.info(`[AUTH_SERVICE] Recherche utilisateur avec identifiant=${redactIdentifierForLog(normalizedIdentifier)}`);
      if (phoneNumber && phoneNumber !== credentials.username) {
        logger.info(`[AUTH_SERVICE] Téléphone normalisé=${redactPhoneForLog(phoneNumber)}`);
      }

      // Rechercher l'utilisateur par username, email ou téléphone (E.164)
      const found = await this.prisma.user.findFirst({
        where: {
          OR: [
            { username: { equals: normalizedIdentifier, mode: 'insensitive' } },
            { email: { equals: normalizedIdentifier, mode: 'insensitive' } },
            ...(phoneNumber ? [{ phoneNumber }] : [])
          ],
          isActive: true
        },
        // La ligne d'une réponse d'authentification a UN site — `AUTH_USER_SELECT`,
        // qui porte aussi l'état du verrou (#4138). Le mot de passe est le seul
        // ajout de ce chemin : c'est le seul à le confronter (#4554).
        select: {
          ...AUTH_USER_SELECT,
          password: true
        }
      });

      const isUsername = found?.username.toLowerCase() === normalizedIdentifier;
      const named = found && phoneNumber && !isUsername ? await this.accountNamedByNumber(normalizedIdentifier, phoneNumber) : null;
      const user = named ?? found;

      if (!user) {
        logger.warn(`[AUTH_SERVICE] ❌ Aucun utilisateur trouvé pour identifiant=${redactIdentifierForLog(normalizedIdentifier)}`);
        return null;
      }


      /**
       * UN COMPTE SANS MOT DE PASSE N'EST PAS UN COMPTE AU MOT DE PASSE FAUX
       * (#6424).
       *
       * Ce refus se lit AVANT `verifyPassword` — qui rendrait `false` sur un
       * hash `null`, donc le même verdict qu'une saisie erronée. La différence
       * n'est pas cosmétique : la branche d'échec ci-dessous COMPTE la
       * tentative et verrouille au seuil. Un compte dont le mot de passe
       * n'existe pas serait ainsi fermé quinze minutes par cinq essais, alors
       * qu'aucun essai ne peut réussir — le verrou ne protégerait personne et
       * ne punirait que son détenteur.
       *
       * Rien n'est compté ici, et le refus DIT la porte à prendre.
       */
      if (!user.password) {
        logger.info(`[AUTH_SERVICE] compte sans mot de passe — lien magique requis`, { username: user.username });
        throw new PasswordNotSetError();
      }

      // L'essai se réserve AVANT la comparaison : le plafond vaut aussi pour des
      // essais simultanés. Au plafond, plus rien n'est comparé, et la
      // réponse reste celle d'un mauvais mot de passe.
      const attempt = await reserveLoginAttempt(this.prisma, user.id);
      if (!attempt) {
        logger.warn(`[AUTH_SERVICE] 🔒 Essai refusé, plafond du verrou atteint`, { username: user.username });
        return null;
      }

      const passwordValid = await verifyPassword(credentials.password, user.password);
      if (!passwordValid) {
        const lockedUntil = await recordFailedLoginAttempt(this.prisma, user.id, attempt);
        logger.warn(
          `[AUTH_SERVICE] ❌ Mot de passe invalide` +
          (lockedUntil ? ` — compte verrouillé jusqu'à ${lockedUntil.toISOString()}` : ''),
          { username: user.username }
        );
        return null;
      }

      // Un mot de passe juste rend son essai : ce qui reste, ce sont des échecs.
      const remaining = await releaseLoginAttempt(this.prisma, user.id);

      // Le verrou se lit APRÈS la vérification du mot de passe, et il ne se DIT
      // qu'à qui vient de prouver qu'il connaît ce mot de passe. Le refuser plus
      // tôt fabriquerait un oracle : cinq essais sur un compte inexistant
      // rendent cinq « identifiants invalides », cinq essais sur un compte réel
      // en rendraient un sixième DIFFÉRENT — de quoi énumérer les comptes.
      if (remaining.lockedUntil && lockIsVisibleTo(passwordValid)) {
        logger.warn(`[AUTH_SERVICE] 🔒 Connexion refusée, compte verrouillé`, { username: user.username });
        throw new UserLockedError(remaining.lockedUntil);
      }

      // Avec un second facteur, l'authentification n'a pas encore abouti : c'est
      // `completeAuthWith2FA` qui solde le compteur, sinon chaque mot de passe
      // juste rendait cinq essais de code.
      if (!user.twoFactorEnabledAt && remaining.attempts > 0) {
        await clearFailedLoginAttempts(this.prisma, user.id);
      }

      logger.info(`[AUTH_SERVICE] ✅ Mot de passe valide`, { username: user.username });

      /**
       * LE DÉLAI DE GRÂCE DE L'ADRESSE (#8238, qui remplace le blocage
       * immédiat de #8055) : un compte sans numéro dont l'adresse n'est pas
       * prouvée se connecte pendant 28 jours, puis n'ouvre plus de session
       * avant le code. Loi : `./auth/account-activation`.
       *
       * Lu APRÈS le mot de passe et le verrou : seul qui connaît le mot de
       * passe apprend que le compte attend son code — un essai faux reste un
       * `null` ordinaire, compté. Lu AVANT le second facteur et toute écriture
       * de présence : un compte bloqué ne passe pas « en ligne ».
       */
      if (isActivationBlocked(user, this.now())) {
        logger.info(`[AUTH_SERVICE] délai de grâce passé (adresse à prouver, aucun numéro)`, { username: user.username });
        throw new ActivationRequiresEmailProofError(user.email);
      }

      // Check if 2FA is enabled
      if (user.twoFactorEnabledAt) {

        // Le défi d'étape 2 se compose AILLEURS — `./auth/pending-two-factor`,
        // site unique que le lien magique appelle aussi (#4542).
        const twoFactorToken = await mintPendingTwoFactorChallenge({ prisma: this.prisma, userId: user.id });

        // Return partial auth result requiring 2FA
        const socketIOUser = this.userToSocketIOUser(user);
        return {
          user: socketIOUser,
          sessionToken: '', // No session token until 2FA verified
          session: {
            id: '',
            userId: user.id,
            deviceType: requestContext?.deviceInfo?.type || 'desktop',
            browserName: requestContext?.deviceInfo?.browser || null,
            osName: requestContext?.deviceInfo?.os || null,
            location: requestContext?.geoData?.location || null,
            isMobile: requestContext?.deviceInfo?.type === 'mobile',
            createdAt: new Date(),
            lastActivityAt: new Date()
          } as SessionData,
          requires2FA: true,
          twoFactorToken // Return the raw token to the client
        };
      }


      // Plus aucun code renvoyé à la connexion (#8238) : pendant le délai de
      // grâce rien n'est demandé (`quiet`), puis les clients invitent
      // (`invite`) et l'envoi se fait à la demande de la personne.

      // Convertir en SocketIOUser (with emailVerifiedAt included)
      const socketIOUser = this.userToSocketIOUser(user);

      // Create session with device/geo info
      const sessionToken = generateSessionToken();
      const defaultContext: RequestContext = {
        ip: '127.0.0.1',
        userAgent: null,
        geoData: null,
        deviceInfo: null
      };

      // #9927 — la session NAÎT avant la trace de connexion : `createSession`
      // porte le refus de l'âge minimal (403 AGE_BELOW_MINIMUM), posé ainsi
      // APRÈS toute preuve d'identité (mot de passe, verrou, délai de grâce,
      // second facteur), et un compte refusé ne passe jamais « en ligne ».
      const session = await createSession({
        userId: user.id,
        token: sessionToken,
        requestContext: requestContext || defaultContext,
        loginMethod: 'password'
      });

      // No 2FA - proceed with normal login
      // Mettre à jour la dernière connexion avec contexte
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          isOnline: true,
          lastActiveAt: new Date(),
          // Login tracking (updated on each login)
          lastLoginAt: new Date(),
          lastLoginIp: requestContext?.ip || user.lastLoginIp,
          lastLoginLocation: requestContext?.geoData?.location || user.lastLoginLocation,
          lastLoginDevice: requestContext?.userAgent || user.lastLoginDevice,
          // Update timezone if detected and user hasn't set one
          ...(requestContext?.geoData?.timezone && !user.timezone ? { timezone: requestContext.geoData.timezone } : {})
        }
      });

      logger.info(`[AUTH_SERVICE] ✅ Session créée - ID session.id=${session.id}`, { username: user.username });

      return {
        user: socketIOUser,
        sessionToken,
        session,
        requires2FA: false
      };

    } catch (error) {
      // Un verrou n'est pas une PANNE : c'est une décision. L'avaler ici le
      // rendrait indiscernable d'un mot de passe faux, et la personne
      // légitime n'apprendrait jamais pourquoi on la refuse (#4138).
      if (error instanceof UserLockedError) {
        throw error;
      }
      // Un compte SANS mot de passe non plus (#6424) : même raison, autre
      // décision — la porte existe, elle est ailleurs.
      if (error instanceof PasswordNotSetError || error instanceof ActivationRequiresEmailProofError) {
        throw error;
      }
      if (error instanceof SessionOpeningRefusedError) throw error;
      logger.error('[AUTH_SERVICE] ❌ Erreur dans authenticate', error);
      if (error instanceof Error) {
        logger.error(`[AUTH_SERVICE] Détails`, error.message);
      }
      throw new SessionLookupUnavailableError(error);
    }
  }

  /**
   * Complete authentication with 2FA code
   * Called after initial authenticate() returned requires2FA: true
   * @param twoFactorToken - The temporary token from initial auth
   * @param code - The 2FA code (TOTP or backup code)
   * @param requestContext - Request context for session creation
   */
  async completeAuthWith2FA(
    twoFactorToken: string,
    code: string,
    requestContext?: RequestContext
  ): Promise<AuthResult | { success: false; error: string }> {
    try {
      // Le défi se lit par son site unique, qui rend `null` quand aucun défi
      // ne PEUT être valide — un jeton vide n'atteint donc jamais la base.
      const challenge = pendingTwoFactorWhere(twoFactorToken);

      if (!challenge) {
        logger.warn('[AUTH_SERVICE] ❌ Token 2FA absent ou vide');
        return { success: false, error: 'Token 2FA invalide ou expiré. Veuillez vous reconnecter.' };
      }

      // Find user with matching token
      const user = await this.prisma.user.findFirst({
        where: {
          ...challenge,
          isActive: true
        },
        // Le MÊME site que `authenticate` : sans lui, cette liste avait perdu
        // `isOnline` et `lastActiveAt`, que `userToSocketIOUser` lit — la
        // présence partait `undefined` de la seconde porte (#4554). Le secret
        // TOTP et les codes de secours sont l'ajout de ce chemin : c'est le
        // seul à les confronter.
        select: {
          ...AUTH_USER_SELECT,
          twoFactorSecret: true
        }
      });

      if (!user) {
        logger.warn('[AUTH_SERVICE] ❌ Token 2FA invalide ou expiré');
        return { success: false, error: 'Token 2FA invalide ou expiré. Veuillez vous reconnecter.' };
      }

      // Ici, le verrou se DIT : détenir un `twoFactorToken` valide prouve déjà
      // qu'on a passé l'étape du mot de passe, donc l'annonce n'apprend rien
      // qu'on ne sache — contrairement au chemin `/login` (voir `lockIsVisibleTo`).
      // L'essai se réserve avant la comparaison : au-delà du seuil aucun code
      // n'est comparé, et l'essai qui n'a pas eu lieu se rend. Le verrou se pose
      // d'abord : un refus sans verrou n'aurait pas de fin.
      const attempt = isAccountLocked(user.lockedUntil) ? null : await reserveLoginAttempt(this.prisma, user.id);
      const refused = attempt !== null && (attempt.lockedUntil !== null || attempt.attempts > MAX_FAILED_LOGIN_ATTEMPTS);
      if (refused) {
        await recordFailedLoginAttempt(this.prisma, user.id, attempt);
        await releaseLoginAttempt(this.prisma, user.id);
      }
      if (!attempt || refused) {
        logger.warn(`[AUTH_SERVICE] 🔒 Second facteur refusé, compte verrouillé`, { username: user.username });
        return { success: false, error: ACCOUNT_LOCKED_MESSAGE };
      }

      const factors: SecondFactorStores = { prisma: this.prisma, store: getCacheStore() };
      const taken = await takeSecondFactor(factors, {
        userId: user.id,
        secret: user.twoFactorSecret,
        code,
        acceptsBackupCode: true
      });

      if (!taken) {
        // Le code TOTP tourne toutes les trente secondes ; les CODES DE SECOURS,
        // eux, ne tournent pas et n'expirent jamais. L'essai réservé plus haut
        // reste donc compté (#4138).
        const lockedUntil = await recordFailedLoginAttempt(this.prisma, user.id, attempt);
        logger.warn(
          `[AUTH_SERVICE] ❌ Code 2FA invalide` +
          (lockedUntil ? ` — compte verrouillé jusqu'à ${lockedUntil.toISOString()}` : ''),
          { username: user.username }
        );
        return { success: false, error: lockedUntil ? ACCOUNT_LOCKED_MESSAGE : 'Code 2FA invalide' };
      }

      logger.info(`[AUTH_SERVICE] ✅ Code 2FA valide`, { username: user.username });
      if (taken.kind === 'backup') {
        logger.info(`[AUTH_SERVICE] 🔑 Code de secours utilisé - Restants: ${taken.left.length}`, { username: user.username });
      }

      const socketIOUser = this.userToSocketIOUser(user);
      const sessionToken = generateSessionToken();
      const defaultContext: RequestContext = {
        ip: '127.0.0.1',
        userAgent: null,
        geoData: null,
        deviceInfo: null
      };

      // Tant que la session n'est pas ouverte, un échec rend le code et le défi.
      const session = await withSecondFactor(factors, taken, async () => {
        await clearFailedLoginAttempts(this.prisma, user.id);

        // Le défi se consomme AVANT la session : deux requêtes simultanées n'en ouvrent qu'une.
        const claimed = await this.prisma.user.updateMany({ where: { id: user.id, ...challenge }, data: clearPendingTwoFactor() });
        if (claimed.count !== 1) return null;

        // #9927 — même ordre que le mot de passe : la session (et son refus de
        // l'âge minimal) vient APRÈS un second facteur valide, la trace de
        // connexion après la session.
        return createSession({
          userId: user.id,
          token: sessionToken,
          requestContext: requestContext || defaultContext,
          loginMethod: 'two_factor'
        }).catch(async (error: unknown) => {
          await restorePendingTwoFactor(this.prisma, user.id, challenge)
            .catch((failure: unknown) => logger.warn('[AUTH_SERVICE] Défi 2FA non rendu', { error: failure }));
          throw error;
        });
      });
      if (!session) {
        await giveBackSecondFactor(factors, taken);
        return { success: false, error: 'Token 2FA invalide ou expiré. Veuillez vous reconnecter.' };
      }

      // Clear the temporary token and complete login
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          isOnline: true,
          lastActiveAt: new Date(),
          lastLoginAt: new Date(),
          lastLoginIp: requestContext?.ip || user.lastLoginIp,
          lastLoginLocation: requestContext?.geoData?.location || user.lastLoginLocation,
          lastLoginDevice: requestContext?.userAgent || user.lastLoginDevice,
          ...(requestContext?.geoData?.timezone && !user.timezone ? { timezone: requestContext.geoData.timezone } : {})
        }
      });

      logger.info(`[AUTH_SERVICE] ✅ Session 2FA créée - ID: ${session.id}`, { username: user.username });

      return {
        user: socketIOUser,
        sessionToken,
        session,
        requires2FA: false,
        usedBackupCode: taken.kind === 'backup'
      };

    } catch (error) {
      if (error instanceof SessionOpeningRefusedError) throw error;
      logger.error('[AUTH_SERVICE] ❌ Erreur dans completeAuthWith2FA', error);
      throw new SessionLookupUnavailableError(error);
    }
  }

  /**
   * Créer un nouveau compte — DÉLÉGATION à `services/auth/registration.service`.
   *
   * La règle a quitté cette classe au #5216 : elle n'utilisait de `this` que
   * quatre choses (Prisma, l'e-mail, l'URL du front, le résolveur de manager),
   * elle pesait 230 lignes dans un fichier déjà hors budget (#4426), et ce lot
   * lui en ajoutait beaucoup — identité dérivée, refus typés, travaux différés.
   * **Un fichier hors budget est interdit d'ajout : on extrait d'abord.**
   *
   * La signature ne bouge pas pour les appelants historiques, à une exception
   * assumée près : le service LÈVE désormais ses refus
   * (`RegistrationRefusal` — pseudo pris, adresse prise, numéro illisible) au
   * lieu de rendre `null` sur tout. Le `null` rendait un pseudo pris
   * indiscernable d'une panne Mongo, et les branches de la route qui
   * prétendaient les distinguer par le TEXTE de l'erreur étaient
   * inatteignables. Le type de retour garde `| null` parce que les appelants
   * historiques le testent ; plus rien ne le produit.
   *
   * @param data - Données d'inscription
   * @param requestContext - Contexte de la requête (IP, user agent, géolocalisation)
   */
  async register(
    data: RegisterData,
    requestContext?: RequestContext,
    options?: { readonly afterResponse?: AfterResponse },
  ): Promise<RegisterResult | null> {
    return registerAccount(
      {
        prisma: this.prisma,
        emailService: this.emailService,
        frontendUrl: this.frontendUrl,
        resolveSocketManager: this.resolveSocketManager,
        toSocketIOUser: (user) => this.userToSocketIOUser(user),
        verificationToken: () => this.generateVerificationToken(),
        verificationCode: () => this.generatePhoneCode(),
        afterResponse: options?.afterResponse,
      },
      data,
      requestContext,
    );
  }

  /**
   * Récupérer un utilisateur par ID
   */
  async getUserById(userId: string): Promise<SocketIOUser | null> {
    try {
      const user = await this.prisma.user.findUnique({
        where: {
          id: userId,
          isActive: true
        },
        // Troisième consommateur de `userToSocketIOUser`, et le plus amputé des
        // trois avant #4554 : la réponse du lien magique (`routes/auth/magic-link.ts`,
        // seul appelant) ne portait ni vérification d'email ou de téléphone, ni
        // suivi de connexion, ni changement de contact en attente.
        select: { ...AUTH_USER_SELECT }
      });

      if (!user) {
        return null;
      }

      return this.userToSocketIOUser(user);

    } catch (error) {
      logger.error('Error in getUserById', error);
      return null;
    }
  }

  /**
   * Générer un token JWT, RATTACHÉ à la session qui l'émet — le lien que
   * #4213 n'avait pas : sa garde ne pouvait que COMPTER les sessions valides
   * du compte, si bien que révoquer UNE session laissait le jeton volé passer
   * tant que le propriétaire restait connecté ailleurs, le cas nominal.
   * Émission et butoir de transition : `./auth/session-jwt`.
   */
  generateToken(user: SocketIOUser, sessionId?: string | null, generation?: number | null): string {
    return signSessionToken({
      user,
      secret: this.jwtSecret,
      sessionId,
      generation,
      expiresIn: TOKEN_TTL,
    });
  }

  /** Vérifier un token JWT — `null` si expiré ou invalide. Voir `./auth/session-jwt`. */
  verifyToken(token: string): TokenPayload | null {
    return verifySessionToken(token, this.jwtSecret);
  }

  /**
   * Mettre à jour le statut en ligne d'un utilisateur
   */
  async updateOnlineStatus(userId: string, isOnline: boolean): Promise<void> {
    try {
      const updateData: { isOnline: boolean; lastActiveAt?: Date } = {
        isOnline
      };

      // Only update lastActiveAt when coming online
      if (isOnline) {
        updateData.lastActiveAt = new Date();
      }

      await this.prisma.user.update({
        where: { id: userId },
        data: updateData
      });
    } catch (error) {
      logger.error('Error updating online status', error);
    }
  }

  /**
   * Vérifier une adresse par son code ou son lien — la preuve qui, depuis
   * #8033, ouvre la session. Règles et gardes : `./auth/email-proof.service`.
   */
  async verifyEmail(proof: EmailProof): Promise<EmailProofResult> {
    return verifyEmailProof(this.prisma, proof);
  }

  /**
   * Une adresse devient un compte en un geste (#8033) — la fonction UNIQUE que
   * partagent `POST /login` et `POST /magic-link/request`. Tableau des cas et
   * gardes : `./auth/account-from-email`.
   */
  async startAccountFromEmail(
    input: AccountFromEmailInput,
    options?: { readonly afterResponse?: AfterResponse },
  ): Promise<AccountFromEmailOutcome> {
    return startAccountFromEmail(
      {
        prisma: this.prisma,
        throttle: this.accountThrottle ?? getCacheStore(),
        mailer: this.emailService,
        frontendUrl: this.frontendUrl,
        afterResponse: options?.afterResponse,
        register: (data, requestContext, ttlMinutes) =>
          registerAccount(
            {
              prisma: this.prisma,
              emailService: this.emailService,
              frontendUrl: this.frontendUrl,
              resolveSocketManager: this.resolveSocketManager,
              toSocketIOUser: (user) => this.userToSocketIOUser(user),
              verificationToken: () => this.generateVerificationToken(),
              verificationCode: () => this.generatePhoneCode(),
              verificationTtlMinutes: ttlMinutes,
              afterResponse: options?.afterResponse,
            },
            data,
            requestContext,
          ),
      },
      input,
    );
  }

  /**
   * Resend email verification
   */
  async resendVerificationEmail(email: string): Promise<{ success: boolean; error?: string }> {
    try {
      const normalizedEmail = email.trim().toLowerCase();

      // Les QUATRE rangs du Prisme, jamais `systemLanguage` seul : la
      // projection est la seule des deux moitiés de la descente qu'aucun témoin
      // de rang ne peut voir (#4642). Un `select` étroit rend les rangs 2 à 4
      // `undefined` chez `recipientLanguage`, donc « non réglés », donc le
      // repli — et l'e-mail de vérification partait en `'fr'` vers tout lecteur
      // dont la langue applicative vit dans `regionalLanguage` ou dans la seule
      // locale appareil.
      const user = await this.prisma.user.findFirst({
        where: {
          email: { equals: normalizedEmail, mode: 'insensitive' },
          isActive: true
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          displayName: true,
          ...RECIPIENT_LANG_SELECT,
          emailVerifiedAt: true
        }
      });

      if (!user) {
        // Don't reveal if user exists
        return { success: true };
      }

      // Already verified?
      if (user.emailVerifiedAt) {
        return { success: false, error: 'Cette adresse email est déjà vérifiée.' };
      }

      // Une paire neuve — seules ses EMPREINTES sont écrites (#8033).
      const pair = mintEmailCodePair(verificationTtlMinutes());
      const verificationCode = pair.code;
      const tokenExpiryHours = verificationTtlMinutes() / 60;

      await this.prisma.user.update({
        where: { id: user.id },
        data: { ...pair.columns }
      });

      // Send email in user's preferred language
      const verificationLink = emailCodeLink(this.frontendUrl, pair.rawToken, normalizedEmail);
      await this.emailService.sendEmailVerification({
        to: normalizedEmail,
        name: user.displayName || `${user.firstName} ${user.lastName}`,
        verificationLink,
        verificationCode,
        expiryHours: tokenExpiryHours,
        language: recipientLanguage(user, 'fr')
      });

      logger.info(`[AUTH_SERVICE] ✅ Email de vérification renvoyé à ${redactEmailForLog(normalizedEmail)}`, { userId: user.id });
      return { success: true };

    } catch (error) {
      logger.error('[AUTH_SERVICE] ❌ Erreur lors du renvoi de l\'email:', error);
      return { success: false, error: 'Erreur lors de l\'envoi de l\'email.' };
    }
  }

  /**
   * Check if user email is verified
   */
  async isEmailVerified(userId: string): Promise<boolean> {
    try {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { emailVerifiedAt: true }
      });
      return !!user?.emailVerifiedAt;
    } catch (error) {
      logger.error('[AUTH_SERVICE] Error checking email verification', error);
      return false;
    }
  }

  /**
   * Generate a 6-digit verification code
   */
  private generatePhoneCode(): string {
    // Cryptographically secure 6-digit code (CWE-338) — single source of truth.
    return generateNumericCode();
  }

  /** Envoyer le code SMS de vérification du numéro — `./auth/phone-verification`. */
  async sendPhoneVerificationCode(phoneNumber: string): Promise<PhoneCodeSendResult> {
    return sendPhoneVerificationCode(this.prisma, phoneNumber);
  }

  /** Vérifier le numéro par son code SMS — `./auth/phone-verification`. */
  async verifyPhone(phoneNumber: string, code: string): Promise<{ success: boolean; error?: string; verifiedUserId?: string }> {
    return verifyPhoneCode(this.prisma, phoneNumber, code);
  }

  /** Le numéro du compte est-il vérifié ? — `./auth/phone-verification`. */
  async isPhoneVerified(userId: string): Promise<boolean> {
    return isPhoneVerified(this.prisma, userId);
  }

  /**
   * Récupérer les permissions d'un utilisateur
   */
  /**
   * Les permissions SERVIES à la connexion — une PROJECTION, plus une copie.
   *
   * ## Ce que cette méthode était
   *
   * Une TROISIÈME définition des permissions, écrite à la main en `switch`, et
   * c'est celle que le web et iOS lisaient : elle voyage dans la charge de
   * `/auth/login`, `/auth/register` et `/auth/magic-link`.
   *
   * Elle donnait `canAccessAdmin: true` à un ANALYST, quand les deux matrices
   * disent `false`. Conséquence pour l'utilisateur : un ANALYST se connecte, le
   * web lui peint la console d'administration, et le serveur lui refuse la
   * moitié des routes — deux réponses différentes à la même question, servies
   * par le même serveur, à deux moments du même parcours (#4152).
   *
   * ## Ce qu'elle est
   *
   * La FORME du fil est conservée — neuf clés, `canManageGroups` compris, que
   * les clients installés décodent. Chaque valeur vient de la matrice centrale.
   * `canManageGroups` projette `canManageCommunities` : c'est le même droit
   * sous le vocabulaire d'avant les communautés.
   */
  /**
   * Les permissions SERVIES à la connexion — une PROJECTION, plus une copie.
   *
   * Cette méthode composait une TROISIÈME définition, en `switch`, et c'est
   * celle que le web et iOS lisaient : elle voyage dans la charge de
   * `/auth/login`, `/auth/register` et `/auth/magic-link`. Elle donnait
   * `canAccessAdmin: true` à un ANALYST, quand les deux matrices disent
   * `false` — le web lui peignait la console d'administration, et le serveur
   * lui refusait la moitié des routes (#4152).
   *
   * La forme du fil est inchangée ; les valeurs viennent de la matrice.
   */
  getUserPermissions(user: SocketIOUser) {
    return servedUserPermissions(user.role);
  }

  /**
   * Convertir un User Prisma en SocketIOUser
   * Note: user.userFeature doit être inclus dans la requête pour les champs de préférences
   *
   * `banner` et `timezone` y sont depuis #4641. Ils manquaient — et c'est la
   * forme de défaut que la garde de #4554 ne peut PAS voir : elle rougit quand
   * ce projecteur lit un champ hors de son `select`, or ici il ne le lisait
   * pas DU TOUT. En aval, `formatUserResponse` écrivait
   * `banner: user.banner || null` sur un `undefined` par construction : tout
   * compte portant une bannière recevait `null` à chaque connexion. Ce que ce
   * projecteur doit porter n'est donc pas seulement ce que ses appelants
   * lisent, mais ce que `userSchema` PROMET à ses clients.
   */
  private userToSocketIOUser(user: any): SocketIOUser {
    return {
      id: user.id,
      username: user.username,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      phoneNumber: user.phoneNumber,
      displayName: user.displayName || `${user.firstName} ${user.lastName}`,
      bio: user.bio,
      avatar: user.avatar,
      banner: user.banner,
      profileAccentColor: user.profileAccentColor ?? null,
      role: user.role,
      permissions: this.getUserPermissions({
        ...user,
        role: user.role
      } as SocketIOUser),
      isOnline: user.isOnline,
      lastActiveAt: user.lastActiveAt,
      systemLanguage: user.systemLanguage,
      regionalLanguage: user.regionalLanguage,
      customDestinationLanguage: user.customDestinationLanguage,
      autoTranslateEnabled: resolveAutoTranslateEnabled(user),
      isActive: user.isActive,
      deactivatedAt: user.deactivatedAt,
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
      // Security & verification fields for auth responses
      emailVerifiedAt: user.emailVerifiedAt,
      phoneVerifiedAt: user.phoneVerifiedAt,
      pendingEmail: user.pendingEmail,
      pendingPhone: user.pendingPhoneNumber,
      twoFactorEnabledAt: user.twoFactorEnabledAt ?? null,
      lastPasswordChange: user.lastPasswordChange,
      // Login tracking
      lastLoginIp: user.lastLoginIp,
      lastLoginLocation: user.lastLoginLocation,
      lastLoginDevice: user.lastLoginDevice,
      // Profile metadata
      timezone: user.timezone,
      profileCompletionRate: user.profileCompletionRate,
      // #8238 — le délai de grâce de l'adresse, calculé ici et nulle part
      // ailleurs pour les portes qui passent par ce projecteur.
      ...(user.createdAt instanceof Date ? { activation: resolveAccountActivation(user, this.now()) } : {})
    };
  }

  // ==================== Session Management ====================

  /**
   * Validate a session token and return session data
   */
  async validateSessionToken(token: string): Promise<SessionData | null> {
    return validateSession(token);
  }

  /**
   * Get all active sessions for a user
   * @param userId - User ID
   * @param current - The current session, by JWT `sid` or by raw session token (#9606)
   */
  async getUserActiveSessions(userId: string, current?: string | CurrentSessionRef): Promise<SessionData[]> {
    return getUserSessions(userId, current);
  }

  /**
   * Revoke a specific session
   * @param sessionId - Session ID to revoke
   * @param reason - Reason for revocation
   */
  async revokeSession(sessionId: string, reason: string = 'user_revoked'): Promise<boolean> {
    return invalidateSession(sessionId, reason);
  }

  /**
   * Revoke all sessions for a user except the current one
   * @param userId - User ID
   * @param current - The current session to keep active, by JWT `sid` or raw token (#9606)
   */
  async revokeAllSessionsExceptCurrent(userId: string, current?: string | CurrentSessionRef): Promise<number> {
    return invalidateAllSessions(userId, current, 'user_revoked_all');
  }

  /**
   * Logout - invalidate the current session
   * @param token - Session token to invalidate
   */
  async logout(token: string): Promise<boolean> {
    const result = await logoutSession(token);
    if (result) {
      logger.info('[AUTH_SERVICE] ✅ Session invalidée (logout)');
    }
    return result;
  }

  /**
   * Logout - close the session(s) named by the request: JWT `sid` and/or the
   * `x-session-token` header (#9606). Returns how many were closed.
   */
  async logoutCurrent(userId: string, current: CurrentSessionRef): Promise<number> {
    const closed = await endCurrentSession(userId, current, 'logout');
    if (closed > 0) {
      logger.info('[AUTH_SERVICE] ✅ Session invalidée (logout)');
    }
    return closed;
  }
}
