import { FastifyInstance } from 'fastify';
import { AuthService } from '../../services/AuthService';
import { PhoneTransferService } from '../../services/PhoneTransferService';
import { SmsService } from '../../services/SmsService';
import { getCacheStore } from '../../services/CacheStore';
import { AuthRouteContext } from './types';
import { registerLoginRoutes } from './login';
import { registerRegistrationRoutes } from './register';
import { registerMagicLinkRoutes } from './magic-link';
import { registerPhoneTransferRoutes } from './phone-transfer';
import { registerRevokeAllSessionsRoute } from './revoke-all-sessions';
import { registerVerificationStatusRoute } from './verification-status';
import { registerSessionSelectionRoutes } from './session-selection';
import { getJwtSecret } from '../../utils/secrets';

/**
 * Main entry point for all authentication routes
 * Initializes services and registers route modules
 */
export async function authRoutes(fastify: FastifyInstance) {
  // Initialize core authentication service.
  // Le manager Socket.IO est résolu à l'APPEL : il n'existe pas encore ici
  // (créé par `socketIOHandler.initialize()`), et l'inscription doit annoncer
  // l'arrivée dans le salon global comme toute autre porte d'entrée.
  const authService = new AuthService(
    fastify.prisma,
    getJwtSecret(),
    { resolveSocketManager: () => fastify.socketIOHandler?.getManager() }
  );

  // Use shared singleton instance to avoid multiple Redis connections
  const cacheStore = getCacheStore();
  const smsService = new SmsService();

  // Initialize phone transfer service for registration flow
  const phoneTransferService = new PhoneTransferService(
    fastify.prisma,
    cacheStore,
    smsService
  );

  // Create shared context for all route modules
  const context: AuthRouteContext = {
    fastify,
    authService,
    phoneTransferService,
    smsService,
    cacheStore,
    redis: fastify.redis, // Keep for backward compatibility
    prisma: fastify.prisma
  };

  // Register route modules
  registerLoginRoutes(context);
  registerRegistrationRoutes(context);
  registerMagicLinkRoutes(context);
  registerPhoneTransferRoutes(context);
  registerRevokeAllSessionsRoute(context);
  registerVerificationStatusRoute(context);
  registerSessionSelectionRoutes(context);
}
