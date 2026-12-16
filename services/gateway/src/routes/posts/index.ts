import { FastifyInstance } from 'fastify';
import { createUnifiedAuthMiddleware } from '../../middleware/auth';
import { registerCoreRoutes } from './core';
import { registerPostMediaRoutes } from './media';
import { registerPostMediaExportRoutes } from './media-export';
import { registerFeedRoutes } from './feed';
import { registerCommentRoutes } from './comments';
import { registerCommentSettingsRoutes } from './commentSettings';
import { registerCommentVoiceRoutes } from './commentVoice';
import { registerInteractionRoutes } from './interactions';
import { registerStoryAudioRoutes } from './audio';
import { registerSoundRoutes } from './sounds';
import { registerNearbyRoutes } from './nearby';
import { registerHashtagRoutes } from './hashtag';
import { registerGlobalPostSearchRoute } from '../search/global-search';
import { registerInteractiveResponseRoutes } from './interactiveResponses';
import type { OrphanMediaCleanupService } from '../../services/storage/OrphanMediaCleanupService';

/**
 * Point d'entree principal pour toutes les routes de posts/feed
 */
export async function postRoutes(fastify: FastifyInstance) {
  const prisma = fastify.prisma;
  // Optional decorator from server.ts. Only present in the production
  // bootstrap — unit tests / standalone Fastify harnesses do not have it,
  // and PostService falls back to the inline catch compensation when nil.
  const orphanCleanup = (fastify as unknown as {
    orphanMediaCleanup?: OrphanMediaCleanupService;
  }).orphanMediaCleanup;

  const optionalAuth = createUnifiedAuthMiddleware(prisma, {
    requireAuth: false,
    allowAnonymous: true,
  });

  const requiredAuth = createUnifiedAuthMiddleware(prisma, {
    requireAuth: true,
    allowAnonymous: false,
  });

  registerCoreRoutes(fastify, prisma, requiredAuth, optionalAuth);
  registerPostMediaRoutes(fastify, prisma, requiredAuth);
  registerPostMediaExportRoutes(fastify, prisma, requiredAuth);
  registerFeedRoutes(fastify, prisma, requiredAuth, optionalAuth);
  registerCommentRoutes(fastify, prisma, requiredAuth);
  registerCommentSettingsRoutes(fastify, prisma, requiredAuth);
  registerCommentVoiceRoutes(fastify, prisma, requiredAuth);
  registerInteractionRoutes(fastify, prisma, requiredAuth, orphanCleanup);
  registerStoryAudioRoutes(fastify, prisma, requiredAuth);
  registerSoundRoutes(fastify, prisma, requiredAuth);
  registerNearbyRoutes(fastify, prisma, requiredAuth);
  registerHashtagRoutes(fastify, prisma, requiredAuth);
  registerGlobalPostSearchRoute(fastify, prisma, requiredAuth);
  registerInteractiveResponseRoutes(fastify, prisma, requiredAuth);
}
