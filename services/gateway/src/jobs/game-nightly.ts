/**
 * Le job NOCTURNE du Jeu Meeshy (#9390) : l'instantané de rareté des succès et
 * le drapeau Mythe (les 100 Légendes les plus glorieuses), puis le règlement des
 * saisons terminées qu'un échec a laissées sans récompense (#26477). Une fois par
 * jour UTC, à partir de 3 h : le job se réveille toutes les 30 minutes.
 *
 * Le jour se RÉSERVE dans le magasin partagé (`game:nightly:<jour>`, `SET NX`,
 * #9691) : un redémarrage passé 3 h ou une seconde instance ne rejoue plus les
 * deux balayages, qui lisent tous les succès et tout le registre de Gloire.
 * Un calcul qui échoue RELÂCHE sa réservation, et la prochaine instance qui se
 * réveille le refait. Un magasin muet (panne Redis) ne retient pas le calcul :
 * le jour se tient alors par processus, comme avant — le calcul est idempotent,
 * le rejouer ne coûte que de la charge.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { AchievementRarityService } from '../services/game/AchievementRarityService.js';
import { SeasonSettlement } from '../services/game/SeasonSettlement.js';
import { getCacheStore, type CacheStore } from '../services/CacheStore.js';
import { enhancedLogger } from '../utils/logger-enhanced.js';
import { guardedInterval } from '../utils/guarded-timer.js';

const logger = enhancedLogger.child({ module: 'GameNightlyJob' });

export const GAME_NIGHTLY_CHECK_MS = 30 * 60 * 1000;
export const GAME_NIGHTLY_HOUR_UTC = 3;
/** Plus qu'un jour pour couvrir le jour entier, borné pour que le magasin ne garde pas l'historique. */
export const GAME_NIGHTLY_CLAIM_TTL_SECONDS = 36 * 60 * 60;

export type NightlyClaims = Pick<CacheStore, 'setnx' | 'del'>;

const claimKeyOf = (day: string): string => `game:nightly:${day}`;

type Claim = 'claimed' | 'taken' | 'unknown';

export class GameNightlyJob {
  private intervalId: NodeJS.Timeout | null = null;

  private lastRunDay: string | null = null;

  private readonly rarity: AchievementRarityService;

  private readonly claimsOverride: NightlyClaims | undefined;

  private readonly seasons: Pick<SeasonSettlement, 'settleForgotten'>;

  constructor(prisma: PrismaClient, rarity?: AchievementRarityService, claims?: NightlyClaims, seasons?: Pick<SeasonSettlement, 'settleForgotten'>) {
    this.rarity = rarity ?? new AchievementRarityService(prisma);
    this.seasons = seasons ?? new SeasonSettlement(prisma);
    this.claimsOverride = claims;
  }

  private claims(): NightlyClaims {
    return this.claimsOverride ?? getCacheStore();
  }

  start(): void {
    if (this.intervalId) {
      logger.warn('Job already running');
      return;
    }
    logger.info('Starting game nightly job (rarity and Mythe, once a day after 03:00 UTC)');
    this.intervalId = guardedInterval({ name: 'game-nightly', everyMs: GAME_NIGHTLY_CHECK_MS, logger, run: () => {
      this.runIfDue().catch(/* istanbul ignore next -- runIfDue() never rejects */ (err) => logger.error('Nightly check failed', err));
    } });
    this.intervalId.unref?.();
  }

  stop(): void {
    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }
  }

  /** Calcule si l'heure est passée et que le jour n'a été fait par aucune instance. `true` quand le calcul a eu lieu ici. */
  async runIfDue(now: Date = new Date()): Promise<boolean> {
    const day = now.toISOString().slice(0, 10);
    if (now.getUTCHours() < GAME_NIGHTLY_HOUR_UTC || this.lastRunDay === day) return false;
    const claim = await this.claim(day);
    if (claim === 'taken') return false;
    const done = await this.compute(now);
    if (done) {
      this.lastRunDay = day;
      return true;
    }
    if (claim === 'claimed') await this.release(day);
    return false;
  }

  /** Les deux calculs, sans regarder l'heure ; un succès réserve le jour pour les autres instances. */
  async runNow(now: Date = new Date()): Promise<void> {
    const day = now.toISOString().slice(0, 10);
    if (!(await this.compute(now))) return;
    this.lastRunDay = day;
    await this.claim(day);
  }

  /** Les deux calculs, isolés : l'échec de l'un ne retient pas l'autre. `true` quand les deux ont réussi. */
  private async compute(now: Date): Promise<boolean> {
    const steps: readonly [string, () => Promise<unknown>][] = [
      ['rarity', () => this.rarity.recomputeRarity(now)],
      ['mythic', () => this.rarity.recomputeMythic(now)],
    ];
    let failed = false;
    for (const [name, work] of steps) {
      try {
        await work();
      } catch (error) {
        failed = true;
        logger.error(`Nightly ${name} failed`, error);
      }
    }
    await this.seasons.settleForgotten(now).catch((error: unknown) => logger.error('Forgotten seasons pass failed', error));
    return !failed;
  }

  private async claim(day: string): Promise<Claim> {
    try {
      const won = await this.claims().setnx(claimKeyOf(day), new Date().toISOString(), GAME_NIGHTLY_CLAIM_TTL_SECONDS);
      return won ? 'claimed' : 'taken';
    } catch (error) {
      logger.warn('Nightly claim unavailable, holding the day in this process only', error);
      return 'unknown';
    }
  }

  private async release(day: string): Promise<void> {
    try {
      await this.claims().del(claimKeyOf(day));
    } catch (error) {
      logger.warn('Nightly claim release failed, the day stays held until its expiry', error);
    }
  }
}
