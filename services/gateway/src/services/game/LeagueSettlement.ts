/**
 * LE CYCLE D'UNE LIGUE (#9384) — placement, instantané, règlement, purge. Les
 * tâches planifiées (`jobs/game-league.ts`) n'appellent que `runDue`. La LOI
 * (répartition en groupes, classement, zones, coupes, Gloire de montée,
 * instantané de 4 h, fermeture du dimanche 20 h) vient de
 * `@meeshy/shared/utils/game/league` : rien n'est réécrit ici.
 *
 * ## Idempotent et rejouable
 *
 *  - les groupes d'une semaine s'écrivent tous ou aucun ; l'instantané de chacun
 *    porte ses membres prévus, et un passage interrompu se complète d'après lui ;
 *  - un groupe se règle une fois (`settledAt`) ; la Gloire et les coupes portent
 *    leur propre clé (`league:<semaine>`, `trophy.league-cup.…`) — rejouer un
 *    règlement interrompu ne paie rien deux fois ;
 *  - l'instantané ne change qu'une fois par jour de groupe.
 *
 * ## Ce que la ligue ne fait pas
 *
 *  - un groupe de moins de deux joueurs actifs ne paie RIEN : un classement
 *    sans adversaire n'est pas une compétition (et un compte seul y gagnerait
 *    l'or toutes les semaines) ;
 *  - un compte suspendu (présence coupée, caché de la recherche, « Jeu masqué »)
 *    ou sans consentement n'est ni placé ni réglé (conformité A-7) ;
 *  - deux comptes bloqués ne se retrouvent jamais ensemble (`leagueGrouping`) ;
 *  - la durée de conservation est tenue : groupes, appartenances et points de
 *    semaine disparaissent 4 semaines après la fin de la saison (conformité A-9).
 *
 * ## Approximations assumées
 *
 *  - le fuseau d'un groupe est celui de la majorité de ses membres : la
 *    fermeture et l'instantané suivent ce fuseau, les points de chaque membre
 *    suivent le sien (écart borné à quelques heures) ;
 *  - un inscrit en cours de semaine est placé la semaine SUIVANTE.
 */

import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { addDays } from '@meeshy/shared/utils/game/day-prng';
import {
  isLeagueWeekPlaceable,
  leagueSnapshotDay,
  leagueWeekClose,
  leagueWeekKey,
  nextLeague,
  partitionLeagueGroups,
  previousLeague,
  settleLeagueGroup,
  type LeagueGroup,
  type LeagueKey,
} from '@meeshy/shared/utils/game/league';
import { scheduledSeasonAt, scheduledSeasonCalendar } from '@meeshy/shared/utils/game/season-schedule';
import { currentSeasonSchedule, seasonScheduleForWrite } from './SeasonScheduleService';
import { leagueCupTrophy } from '@meeshy/shared/utils/game/trophies';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { GameNotifier, type GameNotificationEvent } from './GameNotifier';
import { GloryService } from './GloryService';
import { GameWeekPointsRecorder, totalOfDays } from './GameWeekPoints';
import { accessOf, leagueFactsOf, suspendedAmong } from './LeagueAccess';
import { LeaguePseudonymService } from './LeaguePseudonymService';
import { TrophyService } from './TrophyService';
import { blockPairs, separateBlockedMembers } from './leagueGrouping';
import { dayKeyOf, effectiveZone, instantOfLocal, minuteOfDayInTimezone } from './gameClock';

const log = enhancedLogger.child({ module: 'LeagueSettlement' });

/** Combien de semaines récentes mesurent l'activité qui répartit les groupes. */
const ACTIVITY_WEEKS = 3;
const PAGE = 500;
const PLAN_TIMEOUT_MS = 60_000;
/** La conservation : 4 semaines après la fin de la saison. */
export const LEAGUE_RETENTION_DAYS = 28;

/**
 * L'horizon de la purge (#9947) : les semaines d'avant ce lundi n'ont plus ni
 * groupe, ni appartenance, ni points. `null` tant que rien n'est à purger. La
 * purge et la lecture d'une semaine passée (`GameArchiveService`) le partagent.
 */
export function leagueRetentionHorizon(now: Date, schedule = currentSeasonSchedule()): string | null {
  const day = addDays(dayKeyOf(now, 'UTC'), -LEAGUE_RETENTION_DAYS);
  const season = scheduledSeasonAt(schedule, day);
  if (season !== null) return scheduledSeasonCalendar(schedule, season)?.startDay ?? null;
  // Hors saison (#10016 : intervalle ou pause programmés) : les ligues, hebdomadaires, ont continué ;
  // ce qui précède la semaine d'il y a 28 jours est déjà plus vieux que la conservation — dès qu'une
  // saison a existé avant. Avant la toute première saison, rien n'est à purger (comportement inchangé).
  const first = scheduledSeasonCalendar(schedule, 1);
  return first !== null && day > first.endDay ? leagueWeekKey(day) : null;
}
/** Combien de temps, après sa fermeture, un groupe non réglé retient le placement de la semaine suivante. */
export const SETTLEMENT_GRACE_MS = 6 * 3_600_000;

function isP2002(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

export type LeagueRunReport = {
  readonly snapshots: number;
  readonly settled: number;
  readonly placed: number;
  readonly purged: number;
};

type Entrant = {
  readonly userId: string;
  readonly timezone: string | null;
  readonly blockedUserIds: readonly string[];
};

const ENTRANT_SELECT = {
  id: true,
  engagementScore: true,
  levelRecord: true,
  birthDate: true,
  publicLeagueConsentAt: true,
  timezone: true,
  blockedUserIds: true,
} as const;

type EntrantRow = Prisma.UserGetPayload<{ select: typeof ENTRANT_SELECT }>;

/** Le fuseau le plus fréquent des membres (égalité : ordre alphabétique — déterministe). */
export function modalTimezone(zones: readonly (string | null)[]): string {
  const counts = new Map<string, number>();
  for (const zone of zones) counts.set(effectiveZone(zone), (counts.get(effectiveZone(zone)) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? 'UTC';
}

/** Le groupe tel qu'il s'écrit : son instantané à zéro EST la liste de ses membres prévus. */
function groupRow(group: LeagueGroup, entrants: ReadonlyMap<string, Entrant>, now: Date): Prisma.LeagueGroupWeekCreateManyInput {
  const timezone = modalTimezone(group.memberIds.map((id) => entrants.get(id)?.timezone ?? null));
  const close = leagueWeekClose(group.weekKey);
  return {
    groupId: group.groupId,
    weekKey: group.weekKey,
    league: group.league,
    timezone,
    memberCount: group.memberIds.length,
    closeAt: instantOfLocal({ dayKey: close.dayKey, minuteOfDay: close.minuteOfDay, timezone }),
    snapshotDay: leagueSnapshotDay({ dayKey: dayKeyOf(now, timezone), minuteOfDay: minuteOfDayInTimezone(now, timezone) }),
    snapshot: Object.fromEntries(group.memberIds.map((id) => [id, 0])),
    settledAt: null,
  };
}

export type LeagueSettlementDeps = {
  readonly glory?: GloryService;
  readonly trophies?: TrophyService;
  readonly pseudonyms?: LeaguePseudonymService;
  readonly points?: GameWeekPointsRecorder;
  /** Annonce à chaque membre SON résultat (#9490) ; remplaçable en test. */
  readonly notifier?: Pick<GameNotifier, 'notify'>;
};

export class LeagueSettlement {
  private readonly glory: GloryService;

  private readonly trophies: TrophyService;

  private readonly pseudonyms: LeaguePseudonymService;

  private readonly points: GameWeekPointsRecorder;

  private readonly notifier: Pick<GameNotifier, 'notify'>;

  constructor(
    private readonly prisma: PrismaClient,
    deps: LeagueSettlementDeps = {},
  ) {
    this.glory = deps.glory ?? new GloryService(prisma);
    this.trophies = deps.trophies ?? new TrophyService(prisma);
    this.pseudonyms = deps.pseudonyms ?? new LeaguePseudonymService(prisma);
    this.points = deps.points ?? new GameWeekPointsRecorder(prisma);
    this.notifier = deps.notifier ?? new GameNotifier(prisma);
  }

  /** Un passage : instantanés, règlements dus, placement de la semaine, purge. */
  async runDue(now: Date = new Date()): Promise<LeagueRunReport> {
    const settled = await this.settleDue(now);
    const placed = await this.placeCurrentWeek(now);
    const snapshots = await this.refreshSnapshots(now);
    const purged = await this.purgeOld(now);
    return { snapshots, settled, placed, purged };
  }

  // --- L'instantané ---

  /** Fige, une fois par jour de groupe (4 h locales), les totaux que les AUTRES membres voient. */
  async refreshSnapshots(now: Date = new Date()): Promise<number> {
    const groups = await this.prisma.leagueGroupWeek.findMany({
      where: { settledAt: null },
      select: { groupId: true, weekKey: true, timezone: true, snapshotDay: true },
      take: 5000,
    });
    let refreshed = 0;
    for (const group of groups) {
      const day = leagueSnapshotDay({ dayKey: dayKeyOf(now, group.timezone), minuteOfDay: minuteOfDayInTimezone(now, group.timezone) });
      if (group.snapshotDay === day) continue;
      const members = await this.memberIds(group.groupId);
      const days = await this.points.weekDays(group.weekKey, members);
      const snapshot = Object.fromEntries(members.map((id) => [id, totalOfDays(days.get(id))]));
      await this.prisma.leagueGroupWeek.update({ where: { groupId: group.groupId }, data: { snapshot, snapshotDay: day } });
      refreshed += 1;
    }
    return refreshed;
  }

  private async memberIds(groupId: string): Promise<string[]> {
    const rows = await this.prisma.leagueMembership.findMany({ where: { groupId }, select: { userId: true }, take: 100 });
    return rows.map((row) => row.userId);
  }

  // --- Le règlement ---

  /** Règle chaque groupe dont la fermeture (dimanche 20 h, fuseau du groupe) est passée. */
  async settleDue(now: Date = new Date()): Promise<number> {
    const due = await this.prisma.leagueGroupWeek.findMany({
      where: { settledAt: null, closeAt: { lte: now } },
      select: { groupId: true, weekKey: true, league: true },
      orderBy: { closeAt: 'asc' },
      take: 2000,
    });
    let settled = 0;
    for (const group of due) {
      try {
        await this.settleGroup({ groupId: group.groupId, weekKey: group.weekKey, league: group.league as LeagueKey, now });
        settled += 1;
      } catch (error) {
        log.error('league group settlement failed — it will be retried', { groupId: group.groupId, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return settled;
  }

  private async settleGroup(params: { readonly groupId: string; readonly weekKey: string; readonly league: LeagueKey; readonly now: Date }): Promise<void> {
    const { groupId, weekKey, league, now } = params;
    const memberIds = await this.memberIds(groupId);
    const [users, suspended, days] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: memberIds } }, select: ENTRANT_SELECT, take: memberIds.length }),
      suspendedAmong(this.prisma, memberIds),
      this.points.weekDays(weekKey, memberIds),
    ]);
    const active = new Set(users.filter((u) => accessOf(leagueFactsOf(u, now)).status === 'open' && !suspended.has(u.id)).map((u) => u.id));
    const members = memberIds.filter((id) => active.has(id)).map((id) => ({ userId: id, weekPoints: totalOfDays(days.get(id)) }));

    // Un groupe sans adversaire ne paie rien : on grave les rangs, pas les récompenses.
    const rewarded = members.length >= 2;
    const outcomes = settleLeagueGroup({ groupId, league, members });
    const results: GameNotificationEvent[] = [];

    for (const result of outcomes) {
      await this.prisma.leagueMembership.updateMany({
        where: { userId: result.userId, weekKey },
        data: {
          finalRank: result.rank,
          finalPoints: result.weekPoints,
          zone: rewarded ? result.zone : 'safe',
          cup: rewarded ? result.cup : null,
          settledAt: now,
        },
      });
      if (!rewarded) continue;
      if (result.outcome.glory > 0) {
        await this.glory.credit({
          userId: result.userId,
          delta: result.outcome.glory,
          reason: 'league',
          requestId: `league:${weekKey}`,
          meta: { weekKey, league, promoted: result.outcome.promoted, cup: result.cup },
        });
      }
      if (result.cup !== null) await this.trophies.award(result.userId, leagueCupTrophy({ weekKey, league, cup: result.cup }), now);
      results.push({ kind: 'league-result', recipientId: result.userId, weekKey, league, nextLeague: result.outcome.nextLeague, zone: result.zone, cup: result.cup });
    }
    // Les membres écartés (suspendus, retirés) gardent leur ligne, sans rang ni récompense.
    await this.prisma.leagueMembership.updateMany({
      where: { groupId, settledAt: null },
      data: { settledAt: now, zone: 'safe', cup: null },
    });
    await this.prisma.leagueGroupWeek.update({ where: { groupId }, data: { settledAt: now } });
    await this.announce(results);
  }

  /**
   * Annonce à chaque membre SON résultat, APRÈS que le groupe est réglé : une panne de notification ne
   * retient ni ne défait un règlement, et un règlement rejoué n'annonce pas deux fois (clé par semaine).
   */
  private async announce(events: readonly GameNotificationEvent[]): Promise<void> {
    for (const event of events) {
      await Promise.resolve(this.notifier.notify(event)).catch((error: unknown) =>
        log.warn('league result notification failed', { error: error instanceof Error ? error.message : String(error) }),
      );
    }
  }

  // --- Le placement ---

  /**
   * Place la semaine courante (celle du lundi UTC) quand la précédente est close
   * pour tout le monde. Déjà placée, elle est seulement complétée.
   */
  async placeCurrentWeek(now: Date = new Date()): Promise<number> {
    const weekKey = leagueWeekKey(dayKeyOf(now, 'UTC'));
    return this.placeWeek(weekKey, now);
  }

  async placeWeek(weekKey: string, now: Date = new Date()): Promise<number> {
    // Les ligues ont leur propre première semaine (2026-10-12), indépendante de
    // l'ouverture des saisons (repoussée au 2026-12-21, #10014).
    if (!isLeagueWeekPlaceable(weekKey)) return 0;
    if ((await this.prisma.leagueGroupWeek.count({ where: { weekKey } })) > 0) return this.completeMemberships(weekKey, now);
    // On attend les groupes pas encore fermés, et ceux qu'on vient de fermer le temps
    // de les régler ; un groupe dont le règlement échoue encore `SETTLEMENT_GRACE_MS`
    // après sa fermeture ne retient plus la semaine de tout le monde (ses membres
    // repartent de leur ligue, sans montée ni descente — il sera réglé à part).
    const pending = await this.prisma.leagueGroupWeek.count({
      where: { settledAt: null, weekKey: { lt: weekKey }, closeAt: { gt: new Date(now.getTime() - SETTLEMENT_GRACE_MS) } },
    });
    if (pending > 0) return 0;

    const entrants = await this.loadEntrants(now);
    if (entrants.length === 0) return 0;

    const previousWeek = addDays(weekKey, -7);
    const lastWeeks = Array.from({ length: ACTIVITY_WEEKS }, (_, i) => addDays(weekKey, -7 * (i + 1)));
    const [leagueOf, activity] = await Promise.all([
      this.previousLeagues(previousWeek, entrants.map((e) => e.userId)),
      this.recentActivity(lastWeeks, entrants.map((e) => e.userId)),
    ]);

    const byLeague = new Map<LeagueKey, Entrant[]>();
    for (const entrant of entrants) {
      const league = leagueOf.get(entrant.userId) ?? 'quartz';
      byLeague.set(league, [...(byLeague.get(league) ?? []), entrant]);
    }

    const blocked = blockPairs(entrants.map((e) => ({ id: e.userId, blockedUserIds: e.blockedUserIds })));
    const byId = new Map(entrants.map((e) => [e.userId, e]));
    const data = [...byLeague.entries()].flatMap(([league, members]) =>
      separateBlockedMembers(
        partitionLeagueGroups({ weekKey, league, entrants: members.map((m) => ({ userId: m.userId, activity: activity.get(m.userId) ?? 0 })) }),
        blocked,
      ).map((group) => groupRow(group, byId, now)),
    );
    await this.writePlan(data);
    return this.completeMemberships(weekKey, now);
  }

  /** Tous les groupes ou aucun : « un groupe existe » veut dire « le plan de la semaine est entier ». */
  private async writePlan(data: Prisma.LeagueGroupWeekCreateManyInput[]): Promise<void> {
    try {
      await this.prisma.$transaction((tx) => tx.leagueGroupWeek.createMany({ data }), { timeout: PLAN_TIMEOUT_MS });
    } catch (err) {
      // Une autre passerelle a écrit le sien : on complète celui-là.
      if (!isP2002(err)) throw err;
    }
  }

  /**
   * Inscrit les membres prévus et encore absents. Une erreur remonte : tant que le
   * plan n'est pas servi, `refreshSnapshots` ne doit pas réécrire l'instantané qui le porte.
   */
  private async completeMemberships(weekKey: string, now: Date): Promise<number> {
    const [groups, counts] = await Promise.all([
      this.prisma.leagueGroupWeek.findMany({ where: { weekKey, settledAt: null }, select: { groupId: true, league: true, snapshot: true } }),
      this.prisma.leagueMembership.groupBy({ by: ['groupId'], where: { weekKey }, _count: { _all: true } }),
    ]);
    const present = new Map(counts.map((row) => [row.groupId, row._count._all]));
    let placed = 0;
    for (const group of groups) {
      const planned = Object.keys((group.snapshot ?? {}) as Record<string, number>);
      if ((present.get(group.groupId) ?? 0) >= planned.length) continue;
      const already = new Set(await this.memberIds(group.groupId));
      const missing = await this.stillEligible(planned.filter((id) => !already.has(id)), now);
      placed += await this.enrol({ weekKey, groupId: group.groupId, league: group.league, userIds: missing });
    }
    return placed;
  }

  private async enrol(params: { readonly weekKey: string; readonly groupId: string; readonly league: string; readonly userIds: readonly string[] }): Promise<number> {
    const { weekKey, groupId, league } = params;
    let placed = 0;
    for (const userId of params.userIds) {
      try {
        await this.prisma.leagueMembership.create({ data: { userId, weekKey, groupId, league, settledAt: null }, select: { id: true } });
        placed += 1;
      } catch (err) {
        if (!isP2002(err)) throw err;
      }
    }
    return placed;
  }

  private async stillEligible(userIds: readonly string[], now: Date): Promise<string[]> {
    if (userIds.length === 0) return [];
    const users = await this.prisma.user.findMany({ where: { id: { in: [...userIds] } }, select: ENTRANT_SELECT, take: userIds.length });
    return (await this.eligibleAmong(users, now)).map((user) => user.id);
  }

  private async eligibleAmong<T extends EntrantRow>(users: readonly T[], now: Date): Promise<T[]> {
    const open = users.filter((user) => accessOf(leagueFactsOf(user, now)).status === 'open');
    const suspended = await suspendedAmong(this.prisma, open.map((user) => user.id));
    return open.filter((user) => !suspended.has(user.id));
  }

  /** Les inscrits dont l'accès est ouvert et l'appartenance non suspendue, pseudonyme posé. */
  private async loadEntrants(now: Date): Promise<Entrant[]> {
    const entrants: Entrant[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.prisma.user.findMany({
        where: { publicLeagueConsentAt: { not: null }, ...(cursor ? { id: { gt: cursor } } : {}) },
        select: ENTRANT_SELECT,
        orderBy: { id: 'asc' },
        take: PAGE,
      });
      if (page.length === 0) break;
      cursor = page[page.length - 1]!.id;
      for (const user of await this.eligibleAmong(page, now)) {
        await this.pseudonyms.ensure(user.id, now);
        entrants.push({ userId: user.id, timezone: user.timezone ?? null, blockedUserIds: (user.blockedUserIds ?? []) as string[] });
      }
      if (page.length < PAGE) break;
    }
    return entrants;
  }

  /** La ligue où chacun joue : celle de la semaine précédente, déplacée par sa zone ; Quartz sinon. */
  private async previousLeagues(previousWeek: string, userIds: readonly string[]): Promise<Map<string, LeagueKey>> {
    const result = new Map<string, LeagueKey>();
    for (let i = 0; i < userIds.length; i += PAGE) {
      const rows = await this.prisma.leagueMembership.findMany({
        where: { weekKey: previousWeek, userId: { in: userIds.slice(i, i + PAGE) } },
        select: { userId: true, league: true, zone: true },
        take: PAGE,
      });
      for (const row of rows) {
        const league = row.league as LeagueKey;
        const moved = row.zone === 'promotion' ? nextLeague(league) : row.zone === 'relegation' ? previousLeague(league) : null;
        result.set(row.userId, moved ?? league);
      }
    }
    return result;
  }

  /** Les points des dernières semaines : l'activité qui répartit les groupes. */
  private async recentActivity(weekKeys: readonly string[], userIds: readonly string[]): Promise<Map<string, number>> {
    const totals = new Map<string, number>();
    for (let i = 0; i < userIds.length; i += PAGE) {
      const rows = await this.prisma.gameWeekPoints.findMany({
        where: { weekKey: { in: [...weekKeys] }, userId: { in: userIds.slice(i, i + PAGE) } },
        select: { userId: true, points: true },
        take: PAGE * 8 * ACTIVITY_WEEKS,
      });
      for (const row of rows) totals.set(row.userId, (totals.get(row.userId) ?? 0) + row.points);
    }
    return totals;
  }

  // --- La conservation ---

  /**
   * Supprime groupes, appartenances et points de semaine des saisons terminées
   * depuis plus de `LEAGUE_RETENTION_DAYS` jours (conformité A-9). Les trophées
   * gardés ne portent ni pseudonyme ni total d'un autre. Les semaines de ligue
   * d'AVANT la saison 1 (du 2026-10-12 au 2026-12-20, #10014) forment une
   * pré-saison qui finit avec elle : elles partent 4 semaines après le
   * 2026-12-20, avec le premier horizon de saison.
   */
  async purgeOld(now: Date = new Date()): Promise<number> {
    // Une purge DÉTRUIT : jamais sur la constante faute de calendrier lu (audit #10016) — on la diffère.
    let schedule;
    try {
      schedule = await seasonScheduleForWrite(this.prisma);
    } catch {
      log.warn('calendrier des saisons illisible : purge des ligues différée');
      return 0;
    }
    const horizon = leagueRetentionHorizon(now, schedule);
    if (horizon === null) return 0;
    const where = { weekKey: { lt: horizon } };
    const [groups, memberships, points] = await Promise.all([
      this.prisma.leagueGroupWeek.deleteMany({ where }),
      this.prisma.leagueMembership.deleteMany({ where }),
      this.prisma.gameWeekPoints.deleteMany({ where }),
    ]);
    return groups.count + memberships.count + points.count;
  }
}

