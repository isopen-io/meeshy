import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { geoIpDatabaseStatus } from '../../services/GeoIPService';
import { boundedProbe } from '../../utils/bounded-probe';
import { resolveBuildInfo } from '@meeshy/shared/utils/build-info';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { databaseReadiness } from './database-readiness';

const logger = enhancedLogger.child({ module: 'HealthDiagnostic' });

/** La sonde du traducteur, bien sous le délai du contrôle de santé Docker (3 s). */
const TRANSLATION_HEALTH_PROBE_MS = 1000;

type HealthDiagnosticDeps = {
  readonly prisma: PrismaClient;
  readonly translationService: { healthCheck(): Promise<boolean> };
};

/**
 * `GET /health`, à la racine : la sonde de Docker et de Traefik, servie sans identité et hors du limiteur de débit. Elle
 * ne compte rien et ne cite aucune cause : le message d'un pilote porte l'hôte et la base ; la cause est au journal.
 */
export function healthDiagnosticRoute(server: FastifyInstance, deps: HealthDiagnosticDeps): void {
  const databaseReady = databaseReadiness(deps.prisma);

  server.get('/health', async (_request, reply) => {
    try {
      const [databaseUp, translationHealthy] = await Promise.all([
        databaseReady(),
        // #19280 — bornée : un traducteur muet se lit `down`, jamais comme une sonde qui ne revient pas (Traefik
        // écarterait la passerelle entière après deux contrôles de 3 s).
        boundedProbe(() => deps.translationService.healthCheck(), TRANSLATION_HEALTH_PROBE_MS),
      ]);
      if (!databaseUp) return reply.code(503).send({ status: 'unhealthy', timestamp: new Date().toISOString() });

      return reply.code(200).send({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        environment: process.env.NODE_ENV || 'development',
        version: '1.0.0',
        // Le code réellement en cours d'exécution : sans lui, savoir si un correctif est servi demande un `docker inspect`.
        build: resolveBuildInfo(),
        services: {
          database: { status: 'up' },
          translation: { status: translationHealthy ? 'up' : 'down' },
          websocket: { status: 'up' },
          // #9609 — `loaded`, `missing`, `unreadable` ou `unchecked` : sans elle, le lieu des sessions est inconnu.
          geoip: { status: geoIpDatabaseStatus() },
        },
        uptime: process.uptime(),
      });
    } catch (error) {
      logger.error('health check failed', error as Error);
      return reply.code(503).send({ status: 'unhealthy', timestamp: new Date().toISOString() });
    }
  });
}
