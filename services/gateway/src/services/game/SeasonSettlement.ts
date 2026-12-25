/**
 * LE RÈGLEMENT D'UNE SAISON (#26477) — coupe, Gloire et trophée du parcours
 * terminé. L'étape 40 est réclamée AVANT d'être réglée : si une écriture échoue
 * entre les deux, le nouvel essai du joueur ou le passage de nuit termine.
 * Rejouable sans doublon : `season:<n>` et la clé du trophée sont uniques.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { SeasonClaimResponse } from '@meeshy/shared/types/game';
import { SEASON_STEPS, seasonSettlement } from '@meeshy/shared/utils/game/season';
import { seasonCupTrophy } from '@meeshy/shared/utils/game/trophies';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import { GloryService } from './GloryService';
import { TrophyService } from './TrophyService';

const log = enhancedLogger.child({ module: 'SeasonSettlement' });

const FORGOTTEN_PER_PASS = 200;

export type SeasonOutcome = Pick<SeasonClaimResponse, 'completed' | 'gloryGained'>;

export const NOT_SETTLED: SeasonOutcome = { completed: false, gloryGained: 0 };

type SeasonOf = { readonly userId: string; readonly season: number; readonly now: Date };

export class SeasonSettlement {
  private readonly glory: GloryService;

  private readonly trophies: TrophyService;

  constructor(
    private readonly prisma: PrismaClient,
    deps: { readonly glory?: GloryService; readonly trophies?: TrophyService } = {},
  ) {
    this.glory = deps.glory ?? new GloryService(prisma);
    this.trophies = deps.trophies ?? new TrophyService(prisma);
  }

  async settle({ userId, season, now }: SeasonOf): Promise<SeasonOutcome> {
    const settlement = seasonSettlement({ season, stepsReached: SEASON_STEPS });
    const credited =
      settlement.glory > 0 &&
      (await this.glory.credit({ userId, delta: settlement.glory, reason: 'season', requestId: `season:${season}`, meta: { season } }));
    if (settlement.cup) await this.trophies.award(userId, seasonCupTrophy(season), now);
    await this.prisma.gameSeason.updateMany({ where: { userId, number: season }, data: { settledAt: now } });
    return { completed: settlement.completed, gloryGained: credited ? settlement.glory : 0 };
  }

  async settleIfUnfinished(params: SeasonOf): Promise<SeasonOutcome> {
    const row = await this.prisma.gameSeason.findUnique({
      where: { userId_number: { userId: params.userId, number: params.season } },
      select: { settledAt: true },
    });
    return row !== null && row.settledAt === null ? this.settle(params) : NOT_SETTLED;
  }

  /** Les parcours terminés restés sans règlement ; rend le nombre de saisons réglées. */
  async settleForgotten(now: Date = new Date()): Promise<number> {
    const rows = await this.prisma.gameSeason.findMany({
      where: { claimedSteps: { has: SEASON_STEPS }, ...unsetOrNull('settledAt') },
      select: { userId: true, number: true },
      orderBy: { updatedAt: 'asc' },
      take: FORGOTTEN_PER_PASS,
    });
    let settled = 0;
    for (const row of rows) {
      try {
        await this.settle({ userId: row.userId, season: row.number, now });
        settled += 1;
      } catch (error) {
        log.error('season settlement failed — the next pass will retry it', { userId: row.userId, season: row.number, error: String(error) });
      }
    }
    return settled;
  }
}
