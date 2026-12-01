/**
 * Le raccord des portes de connexion à l'e-mail « Nouvelle connexion » (#21220).
 *
 * Chaque porte qui crée une session l'appelle une fois la session née, sans
 * l'attendre : l'envoi se détache, et ni sa lenteur ni son échec n'atteignent
 * la réponse. Le seuil de rafale vit dans le magasin partagé de la grappe, la
 * décision dans `services/auth/new-session-email.ts`.
 */
import { getCacheStore } from '../../services/CacheStore';
import {
  sendNewSessionEmail,
  type NewSessionContext,
  type NewSessionEmailDeps,
} from '../../services/auth/new-session-email';
import { getJwtSecret } from '../../utils/secrets';
import { enhancedLogger } from '../../utils/logger-enhanced';

const logger = enhancedLogger.child({ module: 'AnnounceNewSession' });

export type NewSessionEmailSources = Pick<NewSessionEmailDeps, 'users' | 'email'>;

export function announceNewSession(sources: NewSessionEmailSources, context: NewSessionContext): void {
  const run = async () =>
    sendNewSessionEmail({ ...sources, throttle: getCacheStore(), jwtSecret: getJwtSecret() }, context);
  run().catch((error: unknown) => logger.error('New session email could not be scheduled', { error }));
}
