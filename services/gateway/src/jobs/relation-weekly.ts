/**
 * Le job des CERCLES (#13932) : le rattrapage de la Connaissance automatique,
 * passé sous `BackgroundJobsManager.startAll`.
 *
 * Le nom dit la maille de la série (la semaine ISO UTC), pas le pas du job : la
 * Connaissance se calcule sur une semaine GLISSANTE, donc le rattrapage passe
 * toutes les heures (chaque échange est déjà jugé sur le moment ; cette passe ne
 * rattrape que ce qui a échoué). Idempotent — un redémarrage ou une seconde
 * instance rejoue le même résultat (voir `relationCatchUp`).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { createAcquaintanceNotifier } from '../services/relations/acquaintanceNotifier.js';
import { runRelationCatchUp, type RelationCatchUpReport } from '../services/relations/relationCatchUp.js';
import type { RelationIo } from '../socketio/relationEvents.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { guardedInterval } from '../utils/guarded-timer.js';

const logger = enhancedLogger.child({ module: 'RelationWeeklyJob' });

export const RELATION_WEEKLY_CHECK_MS = 60 * 60 * 1000;

export class RelationWeeklyJob {
  private intervalId: NodeJS.Timeout | null = null;
  private running = false;

  /**
   * `resolveIO` est relu à CHAQUE passe (#19538) : le job démarre avant que
   * Socket.IO soit monté, et une Connaissance née toute seule doit apparaître
   * aussitôt dans « Mes cercles » des deux personnes.
   */
  constructor(
    private readonly prisma: PrismaClient,
    private readonly options: { readonly resolveIO?: () => RelationIo | undefined } = {},
  ) {}

  start(): void {
    if (this.intervalId) {
      logger.warn('Job already running');
      return;
    }
    logger.info('Starting relation job (automatic acquaintance catch-up, every hour)');
    this.intervalId = guardedInterval({
      name: 'relation-weekly',
      everyMs: RELATION_WEEKLY_CHECK_MS,
      logger,
      run: () => {
        this.runNow().catch(/* istanbul ignore next -- runNow() never rejects */ (err) => logger.error('Relation catch-up failed', err));
      },
    });
    this.intervalId.unref?.();
  }

  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /** `null` quand la passe a échoué (journalisé) ou qu'une autre court encore : le job survit, la prochaine passe rattrape. */
  async runNow(now: Date = new Date()): Promise<RelationCatchUpReport | null> {
    if (this.running) return null;
    this.running = true;
    try {
      const report = await runRelationCatchUp({
        prisma: this.prisma,
        now: () => now,
        io: this.options.resolveIO?.(),
        notify: createAcquaintanceNotifier(this.prisma),
      });
      if (report.created + report.raised + report.cancelled + report.failed > 0) logger.info('Relation catch-up done', report);
      return report;
    } catch (error) {
      logger.error('Relation catch-up failed', error);
      return null;
    } finally {
      this.running = false;
    }
  }
}
