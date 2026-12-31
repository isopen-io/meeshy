import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { z } from 'zod';
import { logError } from '../../utils/logger';
import { normalizeEmail, normalizePhoneNumber } from '../../utils/normalize';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { AuthenticatedRequest } from './types';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { smsService } from '../../services/SmsService';
import crypto from 'crypto';
import { generateNumericCode } from '../../utils/verification-code';
import { getCacheStore } from '../../services/CacheStore';
import { createContactChangeRateLimitConfig } from '../../middleware/rate-limiter';
import { sendSuccess, sendError, sendInternalError, sendNotFound, sendUnauthorized, sendBadRequest } from '../../utils/response';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { depreciee, type AdresseDepreciee } from '../../utils/deprecation';
import { apiPath } from '@meeshy/shared/api/prefix';
import { optionalPasswordConfirmGuard } from '../../utils/password-confirm-guard';
import { currentSessionOf } from '../../services/auth/current-session';
import { phoneCheckUnavailableSchema } from '../../services/auth/phone-check-unavailable';
import { activateContactChange, renewContactRequest, sendContactRequestRefusal } from '../../services/auth/contact-change-activation';
import {
  CONTACT_HOLDER_SELECT,
  admitContactReplacement,
  contactReplacementRefusedSchema,
  markPendingSecret,
  readPendingSecret,
  sendContactReplacementRefusal,
} from '../../services/auth/contact-replacement';
import { isEmailDomainRefused, sendEmailDomainNotAllowed } from '../../services/auth/email-domain-guard';
import { emailSecretLink } from '../../utils/email-secret-link';

const logger = enhancedLogger.child({ module: 'contact-change' });

/**
 * Le sursis des CINQ anciennes adresses de changement de contact (#4341,
 * suivi de #4184).
 *
 * `depuis` est le jour où `/users/me/contact-changes` devient LA surface —
 * aujourd'hui. Aucun `retraitLe` (directive de réservation #4341, critère 12
 * du corps de l'issue) : la règle de retrait suit le compteur d'adoption de
 * #4275 (livré, `services/route-usage.service.ts`, qui surveille déjà les
 * cinq adresses sous l'issue #4184), jamais une date posée à la main — et
 * Android (`UserApi.kt`) les appelle encore toutes.
 *
 * Les DEUX successeurs d'initiation pointent le MÊME chemin : le canal se
 * distingue par le corps (`{ channel }`), pas par l'adresse.
 */
const DEPUIS_CONTACT_CHANGES = '2026-08-30';

const ANNONCE_CONTACT_CHANGE: Record<
  'changeEmail' | 'changePhone' | 'verifyEmail' | 'verifyPhone' | 'resendEmail',
  AdresseDepreciee
> = {
  changeEmail: { depuis: DEPUIS_CONTACT_CHANGES, successeur: apiPath('/users/me/contact-changes') },
  changePhone: { depuis: DEPUIS_CONTACT_CHANGES, successeur: apiPath('/users/me/contact-changes') },
  verifyEmail: { depuis: DEPUIS_CONTACT_CHANGES, successeur: apiPath('/users/me/contact-changes/email/verify') },
  verifyPhone: { depuis: DEPUIS_CONTACT_CHANGES, successeur: apiPath('/users/me/contact-changes/phone/verify') },
  resendEmail: { depuis: DEPUIS_CONTACT_CHANGES, successeur: apiPath('/users/me/contact-changes/email/resend') },
};

/**
 * Le plafond d'essais sur un code SMS, et sa fenêtre (#4184, critère 4).
 *
 * Six chiffres, c'est un million de combinaisons — quelques minutes d'appels
 * si personne ne compte. Cinq essais suffisent LARGEMENT à une faute de frappe
 * et ne suffisent à aucune recherche exhaustive.
 */
const ESSAIS_MAX_CODE_TELEPHONE = 5;
/** La fenêtre suit la durée de vie du code (15 min) : compter au-delà n'a pas d'objet. */
const FENETRE_ESSAIS_SECONDES = 900;

const cleEssaisTelephone = (userId: string) => `verify-phone-attempts:${userId}`;

/**
 * Compte un essai RATÉ et dit si le plafond est franchi.
 *
 * Le compteur vit dans le cache, comme le limiteur de renvoi voisin. C'est
 * assumé et borné : un cache vidé remettrait le compteur à zéro, et un
 * compteur qui repart à zéro n'est pas un compteur. C'est pourquoi l'appelant
 * n'utilise PAS ce verdict pour refuser seulement — il EFFACE la demande en
 * attente dans la ligne `User`. Le verdict est ainsi écrit là où il DURE :
 * même cache perdu, le code deviné n'ouvre plus rien, parce qu'il n'y a plus
 * de demande à confirmer.
 *
 * Et l'incrément est posé sur l'ÉCHEC, jamais sur le succès : c'est le chemin
 * raté que suit une recherche exhaustive, et une garde qui ne se déclenche
 * que sur le chemin réussi ne garde personne.
 */
export async function compterEssaiRate(userId: string): Promise<{ plafondAtteint: boolean }> {
  const cache = getCacheStore();
  const cle = cleEssaisTelephone(userId);
  try {
    const precedents = Number.parseInt((await cache.get(cle)) ?? '0', 10) || 0;
    const total = precedents + 1;
    await cache.set(cle, String(total), FENETRE_ESSAIS_SECONDES);
    return { plafondAtteint: total >= ESSAIS_MAX_CODE_TELEPHONE };
  } catch {
    // Le gardien en panne ne devient pas l'absence de garde : un essai qu'on
    // ne peut pas compter est traité comme le dernier autorisé.
    return { plafondAtteint: true };
  }
}

/** Une vérification RÉUSSIE rend son crédit à l'utilisateur — sinon une faute
 *  de frappe d'hier enfermerait la demande de demain. */
export async function oublierEssais(userId: string): Promise<void> {
  try {
    await getCacheStore().del(cleEssaisTelephone(userId));
  } catch {
    // Sans conséquence : la fenêtre expire d'elle-même.
  }
}

/**
 * Plafond par VALEUR CIBLE — 5 demandes par JOUR vers la MÊME adresse email ou
 * le MÊME numéro, tous comptes appelants confondus (#4341, point 2).
 *
 * Distinct du plafond par COMPTE (`createContactChangeRateLimitConfig`,
 * `middleware/rate-limiter.ts`) : l'un borne un compte bavard, l'autre le
 * harcèlement d'un même numéro/adresse depuis PLUSIEURS comptes. Les deux
 * sont NÉCESSAIRES et ne se substituent pas l'un à l'autre — le témoin de ce
 * fichier le prouve sur DEUX comptes visant la MÊME valeur.
 *
 * ## Pourquoi ce n'est PAS un `config.rateLimit` de plus
 *
 * `@fastify/rate-limit` (`registerGlobalRateLimiter`, `server.ts`) est
 * enregistré UNE fois pour tout le process — un seul `pluginComponent`, donc
 * un seul drapeau partagé `req[rateLimitRan]`. Empiler un second plafond sur
 * la MÊME route via ce plugin (deux `config.rateLimit`, ou un
 * `config.rateLimit` plus un `fastify.rateLimit()` manuel) fait échouer le
 * SECOND en silence : il voit le drapeau déjà posé par le premier et ne
 * compte RIEN — mesuré en lisant `addRouteRateHook`/`rateLimitRequestHandler`
 * du plugin (v11.2.0, `onRoute` + le symbole `rateLimitRan` hérité par
 * `Object.create(pluginComponent)`). Ce plafond est donc un compteur direct
 * sur le cache, à l'image de `compterEssaiRate` plus haut : il s'exécute dans
 * le GESTIONNAIRE, après la validation du corps — donc nécessairement après
 * le moment où `authContext` existe déjà, la même garantie que
 * `hook: 'preHandler'` donne au plugin, obtenue ici par construction plutôt
 * que par option.
 *
 * ## La clé, et pourquoi elle protège les CINQ anciennes adresses aussi
 *
 * La clé est `channel:valeur normalisée` — JAMAIS `userId`. Les deux anciens
 * gestes d'initiation (`initiateEmailChange`, `initiatePhoneChange`) restant
 * montés en alias vivants (§ ANNONCE_CONTACT_CHANGE), ce plafond doit border
 * TOUTES les portes qui écrivent vers une valeur cible, pas seulement la
 * nouvelle — sinon il se contourne d'un simple appel à l'ancienne adresse.
 * Les deux anciens gestes ET le nouveau `POST /contact-changes`
 * (`contact-changes.ts`) appellent cette MÊME fonction exportée : la clé
 * partagée les fait compter ENSEMBLE, sans rien de plus à coordonner.
 *
 * ## Fail-CLOSED — comme le reste de ce fichier (#4184, c.5)
 *
 * Une lecture qui échoue REFUSE. Le coût est un envoi différé ; le bénéfice
 * est qu'une panne du cache ne devient jamais l'absence de garde sur un canal
 * qui fait agir un tiers (SMS, e-mail) pour le compte de l'appelant.
 */
const PLAFOND_VALEUR_CIBLE = 5;
const FENETRE_VALEUR_CIBLE_SECONDES = 24 * 60 * 60;

const cleValeurCible = (channel: 'email' | 'phone', value: string): string =>
  `contact-change:target:${channel}:${value.toLowerCase()}`;

export async function verifierPlafondValeurCible(
  channel: 'email' | 'phone',
  value: string
): Promise<{ autorise: boolean }> {
  const cache = getCacheStore();
  const cle = cleValeurCible(channel, value);
  try {
    const precedents = Number.parseInt((await cache.get(cle)) ?? '0', 10) || 0;
    if (precedents >= PLAFOND_VALEUR_CIBLE) {
      return { autorise: false };
    }
    await cache.set(cle, String(precedents + 1), FENETRE_VALEUR_CIBLE_SECONDES);
    return { autorise: true };
  } catch {
    return { autorise: false };
  }
}

/**
 * Schema pour le changement d'email
 */
const changeEmailSchema = z.object({
  newEmail: z.email('Email invalide'),
  currentPassword: z.string().min(1).optional()
}).strict();

/**
 * Schema pour le changement de téléphone
 */
const changePhoneSchema = z.object({
  newPhoneNumber: z.string().min(10, 'Numéro de téléphone invalide'),
  currentPassword: z.string().min(1).optional()
}).strict();

/**
 * Schema pour la vérification du changement d'email
 */
const verifyEmailChangeSchema = z.object({
  token: z.string().min(1, 'Token requis')
}).strict();

/**
 * Schema pour la vérification du changement de téléphone
 */
const verifyPhoneChangeSchema = z.object({
  code: z.string().length(6, 'Le code doit contenir 6 chiffres')
}).strict();

/**
 * Génère un token de vérification sécurisé
 *
 * Exporté (#4341) : `contact-changes.ts` le réutilise pour
 * `POST /contact-changes` (canal email) plutôt que d'en réécrire un second.
 */
export function generateVerificationToken(): { raw: string; hash: string } {
  const raw = crypto.randomBytes(32).toString('hex');
  const hash = crypto.createHash('sha256').update(raw).digest('hex');
  return { raw, hash };
}

/**
 * Hash un token/code — exporté (#4341), même raison que ci-dessus.
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Génère un code SMS à 6 chiffres — exporté (#4341), même raison.
 */
export function generatePhoneCode(): string {
  // Cryptographically secure 6-digit code (CWE-338) — single source of truth.
  return generateNumericCode();
}

/**
 * Compare deux empreintes en temps constant (#4184 c.4, exporté au #4341
 * pour être partagé par la vérification e-mail ET la vérification unifiée
 * `POST /contact-changes/:channel/verify`, qui l'applique aux DEUX canaux).
 *
 * `crypto.timingSafeEqual` lève sur deux tailles différentes — la comparer
 * D'ABORD retire la fuite sans en ouvrir une seconde par l'exception.
 */
export function comparerEnTempsConstant(attendu: string, fourni: string): boolean {
  const a = Buffer.from(attendu, 'utf8');
  const b = Buffer.from(fourni, 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const CURRENT_PASSWORD_PROPERTY = {
  type: 'string',
  minLength: 1,
  description: 'Current password. Optional; without it, replacing a VERIFIED contact takes a device signed in for 48 h (403 DEVICE_TOO_RECENT, #26844)'
} as const;

/**
 * POST /users/me/change-email - Initie le changement d'email
 */
export async function initiateEmailChange(fastify: FastifyInstance) {
  fastify.post('/users/me/change-email', {
    onRequest: [depreciee(ANNONCE_CONTACT_CHANGE.changeEmail), fastify.authenticate],
    config: { rateLimit: createContactChangeRateLimitConfig('initiate') },
    preHandler: optionalPasswordConfirmGuard(fastify.redis ?? undefined),
    schema: {
      description: 'Ancienne adresse, dépréciée au profit de POST /users/me/contact-changes ({ channel: "email" }), qui exige en plus le mot de passe courant. Initiate email change. Sends verification email to the new email address. The email change only takes effect after verification.',
      tags: ['users'],
      summary: 'Initiate email change',
      body: {
        type: 'object',
        required: ['newEmail'],
        properties: {
          newEmail: { type: 'string', format: 'email', description: 'New email address' },
          currentPassword: CURRENT_PASSWORD_PROPERTY
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Verification email sent to new address' },
                pendingEmail: { type: 'string', description: 'The new email awaiting verification' }
              }
            }
          }
        },
        400: {
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', description: 'Email already in use or invalid' },
          }
        },
        401: errorResponseSchema,
        403: contactReplacementRefusedSchema,
        429: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const body = changeEmailSchema.parse(request.body);
      const newEmail = normalizeEmail(body.newEmail);

      // Get current user
      const user = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: CONTACT_HOLDER_SELECT
      });

      if (!user) {
        return sendNotFound(reply, 'User not found');
      }

      // Check if new email is same as current
      if (newEmail.toLowerCase() === user.email.toLowerCase()) {
        return sendBadRequest(reply, 'New email must be different from current email');
      }

      const verdict = await admitContactReplacement(fastify.prisma, {
        channel: 'email', holder: user, sessionId: currentSessionOf(request).sessionId, currentPassword: body.currentPassword
      });
      if (verdict.kind !== 'admitted') {
        return sendContactReplacementRefusal(reply, verdict, { channel: 'email', language: recipientLanguage(user, 'fr') });
      }

      if (isEmailDomainRefused(newEmail)) {
        return sendEmailDomainNotAllowed(reply);
      }

      // Check if new email is already in use by another user
      const existingUser = await fastify.prisma.user.findFirst({
        where: {
          email: {
            equals: newEmail,
            mode: 'insensitive'
          },
          id: { not: userId }
        }
      });

      if (existingUser) {
        return sendBadRequest(reply, 'This email address is already in use');
      }

      // Plafond par VALEUR CIBLE (#4341, point 2) — protège aussi cette
      // ancienne adresse, alias vivant de `POST /contact-changes`.
      const plafondCible = await verifierPlafondValeurCible('email', newEmail);
      if (!plafondCible.autorise) {
        return sendError(reply, 429, 'Trop de demandes de changement vers cette adresse. Veuillez patienter.');
      }

      // Generate verification token
      const { raw: verificationToken, hash: verificationTokenHash } = generateVerificationToken();
      const tokenExpiryHours = 24;
      const verificationExpiry = new Date(Date.now() + tokenExpiryHours * 60 * 60 * 1000);

      // Store pending email with verification token
      await fastify.prisma.user.update({
        where: { id: userId },
        data: {
          pendingEmail: newEmail,
          pendingEmailVerificationToken: markPendingSecret(verdict.proof, verificationTokenHash),
          pendingEmailVerificationExpiry: verificationExpiry
        }
      });

      // Send verification email to the NEW email address
      const { EmailService } = await import('../../services/EmailService');
      const emailService = new EmailService();
      const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
      const verificationLink = emailSecretLink({ base: frontendUrl, path: '/settings/verify-email-change', secret: { token: verificationToken } });

      await emailService.sendEmailChangeVerification({
        to: newEmail,
        name: user.displayName || `${user.firstName} ${user.lastName}`,
        verificationLink,
        expiryHours: tokenExpiryHours,
        language: recipientLanguage(user, 'fr')
      });

      logger.info(`[EMAIL_CHANGE] Verification email sent for user ${userId}`, { email: newEmail });

      return sendSuccess(reply, {
        message: 'Verification email sent to new address',
        pendingEmail: newEmail
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        return sendBadRequest(reply, error.issues[0]?.message || 'Invalid data');
      }

      logError(fastify.log, 'Initiate email change error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}

/**
 * POST /users/me/verify-email-change - Vérifie et active le changement d'email
 */
export async function verifyEmailChange(fastify: FastifyInstance) {
  fastify.post('/users/me/verify-email-change', {
    onRequest: [depreciee(ANNONCE_CONTACT_CHANGE.verifyEmail), fastify.authenticate],
    config: { rateLimit: createContactChangeRateLimitConfig('verify') },
    schema: {
      description: 'Ancienne adresse, dépréciée au profit de POST /users/me/contact-changes/email/verify (qui rend en plus le profil à jour). Verify and activate email change using the token sent to the new email address.',
      tags: ['users'],
      summary: 'Verify email change',
      body: {
        type: 'object',
        required: ['token'],
        properties: {
          token: { type: 'string', description: 'Verification token from email' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Email changed successfully' },
                newEmail: { type: 'string', description: 'The new email address' }
              }
            }
          }
        },
        400: {
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', description: 'Invalid or expired token' },
          }
        },
        401: errorResponseSchema,
        403: contactReplacementRefusedSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const body = verifyEmailChangeSchema.parse(request.body);
      const hashedToken = hashToken(body.token);

      // Get user with pending email
      const user = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: {
          ...CONTACT_HOLDER_SELECT,
          pendingEmail: true,
          pendingEmailVerificationToken: true,
          pendingEmailVerificationExpiry: true
        }
      });

      if (!user) {
        return sendNotFound(reply, 'User not found');
      }

      if (!user.pendingEmail || !user.pendingEmailVerificationToken) {
        return sendBadRequest(reply, 'No pending email change');
      }

      // Verify token
      const pending = readPendingSecret(user.pendingEmailVerificationToken);
      if (!comparerEnTempsConstant(pending.hash, hashedToken)) {
        return sendBadRequest(reply, 'Invalid verification token');
      }

      // Check expiry
      if (user.pendingEmailVerificationExpiry && user.pendingEmailVerificationExpiry < new Date()) {
        return sendBadRequest(reply, 'Verification token has expired');
      }

      if (isEmailDomainRefused(user.pendingEmail)) {
        return sendEmailDomainNotAllowed(reply);
      }

      // Check if the pending email is still available (in case it was taken by another user since)
      const existingUser = await fastify.prisma.user.findFirst({
        where: {
          email: {
            equals: user.pendingEmail,
            mode: 'insensitive'
          },
          id: { not: userId }
        }
      });

      if (existingUser) {
        return sendBadRequest(reply, 'This email address is no longer available');
      }

      const verdict = await admitContactReplacement(fastify.prisma, {
        channel: 'email', holder: user, sessionId: currentSessionOf(request).sessionId, pendingProof: pending.proof
      });
      if (verdict.kind !== 'admitted') {
        return sendContactReplacementRefusal(reply, verdict, { channel: 'email', language: recipientLanguage(user, 'fr') });
      }

      const activation = await activateContactChange(
        { prisma: fastify.prisma, notifications: fastify.notificationService },
        { channel: 'email', holder: user, value: user.pendingEmail, storedSecret: user.pendingEmailVerificationToken, proof: verdict.proof, language: recipientLanguage(user, 'fr') }
      );
      if (activation.kind !== 'activated') return sendContactRequestRefusal(reply, 'email', activation.kind);

      logger.info(`[EMAIL_CHANGE] Email changed successfully for user ${userId}`, { email: user.pendingEmail });

      return sendSuccess(reply, {
        message: 'Email changed successfully',
        newEmail: user.pendingEmail
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        return sendBadRequest(reply, error.issues[0]?.message || 'Invalid data');
      }

      logError(fastify.log, 'Verify email change error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}

/**
 * POST /users/me/resend-email-change-verification - Renvoie l'email de vérification du changement
 */
export async function resendEmailChangeVerification(fastify: FastifyInstance) {
  fastify.post('/users/me/resend-email-change-verification', {
    onRequest: [depreciee(ANNONCE_CONTACT_CHANGE.resendEmail), fastify.authenticate],
    config: { rateLimit: createContactChangeRateLimitConfig('resend') },
    schema: {
      description: 'Ancienne adresse, dépréciée au profit de POST /users/me/contact-changes/email/resend. Resend verification email for pending email change. Generates a new token and sends to the pending email address.',
      tags: ['users'],
      summary: 'Resend email change verification',
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Verification email resent' },
                pendingEmail: { type: 'string', description: 'The email address awaiting verification' }
              }
            }
          }
        },
        400: {
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', description: 'No pending email change' },
          }
        },
        401: errorResponseSchema,
        429: {
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', description: 'Rate limit exceeded' },
          }
        },
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;

      // Get user with pending email
      const user = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          displayName: true,
          ...RECIPIENT_LANG_SELECT,
          pendingEmail: true,
          pendingEmailVerificationToken: true,
          pendingEmailVerificationExpiry: true
        }
      });

      if (!user) {
        return sendNotFound(reply, 'User not found');
      }

      if (!user.pendingEmail) {
        return sendBadRequest(reply, 'No pending email change');
      }

      // Rate limiting: Check if we sent an email in the last minute.
      //
      // #4184 c.5 — FAIL-CLOSED. La lecture était nue : une panne du cache
      // faisait lever, la route rendait 500 sans envoyer — mais toute lecture
      // qui ne rend RIEN laissait passer, et la panne du gardien devenait
      // l'absence de garde sur un envoi d'e-mails en boucle. Un limiteur qu'on
      // ne peut pas interroger REFUSE : le coût est un renvoi différé d'une
      // minute, contre un envoi non borné vers une adresse choisie.
      const cacheStore = getCacheStore();
      const rateLimitKey = `resend-email-change:${userId}`;
      let lastSent: string | null;
      try {
        lastSent = await cacheStore.get(rateLimitKey);
      } catch {
        return sendError(reply, 429, 'Verification service temporarily unavailable, please retry shortly');
      }

      if (lastSent) {
        const secondsRemaining = Math.ceil((parseInt(lastSent) + 60000 - Date.now()) / 1000);
        if (secondsRemaining > 0) {
          return sendError(reply, 429, `Please wait ${secondsRemaining} seconds before resending`);
        }
      }

      // Generate new verification token
      const { raw: verificationToken, hash: verificationTokenHash } = generateVerificationToken();
      const tokenExpiryHours = 24;
      const verificationExpiry = new Date(Date.now() + tokenExpiryHours * 60 * 60 * 1000);

      // La preuve donnée à la demande vaut pour son renvoi, et pour elle seule
      const renewed = await renewContactRequest(
        fastify.prisma,
        { channel: 'email', userId, value: user.pendingEmail, storedSecret: user.pendingEmailVerificationToken },
        { secret: markPendingSecret(readPendingSecret(user.pendingEmailVerificationToken).proof, verificationTokenHash), expiresAt: verificationExpiry }
      );
      if (!renewed) return sendContactRequestRefusal(reply, 'email', 'request-gone');

      // Set rate limit
      await cacheStore.set(rateLimitKey, Date.now().toString(), 60);

      // Send verification email
      const { EmailService } = await import('../../services/EmailService');
      const emailService = new EmailService();
      const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
      const verificationLink = emailSecretLink({ base: frontendUrl, path: '/settings/verify-email-change', secret: { token: verificationToken } });

      await emailService.sendEmailChangeVerification({
        to: user.pendingEmail,
        name: user.displayName || `${user.firstName} ${user.lastName}`,
        verificationLink,
        expiryHours: tokenExpiryHours,
        language: recipientLanguage(user, 'fr')
      });

      logger.info(`[EMAIL_CHANGE] Verification email resent for user ${userId}`, { email: user.pendingEmail });

      return sendSuccess(reply, {
        message: 'Verification email resent',
        pendingEmail: user.pendingEmail
      });

    } catch (error: unknown) {
      logError(fastify.log, 'Resend email change verification error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}

/**
 * POST /users/me/change-phone - Initie le changement de téléphone
 */
export async function initiatePhoneChange(fastify: FastifyInstance) {
  fastify.post('/users/me/change-phone', {
    onRequest: [depreciee(ANNONCE_CONTACT_CHANGE.changePhone), fastify.authenticate],
    config: { rateLimit: createContactChangeRateLimitConfig('initiate') },
    preHandler: optionalPasswordConfirmGuard(fastify.redis ?? undefined),
    schema: {
      description: 'Ancienne adresse, dépréciée au profit de POST /users/me/contact-changes ({ channel: "phone" }), qui exige en plus le mot de passe courant. Initiate phone number change. Sends SMS verification code to the new phone number. The phone change only takes effect after verification.',
      tags: ['users'],
      summary: 'Initiate phone change',
      body: {
        type: 'object',
        required: ['newPhoneNumber'],
        properties: {
          newPhoneNumber: { type: 'string', description: 'New phone number (E.164 format recommended)' },
          currentPassword: CURRENT_PASSWORD_PROPERTY
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Verification code sent to new number' },
                pendingPhoneNumber: { type: 'string', description: 'The new phone number awaiting verification' }
              }
            }
          }
        },
        400: {
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', description: 'Phone number already in use or invalid' },
          }
        },
        401: errorResponseSchema,
        403: contactReplacementRefusedSchema,
        429: errorResponseSchema,
        500: errorResponseSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const body = changePhoneSchema.parse(request.body);
      const newPhoneNumber = normalizePhoneNumber(body.newPhoneNumber);

      // Get current user
      const user = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: CONTACT_HOLDER_SELECT
      });

      if (!user) {
        return sendNotFound(reply, 'User not found');
      }

      // Check if new phone is same as current
      if (user.phoneNumber && newPhoneNumber === user.phoneNumber) {
        return sendBadRequest(reply, 'New phone number must be different from current number');
      }

      const verdict = await admitContactReplacement(fastify.prisma, {
        channel: 'phone', holder: user, sessionId: currentSessionOf(request).sessionId, currentPassword: body.currentPassword
      });
      if (verdict.kind !== 'admitted') {
        return sendContactReplacementRefusal(reply, verdict, { channel: 'phone', language: recipientLanguage(user, 'fr') });
      }

      // Check if new phone is already in use by another user
      const existingUser = await fastify.prisma.user.findFirst({
        where: {
          phoneNumber: newPhoneNumber,
          id: { not: userId }
        }
      });

      if (existingUser) {
        return sendBadRequest(reply, 'This phone number is already in use');
      }

      // Plafond par VALEUR CIBLE (#4341, point 2) — protège aussi cette
      // ancienne adresse, alias vivant de `POST /contact-changes`.
      const plafondCible = await verifierPlafondValeurCible('phone', newPhoneNumber);
      if (!plafondCible.autorise) {
        return sendError(reply, 429, 'Trop de demandes de changement vers ce numéro. Veuillez patienter.');
      }

      // Generate verification code
      const code = generatePhoneCode();
      const hashedCode = hashToken(code);
      const codeExpiry = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

      // Store pending phone with verification code
      await fastify.prisma.user.update({
        where: { id: userId },
        data: {
          pendingPhoneNumber: newPhoneNumber,
          pendingPhoneVerificationCode: markPendingSecret(verdict.proof, hashedCode),
          pendingPhoneVerificationExpiry: codeExpiry
        }
      });

      // Send SMS code to the NEW phone number
      const smsResult = await smsService.sendVerificationCode(newPhoneNumber, code);

      if (!smsResult.success) {
        logger.error('[PHONE_CHANGE] Failed to send SMS', smsResult.error);
        return sendInternalError(reply, 'Failed to send verification code');
      }

      logger.info(`[PHONE_CHANGE] Verification code sent for user ${userId} via ${smsResult.provider}`, { phoneNumber: newPhoneNumber });

      return sendSuccess(reply, {
        message: 'Verification code sent to new number',
        pendingPhoneNumber: newPhoneNumber
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        return sendBadRequest(reply, error.issues[0]?.message || 'Invalid data');
      }

      logError(fastify.log, 'Initiate phone change error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}

/**
 * POST /users/me/verify-phone-change - Vérifie et active le changement de téléphone
 */
export async function verifyPhoneChange(fastify: FastifyInstance) {
  fastify.post('/users/me/verify-phone-change', {
    onRequest: [depreciee(ANNONCE_CONTACT_CHANGE.verifyPhone), fastify.authenticate],
    config: { rateLimit: createContactChangeRateLimitConfig('verify') },
    schema: {
      description: 'Ancienne adresse, dépréciée au profit de POST /users/me/contact-changes/phone/verify (qui rend en plus le profil à jour). Verify and activate phone number change using the SMS code sent to the new number.',
      tags: ['users'],
      summary: 'Verify phone change',
      body: {
        type: 'object',
        required: ['code'],
        properties: {
          code: { type: 'string', minLength: 6, maxLength: 6, description: '6-digit verification code from SMS' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean', example: true },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string', example: 'Phone number changed successfully' },
                newPhoneNumber: { type: 'string', description: 'The new phone number' }
              }
            }
          }
        },
        400: {
          ...errorResponseSchema,
          properties: {
            ...errorResponseSchema.properties,
            error: { type: 'string', description: 'Invalid or expired code' },
          }
        },
        401: errorResponseSchema,
        403: contactReplacementRefusedSchema,
        500: errorResponseSchema,
        503: phoneCheckUnavailableSchema
      }
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authContext = (request as AuthenticatedRequest).authContext;
      if (!authContext || !authContext.isAuthenticated || !authContext.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required');
      }

      const userId = authContext.userId;
      const body = verifyPhoneChangeSchema.parse(request.body);
      const hashedCode = hashToken(body.code);

      // Get user with pending phone
      const user = await fastify.prisma.user.findUnique({
        where: { id: userId },
        select: {
          ...CONTACT_HOLDER_SELECT,
          pendingPhoneNumber: true,
          pendingPhoneVerificationCode: true,
          pendingPhoneVerificationExpiry: true
        }
      });

      if (!user) {
        return sendNotFound(reply, 'User not found');
      }

      if (!user.pendingPhoneNumber || !user.pendingPhoneVerificationCode) {
        return sendBadRequest(reply, 'No pending phone change');
      }

      // Verify code — comparaison à TEMPS CONSTANT (#4184 c.4), désormais
      // partagée via `comparerEnTempsConstant` (#4341) : la vérification
      // unifiée `POST /contact-changes/:channel/verify` l'appelle aussi, pour
      // l'e-mail ET le téléphone.
      const pending = readPendingSecret(user.pendingPhoneVerificationCode);
      const codeJuste = comparerEnTempsConstant(pending.hash, hashedCode);

      if (!codeJuste) {
        const { plafondAtteint } = await compterEssaiRate(userId);

        if (plafondAtteint) {
          // Le verdict s'écrit LÀ OÙ IL DURE — voir `compterEssaiRate`.
          await fastify.prisma.user.update({
            where: { id: userId },
            data: {
              pendingPhoneNumber: null,
              pendingPhoneVerificationCode: null,
              pendingPhoneVerificationExpiry: null
            }
          });
          await oublierEssais(userId);
          logger.warn(`[PHONE_CHANGE] essais epuises, demande annulee pour ${userId}`);
          return sendError(reply, 429, 'Too many invalid codes. The phone change request has been cancelled.');
        }

        return sendBadRequest(reply, 'Invalid verification code');
      }

      // Check expiry
      if (user.pendingPhoneVerificationExpiry && user.pendingPhoneVerificationExpiry < new Date()) {
        return sendBadRequest(reply, 'Verification code has expired');
      }

      // Check if the pending phone is still available
      const existingUser = await fastify.prisma.user.findFirst({
        where: {
          phoneNumber: user.pendingPhoneNumber,
          id: { not: userId }
        }
      });

      if (existingUser) {
        return sendBadRequest(reply, 'This phone number is no longer available');
      }

      const verdict = await admitContactReplacement(fastify.prisma, {
        channel: 'phone', holder: user, sessionId: currentSessionOf(request).sessionId, pendingProof: pending.proof
      });
      if (verdict.kind !== 'admitted') {
        return sendContactReplacementRefusal(reply, verdict, { channel: 'phone', language: recipientLanguage(user, 'fr') });
      }

      const activation = await activateContactChange(
        { prisma: fastify.prisma, notifications: fastify.notificationService },
        { channel: 'phone', holder: user, value: user.pendingPhoneNumber, storedSecret: user.pendingPhoneVerificationCode, proof: verdict.proof, language: recipientLanguage(user, 'fr') }
      );
      if (activation.kind !== 'activated') return sendContactRequestRefusal(reply, 'phone', activation.kind, recipientLanguage(user, 'fr'));

      await oublierEssais(userId);

      logger.info(`[PHONE_CHANGE] Phone changed successfully for user ${userId}`, { phoneNumber: user.pendingPhoneNumber });

      return sendSuccess(reply, {
        message: 'Phone number changed successfully',
        newPhoneNumber: user.pendingPhoneNumber
      });

    } catch (error: unknown) {
      if (error instanceof z.ZodError) {
        return sendBadRequest(reply, error.issues[0]?.message || 'Invalid data');
      }

      logError(fastify.log, 'Verify phone change error:', error);
      return sendInternalError(reply, 'Internal server error');
    }
  });
}
