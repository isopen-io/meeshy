/**
 * Routes pour l'authentification à deux facteurs (2FA)
 *
 * Endpoints:
 * - GET  /auth/2fa/status         - Obtenir le statut 2FA de l'utilisateur
 * - POST /auth/2fa/setup          - Démarrer la configuration 2FA (génère QR code)
 * - POST /auth/2fa/enable         - Activer le 2FA (vérifie le premier code)
 * - POST /auth/2fa/disable        - Désactiver le 2FA
 * - POST /auth/2fa/verify         - Vérifier un code 2FA POUR UNE SESSION DÉJÀ
 *                                   OUVERTE (exige `fastify.authenticate`, un JWT
 *                                   de session ; ne rend jamais de credentials).
 *                                   PAS la route de complétion de login : celle-ci
 *                                   est publique et vit dans `routes/auth/login.ts`
 *                                   sous `POST /auth/login/2fa` (#4419 — le client
 *                                   web appelait par erreur CETTE route-ci avec le
 *                                   jeton temporaire de login en en-tête
 *                                   `Authorization`, que `fastify.authenticate`
 *                                   rejette structurellement : ce jeton n'est pas
 *                                   un JWT).
 * - POST /auth/2fa/backup-codes   - Régénérer les codes de secours
 * - POST /auth/2fa/cancel         - Annuler la configuration en cours
 */

import { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import { TwoFactorService } from '../services/TwoFactorService';
import { announceTotpSealing } from '../services/auth/totp-secret';
import { validateBody } from '../validation/helpers.js';
import { EnableBodySchema, DisableBodySchema, VerifyBodySchema, BackupCodesBodySchema } from '../validation/two-factor-schemas.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { sendSuccess, sendInternalError, sendBadRequest } from '../utils/response';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { createTwoFactorAccountRateLimiter } from '../utils/rate-limiter.js';
import { passwordConfirmGuard } from '../utils/password-confirm-guard';

const logger = enhancedLogger.child({ module: 'TwoFactorRoutes' });

// Request body types
interface EnableBody {
  code: string;
}

interface DisableBody {
  password: string;
  code?: string;
}

interface VerifyBody {
  code: string;
}

interface RegenerateBackupCodesBody {
  code: string;
}

export async function twoFactorRoutes(fastify: FastifyInstance) {
  const twoFactorService = new TwoFactorService(fastify.prisma);
  announceTotpSealing();
  // Vérifier un code et régénérer les codes de secours étaient sans plafond :
  // un jeton volé permettait de deviner un code TOTP sans limite (#4138).
  const twoFactorAccountRateLimiter = createTwoFactorAccountRateLimiter(fastify.redis ?? undefined);

  // ==================== GET /auth/2fa/status ====================
  fastify.get('/status', {
    schema: {
      description: 'Get the 2FA status for the authenticated user',
      tags: ['auth', '2fa'],
      summary: 'Get 2FA status',
      response: {
        200: {
          description: '2FA status retrieved successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                enabled: { type: 'boolean', description: 'Whether 2FA is enabled' },
                enabledAt: { type: 'string', format: 'date-time', nullable: true, description: 'When 2FA was enabled' },
                hasBackupCodes: { type: 'boolean', description: 'Whether backup codes exist' },
                backupCodesCount: { type: 'number', description: 'Number of remaining backup codes' }
              }
            }
          }
        },
        401: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const status = await twoFactorService.getStatus(userId);

      return sendSuccess(reply, status);
    } catch (error) {
      logger.error('2FA status error', error as Error);
      return sendInternalError(reply, 'Erreur lors de la récupération du statut 2FA');
    }
  });

  // ==================== POST /auth/2fa/setup ====================
  fastify.post('/setup', {
    schema: {
      description: 'Start 2FA setup. Returns a QR code and secret for authenticator apps. The setup must be confirmed with /enable endpoint.',
      tags: ['auth', '2fa'],
      summary: 'Start 2FA setup',
      response: {
        200: {
          description: '2FA setup initiated successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                secret: { type: 'string', description: 'Base32 encoded secret for manual entry' },
                qrCodeDataUrl: { type: 'string', description: 'Data URL for QR code image (PNG)' },
                otpauthUrl: { type: 'string', description: 'otpauth:// URL for authenticator apps' }
              }
            }
          }
        },
        400: errorResponseSchema,
        401: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const result = await twoFactorService.setup(userId);

      if (!result.success) {
        return sendBadRequest(reply, result.error);
      }

      return sendSuccess(reply, {
        secret: result.secret,
        qrCodeDataUrl: result.qrCodeDataUrl,
        otpauthUrl: result.otpauthUrl
      });
    } catch (error) {
      logger.error('2FA setup error', error as Error);
      return sendInternalError(reply, 'Erreur lors de la configuration du 2FA');
    }
  });

  // ==================== POST /auth/2fa/enable ====================
  fastify.post<{ Body: EnableBody }>('/enable', {
    schema: {
      description: 'Enable 2FA by verifying the first TOTP code. Returns backup codes that should be stored safely.',
      tags: ['auth', '2fa'],
      summary: 'Enable 2FA',
      response: {
        200: {
          description: '2FA enabled successfully - backup codes returned (save them!)',
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string' },
                backupCodes: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'Backup codes for account recovery (shown only once!)'
                }
              }
            }
          }
        },
        400: errorResponseSchema,
        429: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate],
    preHandler: [twoFactorAccountRateLimiter.middleware(), validateBody(EnableBodySchema)]
  }, async (request: FastifyRequest<{ Body: EnableBody }>, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const { code } = request.body;

      const result = await twoFactorService.enable(userId, code);

      if (!result.success) {
        return sendBadRequest(reply, result.error);
      }

      // Notification sécurité
      const notificationService = fastify.notificationService;
      if (notificationService) {
        notificationService.createTwoFactorNotification({
          recipientUserId: userId,
          enabled: true,
        }).catch((err: unknown) => logger.error('2FA notification error enabled', err as Error));
      }

      return sendSuccess(reply, {
        message: 'Authentification à deux facteurs activée avec succès',
        backupCodes: result.backupCodes
      });
    } catch (error) {
      logger.error('2FA enable error', error as Error);
      return sendInternalError(reply, 'Erreur lors de l\'activation du 2FA');
    }
  });

  // ==================== POST /auth/2fa/disable ====================
  fastify.post<{ Body: DisableBody }>('/disable', {
    schema: {
      description: 'Disable 2FA. Requires password verification and optionally a 2FA code.',
      tags: ['auth', '2fa'],
      summary: 'Disable 2FA',
      response: {
        200: {
          description: '2FA disabled successfully',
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
        429: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate],
    preHandler: [twoFactorAccountRateLimiter.middleware(), passwordConfirmGuard(fastify.redis ?? undefined), validateBody(DisableBodySchema)]
  }, async (request: FastifyRequest<{ Body: DisableBody }>, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const { password, code } = request.body;

      const result = await twoFactorService.disable(userId, password, code);

      if (!result.success) {
        return sendBadRequest(reply, result.error);
      }

      // Notification sécurité
      const notificationService = fastify.notificationService;
      if (notificationService) {
        notificationService.createTwoFactorNotification({
          recipientUserId: userId,
          enabled: false,
        }).catch((err: unknown) => logger.error('2FA notification error disabled', err as Error));
      }

      return sendSuccess(reply, {
        message: 'Authentification à deux facteurs désactivée'
      });
    } catch (error) {
      logger.error('2FA disable error', error as Error);
      return sendInternalError(reply, 'Erreur lors de la désactivation du 2FA');
    }
  });

  // ==================== POST /auth/2fa/verify ====================
  // Exige une session authentifiée (`preValidation: [fastify.authenticate]`
  // ci-dessous) et ne rend jamais de credentials — voir `response.200.data`
  // plus bas (`{ valid, usedBackupCode }` seulement). PAS la route de
  // complétion d'un login en attente de second facteur : celle-ci est
  // publique (`security: []`) et vit dans `routes/auth/login.ts` sous
  // `POST /auth/login/2fa` — seule route qui authentifie le jeton temporaire
  // émis par `POST /auth/login` (`requires2FA: true`) et rend la session
  // complète. (#4419 : le client web visait par erreur CETTE route-ci avec
  // ce jeton temporaire en en-tête `Authorization` — un jeton
  // `crypto.randomBytes`, jamais un JWT, que `fastify.authenticate` rejette
  // structurellement.)
  fastify.post<{ Body: VerifyBody }>('/verify', {
    schema: {
      description: 'Verify a 2FA code. Accepts both TOTP codes (6 digits) and backup codes (8 alphanumeric characters).',
      tags: ['auth', '2fa'],
      summary: 'Verify 2FA code',
      response: {
        200: {
          description: 'Code verified successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                valid: { type: 'boolean' },
                usedBackupCode: { type: 'boolean', description: 'Whether a backup code was used' }
              }
            }
          }
        },
        400: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate],
    preHandler: [twoFactorAccountRateLimiter.middleware(), validateBody(VerifyBodySchema)]
  }, async (request: FastifyRequest<{ Body: VerifyBody }>, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const { code } = request.body;

      const result = await twoFactorService.verify(userId, code);

      if (!result.success) {
        return sendBadRequest(reply, result.error);
      }

      return sendSuccess(reply, {
        valid: true,
        usedBackupCode: result.usedBackupCode || false
      });
    } catch (error) {
      logger.error('2FA verify error', error as Error);
      return sendInternalError(reply, 'Erreur lors de la vérification du code');
    }
  });

  // ==================== POST /auth/2fa/backup-codes ====================
  fastify.post<{ Body: RegenerateBackupCodesBody }>('/backup-codes', {
    schema: {
      description: 'Regenerate backup codes. Requires 2FA verification (TOTP only, not backup code).',
      tags: ['auth', '2fa'],
      summary: 'Regenerate backup codes',
      response: {
        200: {
          description: 'Backup codes regenerated successfully',
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                message: { type: 'string' },
                backupCodes: {
                  type: 'array',
                  items: { type: 'string' },
                  description: 'New backup codes (old codes are now invalid)'
                }
              }
            }
          }
        },
        400: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate],
    preHandler: [twoFactorAccountRateLimiter.middleware(), validateBody(BackupCodesBodySchema)]
  }, async (request: FastifyRequest<{ Body: RegenerateBackupCodesBody }>, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const { code } = request.body;

      const result = await twoFactorService.regenerateBackupCodes(userId, code);

      if (!result.success) {
        return sendBadRequest(reply, result.error);
      }

      return sendSuccess(reply, {
        message: 'Codes de secours régénérés. Les anciens codes sont maintenant invalides.',
        backupCodes: result.backupCodes
      });
    } catch (error) {
      logger.error('2FA regenerate backup codes error', error as Error);
      return sendInternalError(reply, 'Erreur lors de la régénération des codes de secours');
    }
  });

  // ==================== POST /auth/2fa/cancel ====================
  fastify.post('/cancel', {
    schema: {
      description: 'Cancel an in-progress 2FA setup (before enabling).',
      tags: ['auth', '2fa'],
      summary: 'Cancel 2FA setup',
      response: {
        200: {
          description: '2FA setup cancelled',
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
        }
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const userId = request.user!.userId;
      const result = await twoFactorService.cancelSetup(userId);

      if (!result.success) {
        return sendBadRequest(reply, result.error);
      }

      return sendSuccess(reply, {
        message: 'Configuration 2FA annulée'
      });
    } catch (error) {
      logger.error('2FA cancel setup error', error as Error);
      return sendInternalError(reply, 'Erreur lors de l\'annulation');
    }
  });
}
