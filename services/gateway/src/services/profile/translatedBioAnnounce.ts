import type { FastifyInstance } from 'fastify';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { guardedTimeout } from '../../utils/guarded-timer';
import { getCacheStore } from '../CacheStore';
import { announceProfileChanged } from '../notifications/profile-changed';
import { BioTranslationService, coalescingBioAnnounce } from './BioTranslationService';

/** Ce que le démarrage appelle : l'annonce d'abord, puis l'écoute dès que le translator répond. */
export { startBioTranslation } from './BioTranslationService';

const log = enhancedLogger.child({ module: 'BioTranslationService' });

/** Au démarrage : une bio traduite s'annonce par le signal « fiche modifiée » (#19384), regroupé par sujet. */
export function announceTranslatedBios(fastify: FastifyInstance): void {
  BioTranslationService.announceThrough(coalescingBioAnnounce({
    claim: (key, ttlSeconds) => getCacheStore().setnx(key, '1', ttlSeconds),
    announce: (userId) => {
      void announceProfileChanged(fastify, { userId }).catch(() => undefined);
    },
    later: (run, ms) => {
      guardedTimeout({ name: 'bio-translation-announce', afterMs: ms, logger: log, run }).unref();
    },
  }));
}
