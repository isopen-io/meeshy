/**
 * `/me/agent` — l'agent Meeshy dans les Réglages (#24284).
 *
 * Quatre gestes : lire l'état, activer ou couper, régler, oublier l'échange. Chacun rend l'état
 * complet : l'écran n'a jamais à deviner. L'accord `ai-agent` se lit aussi dans `GET /me/consents`
 * mais ne s'écrit qu'ici, parce qu'activer ouvre en même temps la conversation.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AGENT_REPLY_LENGTHS, AGENT_SETTINGS_DEFAULTS, AGENT_TONES, AgentSettingsPatchSchema,
} from '@meeshy/shared/types/agent-assistant';
import { errorResponseSchema } from '@meeshy/shared/types/api-schemas';
import { AttachmentService } from '../../services/attachments';
import { CONSENT_POLICY_VERSION } from '../../services/consentPolicyVersion';
import { getCacheStore } from '../../services/CacheStore';
import { getSharedNotificationService } from '../../services/notifications/notification-service-registry';
import {
  activateAgent, agentState, AgentAccountMissing, AgentConsentOutdated, AgentUnavailableForActivation, deactivateAgent, forgetAgentExchange,
  saveAgentSettings, type ActivationDeps,
} from '../../services/official-agent/activation';
import { forgetExchange } from '../../services/official-agent/forgetExchange';
import { getOfficialAgentHost } from '../../services/official-agent/host';
import { openAgentConversation } from '../../services/official-agent/openConversation';
import { ReachabilityBusyError, withCacheLock } from '../../services/phoneReachability/phoneReachabilityStore';
import { AUTH_ERROR_CODES } from '../../utils/auth-error-codes';
import { logError } from '../../utils/logger';
import {
  sendBadRequest, sendError, sendInternalError, sendNotFound, sendSuccess, sendUnauthorized,
} from '../../utils/response.js';
import { issuesServies, zodIssueSchema } from '../../utils/zod-issue-schema';
import { mergeCategoriesAtomically } from './preferences/preference-atomic-merge';

const settingsSchema = {
  type: 'object',
  properties: {
    tone: { type: 'string', enum: [...AGENT_TONES] },
    length: { type: 'string', enum: [...AGENT_REPLY_LENGTHS] },
    language: { type: 'string', nullable: true, description: "Langue des réponses ; null : celle du message" },
    interests: { type: 'array', items: { type: 'string' } },
    avoid: { type: 'array', items: { type: 'string' } },
  },
} as const;

const stateProperties = {
  available: { type: 'boolean', description: "false : l'agent ne peut pas répondre en ce moment" },
  provider: { type: 'string', nullable: true, description: "Le sous-traitant d'IA qui lira les messages" },
  granted: { type: 'boolean' },
  grantedAt: { type: 'string', format: 'date-time', nullable: true },
  policyVersion: { type: 'string', description: 'À citer tel quel dans PUT /me/agent : la politique et le fournisseur affichés' },
  conversationId: { type: 'string', nullable: true },
  quota: { type: 'object', properties: { limit: { type: 'integer' }, remaining: { type: 'integer' } } },
  settings: settingsSchema,
} as const;

const servedState = {
  type: 'object',
  properties: { success: { type: 'boolean', example: true }, data: { type: 'object', properties: stateProperties } },
} as const;

const servedForgotten = {
  type: 'object',
  properties: {
    success: { type: 'boolean', example: true },
    data: {
      type: 'object',
      properties: {
        ...stateProperties,
        erased: { type: 'boolean', description: "false : retiré partout, l'effacement se termine en tâche de fond" },
      },
    },
  },
} as const;

const refused = {
  ...errorResponseSchema,
  properties: { ...errorResponseSchema.properties, issues: { type: 'array', items: zodIssueSchema } },
} as const;

const policyConflict = {
  ...errorResponseSchema,
  properties: { ...errorResponseSchema.properties, expectedPolicyVersion: { type: 'string' } },
} as const;

const commonErrors = { 401: errorResponseSchema, 404: errorResponseSchema, 429: errorResponseSchema, 500: errorResponseSchema } as const;

const SwitchBodySchema = z.object({ granted: z.boolean(), policyVersion: z.string().min(1) }).strict();

const LIMITS = {
  read: { max: 120, timeWindow: '1 minute' },
  switch: { max: 20, timeWindow: '1 hour' },
  settings: { max: 60, timeWindow: '1 hour' },
  forget: { max: 10, timeWindow: '1 hour' },
} as const;

const limitOf = (usage: keyof typeof LIMITS) => ({
  ...LIMITS[usage],
  hook: 'preHandler' as const,
  skipOnError: true,
  keyGenerator: (request: FastifyRequest) =>
    request.auth?.userId ? `me-agent:${usage}:${request.auth.userId}` : `me-agent:${usage}:ip:${request.ip}`,
  errorResponseBuilder: () => ({ success: false, error: 'Trop de requêtes. Veuillez patienter.', statusCode: 429 }),
});

function activationDeps(fastify: FastifyInstance): ActivationDeps {
  const { prisma } = fastify;
  const report = (message: string, error: unknown): void => logError(message, error, { source: 'me-agent-routes' });
  const manager = fastify.socketIOHandler?.getManager();
  const host = getOfficialAgentHost();
  return {
    prisma,
    host,
    policyVersion: CONSENT_POLICY_VERSION,
    createConversation: (pair) => openAgentConversation({ prisma, manager, io: manager?.getIO(), report }, pair),
    exclusively: (key, run) => withCacheLock(getCacheStore(), key, run),
    forget: (userId) =>
      forgetExchange(
        {
          prisma, io: manager?.getIO(), manager, announcer: getSharedNotificationService(),
          attachments: new AttachmentService(prisma), answering: host?.assistant ?? null, report,
        },
        userId,
      ),
    mergeSettings: async (userId, patch) => {
      await mergeCategoriesAtomically(prisma, userId, [{ category: 'agent', defaults: AGENT_SETTINGS_DEFAULTS, submitted: patch }], { id: true });
    },
    now: () => new Date(),
  };
}

/** Le compte qui demande, puis chaque refus connu dit par son nom ; le reste est une panne journalisée. */
async function answering(
  request: FastifyRequest,
  reply: FastifyReply,
  gesture: (userId: string) => Promise<void>,
): Promise<void> {
  const userId = request.auth?.userId;
  if (!userId) return sendUnauthorized(reply, 'Authentication required', { code: AUTH_ERROR_CODES.UNAUTHORIZED });
  try {
    return await gesture(userId);
  } catch (error) {
    if (error instanceof z.ZodError) return sendBadRequest(reply, 'VALIDATION_ERROR', { details: { issues: issuesServies(error.issues) } });
    if (error instanceof AgentAccountMissing) return sendNotFound(reply, 'USER_NOT_FOUND');
    if (error instanceof AgentUnavailableForActivation) {
      return sendError(reply, 503, 'AGENT_UNAVAILABLE', { code: 'AGENT_UNAVAILABLE', message: "L'agent n'est pas disponible pour le moment. Rien n'a été activé." });
    }
    if (error instanceof AgentConsentOutdated) {
      return sendError(reply, 409, 'CONSENT_POLICY_VERSION_MISMATCH', {
        code: 'CONSENT_POLICY_VERSION_MISMATCH',
        message: "Ce que tu acceptes a changé (le texte ou le fournisseur). Relis l'écran avant d'accepter.",
        details: { expectedPolicyVersion: error.expected },
      });
    }
    if (error instanceof ReachabilityBusyError) {
      return sendError(reply, 409, 'AGENT_BUSY', { code: 'AGENT_BUSY', message: 'Un autre geste est en cours sur cet agent. Réessaie dans un instant.' });
    }
    logError('Agent settings gesture failed', error, { source: 'me-agent-routes' });
    return sendInternalError(reply, 'AGENT_ERROR', { message: "Le geste n'a pas abouti. Réessaie." });
  }
}

export async function meAgentRoutes(fastify: FastifyInstance) {
  fastify.get(
    '/agent',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: limitOf('read') },
      schema: {
        description: "L'agent Meeshy de la personne : disponible ou non, activé ou non, questions restantes, réglages.",
        tags: ['me', 'agent'],
        summary: 'Get my agent',
        response: { 200: servedState, ...commonErrors },
      },
    },
    (request, reply) => answering(request, reply, async (userId) => sendSuccess(reply, await agentState(activationDeps(fastify), userId))),
  );

  fastify.put(
    '/agent',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: limitOf('switch') },
      schema: {
        description: "Activer ou couper l'agent. Activer accorde l'usage `ai-agent` et ouvre la conversation ; couper marche toujours.",
        tags: ['me', 'agent'],
        summary: 'Turn my agent on or off',
        body: { type: 'object' },
        response: { 200: servedState, 400: refused, 409: policyConflict, 503: errorResponseSchema, ...commonErrors },
      },
    },
    (request, reply) =>
      answering(request, reply, async (userId) => {
        const { granted, policyVersion } = SwitchBodySchema.parse(request.body);
        const deps = activationDeps(fastify);
        return sendSuccess(reply, granted ? await activateAgent(deps, userId, policyVersion) : await deactivateAgent(deps, userId));
      }),
  );

  fastify.patch(
    '/agent/settings',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: limitOf('settings') },
      schema: {
        description: "Changer la façon de répondre de l'agent. Seules les clés envoyées changent.",
        tags: ['me', 'agent'],
        summary: 'Update my agent settings',
        body: { type: 'object' },
        response: { 200: servedState, 400: refused, ...commonErrors },
      },
    },
    (request, reply) =>
      answering(request, reply, async (userId) =>
        sendSuccess(reply, await saveAgentSettings(activationDeps(fastify), userId, AgentSettingsPatchSchema.parse(request.body)))),
  );

  fastify.post(
    '/agent/forget',
    {
      onRequest: [fastify.authenticate],
      config: { rateLimit: limitOf('forget') },
      schema: {
        description: "Oublier l'échange : la conversation avec l'agent est supprimée des deux côtés. L'accord et les réglages restent.",
        tags: ['me', 'agent'],
        summary: 'Forget my exchange with the agent',
        response: { 200: servedForgotten, 409: errorResponseSchema, ...commonErrors },
      },
    },
    (request, reply) =>
      answering(request, reply, async (userId) => {
        const { erased, state } = await forgetAgentExchange(activationDeps(fastify), userId);
        return sendSuccess(reply, { ...state, erased });
      }),
  );
}
