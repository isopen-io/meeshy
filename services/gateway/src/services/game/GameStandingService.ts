/**
 * LE JEU D'UN AUTRE MEMBRE (#9481) — ce qu'un lecteur apprend du niveau, du rang et
 * du trésor d'un compte, selon SON réglage. La LOI vient de `@meeshy/shared`
 * (`levelFromScore`, `levelCapForRank`, `gloryStanding`, `treasuryTier`, `flameForm`) ; la décision de
 * voir, de `GameProfileService.facetsVisibleTo` — une porte, dans l'ordre : le blocage,
 * soi / ADMIN / le cercle (`GameProfileService.viewerReach`), le réglage du membre plafonné par « caché de la
 * recherche » et « Jeu masqué ».
 *
 * ## Ce que les AMIS voient de plus (décision porteur 2026-10-06, #9541) — et les PROCHES (2026-10-31, #13930)
 *
 * Le NOMBRE de ses trophées (ses titres) n'est servi qu'à ses AMIS (niveau effectif >= Ami, `game.basic`), à soi et à
 * ADMIN/BIGBOSS, avec en plus le réglage de la VITRINE. Ses POINTS (étincelles), sa GLOIRE et sa FLAMME ne sont servis
 * qu'à PROCHE et au-dessus (`game.sparksGlory`, GAM-02) : un simple Ami ne voit du jeu que le niveau, les titres et le
 * rang — « c'est tout ce que voit un Ami du jeu » (GAM-01, RG-25). La Flamme dit si le membre a joué aujourd'hui ou
 * hier : un signal d'activité que la présence d'un Ami (« en ligne » ou rien) ne lui donne pas. Plus jamais à « tout le
 * monde », même quand le membre a ouvert son rang à tous. Le niveau, les étoiles, le rang et la division (Légende,
 * Mythe) restent ceux du réglage du rang.
 *
 * ## Ce qui ne part JAMAIS (conformité D-1 à D-5, leçon 275)
 *
 * Un PALIER, jamais un compte — sauf les points, la Gloire (#10913) et le nombre de trophées de la ligne ci-dessus : le niveau
 * et son palier, les étoiles de Prestige, la FORME de la Flamme (jamais ses jours, jamais son bonus), le rang de
 * Gloire et sa division (la Gloire à Proche et au-dessus), le palier du trésor (jamais les Meeshes). Aucune date, aucune
 * présence : la Flamme « à risque » d'hier se montre comme celle d'aujourd'hui, et une Flamme éteinte se
 * tait (`flame: null`) sans dire depuis quand.
 *
 * Un refus rend `visible: false` et deux blocs nuls — la MÊME réponse pour un compte qui n'existe
 * pas : ni 403 ni 404, qui diraient que le compte existe. Deux facettes, deux réglages : `standing`
 * (niveau, palier, étoiles, Flamme, rang) suit « rang » ; `treasury` suit « trésor ».
 */

import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { FriendGameCompact, GameStanding, UserGameProfileResponse } from '@meeshy/shared/types/game';
import { flameForm, flameStatus } from '@meeshy/shared/utils/game/flame';
import { gloryStanding, isMythicEdition, isMythicNumber, type MythicSeatRef } from '@meeshy/shared/utils/game/glory';
import { GAME_PRESTIGE_MAX, legacyLevel, legacyLevelTierKey, levelFromScore, levelTierKey } from '@meeshy/shared/utils/game/levels';
import { levelCapWithSteps } from '@meeshy/shared/utils/game/level-steps';
import { treasuryTier } from '@meeshy/shared/utils/game/treasury';
import { SPARKS_USER_SELECT, levelSparksOf, sparksOf } from './SparksFacts';
import { meeshTotalsFromLedger } from '../meesh/MeeshService';
import type { PresenceViewer } from '../PresenceVisibilityService';
import { FLAME_USER_SELECT, flameFactsOf } from './FlameService';
import { GameProfileService, type GameReach } from './GameProfileService';
import { gloryTotalFromLedger } from './GloryService';
import { MythicSeatService } from './MythicSeatService';
import { LEVEL_STEP_MISSIONS_COUNTED } from '@meeshy/shared/utils/game/level-steps';
import { countMissionsDone, levelStepFactsOf } from './LevelStepFacts';
import { visitorTrophyBound } from './TrophyService';

const CLOSED: UserGameProfileResponse = { visible: false, standing: null, treasury: null };

/** Le membre, un lien d'au moins Ami ou un administrateur : ceux à qui le nombre de trophées se montre (#9541, GAM-01). */
const isFriendly = (kind: GameReach['kind']): boolean => kind === 'self' || kind === 'friend' || kind === 'admin';

const STANDING_USER_SELECT = { ...FLAME_USER_SELECT, ...SPARKS_USER_SELECT, prestige: true } as const;

type LadderUser = Parameters<typeof sparksOf>[0] & { readonly longestStreakDays?: number | null };

/** Ce qui ne se lit pas sur la ligne du compte : sa Gloire, sa place au Mythe, ses Meeshes frappées, ses missions accomplies. */
type LadderFacts = {
  readonly glory: number;
  readonly mythicSeat: MythicSeatRef | null;
  readonly mintedLifetime: number;
  readonly missionsDone: number;
};

/**
 * Le rang et le niveau OUVERT d'un compte, depuis ses faits déjà lus — la loi UNIQUE de la fiche d'un membre
 * (`standingFor`) et du jeu des amis en lot (`compactForMany`, #22743). Le niveau se lit sur la POCHE (#10892) et
 * s'ouvre selon le rang (#9688) et les étapes RÉELLES (#9706, #10903) — Meeshes, missions, record de Flamme, rang avec
 * le Mythe —, la loi exacte du bloc `game` du membre : lues sur le record, une étape faite restait fermée jusqu'au
 * prochain crédit.
 */
function ladderOf(user: LadderUser, facts: LadderFacts) {
  const sparks = sparksOf(user);
  const rank = gloryStanding({ glory: facts.glory, mythicSeat: facts.mythicSeat });
  const steps = levelStepFactsOf({
    row: { meeshMintedLifetime: facts.mintedLifetime, longestStreakDays: user.longestStreakDays ?? 0 },
    missionsDone: facts.missionsDone,
    glory: facts.glory,
    mythic: facts.mythicSeat !== null,
  });
  const level = levelFromScore(levelSparksOf(sparks), levelCapWithSteps({ rank: rank.rank, steps }));
  return { sparks, rank, level };
}

export class GameStandingService {
  private readonly profile: GameProfileService;

  constructor(
    private readonly prisma: PrismaClient,
    deps: { readonly profile?: GameProfileService } = {},
  ) {
    this.profile = deps.profile ?? new GameProfileService(prisma);
  }

  async standingFor(params: {
    readonly viewer: PresenceViewer;
    readonly targetId: string;
    readonly now?: Date;
  }): Promise<UserGameProfileResponse> {
    const { viewer, targetId } = params;
    const now = params.now ?? new Date();

    const reach = await this.profile.viewerReach(viewer, targetId);
    const allowed = await this.profile.facetsVisibleTo({ viewer, targetId, facets: ['rank', 'treasury', 'showcase'], reach });
    const mayStanding = allowed.rank === true;
    const mayTreasury = allowed.treasury === true;
    if (!mayStanding && !mayTreasury) return CLOSED;

    const user = await this.prisma.user.findUnique({ where: { id: targetId }, select: STANDING_USER_SELECT });
    if (user === null) return CLOSED;

    const [standing, treasury] = await Promise.all([
      mayStanding
        ? this.standing(targetId, user, now, {
            friendly: isFriendly(reach.kind),
            sparksGlory: reach.sparksGlory,
            trophies: allowed.showcase === true,
            self: viewer?.userId === targetId,
          })
        : Promise.resolve(null),
      mayTreasury ? this.treasury(targetId) : Promise.resolve(null),
    ]);
    return { visible: true, standing, treasury };
  }

  /**   * `friendly` : le lecteur est le membre lui-même, un lien d'au moins Ami ou un administrateur — lui seul reçoit le
   * nombre de trophées. `sparksGlory` : le cercle ouvre aussi les étincelles, la gloire et la Flamme (Proche et au-dessus,
   * `game.sparksGlory`, #13930). `trophies` : la vitrine est ouverte à ce lecteur — lui seul reçoit le nombre.
   */
  private async standing(
    userId: string,
    user: Parameters<typeof sparksOf>[0] & { readonly levelRecord?: number | null; readonly levelMaxLifetime?: number | null; readonly prestige?: number | null } & Parameters<typeof flameFactsOf>[0],
    now: Date,
    reader: { readonly friendly: boolean; readonly sparksGlory: boolean; readonly trophies: boolean; readonly self: boolean },
  ): Promise<GameStanding> {
    const [glory, mythicSeat, meesh, missionsDone, trophyCount] = await Promise.all([
      gloryTotalFromLedger(this.prisma, userId),
      new MythicSeatService(this.prisma).seatOf(userId),
      // Les étapes RÉELLES (#10903), comme le bloc `game` du membre : ses Meeshes au registre et ses missions accomplies.
      meeshTotalsFromLedger(this.prisma, userId),
      countMissionsDone(this.prisma, userId),
      // Le membre lit son compte en direct ; un ami ou ADMIN, figé au 1er du mois comme la vitrine (#10240).
      !(reader.friendly && reader.trophies)
        ? Promise.resolve(null)
        : reader.self
          ? this.prisma.gameTrophy.count({ where: { userId } })
          : this.prisma.gameTrophy.count({ where: { userId, awardedAt: { lt: visitorTrophyBound(now) } } }),
    ]);
    // Le nombre exact de la poche (`points`, `sparks`) n'est servi qu'à Proche et au-dessus (#13930). Les champs d'hier
    // gardent l'ancienne loi pour les clients publiés.
    const { sparks, rank, level } = ladderOf(user, { glory, mythicSeat, mintedLifetime: meesh.mintedLifetime, missionsDone });
    const levelMax = Math.max(level, user.levelRecord ?? 0, user.levelMaxLifetime ?? 0);
    return {
      level: legacyLevel(level),
      tier: legacyLevelTierKey(level),
      ladder: { level, tier: levelTierKey(level), levelMaxLifetime: levelMax },
      levelMaxLifetime: levelMax,
      prestige: Math.min(GAME_PRESTIGE_MAX, Math.max(0, Math.trunc(user.prestige ?? 0))),
      flame: reader.sparksGlory ? shownFlame(user, now) : null,
      rank: rank.rank,
      division: rank.division,
      division5: rank.division5,
      mythic: rank.mythic,
      // Les clés sont ABSENTES, jamais nulles, pour un lecteur qui n'y a pas droit : rien à lire, rien à deviner.
      // `points` reste servi, aligné sur la poche ; `sparks`, `sparksLifetime` et `glory` sont additifs, même visibilité (#10846, #10913).
      ...(reader.sparksGlory ? { points: sparks.pocket, sparks: sparks.pocket, sparksLifetime: sparks.lifetime, glory } : {}),
      ...(trophyCount === null ? {} : { trophyCount }),
    };
  }

  /**
   * LE JEU DE PLUSIEURS MEMBRES, EN COMPACT ET EN LOT (#22743) — ce que la liste d'amis sert par ami. La MÊME porte
   * que `standingFor` (le blocage, le cercle, le réglage « rang », « Jeu masqué », le plafond de recherche, la vie du
   * compte) et la MÊME loi de niveau et de rang (`ladderOf`), lues une fois pour l'éventail : un nombre de requêtes
   * qui ne dépend pas du nombre d'amis. Un membre dont le rang ne se montre pas à ce lecteur est ABSENT de la carte.
   * La Gloire ne part qu'à Proche et au-dessus, à soi et à ADMIN (`sparksGlory`), comme sur la fiche.
   */
  async compactForMany(params: { readonly viewer: PresenceViewer; readonly targetIds: readonly string[] }): Promise<ReadonlyMap<string, FriendGameCompact>> {
    const { viewer } = params;
    const targetIds = [...new Set(params.targetIds)];
    if (targetIds.length === 0) return new Map();

    const reaches = await this.profile.viewerReachMany(viewer, targetIds);
    const open = await this.profile.facetVisibleToMany({ viewer, targetIds, facet: 'rank', reaches });
    const ids = targetIds.filter((id) => open.get(id) === true);
    if (ids.length === 0) return new Map();

    const [users, glories, seats, mints, missions] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, ...STANDING_USER_SELECT }, take: ids.length }),
      this.prisma.gloryLedger.groupBy({ by: ['userId'], where: { userId: { in: ids } }, _sum: { delta: true } }),
      this.prisma.mythicSeat.findMany({ where: { userId: { in: ids } }, select: { userId: true, number: true, edition: true }, take: ids.length }),
      // `reason: 'mint'` : le registre porte aussi les dons et les octrois, qui ne sont pas des frappes (`meeshTotalsFromLedger`).
      this.prisma.meeshLedger.groupBy({ by: ['userId'], where: { userId: { in: ids }, reason: 'mint' }, _count: { _all: true } }),
      this.prisma.dailyMission.groupBy({ by: ['userId'], where: { userId: { in: ids }, completedAt: { not: null } }, _count: { _all: true } }),
    ]);
    const gloryOf = new Map(glories.map((row) => [row.userId, row._sum.delta ?? 0]));
    const seatOf = new Map(
      seats.flatMap((row) => (isMythicNumber(row.number) && isMythicEdition(row.edition) ? [[row.userId, { number: row.number, edition: row.edition }] as const] : [])),
    );
    const mintedOf = new Map(mints.map((row) => [row.userId, row._count._all]));
    // Comptées jusqu'à la plus grande cible des étapes, jamais au-delà — comme `countMissionsDone`.
    const missionsOf = new Map(missions.map((row) => [row.userId, Math.min(row._count._all, LEVEL_STEP_MISSIONS_COUNTED)]));

    return new Map(
      users.map((user) => {
        const glory = gloryOf.get(user.id) ?? 0;
        const { rank, level } = ladderOf(user, {
          glory,
          mythicSeat: seatOf.get(user.id) ?? null,
          mintedLifetime: mintedOf.get(user.id) ?? 0,
          missionsDone: missionsOf.get(user.id) ?? 0,
        });
        const compact: FriendGameCompact = {
          level,
          tier: levelTierKey(level),
          rank: rank.rank,
          division: rank.division5,
          mythicSeat: rank.mythic,
          // La clé est ABSENTE, jamais nulle, pour un lecteur qui n'y a pas droit.
          ...(reaches.get(user.id)?.sparksGlory === true ? { glory } : {}),
        };
        return [user.id, compact] as const;
      }),
    );
  }

  private async treasury(userId: string): Promise<{ readonly tier: GameStandingTreasuryTier }> {
    const totals = await meeshTotalsFromLedger(this.prisma, userId);
    return { tier: treasuryTier(totals.balance).tier };
  }
}

type GameStandingTreasuryTier = ReturnType<typeof treasuryTier>['tier'];

/**
 * La forme que le visiteur voit : celle de la série tant que la Flamme est allumée, à risque ou
 * couverte par un gel — trois états indiscernables dehors. Éteinte, ou sans série : rien.
 */
function shownFlame(row: Parameters<typeof flameFactsOf>[0], now: Date) {
  const facts = flameFactsOf(row, now);
  const status = flameStatus({ lastActiveDay: facts.lastActiveDay, today: facts.today, streak: facts.streak, freezes: facts.freezes });
  return status === 'none' || status === 'out' ? null : flameForm(facts.streak);
}
