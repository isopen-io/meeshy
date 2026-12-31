import { FastifyInstance } from 'fastify';
import crypto from 'crypto';
import { EmailService } from '../../services/EmailService';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { UnifiedAuthRequest } from '../../middleware/auth';
import { validateBody, validateQuery } from '../../validation/helpers.js';
import { DeleteAccountBodySchema, OpenAccountDeletionBodySchema, TokenQuerySchema } from '../../validation/delete-account-schemas.js';
import { verifyPassword } from '../../utils/password-hash.js';
import { passwordConfirmGuard } from '../../utils/password-confirm-guard';
import { sendSuccess, sendBadRequest, sendUnauthorized, sendNotFound, sendConflict, sendInternalError } from '../../utils/response.js';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { RECIPIENT_LANG_SELECT, recipientLanguage } from '../../utils/recipient-language';
import { buildDeletionPageUrl } from '../../utils/email-secret-link';
import { withdrawRitualSharesOfUser } from '../../services/relations/ritualShareWithdrawal';
import { returnWithOwnNumber } from '../../services/auth/returning-number';

const logger = enhancedLogger.child({ module: 'DeleteAccount' });

/** 72 h — la durée de vie d'un lien de confirmation (#4183). */
export const TOKEN_TTL_MS = 72 * 60 * 60 * 1000;

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export { buildDeletionPageUrl };

export async function deleteAccountRoutes(fastify: FastifyInstance) {

  // ============================================================
  // DELETE /delete-account — Initiate deletion (authenticated)
  // ============================================================
  fastify.delete(
    '/delete-account',
    {
      preValidation: [fastify.authenticate],
      preHandler: [validateBody(DeleteAccountBodySchema)],
      schema: {
        description: 'Initiate account deletion with email confirmation',
        tags: ['me', 'account'],
        summary: 'Request account deletion',
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  message: { type: 'string' }
                }
              }
            }
          },
          400: errorResponseSchema,
          401: errorResponseSchema,
          409: errorResponseSchema,
          500: errorResponseSchema
        }
      }
    },
    async (request, reply) => {
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;

      if (!authContext?.isAuthenticated || !authContext?.registeredUser || !authContext.userId) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { confirmationPhrase } = request.body as { confirmationPhrase: string };

      if (confirmationPhrase !== 'SUPPRIMER MON COMPTE') {
        return sendBadRequest(reply, 'Phrase de confirmation incorrecte', { code: 'INVALID_CONFIRMATION' });
      }

      try {
        const userId = authContext.userId;

        const activeRequest = await fastify.prisma.accountDeletionRequest.findFirst({
          where: {
            userId,
            status: { in: ['PENDING_EMAIL_CONFIRMATION', 'CONFIRMED'] }
          }
        });

        if (activeRequest) {
          return sendConflict(reply, 'Une demande de suppression est deja en cours', { code: 'ALREADY_PENDING' });
        }

        const expiredRequests = await fastify.prisma.accountDeletionRequest.count({
          where: { userId, status: 'GRACE_PERIOD_EXPIRED' }
        });
        if (expiredRequests > 0) {
          // #14924 — le compte revient : une purge de fin de grâce en panne ne lui rend aucun partage du rituel.
          await withdrawRitualSharesOfUser(fastify.prisma, { userId });
          await returnWithOwnNumber(fastify.prisma, userId, (number) => fastify.prisma.$transaction([
            fastify.prisma.accountDeletionRequest.updateMany({
              where: { userId, status: 'GRACE_PERIOD_EXPIRED' },
              data: { status: 'CANCELLED', cancelledAt: new Date(), confirmTokenHash: 'revoked', cancelTokenHash: 'revoked' }
            }),
            fastify.prisma.user.update({
              where: { id: userId },
              data: { isActive: true, deletedAt: null, ...number }
            })
          ]));
        }

        const confirmToken = crypto.randomBytes(32).toString('base64url');
        const cancelToken = crypto.randomBytes(32).toString('base64url');
        const confirmTokenHash = hashToken(confirmToken);
        const cancelTokenHash = hashToken(cancelToken);

        await fastify.prisma.accountDeletionRequest.create({
          data: {
            userId,
            status: 'PENDING_EMAIL_CONFIRMATION',
            confirmTokenHash,
            cancelTokenHash,
            // Un lien de courriel MEURT. Sans cette date, le jeton reçu il y a
            // six mois ouvrait encore la suppression du compte (#4183).
            tokenExpiresAt: new Date(Date.now() + TOKEN_TTL_MS),
            // #19802 / #19900 — `lastReminderAt` N'EST PAS POSÉE, ET C'EST
            // DÉLIBÉRÉ. L'audit adversarial du cycle 184 a lu la passe de
            // rappels de bout en bout : son statut cible, `GRACE_PERIOD_EXPIRED`,
            // est écrit par l'étape qui PURGE et ANONYMISE le compte, dans la
            // même itération. Poser la clé ici allumerait donc, pour chaque
            // demande, un courriel hebdomadaire PERPÉTUEL (aucun plafond sur
            // `reminderCount`, et rien ne fait sortir une ligne de ce statut),
            // adressé à `…@deleted.meeshy.invalid` — l'adresse que
            // l'anonymisation écrit, non vide, donc que la garde `if (!user?.email)`
            // ne retient pas — avec deux liens déjà expirés (le rappel tourne
            // les jetons sans rafraîchir `tokenExpiresAt`, et la grâce dure
            // 30 jours pour un TTL de 72 h).
            //
            // L'ÉGALITÉ NUE DU BALAYAGE EST DONC CE QUI TIENT CETTE PASSE
            // INERTE, et elle doit le rester jusqu'à ce que la passe soit
            // revue (statut visé, plafond, TTL, exclusion des comptes purgés).
            // C'est une décision du porteur : elle écrit à de vraies personnes
            // depuis le domaine d'envoi de production (#19900).
          }
        });

        const user = await fastify.prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, displayName: true, firstName: true, ...RECIPIENT_LANG_SELECT }
        });

        if (user?.email) {
          const emailService = new EmailService();
          const name = user.displayName || user.firstName || 'Utilisateur';
          const confirmLink = buildDeletionPageUrl('confirm', confirmToken);
          const cancelLink = buildDeletionPageUrl('cancel', cancelToken);

          await emailService.sendAccountDeletionConfirmEmail({
            to: user.email,
            name,
            confirmLink,
            cancelLink,
            language: recipientLanguage(user, 'en'),
          });

          logger.info(`[DeleteAccount] Confirmation email sent to user=${userId}`);
        }

        return sendSuccess(reply, { message: 'Un email de confirmation a ete envoye a votre adresse' });
      } catch (error) {
        logger.error('[DeleteAccount] Failed to initiate deletion:', error);
        return sendInternalError(reply, 'Erreur lors de la demande de suppression', { code: 'INTERNAL_ERROR' });
      }
    }
  );


  // ============================================================
  // POST /account/deletion — ouvrir une demande (authentifié, S3)
  // ============================================================
  //
  // Remplace `DELETE /delete-account`, qui portait trois défauts (#4183) :
  //   · elle RÉACTIVAIT un compte désactivé avant d'ouvrir la demande — le
  //     compte revenait à la vie à l'instant où son propriétaire demandait sa
  //     suppression ;
  //   · elle annonçait « un e-mail a été envoyé » à un compte SANS adresse, en
  //     ouvrant tout de même la demande : celle-ci restait bloquée en
  //     `PENDING_EMAIL_CONFIRMATION` pour toujours, et le 409 « déjà en cours »
  //     interdisait d'en rouvrir une. Le compte devenait insupprimable, en
  //     silence ;
  //   · elle n'exigeait aucune ré-authentification : un jeton volé ouvrait la
  //     suppression.
  fastify.post(
    '/account/deletion',
    {
      preValidation: [fastify.authenticate],
      preHandler: [passwordConfirmGuard(fastify.redis ?? undefined), validateBody(OpenAccountDeletionBodySchema)],
      schema: {
        description: 'Open an account-deletion request. Requires the current password (#4183).',
        tags: ['me', 'account'],
        summary: 'Open an account deletion request',
        body: {
          type: 'object',
          required: ['confirmationPhrase', 'currentPassword'],
          properties: {
            confirmationPhrase: { type: 'string' },
            currentPassword: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  message: { type: 'string' },
                  tokenExpiresAt: { type: 'string' },
                },
              },
            },
          },
          // Les cinq REFUS que ce gestionnaire sert, et rien d'autre. Un statut
          // non déclaré échappe entièrement à `fast-json-stringify` (mesuré :
          // Fastify 5 retombe sur `JSON.stringify`, qui ne retire RIEN) — c'est
          // l'asymétrie de #4689, et la seule façon de la fermer est de déclarer
          // le statut, jamais d'espérer que l'enveloppe reste propre. Le 404 est
          // arrivé avec le compte introuvable ; le 401 reste servi par la garde
          // de session ci-dessous.
          400: errorResponseSchema,
          401: errorResponseSchema,
          404: errorResponseSchema,
          409: errorResponseSchema,
          429: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      // Le SEUL 401 que cette route sert encore : « je ne sais pas qui tu es ».
      // Les deux autres refus (compte absent, mot de passe faux) répondent à une
      // question qui n'est pas celle de l'identité, et ont donc quitté ce statut.
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      const { currentPassword } = request.body as { currentPassword: string };
      const userId = authContext.userId;

      try {
        const compte = await fastify.prisma.user.findUnique({
          where: { id: userId },
          select: { email: true, password: true, displayName: true, firstName: true, ...RECIPIENT_LANG_SELECT },
        });

        // 404, et non 401 : la SESSION est valide — `fastify.authenticate` vient
        // de la résoudre — c'est la LIGNE qui manque. Le seul chemin qui mène
        // ici est une authentification servie par le cache d'auth (5 min) pour
        // un compte purgé entre-temps, ou une lecture servie par un secondaire
        // en retard sur le jeu de réplicas. Le second cas se lit `null` pour un
        // compte parfaitement vivant : rendre 401 y ferait DÉCONNECTER quelqu'un
        // sur une lecture qui ne prouve rien (c'est le verdict `unknown` de
        // `NotificationService.messageLiveness`, pas le verdict `gone`).
        //
        // MESURÉ : les trois routes SŒURS de ré-authentification du dépôt rendent
        // toutes 404 sur cette même condition — `PATCH /users/me/password` et
        // `PATCH /users/me/username` (`routes/users/profile-credentials.ts:81`,
        // `:209`) et `POST /users/me/contact-changes` (`routes/users/contact-changes.ts:142`),
        // toutes trois `sendNotFound(reply, 'User not found')`. Cette route était
        // la seule des quatre à répondre 401.
        if (!compte) {
          return sendNotFound(reply, 'Compte introuvable', { code: 'ACCOUNT_NOT_FOUND' });
        }

        // 400, et non 401 : « je sais très bien qui tu es, c'est ton mot de passe
        // qui est faux ». Un 401 sur une session VALIDE fait entrer la route dans
        // la famille « session expirée » de toutes les piles clientes (#4811).
        //
        // MESURÉ côté iOS, et le coût n'est pas cosmétique :
        // `APIClient.mapUnauthorized` (`packages/MeeshySDK/…/Networking/APIClient.swift:307`)
        // rend `.sessionExpired` pour tout 401 dont l'adresse n'est pas de type
        // `credentials` ; `MeEndpoint.accountDeletion` prend le défaut `.bearer`
        // (`MeeshyEndpoint.swift:52`). Le 401 partait donc dans la branche
        // rafraîchir → rejouer → `handleUnauthorized()` (`APIClient.swift:740-782`) :
        // **saisir un mauvais mot de passe pour supprimer son compte déconnectait
        // l'utilisateur**, en rejouant au passage la requête une seconde fois.
        // Android tient la même règle (`TokenRefreshPolicy.mapUnauthorized`,
        // `JwtExpiry.kt:155` — seul `/auth/login*` échappe au teardown).
        //
        // 400 plutôt que le 403 proposé par #4811, pour deux raisons mesurées :
        //   · 403 dit « interdit », ce qui décrit un DROIT qui manque, jamais une
        //     preuve qu'on n'a pas su fournir ;
        //   · les trois routes sœurs ci-dessus rendent déjà 400
        //     (`sendBadRequest(reply, 'Current password is incorrect')`). 403 aurait
        //     forké une quatrième réponse pour une condition identique ; 400 aligne
        //     les quatre. Les deux sortent également la route du chemin
        //     401 → refresh → teardown, donc sans liste d'exceptions par client.
        //
        // Le CODE reste `INVALID_PASSWORD` : mesuré, aucun client des quatre
        // surfaces (`apps/web`, `apps/web-v2`, `packages/MeeshySDK` + `apps/ios`,
        // `apps/android`) ne le lit — changer le statut ne peut donc casser aucun
        // branchement existant — et il reste le discriminant nommable pour celui
        // qui voudra distinguer ce 400 d'un 400 de validation.
        const motDePasseValide = await verifyPassword(currentPassword, compte.password);
        if (!motDePasseValide) {
          return sendBadRequest(reply, 'Mot de passe incorrect', { code: 'INVALID_PASSWORD' });
        }

        // Le refus EXPLICITE, avant toute écriture. Ouvrir la demande sans
        // pouvoir envoyer le courriel qui la confirme fabrique un compte
        // insupprimable.
        if (!compte.email) {
          return sendConflict(
            reply,
            'Aucune adresse e-mail n’est associée à ce compte : la suppression ne peut pas être confirmée.',
            { code: 'NO_EMAIL', message: 'Ajoutez et vérifiez une adresse e-mail avant de demander la suppression.' }
          );
        }

        const demandeActive = await fastify.prisma.accountDeletionRequest.findFirst({
          where: { userId, status: { in: ['PENDING_EMAIL_CONFIRMATION', 'CONFIRMED'] } },
        });

        if (demandeActive) {
          return sendConflict(reply, 'Une demande de suppression est déjà en cours', { code: 'ALREADY_PENDING' });
        }

        const confirmToken = crypto.randomBytes(32).toString('base64url');
        const cancelToken = crypto.randomBytes(32).toString('base64url');
        const tokenExpiresAt = new Date(Date.now() + TOKEN_TTL_MS);

        await fastify.prisma.accountDeletionRequest.create({
          data: {
            userId,
            status: 'PENDING_EMAIL_CONFIRMATION',
            confirmTokenHash: hashToken(confirmToken),
            cancelTokenHash: hashToken(cancelToken),
            tokenExpiresAt,
            // #19802 / #19900 — `lastReminderAt` n'est pas posée ici non plus,
            // pour la raison écrite à la route sœur ci-dessus : la poser
            // allumerait une passe dont le premier envoi part la nuit où le
            // compte est détruit.
          },
        });

        // Aucune réanimation ici, contrairement à la route remplacée : un
        // compte désactivé qui demande sa suppression reste désactivé.

        const emailService = new EmailService();
        await emailService.sendAccountDeletionConfirmEmail({
          to: compte.email,
          name: compte.displayName || compte.firstName || 'Utilisateur',
          confirmLink: buildDeletionPageUrl('confirm', confirmToken),
          cancelLink: buildDeletionPageUrl('cancel', cancelToken),
          language: recipientLanguage(compte, 'en'),
        });

        logger.info(`[Deletion] demande ouverte user=${userId}`);

        return sendSuccess(reply, {
          message: 'Un e-mail de confirmation a été envoyé à votre adresse',
          tokenExpiresAt: tokenExpiresAt.toISOString(),
        });
      } catch (error) {
        logger.error('[Deletion] ouverture impossible', error as Error);
        return sendInternalError(reply, 'Erreur lors de la demande de suppression', { code: 'INTERNAL_ERROR' });
      }
    }
  );

  // ============================================================
  // GET /account/deletion — l'état de la demande (authentifié)
  // ============================================================
  //
  // iOS jetait ce message faute de route pour le lire : l'application ne
  // pouvait pas dire « votre compte sera supprimé le … », ni offrir d'annuler
  // depuis l'app (#4183).
  fastify.get(
    '/account/deletion',
    {
      preValidation: [fastify.authenticate],
      schema: {
        description: 'Read the current account-deletion request, if any.',
        tags: ['me', 'account'],
        summary: 'Get account deletion status',
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              data: {
                type: 'object',
                properties: {
                  status: { type: 'string', nullable: true },
                  confirmedAt: { type: 'string', nullable: true },
                  gracePeriodEndsAt: { type: 'string', nullable: true },
                  canCancelUntil: { type: 'string', nullable: true },
                },
              },
            },
          },
          401: errorResponseSchema,
          500: errorResponseSchema,
        },
      },
    },
    async (request, reply) => {
      const authContext = (request as unknown as UnifiedAuthRequest).authContext;
      if (!authContext?.isAuthenticated || !authContext?.registeredUser) {
        return sendUnauthorized(reply, 'Authentication required', { code: 'UNAUTHORIZED' });
      }

      try {
        const demande = await fastify.prisma.accountDeletionRequest.findFirst({
          where: {
            userId: authContext.userId,
            status: { in: ['PENDING_EMAIL_CONFIRMATION', 'CONFIRMED', 'GRACE_PERIOD_EXPIRED'] },
          },
          orderBy: { createdAt: 'desc' },
        });

        // Un état VIDE, jamais un 404 : « je n'ai pas de demande en cours » est
        // une réponse, pas une absence de ressource.
        if (!demande) {
          return sendSuccess(reply, {
            status: null,
            confirmedAt: null,
            gracePeriodEndsAt: null,
            canCancelUntil: null,
          });
        }

        return sendSuccess(reply, {
          status: demande.status,
          confirmedAt: demande.confirmedAt?.toISOString() ?? null,
          gracePeriodEndsAt: demande.gracePeriodEndsAt?.toISOString() ?? null,
          canCancelUntil: demande.gracePeriodEndsAt?.toISOString() ?? null,
        });
      } catch (error) {
        logger.error('[Deletion] lecture de l’état impossible', error as Error);
        return sendInternalError(reply, 'Erreur lors de la lecture de la demande', { code: 'INTERNAL_ERROR' });
      }
    }
  );

  // ============================================================
  // Les trois anciens liens de courriel — désormais INERTES (#4183)
  // ============================================================
  //
  // `GET /delete-account/confirm` écrivait `status: 'CONFIRMED'` et
  // `gracePeriodEndsAt` à J+90. Une MUTATION destructrice déclenchée par une
  // requête que n'importe quoi peut émettre : antivirus de messagerie, Safe
  // Links, pré-chargeur du navigateur. Qui lançait la suppression puis se
  // ravisait et ne cliquait rien croyait avoir tout arrêté — et aucun courriel
  // n'est émis entre la confirmation et l'expiration, donc rien ne l'aurait
  // prévenu. Quatre-vingt-dix jours plus tard, son compte était désactivé.
  //
  // Le tirage n'était pas un coup de dé unique : le rappel hebdomadaire porte
  // LES DEUX liens, et l'ordre de visite du scanner décidait de l'issue,
  // toutes les semaines.
  //
  // Elles sont CONSERVÉES, et non supprimées : les courriels déjà envoyés
  // portent ces adresses, et une période de grâce dure quatre-vingt-dix jours.
  // Elles ne font plus que rediriger vers la page qui DIT la conséquence et
  // fait le `POST` au clic — c'est le clic humain qui devient le consentement.
  const REDIRECTIONS: ReadonlyArray<{ chemin: string; action: 'confirm' | 'cancel' | 'purge' }> = [
    { chemin: '/delete-account/confirm', action: 'confirm' },
    { chemin: '/delete-account/cancel', action: 'cancel' },
    { chemin: '/delete-account/delete-now', action: 'purge' },
  ];

  for (const { chemin, action } of REDIRECTIONS) {
    fastify.get(
      chemin,
      {
        preHandler: [validateQuery(TokenQuerySchema)],
        schema: {
          description: 'Legacy email link — redirects to the confirmation page. Performs NO mutation (see #4183).',
          tags: ['me', 'account'],
          deprecated: true,
        }
      },
      async (request, reply) => {
        const { token } = request.query as { token: string };
        return reply.redirect(buildDeletionPageUrl(action, token), 302);
      }
    );
  }
}
