import { FastifyRequest, FastifyReply } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types';
import { getRequestContext } from '../../services/GeoIPService';
import {
  createPhoneTransferRateLimiter,
  createPhoneTransferCodeRateLimiter,
  createPhoneTransferResendRateLimiter
} from '../../utils/rate-limiter.js';
import type { UnifiedAuthRequest } from '../../middleware/auth';
import { currentSessionOf } from '../../services/auth/current-session';
import {
  CONTACT_HOLDER_SELECT,
  admitContactReplacement,
  contactReplacementRefusedSchema,
  sendContactReplacementRefusal,
  type ContactProof
} from '../../services/auth/contact-replacement';
import { recipientLanguage } from '../../utils/recipient-language';
import { AuthRouteContext } from './types';
import { enhancedLogger } from '../../utils/logger-enhanced.js';
import {
  sendSuccess,
  sendBadRequest,
  sendForbidden,
  sendInternalError
} from '../../utils/response.js';

const logger = enhancedLogger.child({ module: 'PhoneTransferRoutes' });

/** Le SMS prouve la possession du NUMÉRO ; seule la session prouve celle du compte qui le reçoit. */
const sessionUserId = (request: FastifyRequest): string | undefined =>
  (request as UnifiedAuthRequest).authContext?.registeredUser?.id;

/**
 * Register phone transfer routes (for registration with existing phone number)
 */
export function registerPhoneTransferRoutes(context: AuthRouteContext) {
  const { fastify, phoneTransferService, redis } = context;

  const phoneTransferRateLimiter = createPhoneTransferRateLimiter(redis);
  const phoneTransferCodeRateLimiter = createPhoneTransferCodeRateLimiter(redis);
  const phoneTransferResendRateLimiter = createPhoneTransferResendRateLimiter(redis);

  /**
   * Le compte qui reçoit le numéro change de contact : il suit la loi des contacts
   * (#26844), à la demande comme à la validation. Un refus est déjà répondu.
   */
  const admitReceiver = async (request: FastifyRequest, reply: FastifyReply, userId: string): Promise<{ readonly proof: ContactProof; readonly language: string } | null> => {
    const holder = await fastify.prisma.user.findUnique({ where: { id: userId }, select: CONTACT_HOLDER_SELECT });
    if (!holder) {
      sendForbidden(reply, 'Un compte est nécessaire pour recevoir un numéro');
      return null;
    }
    const language = recipientLanguage(holder, 'fr');
    const verdict = await admitContactReplacement(fastify.prisma, {
      channel: 'phone', holder, sessionId: currentSessionOf(request).sessionId
    });
    if (verdict.kind === 'admitted') return { proof: verdict.proof, language };
    sendContactReplacementRefusal(reply, verdict, { channel: 'phone', language });
    return null;
  };

  // POST /phone-transfer/check - Check if phone number belongs to another account
  fastify.post('/phone-transfer/check', {
    schema: {
      description: 'Check if a phone number is already associated with another account',
      tags: ['auth'],
      summary: 'Check phone ownership',
      body: {
        type: 'object',
        required: ['phoneNumber'],
        properties: {
          phoneNumber: { type: 'string', description: 'Phone number to check' },
          countryCode: { type: 'string', description: 'ISO country code (e.g., FR, US)' },
          firstName: { type: 'string', description: 'Declared first name, compared with the current owner for account recovery' },
          lastName: { type: 'string', description: 'Declared last name, compared with the current owner for account recovery' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                // `exists` a été RETIRÉ (#4239). Il confirmait, sans compte et
                // sans contrepartie, qu'un numéro appartient à un utilisateur
                // Meeshy : le même oracle que #4158 vient de fermer sur
                // `/auth/check-availability`, par la porte voisine.
                //
                // `maskedInfo` ne sort plus QUE lorsque `recoverySuggested` est
                // vrai — c'est-à-dire lorsque l'appelant a déjà prouvé qu'il
                // connaît le vrai nom du titulaire. Il sortait auparavant dès
                // que le compte existait : `j***n` restreint énormément, et sur
                // une liste de numéros c'est une empreinte. Masqué ne veut pas
                // dire anodin.
                maskedInfo: {
                  type: 'object',
                  nullable: true,
                  properties: {
                    displayName: { type: 'string' },
                    username: { type: 'string' },
                    email: { type: 'string' }
                  }
                },
                recoverySuggested: { type: 'boolean', description: 'Dormant account whose declared identity matches — suggest account recovery. Requires the caller to already know the real name, so no account state is disclosed on its own.' }
              }
            }
          }
        },
        429: errorResponseSchema,
        500: errorResponseSchema
      },
      security: []
    },
    preHandler: [phoneTransferRateLimiter.middleware()]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { phoneNumber, countryCode, firstName, lastName } = request.body as {
        phoneNumber: string;
        countryCode?: string;
        firstName?: string;
        lastName?: string;
      };

      const { normalizePhoneWithCountry } = await import('../../utils/normalize');
      const normalized = normalizePhoneWithCountry(phoneNumber, countryCode || 'FR');

      if (!normalized || !normalized.isValid) {
        return sendBadRequest(reply, 'Numéro de téléphone invalide');
      }

      const identity = firstName || lastName ? { firstName, lastName } : undefined;
      const result = await phoneTransferService.checkPhoneOwnership(normalized.phoneNumber, identity);

      // Volontairement : on n'expose PAS dormant/dormantSince/nameSimilarity.
      // Cet endpoint est public (rate-limité, non authentifié) ; révéler la
      // dormance ou l'horodatage exact de dernière activité d'un compte
      // arbitraire (énumérable par numéro) serait une fuite. Seul le booléen
      // final recoverySuggested sort — et il exige déjà de connaître le vrai
      // nom du titulaire, donc ne divulgue aucun état à lui seul.
      //
      // Ce raisonnement était juste, et il ne couvrait que trois champs sur
      // cinq (#4239). `exists` sortait sans condition — l'oracle même que
      // #4158 ferme sur la porte voisine — et `maskedInfo` avec lui, dès que
      // le compte existait.
      //
      // La réponse est désormais IDENTIQUE qu'un compte existe ou non, sauf
      // pour qui a prouvé connaître le titulaire. C'est la seule forme qui ne
      // laisse rien déduire.
      const recoverySuggested = result.recoverySuggested ?? false;

      return sendSuccess(reply, {
        maskedInfo: recoverySuggested ? result.maskedInfo : null,
        recoverySuggested
      });
    } catch (error) {
      logger.error('Erreur check phone', error as Error);
      return sendInternalError(reply, 'Erreur lors de la vérification du numéro');
    }
  });

  // POST /phone-transfer/initiate - Initiate phone transfer (sends SMS to current owner)
  fastify.post('/phone-transfer/initiate', {
    schema: {
      description: 'Initiate phone number transfer by sending SMS verification to current owner',
      tags: ['auth'],
      summary: 'Initiate phone transfer',
      body: {
        type: 'object',
        required: ['phoneNumber', 'newUserId'],
        properties: {
          phoneNumber: { type: 'string', description: 'Phone number to transfer' },
          phoneCountryCode: { type: 'string', description: 'ISO country code' },
          newUserId: { type: 'string', description: 'ID of the new user (just registered)' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                transferId: { type: 'string', description: 'Transfer session ID' },
                maskedOwnerInfo: {
                  type: 'object',
                  properties: {
                    displayName: { type: 'string' },
                    username: { type: 'string' },
                    email: { type: 'string' }
                  }
                }
              }
            },
            error: { type: 'string' }
          }
        },
        429: errorResponseSchema,
        401: errorResponseSchema,
        403: contactReplacementRefusedSchema,
        500: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate],
    preHandler: [phoneTransferRateLimiter.middleware()]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { phoneNumber, phoneCountryCode, newUserId } = request.body as {
        phoneNumber: string;
        phoneCountryCode?: string;
        newUserId: string;
      };

      const callerUserId = sessionUserId(request);
      if (!callerUserId || newUserId !== callerUserId) {
        return sendForbidden(reply, 'Le numéro ne peut être rattaché qu’à votre propre compte');
      }

      const { normalizePhoneWithCountry } = await import('../../utils/normalize');
      const normalized = normalizePhoneWithCountry(phoneNumber, phoneCountryCode || 'FR');

      if (!normalized || !normalized.isValid) {
        return sendBadRequest(reply, 'Numéro de téléphone invalide');
      }

      if (!(await admitReceiver(request, reply, callerUserId))) return reply;

      const requestContext = await getRequestContext(request);

      const result = await phoneTransferService.initiateTransfer({
        phoneNumber: normalized.phoneNumber,
        phoneCountryCode: normalized.countryCode,
        newUserId: callerUserId,
        ipAddress: requestContext.ip,
        userAgent: requestContext.userAgent || 'Unknown'
      });

      if (!result.success) {
        return sendBadRequest(reply, result.error ?? 'Transfer initiation failed');
      }

      return sendSuccess(reply, {
        transferId: result.transferId,
        maskedOwnerInfo: result.maskedOwnerInfo
      });
    } catch (error) {
      logger.error('Erreur initiate transfer', error as Error);
      return sendInternalError(reply, 'Erreur lors de l\'initiation du transfert');
    }
  });

  // POST /phone-transfer/verify - Verify SMS code and complete transfer
  fastify.post('/phone-transfer/verify', {
    schema: {
      description: 'Verify SMS code and complete phone number transfer',
      tags: ['auth'],
      summary: 'Verify phone transfer',
      body: {
        type: 'object',
        required: ['transferId', 'code'],
        properties: {
          transferId: { type: 'string', description: 'Transfer session ID' },
          code: { type: 'string', description: '6-digit SMS verification code' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                transferred: { type: 'boolean', description: 'Whether transfer was successful' }
              }
            },
            error: { type: 'string' }
          }
        },
        401: errorResponseSchema,
        403: contactReplacementRefusedSchema,
        500: errorResponseSchema
      },
      security: [{ bearerAuth: [] }]
    },
    preValidation: [fastify.authenticate],
    preHandler: [phoneTransferCodeRateLimiter.middleware()]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { transferId, code } = request.body as { transferId: string; code: string };
      const callerUserId = sessionUserId(request);
      if (!callerUserId) return sendForbidden(reply, 'Un compte est nécessaire pour recevoir un numéro');
      const admitted = await admitReceiver(request, reply, callerUserId);
      if (!admitted) return reply;
      const requestContext = await getRequestContext(request);

      const result = await phoneTransferService.verifyAndTransfer({
        transferId,
        code,
        ipAddress: requestContext.ip,
        callerUserId,
        ...admitted
      });

      if (!result.success) {
        return sendBadRequest(reply, result.error ?? 'Transfer verification failed');
      }

      return sendSuccess(reply, {
        transferred: result.transferred
      });
    } catch (error) {
      logger.error('Erreur verify transfer', error as Error);
      return sendInternalError(reply, 'Erreur lors de la vérification du transfert');
    }
  });

  // POST /phone-transfer/resend - Resend SMS code for transfer
  fastify.post('/phone-transfer/resend', {
    schema: {
      description: 'Resend SMS verification code for phone transfer',
      tags: ['auth'],
      summary: 'Resend transfer code',
      body: {
        type: 'object',
        required: ['transferId'],
        properties: {
          transferId: { type: 'string', description: 'Transfer session ID' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            error: { type: 'string' }
          }
        },
        500: errorResponseSchema
      },
      security: []
    },
    preHandler: [phoneTransferResendRateLimiter.middleware()]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { transferId } = request.body as { transferId: string };
      const requestContext = await getRequestContext(request);

      const result = await phoneTransferService.resendCode(transferId, requestContext.ip);

      if (!result.success) {
        return sendBadRequest(reply, result.error ?? 'Resend failed');
      }

      return sendSuccess(reply, undefined);
    } catch (error) {
      logger.error('Erreur resend transfer code', error as Error);
      return sendInternalError(reply, 'Erreur lors du renvoi du code');
    }
  });

  // POST /phone-transfer/cancel - Cancel pending transfer
  fastify.post('/phone-transfer/cancel', {
    schema: {
      description: 'Cancel a pending phone transfer',
      tags: ['auth'],
      summary: 'Cancel phone transfer',
      body: {
        type: 'object',
        required: ['transferId'],
        properties: {
          transferId: { type: 'string', description: 'Transfer session ID' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' }
          }
        }
      },
      security: []
    }
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { transferId } = request.body as { transferId: string };
      await phoneTransferService.cancelTransfer(transferId);
      return sendSuccess(reply, undefined);
    } catch (error) {
      logger.error('Erreur cancel transfer', error as Error);
      return sendSuccess(reply, undefined);
    }
  });

  // POST /phone-transfer/initiate-registration - Phone transfer during registration (account not created yet)
  fastify.post('/phone-transfer/initiate-registration', {
    schema: {
      description: 'Initiate phone transfer during registration (account not created yet)',
      tags: ['auth'],
      summary: 'Initiate registration phone transfer',
      body: {
        type: 'object',
        required: ['phoneNumber', 'pendingUsername', 'pendingEmail'],
        properties: {
          phoneNumber: { type: 'string', description: 'Phone number to transfer' },
          phoneCountryCode: { type: 'string', description: 'ISO country code' },
          pendingUsername: { type: 'string', description: 'Username for the pending registration' },
          pendingEmail: { type: 'string', description: 'Email for the pending registration' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                transferId: { type: 'string', description: 'Transfer session ID' }
              }
            },
            error: { type: 'string' }
          }
        },
        429: errorResponseSchema,
        500: errorResponseSchema
      },
      security: []
    },
    preHandler: [phoneTransferRateLimiter.middleware()]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { phoneNumber, phoneCountryCode, pendingUsername, pendingEmail } = request.body as {
        phoneNumber: string;
        phoneCountryCode?: string;
        pendingUsername: string;
        pendingEmail: string;
      };

      const { normalizePhoneWithCountry } = await import('../../utils/normalize');
      const normalized = normalizePhoneWithCountry(phoneNumber, phoneCountryCode || 'FR');

      if (!normalized || !normalized.isValid) {
        return sendBadRequest(reply, 'Numéro de téléphone invalide');
      }

      const requestContext = await getRequestContext(request);

      const result = await phoneTransferService.initiateTransferForRegistration({
        phoneNumber: normalized.phoneNumber,
        phoneCountryCode: normalized.countryCode,
        pendingUsername,
        pendingEmail,
        ipAddress: requestContext.ip,
        userAgent: requestContext.userAgent || 'Unknown'
      });

      if (!result.success) {
        return sendBadRequest(reply, result.error ?? 'Registration transfer initiation failed');
      }

      return sendSuccess(reply, {
        transferId: result.transferId
      });
    } catch (error) {
      logger.error('Erreur initiate registration transfer', error as Error);
      return sendInternalError(reply, 'Erreur lors de l\'initiation du transfert');
    }
  });

  // POST /phone-transfer/verify-registration - Verify SMS code for registration transfer
  fastify.post('/phone-transfer/verify-registration', {
    schema: {
      description: 'Verify SMS code for registration phone transfer',
      tags: ['auth'],
      summary: 'Verify registration phone transfer',
      body: {
        type: 'object',
        required: ['transferId', 'code'],
        properties: {
          transferId: { type: 'string', description: 'Transfer session ID' },
          code: { type: 'string', description: '6-digit SMS verification code' }
        }
      },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: {
                verified: { type: 'boolean', description: 'Whether verification succeeded' },
                transferToken: { type: 'string', description: 'Token to use in /register call' }
              }
            },
            error: { type: 'string' }
          }
        },
        500: errorResponseSchema
      },
      security: []
    },
    preHandler: [phoneTransferCodeRateLimiter.middleware()]
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const { transferId, code } = request.body as { transferId: string; code: string };
      const requestContext = await getRequestContext(request);

      const result = await phoneTransferService.verifyForRegistration({
        transferId,
        code,
        ipAddress: requestContext.ip
      });

      if (!result.success) {
        return sendBadRequest(reply, result.error ?? 'Registration transfer verification failed');
      }

      return sendSuccess(reply, {
        verified: result.verified,
        transferToken: result.transferToken
      });
    } catch (error) {
      logger.error('Erreur verify registration transfer', error as Error);
      return sendInternalError(reply, 'Erreur lors de la vérification');
    }
  });
}
