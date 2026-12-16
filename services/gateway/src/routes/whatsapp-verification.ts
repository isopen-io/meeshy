import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';

import { getCacheStore } from '../services/CacheStore';
import {
  confirmWhatsAppChallenge,
  createWhatsAppChallenge,
  inboundVerificationMessages,
  isWhatsAppSignatureValid,
  isWhatsAppVerifyTokenValid,
  whatsappChallengeStatus,
  whatsappVerificationConfig,
  type ChallengeStore,
  type WhatsAppVerificationConfig,
  type WhatsAppVerificationStore,
} from '../services/auth/whatsapp-verification';
import type { ContactProofRecorder } from '../services/auth/contact-proof-engagement';
import { scheduleContactJoinedAnnouncement } from '../services/notifications/contact-joined';
import { enhancedLogger } from '../utils/logger-enhanced';
import { sendBadRequest, sendError, sendSuccess } from '../utils/response';

const logger = enhancedLogger.child({ module: 'WhatsAppVerificationRoutes' });

/**
 * **VÉRIFIER SON NUMÉRO EN ENVOYANT UN MESSAGE WHATSAPP** (#24088).
 *
 * Quatre adresses, un seul module, parce que le webhook exige le corps BRUT
 * (la signature de Meta porte sur les octets reçus) : le parseur JSON est
 * remplacé ICI, dans le contexte encapsulé de ce plugin, et nulle part ailleurs.
 *
 * - `POST /auth/phone/whatsapp-challenge` crée le défi du compte CONNECTÉ (le
 *   numéro est celui du compte, jamais un champ du corps) et rend le lien
 *   `wa.me`, ou `whatsapp: null` — le client garde alors le SMS.
 * - `GET /auth/phone/whatsapp-challenge/:challengeId` dit où en est le défi.
 * - `GET /webhooks/whatsapp` est la poignée de main d'abonnement de Meta.
 * - `POST /webhooks/whatsapp` reçoit les messages, signés par le secret de
 *   l'application ; sans signature valide, rien n'est lu.
 */
export type WhatsAppVerificationRouteOptions = {
  readonly config?: WhatsAppVerificationConfig | null;
  readonly store?: ChallengeStore;
  readonly prisma?: WhatsAppVerificationStore;
  readonly engagement?: ContactProofRecorder;
  readonly onVerified?: (userId: string) => void;
};

const challengeSchema = {
  type: 'object',
  nullable: true,
  properties: {
    challengeId: { type: 'string' },
    link: { type: 'string' },
    expiresAt: { type: 'string', format: 'date-time' },
  },
} as const;

const REFUSALS = {
  'no-phone': { code: 'PHONE_MISSING', error: 'Aucun numéro de téléphone sur ce compte.' },
  'not-e164': { code: 'PHONE_NOT_E164', error: 'Ce numéro ne peut pas être vérifié par WhatsApp.' },
  'already-verified': { code: 'PHONE_ALREADY_VERIFIED', error: 'Ce numéro est déjà vérifié.' },
  'verified-elsewhere': { code: 'PHONE_VERIFIED_ELSEWHERE', error: 'Ce numéro est déjà vérifié sur un autre compte.' },
} as const;

const errorSummary = (error: unknown) =>
  error instanceof Error ? { name: error.name, message: error.message.slice(0, 120) } : { name: typeof error };

type HandshakeQuery = { 'hub.mode'?: string; 'hub.verify_token'?: string; 'hub.challenge'?: string };

export async function whatsappVerificationRoutes(
  fastify: FastifyInstance,
  options: WhatsAppVerificationRouteOptions = {},
): Promise<void> {
  const config = options.config === undefined ? whatsappVerificationConfig() : options.config;
  const store = (): ChallengeStore => options.store ?? getCacheStore();
  const prisma = (): WhatsAppVerificationStore => options.prisma ?? fastify.prisma;
  const onVerified =
    options.onVerified ?? ((userId: string) => scheduleContactJoinedAnnouncement(fastify.prisma, userId));

  fastify.removeContentTypeParser('application/json');
  fastify.addContentTypeParser('application/json', { parseAs: 'buffer', bodyLimit: 1024 * 1024 }, (_request, body, done) =>
    done(null, body),
  );

  fastify.post('/auth/phone/whatsapp-challenge', {
    preValidation: [fastify.authenticate],
    schema: {
      description:
        'Start a phone verification by WhatsApp for the signed-in account: the user sends a prefilled message to Meeshy from the account phone number. `whatsapp: null` means WhatsApp is not available — use POST /auth/send-phone-code (SMS).',
      tags: ['auth'],
      summary: 'Start WhatsApp phone verification',
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: { type: 'object', properties: { whatsapp: challengeSchema } },
          },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        429: errorResponseSchema,
        500: errorResponseSchema,
      },
    },
  }, async (request: FastifyRequest, reply: FastifyReply) => {
    const userId = request.user?.userId;
    if (!userId) return sendError(reply, 401, 'Authentication required', { code: 'UNAUTHORIZED' });
    if (config === null) return sendSuccess(reply, { whatsapp: null });

    try {
      const result = await createWhatsAppChallenge({ prisma: prisma(), store: store(), config }, userId);
      if (result.kind === 'unavailable') return sendSuccess(reply, { whatsapp: null });
      if (result.kind === 'refused' && result.reason === 'too-many') {
        return sendError(reply, 429, 'Trop de vérifications demandées. Réessayez dans quelques minutes.', {
          code: 'RATE_LIMITED',
        });
      }
      if (result.kind === 'refused') {
        const refusal = REFUSALS[result.reason];
        return sendBadRequest(reply, refusal.error, { code: refusal.code });
      }
      logger.info(`défi WhatsApp créé userId=${userId}`);
      return sendSuccess(reply, {
        whatsapp: { challengeId: result.challengeId, link: result.link, expiresAt: result.expiresAt.toISOString() },
      });
    } catch (error) {
      logger.error('création du défi WhatsApp impossible', { error: errorSummary(error) });
      return sendError(reply, 500, 'Erreur lors de la création de la vérification.', { code: 'INTERNAL_ERROR' });
    }
  });

  fastify.get<{ Params: { challengeId: string } }>('/auth/phone/whatsapp-challenge/:challengeId', {
    schema: {
      description:
        'Status of a WhatsApp phone verification: pending, verified, failed (the message came from the right number but the account could no longer be verified) or expired. Treat an unknown value as expired.',
      tags: ['auth'],
      summary: 'WhatsApp phone verification status',
      params: { type: 'object', required: ['challengeId'], properties: { challengeId: { type: 'string' } } },
      response: {
        200: {
          type: 'object',
          properties: {
            success: { type: 'boolean' },
            data: {
              type: 'object',
              properties: { status: { type: 'string', enum: ['pending', 'verified', 'failed', 'expired'] } },
            },
          },
        },
      },
      security: [],
    },
  }, async (request, reply) => {
    reply.header('Cache-Control', 'no-store');
    return sendSuccess(reply, { status: await whatsappChallengeStatus(store(), request.params.challengeId) });
  });

  fastify.get<{ Querystring: HandshakeQuery }>('/webhooks/whatsapp', {
    schema: {
      description: 'Meta webhook subscription handshake (hub.mode=subscribe).',
      tags: ['webhooks'],
      summary: 'WhatsApp webhook handshake',
      querystring: {
        type: 'object',
        properties: {
          'hub.mode': { type: 'string' },
          'hub.verify_token': { type: 'string' },
          'hub.challenge': { type: 'string', maxLength: 256 },
        },
      },
      response: {
        200: { type: 'string', description: 'The `hub.challenge` value, echoed as text/plain.' },
        403: errorResponseSchema,
      },
      security: [],
    },
  }, async (request, reply) => {
    const query = request.query;
    if (
      config === null ||
      query['hub.mode'] !== 'subscribe' ||
      typeof query['hub.challenge'] !== 'string' ||
      !isWhatsAppVerifyTokenValid(query['hub.verify_token'], config.verifyToken)
    ) {
      return sendError(reply, 403, 'Forbidden', { code: 'FORBIDDEN' });
    }
    return reply.type('text/plain').send(query['hub.challenge']);
  });

  fastify.post<{ Body: Buffer }>('/webhooks/whatsapp', {
    schema: {
      description: 'Meta webhook: inbound WhatsApp messages, signed with X-Hub-Signature-256.',
      tags: ['webhooks'],
      summary: 'WhatsApp webhook',
      response: {
        200: {
          type: 'object',
          properties: { success: { type: 'boolean' }, data: { type: 'object', properties: { processed: { type: 'number' } } } },
        },
        400: errorResponseSchema,
        401: errorResponseSchema,
        404: errorResponseSchema,
        500: errorResponseSchema,
      },
      security: [],
    },
  }, async (request: FastifyRequest<{ Body: Buffer }>, reply: FastifyReply) => {
    if (config === null) return sendError(reply, 404, 'Not found', { code: 'NOT_FOUND' });

    const signature = request.headers['x-hub-signature-256'];
    const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
    if (!isWhatsAppSignatureValid(raw, typeof signature === 'string' ? signature : undefined, config.appSecret)) {
      return sendError(reply, 401, 'Invalid signature', { code: 'INVALID_SIGNATURE' });
    }

    const payload = parseJson(raw);
    if (payload === undefined) return sendBadRequest(reply, 'Invalid JSON', { code: 'VALIDATION_ERROR' });

    const messages = inboundVerificationMessages(payload, config);
    try {
      for (const message of messages) {
        const outcome = await confirmWhatsAppChallenge(
          { prisma: prisma(), store: store(), engagement: options.engagement },
          message,
        );
        if (outcome.kind === 'verified') onVerified(outcome.userId);
        if (outcome.kind === 'ignored') logger.info(`message WhatsApp ignoré reason=${outcome.reason}`);
      }
    } catch (error) {
      logger.error('message WhatsApp non traité — Meta le relivrera', { error: errorSummary(error) });
      return sendError(reply, 500, 'Erreur de traitement', { code: 'INTERNAL_ERROR' });
    }
    return sendSuccess(reply, { processed: messages.length });
  });
}

function parseJson(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    return undefined;
  }
}
