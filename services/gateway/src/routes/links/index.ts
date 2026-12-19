import type { FastifyInstance } from 'fastify';
import { registerCreationRoutes } from './creation';
import { registerManagementRoutes } from './management';
import { registerValidationRoutes } from './validation';
import { registerRetrievalRoutes } from './retrieval';
import { registerMessagesRetrievalRoutes } from './messages-retrieval';
import { registerMessageRoutes } from './messages';
import { registerAdminRoutes } from './admin';
import { registerUserRoutes } from './user';
import { registerLinkStatsRoutes } from './stats';
import { createUnifiedAuthMiddleware } from '../../middleware/auth';
import { registerShareLinkCardRoute } from '../conversations/card';
import { contentIndexingEnabled, publicAppOrigin, registerLinkUnfurlRoute } from './unfurl';
import { personUnfurlNamedCardEnabled } from '../../services/linkUnfurl/person';

/**
 * Point d'entrée principal pour toutes les routes de liens de partage
 * Enregistre toutes les routes des sous-modules
 */
export async function linksRoutes(fastify: FastifyInstance) {
  // Les routes user (GET /links, GET /links/stats) doivent être enregistrées
  // avant les routes à paramètre (GET /links/:identifier) pour éviter les conflits
  await registerUserRoutes(fastify);
  await registerValidationRoutes(fastify);
  await registerCreationRoutes(fastify);
  await registerRetrievalRoutes(fastify);
  await registerMessagesRetrievalRoutes(fastify);
  await registerMessageRoutes(fastify);
  await registerManagementRoutes(fastify);
  await registerLinkStatsRoutes(fastify);
  registerShareLinkCardRoute(
    fastify,
    fastify.prisma,
    createUnifiedAuthMiddleware(fastify.prisma, { requireAuth: false, allowAnonymous: true })
  );
  registerLinkUnfurlRoute(fastify, {
    prisma: fastify.prisma,
    origin: publicAppOrigin(),
    namedPersonCard: personUnfurlNamedCardEnabled(),
    indexableContent: contentIndexingEnabled({ origin: publicAppOrigin() })
  });
  await registerAdminRoutes(fastify);
}
