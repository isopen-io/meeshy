/**
 * LES SEPT EXTENSIONS DU BLOC `game` (#9384 à #9392) — servies À CÔTÉ de l'existant,
 * jamais à sa place : un ancien client ignore les clés qu'il ne connaît pas, et
 * le schéma partagé fait tomber seule une extension qu'il ne sait pas lire.
 *
 * La passerelle sait ce qu'elle PERSISTE ; tout le reste se déduit par
 * `buildGameBlockExtras` (`@meeshy/shared/utils/game/game-block-extras`), écrit
 * une fois. Ce service rassemble les FAITS — consentement, groupe de la semaine
 * (les autres sur l'instantané, soi en direct), amis, duo, saison, trophées,
 * Atlas, réglages — et les lui passe : c'est la recomposition par site qui fait
 * diverger les clients.
 *
 * Lecture SEULE du point de vue du jeu : aucun crédit, aucun placement. Les
 * lectures partent en parallèle ; une qui échoue fait partir le bloc sans ses
 * extensions (journalisé), jamais à moitié rempli.
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { GameAchievementRarities, GamePhotoBlock } from '@meeshy/shared/types/game';
import { seasonSchedule } from './SeasonScheduleService';
import { buildGameBlockExtras, type GameBlockExtras, type GameBlockExtrasFacts } from '@meeshy/shared/utils/game/game-block-extras';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { AchievementRarityService } from './AchievementRarityService';
import { AtlasService } from './AtlasService';
import { DuoService } from './DuoService';
import { GameProfileService } from './GameProfileService';
import { GamePhotoService } from './GamePhotoService';
import type { LeagueFacts } from './LeagueAccess';
import { LeagueService, type LeaguePlacement } from './LeagueService';
import { READ_ONLY_CREDIT } from './MissionService';
import { SeasonService } from './SeasonService';
import { TrophyService } from './TrophyService';
import { dayKeyOf, minuteOfDayInTimezone } from './gameClock';

const log = enhancedLogger.child({ module: 'GameBlockExtrasService' });

export type ExtrasBase = {
  readonly userId: string;
  readonly score: number;
  readonly levelRecord: number | null;
  /** Le niveau max à vie (#10846) : il ouvre ligues et duo après un Prestige. */
  readonly levelMaxLifetime?: number | null;
  readonly prestige: number;
  readonly flameDays: number;
  readonly balance: number;
  readonly timezone: string | null;
  /** Ce que la loi des ligues lit du compte, quand l'appelant l'a déjà lu. */
  readonly leagueFacts?: LeagueFacts;
  readonly now?: Date;
};

export type GameBlockExtrasDeps = {
  readonly league?: LeagueService;
  readonly duo?: DuoService;
  readonly seasons?: SeasonService;
  readonly trophies?: TrophyService;
  readonly atlas?: AtlasService;
  readonly profile?: GameProfileService;
  readonly rarity?: Pick<AchievementRarityService, 'served'>;
  readonly photo?: Pick<GamePhotoService, 'block'>;
};

export class GameBlockExtrasService {
  private readonly league: LeagueService;

  private readonly duo: DuoService;

  private readonly seasons: SeasonService;

  private readonly trophies: TrophyService;

  private readonly atlas: AtlasService;

  private readonly profile: GameProfileService;

  private readonly rarity: Pick<AchievementRarityService, 'served'>;

  private readonly photo: Pick<GamePhotoService, 'block'>;
  private readonly prisma: PrismaClient;

  constructor(prisma: PrismaClient, deps: GameBlockExtrasDeps = {}) {
    this.prisma = prisma;
    this.profile = deps.profile ?? new GameProfileService(prisma);
    this.league = deps.league ?? new LeagueService(prisma, { profile: this.profile });
    this.seasons =
      deps.seasons ?? new SeasonService(prisma, { creditPoints: READ_ONLY_CREDIT, grantFreeze: async () => undefined });
    this.duo = deps.duo ?? new DuoService(prisma, { creditPoints: READ_ONLY_CREDIT });
    this.trophies = deps.trophies ?? new TrophyService(prisma, { profile: this.profile });
    this.atlas = deps.atlas ?? new AtlasService(prisma);
    this.rarity = deps.rarity ?? new AchievementRarityService(prisma);
    this.photo = deps.photo ?? new GamePhotoService(prisma);
  }

  /** Les réglages et le registre photo (#10162), ou `null` : illisibles, ils s'absentent SANS emporter les autres extensions. */
  private async photoBlock(userId: string, balance: number): Promise<GamePhotoBlock | null> {
    try {
      return await this.photo.block(userId, { balance });
    } catch (error) {
      log.warn('photo moments unavailable, block served without them', { error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  }

  /** La carte des raretés, ou `null` : vide ou illisible, elle s'absente SANS emporter les autres extensions. */
  private async achievementRarities(now: Date): Promise<GameAchievementRarities | null> {
    try {
      const served = await this.rarity.served(now);
      return Object.keys(served).length === 0 ? null : served;
    } catch (error) {
      log.warn('achievement rarities unavailable, block served without them', { error: error instanceof Error ? error.message : String(error) });
      return null;
    }
  }

  /** Le pseudonyme du joueur : parmi ceux de son groupe quand il est placé, lu seul sinon. */
  private async pseudonym(userId: string, { group }: LeaguePlacement): Promise<string | null> {
    return group === null ? this.league.pseudonyms.current(userId) : (group.names.get(userId) ?? null);
  }

  /** Les extensions, ou `null` quand une lecture a échoué : le bloc part sans elles. */
  async build(base: ExtrasBase): Promise<GameBlockExtras | null> {
    const now = base.now ?? new Date();
    const reading = this.league.reading(base.userId, now, base.leagueFacts);
    try {
      const placing = this.league.placement(base.userId, now, reading);
      const [placement, friends, pseudonym, duo, season, trophies, atlas, settings, schedule] = await Promise.all([
        placing,
        this.league.friendsFacts(base.userId, now, reading),
        placing.then((placed) => this.pseudonym(base.userId, placed)),
        this.duo.current(base.userId, now, base),
        this.seasons.state(base.userId, now, false, base),
        this.trophies.list(base.userId),
        this.atlas.state(base.userId),
        reading.settings(),
        seasonSchedule(this.prisma),
      ]);

      const facts: GameBlockExtrasFacts = {
        userId: base.userId,
        today: dayKeyOf(now, base.timezone),
        minuteOfDay: minuteOfDayInTimezone(now, base.timezone),
        score: base.score,
        levelRecord: base.levelRecord,
        levelMaxLifetime: base.levelMaxLifetime ?? null,
        prestige: base.prestige,
        flameDays: base.flameDays,
        balance: base.balance,
        adultVerified: placement.adultVerified,
        league: {
          consented: placement.consented,
          pseudonym,
          group:
            placement.group === null
              ? null
              : { league: placement.group.league, groupId: placement.group.groupId, members: placement.group.members },
          friendIds: friends.friendIds,
          friendsWeekPoints: friends.weekPoints,
        },
        duo,
        season: { stars: season.stars, claimedSteps: season.claimedSteps, sealOwned: season.sealOwned },
        schedule,
        trophies,
        showcaseOrder: settings.showcaseOrder,
        atlas,
        visibility: settings.visibility,
      };
      const extras = buildGameBlockExtras(facts);
      const [achievementRarities, photo] = await Promise.all([this.achievementRarities(now), this.photoBlock(base.userId, base.balance)]);
      return {
        ...extras,
        ...(achievementRarities === null ? {} : { achievementRarities }),
        ...(photo === null ? {} : { photo }),
      };
    } catch (error) {
      log.warn('game block extensions unavailable, block served without them', {
        userId: base.userId,
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }
}
