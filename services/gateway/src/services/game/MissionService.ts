/**
 * LES MISSIONS DU JOUR (#9375) — producteur UNIQUE de `DailyMission` et de
 * `GameDay`. La LOI (tirage, objectifs, récompenses, Heure du Prisme, coffre)
 * vit dans `@meeshy/shared/utils/game` ; ce service l'applique contre la base.
 *
 *  - **journée monotone** — la clé du jour vient du fuseau de l'utilisateur,
 *    mais ne recule jamais et ne s'ouvre pas moins de 20 h après la précédente
 *    (`resolveGameDayKey`) : changer de fuseau ne fait gagner ni missions ni coffre ;
 *  - **tirage paresseux** — au premier accès du jour dans le fuseau de
 *    l'utilisateur (la lecture de `GET /me/engagement`, ou le premier geste), par
 *    la graine déterministe de la loi : les trois clients lisent le même tirage.
 *    `(userId, dayKey, slot)` est unique : deux accès concurrents n'en font qu'un ;
 *  - **progression AU GESTE** — appelée depuis le point où `recordActivity`
 *    CRÉDITE. Un geste que les plafonds anti-triche ont refusé n'arrive jamais
 *    ici : les missions héritent des plafonds, elles ne les contournent pas.
 *    Aucun agrégat : une lecture indexée de ≤ 4 lignes, un incrément atomique ;
 *  - **récompense** — avec le Bonus de Flamme (fixé au tirage) et l'Heure du
 *    Prisme (le paiement double si le geste tombe dans l'heure du jour) ;
 *  - **idempotence** — l'achèvement est un `updateMany` conditionnel sur
 *    `completedAt: null` : la mission ne paie qu'une fois, quoi qu'il arrive ;
 *  - **temps réel** (#16425) — une mission qui avance ou se termine, un coffre
 *    qui s'ouvre : `game:missions-updated` `{ dayKey }` part dans la room
 *    `user:<id>` du seul joueur, au mieux — une émission qui tombe ne coûte
 *    jamais le geste. Un geste qui aurait fait avancer « Pour toi » HORS de sa
 *    plage y ajoute `personalOutsideWindow: true` (#21268), une fois par minute
 *    au plus : le client dit « hors plage » au lieu de perdre le geste en silence.
 */

import type { DailyMission, GameDay, Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import type { EngagementAxisKey } from '@meeshy/shared/types/engagement';
import { isEngagementAxisKey } from '@meeshy/shared/types/engagement';
import type { GameChestReward, GameMission } from '@meeshy/shared/types/game';
import { PRISM_HOUR_MULTIPLIER, isInPrismHour, prismHourWindow } from '@meeshy/shared/utils/game/boosts';
import { chestPriceCutoff, dailyChest, dayEffort, type DailyChest } from '@meeshy/shared/utils/game/chest';
import { meeshPrice } from '@meeshy/shared/utils/game/mint';
import { FLAME_FREEZE_MAX, flameStatus } from '@meeshy/shared/utils/game/flame';
import { SPARKS_USER_SELECT, currentLevelOf, levelSparksOf, sparksOf, unlockLevelOf } from './SparksFacts';
import {
  MISSIONS_MIN_LEVEL,
  MISSION_DIFFICULTIES,
  MISSION_REROLL_PER_DAY,
  MISSION_REROLL_PRICE,
  drawDailyMissions,
  drawFirstDream,
  isDreamWhole,
  replaceImpossibleMissions,
  rerollDailyMission,
  resolveGameDayKey,
  type DrawnMission,
  type MissionDifficulty,
  type MissionProfile,
  type MissionSignal,
} from '@meeshy/shared/utils/game/missions';
import { PERSONAL_MISSION_SLOT, isPersonalMissionOpen } from '@meeshy/shared/utils/game/personal-mission';
import { GameRefusal } from './GameRefusal';
import { FLAME_USER_SELECT, STREAK_WRITE_ATTEMPTS, flameFactsOf, flameFreezesUnchanged } from './FlameService';
import { GloryService } from './GloryService';
import { MeeshSpend } from './MeeshSpend';
import { chestHoursIntoDay, dayKeyOf, minuteOfDayInTimezone } from './gameClock';
import { MISSION_PROFILE_USER_SELECT, missionProfileOf } from './MissionHabits';
import { easedProfile, isEasedDreamDay, isKeptOfferingDay, welcomeBackDay } from '@meeshy/shared/utils/game/welcome-back';
import { meeshTotalsFromLedger } from '../meesh/MeeshService';
import { starFragmentsOf } from './StarFragments';
import { stampGameRevisionAfterWrite } from './GameRevision';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { GameMissionsUpdatedEventData } from '@meeshy/shared/types/game-sync';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { enhancedLogger } from '../../utils/logger-enhanced';
import type { CreditGamePoints } from './GameCredit';

const log = enhancedLogger.child({ module: 'MissionService' });

/**
 * L'axe qui reçoit les points d'un gain de jeu qui n'est pas celui d'un axe
 * (coffre, réponse reçue, mission de signal composé) : le plus RENOUVELABLE du
 * débit de frappe — ces points restent débitables, comme ceux de l'axe d'où ils
 * viennent, sans fabriquer un compteur que la frappe ignorerait.
 */
export const GAME_BONUS_AXIS: EngagementAxisKey = 'content.text_message';

/** Trois missions par jour : facile, moyenne, difficile (ou Or). */
export const DAILY_MISSION_SLOTS = 3;
/** Un avis « hors plage » au plus par minute et par compte (#21268) ; la mémoire de ces avis est bornée. */
const OUTSIDE_WINDOW_SPACING_MS = 60_000;
const OUTSIDE_WINDOW_MEMORY = 10_000;

/** Le jour du retour (#20218) : le Rêve de ce jour et des deux suivants est allégé. */
const WELCOME_BACK_USER_SELECT = { gameWelcomeBackDay: true } as const;

/** Ce que les missions lisent d'un compte : l'appelant qui l'a déjà lu le remet à `ensureToday`. */
export const USER_GAME_SELECT = { ...FLAME_USER_SELECT, ...MISSION_PROFILE_USER_SELECT, ...SPARKS_USER_SELECT, ...WELCOME_BACK_USER_SELECT } as const;

export type MissionAccount = Prisma.UserGetPayload<{ select: typeof USER_GAME_SELECT }>;

/** Le profil du tirage de `dayKey` : allégé du jour du retour aux deux suivants (#20218). */
const profileOfDay = (profile: MissionProfile, welcomeDay: string | null | undefined, dayKey: string): MissionProfile =>
  isEasedDreamDay({ welcomeDay: welcomeDay ?? null, today: dayKey }) ? easedProfile(profile) : profile;

/**
 * Les trois missions du JOUR, à l'exclusion de la mission personnelle (#9539, emplacement 3) : le coffre,
 * le changement de mission et la complétion d'un tirage interrompu ne regardent qu'elles.
 */
const isDailySlot = (row: Pick<DailyMission, 'slot'>): boolean => row.slot < DAILY_MISSION_SLOTS;

/** Pour une lecture qui ne doit rien créditer : toute tentative de paiement échoue bruyamment. */
export const READ_ONLY_CREDIT: MissionServiceDeps['creditPoints'] = async () => {
  throw new Error('read-only mission service cannot credit points');
};

export type MissionServiceDeps = {
  /** Crédite des points de jeu au score et à un axe — `EngagementService.creditGamePoints`. */
  readonly creditPoints: CreditGamePoints;
  /** Le coffre du jour — la loi partagée par défaut ; `effort` est celui des trois missions du jour (#10011). */
  readonly chest?: (params: {
    readonly userId: string;
    readonly dayKey: string;
    readonly effort: number;
    readonly nextMeeshPrice: number;
    readonly elapsedHours: number;
  }) => DailyChest;
  readonly glory?: GloryService;
  /**
   * Une mission vient d'être ACHEVÉE ET PAYÉE (#9386) : la saison en tire ses
   * étoiles. Appelé UNE fois par mission (l'achèvement est réclamé), isolé — un
   * échec ne rend jamais la mission.
   */
  readonly onMissionCompleted?: (event: { readonly userId: string; readonly difficulty: MissionDifficulty; readonly now: Date }) => Promise<void>;
  /**
   * Le serveur temps réel, lu au moment d'émettre (#16425) : `game:missions-updated` en part après chaque progression
   * ou ouverture du coffre. Absent (lectures, tests, scripts) : rien ne part.
   */
  readonly emitIO?: () => ServerEmitIO | null | undefined;
};

export type MissionDay = {
  readonly dayKey: string;
  readonly unlocked: boolean;
  readonly rows: readonly DailyMission[];
  /** Le jour du retour en vigueur (#20218), lu ou gravé par ce tirage : la lecture du bloc n'a pas à le relire (#20266). */
  readonly welcomeBackDay?: string | null;
  /** La mission personnelle de cette journée quand la lecture du jour l'a trouvée ; absente, elle reste à lire. */
  readonly personal?: DailyMission;
};

export type SignalOptions = {
  readonly now?: Date;
  /** Un signal « distinct » (conversation, auteur) : la clé qui ne compte qu'une fois. */
  readonly key?: string;
  readonly amount?: number;
  /** Déjà connus de l'appelant (voie chaude) : évitent une lecture du compte. */
  readonly dayKey?: string;
  readonly timezone?: string | null;
  readonly record?: number;
};

export type ChestResult = {
  readonly status: 'claimed' | 'already-claimed';
  readonly reward: GameChestReward;
  readonly score: number;
  /** Les fragments d'étoile collectés après l'ouverture (#10011) — absent quand la lecture tombe. */
  readonly starFragments?: { readonly collected: number };
};

export type ChestDayColumns = {
  chestPoints: number | null;
  chestFragment: boolean | null;
  chestFreeze: boolean | null;
  chestGlory?: number | null;
  chestEarlyGlory?: number | null;
  chestBonus?: string | null;
  chestBonusPoints?: number | null;
};

const CHEST_BONUSES = ['none', 'fifth', 'whole'] as const;
const isChestBonus = (value: unknown): value is (typeof CHEST_BONUSES)[number] =>
  typeof value === 'string' && (CHEST_BONUSES as readonly string[]).includes(value);

/**
 * Le contenu GRAVÉ d'un coffre ouvert, tel qu'il se sert. Un coffre ouvert avant #10011 n'a ni Gloire ni prime :
 * la prime n'est servie que si elle est gravée. `fragment: true` veut dire « un fragment d'étoile trouvé ».
 */
export function chestRewardOf(day: ChestDayColumns | null): GameChestReward {
  return {
    points: day?.chestPoints ?? 0,
    fragment: day?.chestFragment ?? false,
    freeze: day?.chestFreeze ?? false,
    glory: day?.chestGlory ?? 0,
    ...(typeof day?.chestEarlyGlory === 'number' ? { earlyGlory: day.chestEarlyGlory } : {}),
    ...(isChestBonus(day?.chestBonus) ? { bonus: day.chestBonus, bonusPoints: day?.chestBonusPoints ?? 0 } : {}),
  };
}

const CHEST_CLEARED = {
  chestClaimedAt: null,
  chestPoints: null,
  chestFragment: null,
  chestFreeze: null,
  chestGlory: null,
  chestEarlyGlory: null,
  chestBonus: null,
  chestBonusPoints: null,
} as const;

/**
 * « Pas encore faite » — le champ À NULL **ou ABSENT**. Sur MongoDB, Prisma ne fait
 * matcher `{ f: null }` qu'au champ présent à null (leçon 318) : une ligne écrite
 * sans le champ ne serait jamais réclamée, la mission jamais payée.
 */
const NOT_COMPLETED = { OR: [{ completedAt: null }, { completedAt: { isSet: false } }] };
/** Une mission dont les points ne sont pas scellés (#22171) : sceau absent du document, ou `null`. */
const MISSION_NOT_CREDITED = { OR: [{ creditedAt: null }, { creditedAt: { isSet: false } }] };
const CHEST_UNCLAIMED = { OR: [{ chestClaimedAt: null }, { chestClaimedAt: { isSet: false } }] };
/** Un coffre dont les points ne sont pas scellés (#13375) : sceau absent du document, ou `null`. */
const CHEST_NOT_CREDITED = { OR: [{ chestCreditedAt: null }, { chestCreditedAt: { isSet: false } }] };
/** Un cours de prime pas encore gravé (#10219) : absent du document, ou `null`. */
const MINT_BASE_UNSET = { OR: [{ chestMintBase: null }, { chestMintBase: { isSet: false } }] };


function isP2002(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === 'P2002';
}

export const axisOfSignal = (signal: string): EngagementAxisKey => {
  const axis = signal.startsWith('axis:') ? signal.slice('axis:'.length) : '';
  return isEngagementAxisKey(axis) ? axis : GAME_BONUS_AXIS;
};

const isDifficulty = (value: string): value is MissionDifficulty => (MISSION_DIFFICULTIES as readonly string[]).includes(value);

export function toGameMission(row: DailyMission): GameMission {
  return {
    id: row.id,
    templateKey: row.templateKey,
    difficulty: isDifficulty(row.difficulty) ? row.difficulty : 'easy',
    signal: row.signal,
    prism: row.prism,
    target: row.target,
    progress: Math.min(row.progress, row.target),
    reward: row.reward,
    glory: row.glory,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
  };
}

const drawnOf = (row: DailyMission): DrawnMission => ({
  difficulty: isDifficulty(row.difficulty) ? row.difficulty : 'easy',
  templateKey: row.templateKey,
  signal: row.signal as MissionSignal,
  prism: row.prism,
  target: row.target,
  reward: row.reward,
  glory: row.glory,
});

/**
 * Les missions devenues IMPOSSIBLES (gabarit inconnu du catalogue) et pas encore achevées reçoivent un gabarit
 * de même emplacement et même difficulté (la loi : `replaceImpossibleMissions`). La ligne garde son identité,
 * son emplacement, `rerolledAt` et sa plage ; ni `GameDay` (coffre, changements du jour) ni une mission achevée
 * ne bougent. L'écriture est conditionnelle sur le gabarit LU et sur « pas encore faite » : deux chargements
 * concurrents n'en écrivent qu'un, et une mission achevée entre-temps garde le sien.
 */
export async function replaceImpossibleMissionRows(
  prisma: Pick<PrismaClient, 'dailyMission' | '$runCommandRaw'>,
  params: {
    readonly userId: string;
    readonly dayKey: string;
    readonly level: number;
    readonly flameDays: number;
    readonly rows: readonly DailyMission[];
  },
): Promise<DailyMission[]> {
  const replacements = replaceImpossibleMissions({
    userId: params.userId,
    dayKey: params.dayKey,
    level: params.level,
    flameDays: params.flameDays,
    missions: params.rows.map((row) => ({ ...drawnOf(row), completed: row.completedAt !== null })),
  });
  if (replacements.length === 0) return [...params.rows];
  let replaced = 0;
  for (const { index, mission } of replacements) {
    const row = params.rows[index]!;
    const written = await prisma.dailyMission.updateMany({
      where: { id: row.id, templateKey: row.templateKey, ...NOT_COMPLETED },
      data: {
        templateKey: mission.templateKey,
        difficulty: mission.difficulty,
        signal: mission.signal,
        prism: mission.prism,
        target: mission.target,
        reward: mission.reward,
        glory: mission.glory,
        progress: 0,
        seen: [],
      },
    });
    replaced += written.count;
  }
  // Un gabarit remplacé change la mission servie : la révision monte (#22730).
  if (replaced > 0) await stampGameRevisionAfterWrite(prisma, params.userId);
  const fresh = await prisma.dailyMission.findMany({ where: { id: { in: params.rows.map((row) => row.id) } } });
  return params.rows.map((row) => fresh.find((candidate) => candidate.id === row.id) ?? row);
}

type RecentMission = Pick<DailyMission, 'dayKey' | 'createdAt'>;

/**
 * La dernière journée OUVERTE parmi des lignes triées par `dayKey` décroissant :
 * sa clé et son ouverture (le premier tirage de ses emplacements).
 */
function latestOpenedDay(rows: readonly RecentMission[]): { readonly dayKey: string; readonly openedAt: Date } | null {
  const top = rows[0];
  if (!top) return null;
  const openedAt = rows
    .filter((row) => row.dayKey === top.dayKey)
    .reduce((earliest, row) => Math.min(earliest, row.createdAt?.getTime() ?? 0), Number.POSITIVE_INFINITY);
  return { dayKey: top.dayKey, openedAt: new Date(Number.isFinite(openedAt) ? openedAt : 0) };
}

export class MissionService {
  private readonly glory: GloryService;

  private readonly spend: MeeshSpend;

  private readonly chestOf: NonNullable<MissionServiceDeps['chest']>;

  /** Le dernier « hors plage » annoncé, par compte (#21268) : au plus un par minute, dans ce processus. */
  private readonly outsideWindowAnnounced = new Map<string, number>();

  constructor(
    private readonly prisma: PrismaClient,
    private readonly deps: MissionServiceDeps,
  ) {
    this.glory = deps.glory ?? new GloryService(prisma);
    this.spend = new MeeshSpend(prisma);
    this.chestOf = deps.chest ?? dailyChest;
  }

  private async userRow(userId: string) {
    return this.prisma.user.findUnique({ where: { id: userId }, select: USER_GAME_SELECT });
  }

  /**
   * Les lignes de la dernière journée tirée (au plus un tirage : les trois du jour et la personnelle), les plus
   * récentes d'abord. Une LECTURE rend à la fois la journée ouverte et la mission personnelle qui s'y trouve.
   */
  private async recentMissions(userId: string): Promise<DailyMission[]> {
    return this.prisma.dailyMission.findMany({ where: { userId }, orderBy: { dayKey: 'desc' }, take: DAILY_MISSION_SLOTS + 1 });
  }

  /** La clé de la journée de jeu : celle du fuseau, rendue monotone. */
  private async gameDayKey(userId: string, timezone: string | null | undefined, now: Date): Promise<string> {
    return resolveGameDayKey({ candidate: dayKeyOf(now, timezone), latest: latestOpenedDay(await this.recentMissions(userId)), now });
  }

  /** Le jour et ses missions — tirées au premier accès du jour, jamais retirées. `account` : la ligne déjà lue. */
  async ensureToday(userId: string, now: Date = new Date(), account?: MissionAccount | null): Promise<MissionDay> {
    const user = account === undefined ? await this.userRow(userId) : account;
    const recent = await this.recentMissions(userId);
    const dayKey = resolveGameDayKey({ candidate: dayKeyOf(now, user?.timezone), latest: latestOpenedDay(recent), now });
    // Le niveau se lit sur le CYCLE d'étincelles ; l'ouverture des missions, sur le max à vie (#10846).
    const level = currentLevelOf(user);
    const record = unlockLevelOf(user);
    const unlocked = record >= MISSIONS_MIN_LEVEL;

    const facts = flameFactsOf(user ?? {}, now);
    const status = flameStatus({ lastActiveDay: facts.lastActiveDay, today: dayKey, streak: facts.streak, freezes: facts.freezes });
    const flameDays = status === 'out' ? 0 : facts.streak;
    const existing = await replaceImpossibleMissionRows(this.prisma, {
      userId,
      dayKey,
      level,
      flameDays,
      rows: recent.filter((row) => row.dayKey === dayKey && isDailySlot(row)).sort((a, b) => a.slot - b.slot),
    });
    // Un tirage INTERROMPU (une écriture tombée entre deux emplacements) se
    // COMPLÈTE : les emplacements posés font foi, seuls les manquants s'écrivent.
    // Le Rêve du jour se fige au tirage : ses trois actes, ou l'acte unique du premier Rêve sous le niveau 5 (#17370).
    if (isDreamWhole(existing.map((row) => row.slot))) {
      const personal = recent.find((row) => row.dayKey === dayKey && row.slot === PERSONAL_MISSION_SLOT);
      return { dayKey, unlocked, rows: existing, welcomeBackDay: user?.gameWelcomeBackDay ?? null, ...(personal === undefined ? {} : { personal }) };
    }
    const taken = new Set(existing.map((row) => row.slot));

    const [treasury, profile, welcomeDay] = await Promise.all([
      meeshTotalsFromLedger(this.prisma, userId).then((totals) => totals.balance),
      missionProfileOf({ prisma: this.prisma, userId, user: user ?? null, now }),
      this.welcomeBack({ userId, dayKey, lastWelcomeDay: user?.gameWelcomeBackDay ?? null, recent }),
    ]);
    const draw = (unlocked ? drawDailyMissions : drawFirstDream)({
      userId,
      dayKey,
      level,
      flameDays,
      treasury,
      profile: profileOfDay(profile, welcomeDay, dayKey),
    });

    // De l'emplacement 2 vers l'emplacement 0 : un tirage complet interrompu ne laisse jamais l'acte facile seul, la
    // forme du premier Rêve (`isDreamWhole`).
    let drawn = false;
    for (const [slot, mission] of [...draw.missions.entries()].reverse()) {
      if (taken.has(slot)) continue;
      try {
        await this.prisma.dailyMission.create({
          data: {
            userId,
            dayKey,
            slot,
            templateKey: mission.templateKey,
            difficulty: mission.difficulty,
            signal: mission.signal,
            prism: mission.prism,
            target: mission.target,
            progress: 0,
            reward: mission.reward,
            glory: mission.glory,
            seen: [],
            // Posés À NULL, jamais omis : un champ omis est ABSENT en base.
            completedAt: null,
            paidPoints: null,
            rerolledAt: null,
          },
        });
        drawn = true;
      } catch (err) {
        // Un accès concurrent a tiré le même emplacement : sa ligne fait foi.
        if (!isP2002(err)) throw err;
      }
    }
    // Le tirage est une lecture qui ÉCRIT : les missions posées changent le bloc servi, la révision monte (#22730).
    if (drawn) await stampGameRevisionAfterWrite(this.prisma, userId);
    return {
      dayKey,
      unlocked,
      rows: await this.prisma.dailyMission.findMany({ where: { userId, dayKey, slot: { lt: DAILY_MISSION_SLOTS } }, orderBy: { slot: 'asc' } }),
      welcomeBackDay: welcomeDay,
    };
  }

  /**
   * Le jour du retour en vigueur pour `dayKey` (#20218) : la loi le décide depuis la journée de jeu précédente, et
   * un retour qui commence se GRAVE avant le tirage — un tirage interrompu puis repris reste allégé. L'écriture est
   * conditionnelle au jour LU : deux tirages concurrents écrivent le même jour, jamais un retour par-dessus un autre.
   */
  private async welcomeBack(params: {
    readonly userId: string;
    readonly dayKey: string;
    readonly lastWelcomeDay: string | null;
    readonly recent: readonly Pick<DailyMission, 'dayKey'>[];
  }): Promise<string | null> {
    const { userId, dayKey, lastWelcomeDay } = params;
    const previousGameDay = params.recent.find((row) => row.dayKey < dayKey)?.dayKey ?? null;
    const day = welcomeBackDay({ previousGameDay, today: dayKey, lastWelcomeDay });
    if (day === null || day === lastWelcomeDay) return day;
    const unchanged = lastWelcomeDay === null
      ? { OR: [{ gameWelcomeBackDay: null }, { gameWelcomeBackDay: { isSet: false } }] }
      : { gameWelcomeBackDay: lastWelcomeDay };
    await this.prisma.user.updateMany({ where: { id: userId, ...unchanged }, data: { gameWelcomeBackDay: day } });
    return day;
  }

  /**
   * Un fait observé à l'écriture : un axe crédité, une réponse dans une
   * conversation distincte, un message dans une autre langue, une réponse reçue
   * d'un auteur distinct. Fait avancer la mission qui l'attend, et la PAIE à
   * l'objectif.
   */
  async onSignal(userId: string, signal: MissionSignal | string, options: SignalOptions = {}): Promise<void> {
    const now = options.now ?? new Date();
    let { dayKey: candidate, timezone } = options;
    if (candidate === undefined) {
      timezone = (await this.userRow(userId))?.timezone ?? null;
      candidate = dayKeyOf(now, timezone);
    }

    // Une lecture indexée de ≤ 3 lignes rend À LA FOIS la journée ouverte et ses
    // missions : la clé du fuseau n'ouvre une journée que si la loi le permet.
    const recent = await this.recentMissions(userId);
    const dayKey = resolveGameDayKey({ candidate, latest: latestOpenedDay(recent), now });
    let rows = recent.filter((row) => row.dayKey === dayKey);
    if (rows.length === 0) {
      // Le geste précède toute lecture du jour : on tire ici, sinon il serait perdu — le premier Rêve aussi (#17370).
      const today = await this.ensureToday(userId, now);
      if (today.rows.length === 0) return;
      rows = [...today.rows];
    }

    // La mission personnelle n'avance que DANS sa plage — début inclus, fin exclue : passé `endsAt`, le serveur
    // ne l'accepte plus, quel que soit l'appareil qui rejoue le geste (#9539).
    const reachable = (row: DailyMission): boolean =>
      row.slot !== PERSONAL_MISSION_SLOT ||
      (row.startsAt != null && row.endsAt != null && isPersonalMissionOpen({ startsAt: row.startsAt, endsAt: row.endsAt, now }));
    let advanced = false;
    for (const row of rows.filter((r) => r.signal === signal && r.completedAt === null && reachable(r))) {
      const progress = options.key !== undefined
        ? await this.advanceDistinct(row, options.key)
        : await this.advanceCounted(row, options.amount ?? 1);
      if (progress === null) continue;
      advanced = true;
      if (progress >= row.target) {
        await this.complete(row, now, timezone ?? (await this.userRow(userId))?.timezone ?? null);
      }
    }
    // La progression d'une mission est servie dans le bloc : la révision de l'état du jeu monte (#10912), après toutes
    // les écritures du geste.
    if (!advanced) {
      // Le geste aurait fait avancer « Pour toi », mais hors de sa plage : on le DIT au lieu de le perdre en silence (#21268).
      const missedWindow = rows.some((r) => r.slot === PERSONAL_MISSION_SLOT && r.signal === signal && r.completedAt === null && !reachable(r));
      if (missedWindow) this.announceOutsideWindow(userId, dayKey, now);
      return;
    }
    await stampGameRevisionAfterWrite(this.prisma, userId);
    this.announceMissions(userId, dayKey);
  }

  /** Un geste hors de la plage de « Pour toi » : au plus un avis par minute et par compte, pour qu'une rafale ne fasse pas tout relire. */
  private announceOutsideWindow(userId: string, dayKey: string, now: Date): void {
    const last = this.outsideWindowAnnounced.get(userId);
    if (last !== undefined && now.getTime() - last < OUTSIDE_WINDOW_SPACING_MS) return;
    if (this.outsideWindowAnnounced.size >= OUTSIDE_WINDOW_MEMORY) this.outsideWindowAnnounced.clear();
    this.outsideWindowAnnounced.set(userId, now.getTime());
    this.announceMissions(userId, dayKey, { personalOutsideWindow: true });
  }

  /** Les défis du jour du joueur ont bougé : ses appareils les relisent. Au mieux, ne lève jamais. */
  private announceMissions(userId: string, dayKey: string, extra: Omit<GameMissionsUpdatedEventData, 'dayKey'> = {}): void {
    try {
      const payload: GameMissionsUpdatedEventData = { dayKey, ...extra };
      this.deps.emitIO?.()?.to(ROOMS.user(userId)).emit(SERVER_EVENTS.GAME_MISSIONS_UPDATED, payload);
    } catch (error) {
      log.warn('game:missions-updated not emitted', { userId, error: error instanceof Error ? error.message : String(error) });
    }
  }

  private async advanceCounted(row: DailyMission, amount: number): Promise<number> {
    const after = await this.prisma.dailyMission.update({
      where: { id: row.id },
      data: { progress: { increment: amount } },
      select: { progress: true },
    });
    return after.progress;
  }

  /** `null` quand la clé était déjà comptée (ou la mission faite entre-temps). */
  private async advanceDistinct(row: DailyMission, key: string): Promise<number | null> {
    let current: DailyMission | null = row;
    for (let attempt = 0; attempt < 3 && current !== null; attempt += 1) {
      if (current.completedAt !== null || current.seen.includes(key)) return null;
      const written = await this.prisma.dailyMission.updateMany({
        where: { id: current.id, progress: current.progress, ...NOT_COMPLETED },
        data: { progress: current.progress + 1, seen: { push: key } },
      });
      if (written.count === 1) return current.progress + 1;
      current = await this.prisma.dailyMission.findUnique({ where: { id: current.id } });
    }
    return null;
  }

  /**
   * L'achèvement : la ligne est réclamée d'abord (conditionnelle sur
   * `completedAt: null`, donc une seule requête paie), la Gloire d'Or — idempotente
   * par clé — ensuite, les points en DERNIER, scellés dans leur transaction
   * (#22171). Si les points échouent sans sceau, la réclamation est rendue : le
   * prochain geste réessaiera, sans double paiement possible puisque la Gloire
   * est déjà gravée sous sa clé et que le sceau départage un crédit fait d'un
   * crédit manqué.
   */
  private async complete(row: DailyMission, now: Date, timezone: string | null): Promise<void> {
    const inPrismHour = isInPrismHour(prismHourWindow({ userId: row.userId, dayKey: row.dayKey }), minuteOfDayInTimezone(now, timezone));
    const paid = row.reward * (inPrismHour ? PRISM_HOUR_MULTIPLIER : 1);

    const claimed = await this.prisma.dailyMission.updateMany({
      where: { id: row.id, ...NOT_COMPLETED },
      data: { completedAt: now, paidPoints: paid },
    });
    if (claimed.count === 0) return;

    try {
      if (row.glory > 0) {
        await this.glory.credit({
          userId: row.userId,
          delta: row.glory,
          reason: row.difficulty === 'gold' ? 'mission-gold' : 'mission',
          requestId: `mission:${row.id}`,
          meta: { templateKey: row.templateKey, dayKey: row.dayKey },
        });
      }
      await this.deps.creditPoints(row.userId, paid, axisOfSignal(row.signal), {
        seal: async (tx) =>
          (await tx.dailyMission.updateMany({ where: { id: row.id, completedAt: now, ...MISSION_NOT_CREDITED }, data: { creditedAt: now } }))
            .count === 1,
      });
    } catch (error) {
      // Seule une mission NON scellée se rend (#22171) : un commit réussi mais rendu en erreur a posé le sceau avec
      // les points, et rendre cette mission-là la ferait payer une seconde fois au geste suivant.
      const handedBack = await this.prisma.dailyMission.updateMany({
        where: { id: row.id, completedAt: now, ...MISSION_NOT_CREDITED },
        data: { completedAt: null, paidPoints: null },
      });
      if (handedBack.count === 1) {
        log.warn('mission reward failed, completion handed back', { userId: row.userId, missionId: row.id });
        throw error;
      }
      log.warn('mission credit reported an error but its seal is written: the mission stays paid', { userId: row.userId, missionId: row.id });
    }
    // La mission est PAYÉE : ce qui suit est un appoint, jamais une raison de la rendre.
    if (this.deps.onMissionCompleted && isDifficulty(row.difficulty)) {
      await this.deps.onMissionCompleted({ userId: row.userId, difficulty: row.difficulty, now }).catch((error: unknown) =>
        log.warn('mission completion follow-up failed', { userId: row.userId, error: error instanceof Error ? error.message : String(error) }),
      );
    }
  }

  private async ensureGameDay(userId: string, dayKey: string): Promise<void> {
    const present = await this.prisma.gameDay.findUnique({ where: { userId_dayKey: { userId, dayKey } }, select: { id: true } });
    if (present) return;
    try {
      await this.prisma.gameDay.create({
        data: { userId, dayKey, ...CHEST_CLEARED },
      });
    } catch (err) {
      if (!isP2002(err)) throw err;
    }
  }

  /** Les changements consommés ce jour et l'état du coffre. */
  async gameDay(userId: string, dayKey: string) {
    return this.prisma.gameDay.findUnique({ where: { userId_dayKey: { userId, dayKey } } });
  }

  /** Change UNE mission du jour : 1 Meesh, une fois par jour, même difficulté. */
  async reroll(params: { readonly userId: string; readonly missionId: string; readonly requestId: string; readonly now?: Date }) {
    const { userId, missionId, requestId } = params;
    const now = params.now ?? new Date();
    const user = await this.userRow(userId);
    const dayKey = await this.gameDayKey(userId, user?.timezone, now);
    await this.ensureGameDay(userId, dayKey);

    const assertAllowed = async (db: Pick<PrismaClient, 'dailyMission' | 'gameDay' | 'user'>): Promise<DailyMission> => {
      const row = await db.dailyMission.findUnique({ where: { id: missionId } });
      if (!row || row.userId !== userId || row.dayKey !== dayKey) throw new GameRefusal('MISSION_NOT_FOUND');
      // La mission personnelle (#9539) est la SIENNE : tirée sur ses usages et sa plage, elle ne se change pas.
      if (row.slot === PERSONAL_MISSION_SLOT) throw new GameRefusal('MISSION_REROLL_UNAVAILABLE');
      const account = await db.user.findUnique({ where: { id: userId }, select: USER_GAME_SELECT });
      const record = unlockLevelOf(account);
      if (record < MISSIONS_MIN_LEVEL) throw new GameRefusal('MISSIONS_LOCKED');
      if (row.completedAt !== null) throw new GameRefusal('MISSION_REROLL_UNAVAILABLE');
      const day = await db.gameDay.findUnique({ where: { userId_dayKey: { userId, dayKey } }, select: { rerollCount: true } });
      if ((day?.rerollCount ?? 0) >= MISSION_REROLL_PER_DAY) throw new GameRefusal('MISSION_REROLL_EXHAUSTED');
      return row;
    };

    const outcome = await this.spend.spend<string>({
      userId,
      requestId,
      price: MISSION_REROLL_PRICE,
      kind: 'mission-reroll',
      meta: { missionId, dayKey },
      guard: () => assertAllowed(this.prisma).then(() => undefined),
      apply: async (tx) => {
        const row = await assertAllowed(tx);
        const account = await tx.user.findUnique({ where: { id: userId }, select: USER_GAME_SELECT });
        const facts = flameFactsOf(account ?? {}, now);
        const status = flameStatus({ lastActiveDay: facts.lastActiveDay, today: dayKey, streak: facts.streak, freezes: facts.freezes });
        const day = await tx.gameDay.findUnique({ where: { userId_dayKey: { userId, dayKey } }, select: { rerollCount: true } });
        const all = await tx.dailyMission.findMany({ where: { userId, dayKey, slot: { lt: DAILY_MISSION_SLOTS } }, orderBy: { slot: 'asc' } });
        const usual = await missionProfileOf({ prisma: this.prisma, userId, user: account ?? null, now });
        const next = rerollDailyMission({
          profile: profileOfDay(usual, account?.gameWelcomeBackDay, dayKey),
          userId,
          dayKey,
          level: currentLevelOf(account),
          flameDays: status === 'out' ? 0 : facts.streak,
          missions: all.map(drawnOf),
          index: row.slot,
          rerollCount: day?.rerollCount ?? 0,
        });
        if (next === null) throw new GameRefusal('MISSION_REROLL_UNAVAILABLE');
        await tx.dailyMission.update({
          where: { id: row.id },
          data: {
            templateKey: next.templateKey,
            signal: next.signal,
            prism: next.prism,
            target: next.target,
            reward: next.reward,
            glory: next.glory,
            progress: 0,
            seen: [],
            completedAt: null,
            paidPoints: null,
            rerolledAt: now,
          },
        });
        await tx.gameDay.update({
          where: { userId_dayKey: { userId, dayKey } },
          data: { rerollCount: (day?.rerollCount ?? 0) + 1 },
        });
        return row.id;
      },
    });

    if (outcome.status === 'insufficient') throw new GameRefusal('INSUFFICIENT_MEESHES', { balance: outcome.balance });
    const rerolledId =
      outcome.status === 'spent'
        ? outcome.result
        : typeof (outcome.meta as { missionId?: unknown } | null)?.missionId === 'string'
          ? (outcome.meta as { missionId: string }).missionId
          : undefined;
    const row = rerolledId ? await this.prisma.dailyMission.findUnique({ where: { id: rerolledId } }) : null;
    if (!row) throw new GameRefusal('MISSION_NOT_FOUND');
    return { mission: toGameMission(row), balance: outcome.balance };
  }

  /**
   * Ouvre le coffre du jour — réclamable une fois les trois missions faites, ou, le jour du retour, dès que le Rêve
   * est tiré : les aïeux l'ont gardé (#20266, `isKeptOfferingDay`).
   *
   * Son contenu suit l'EFFORT des trois missions du jour (#10011) : des points (500 à 10 000), de la Gloire (1 250 à
   * 3 000 sur l'effort, plus jusqu'à 2 800 de précocité à l'heure SERVEUR de la réclamation, gravée, #16414), une
   * prime en points au cours de la Meesh du compte FIGÉ au début du jour de jeu (`chestPriceBase`, #10219 : une
   * frappe du jour ne la fait pas monter), UN fragment d'étoile une fois sur six et un gel une fois sur vingt. Comme une mission
   * (`complete`), la réclamation est un `updateMany` conditionnel, puis la Gloire (idempotente, `chest:<jour>`) et
   * les points (prime comprise) se créditent ; si l'un échoue, le coffre est rendu et un nouvel essai ne paie la
   * Gloire qu'une fois. Le fragment d'étoile est gravé sur la journée DANS la réclamation : rendre le coffre
   * l'efface avec lui, et le total collecté (`StarFragments`) le lit. Le coffre ne frappe aucune Meesh.
   */
  async claimChest(params: { readonly userId: string; readonly requestId: string; readonly now?: Date }): Promise<ChestResult> {
    const { userId } = params;
    const now = params.now ?? new Date();
    const user = await this.userRow(userId);
    const dayKey = await this.gameDayKey(userId, user?.timezone, now);

    const stored = await this.gameDay(userId, dayKey);
    if (stored?.chestClaimedAt) return this.alreadyClaimed(userId, stored);

    const rows = await this.prisma.dailyMission.findMany({ where: { userId, dayKey, slot: { lt: DAILY_MISSION_SLOTS } } });
    const kept = isKeptOfferingDay({ welcomeDay: user?.gameWelcomeBackDay ?? null, today: dayKey });
    if (!isDreamWhole(rows.map((r) => r.slot)) || (!kept && rows.some((r) => r.completedAt === null))) throw new GameRefusal('CHEST_NOT_READY');

    await this.ensureGameDay(userId, dayKey);
    const mintBase = await this.chestPriceBase({ userId, now, dayKey });
    // La précocité de la Gloire se lit à l'heure SERVEUR de la réclamation, puis se grave avec elle (#16414).
    const elapsedHours = chestHoursIntoDay({ dayKey, timezone: user?.timezone, missionsOpenedAt: rows.map((row) => row.createdAt), now });
    const chest = this.chestOf({ userId, dayKey, effort: dayEffort(rows), nextMeeshPrice: meeshPrice(mintBase + 1), elapsedHours });
    const claimed = await this.prisma.gameDay.updateMany({
      where: { userId, dayKey, ...CHEST_UNCLAIMED },
      data: {
        chestClaimedAt: now,
        chestPoints: chest.points,
        chestFragment: chest.fragment,
        chestFreeze: chest.freeze,
        chestGlory: chest.glory,
        chestEarlyGlory: chest.earlyGlory,
        chestBonus: chest.bonus,
        chestBonusPoints: chest.bonusPoints,
      },
    });
    if (claimed.count === 0) return this.alreadyClaimed(userId, await this.gameDay(userId, dayKey));

    try {
      if (chest.glory > 0) {
        await this.glory.credit({
          userId,
          delta: chest.glory,
          reason: 'chest',
          requestId: `chest:${dayKey}`,
          meta: { dayKey, points: chest.points, earlyGlory: chest.earlyGlory },
        });
      }
      await this.deps.creditPoints(userId, chest.points, GAME_BONUS_AXIS, {
        seal: async (tx) =>
          (await tx.gameDay.updateMany({ where: { userId, dayKey, chestClaimedAt: now, ...CHEST_NOT_CREDITED }, data: { chestCreditedAt: now } }))
            .count === 1,
      });
    } catch (error) {
      // Seul un coffre NON scellé se rend (#13375) : un commit réussi mais rendu en erreur a posé le sceau avec les
      // points, et rendre ce coffre-là le ferait payer une seconde fois.
      const handedBack = await this.prisma.gameDay.updateMany({ where: { userId, dayKey, chestClaimedAt: now, ...CHEST_NOT_CREDITED }, data: CHEST_CLEARED });
      if (handedBack.count === 1) throw error;
      log.warn('chest credit reported an error but its seal is written: the chest stays paid', { userId, dayKey });
    }
    // Les points sont PAYÉS : rendre le coffre maintenant les ferait payer deux
    // fois. Le gel offert est un appoint — son échec se journalise, sans plus.
    if (chest.freeze) {
      await this.grantFreeze(userId).catch((error: unknown) =>
        log.warn('chest freeze not granted', { userId, error: error instanceof Error ? error.message : String(error) }),
      );
    }
    this.announceMissions(userId, dayKey);
    return {
      status: 'claimed',
      reward: {
        points: chest.points,
        fragment: chest.fragment,
        freeze: chest.freeze,
        glory: chest.glory,
        earlyGlory: chest.earlyGlory,
        bonus: chest.bonus,
        bonusPoints: chest.bonusPoints,
      },
      score: levelSparksOf(sparksOf(await this.userRow(userId))),
      ...(await this.starFragmentsServed(userId)),
    };
  }

  /**
   * Un gel offert par le coffre ne remplit jamais la réserve au-delà du maximum.
   * L'écriture est conditionnelle à la réserve LUE : un gel acheté entre-temps
   * fait relire, jamais écraser l'achat.
   */
  async grantFreeze(userId: string): Promise<void> {
    for (let attempt = 0; attempt < STREAK_WRITE_ATTEMPTS; attempt += 1) {
      const row = await this.prisma.user.findUnique({ where: { id: userId }, select: { flameFreezes: true } });
      if (!row) return;
      const freezes = row.flameFreezes ?? 0;
      if (freezes >= FLAME_FREEZE_MAX) return;
      const written = await this.prisma.user.updateMany({
        where: { id: userId, ...flameFreezesUnchanged(row.flameFreezes) },
        data: { flameFreezes: freezes + 1 },
      });
      if (written.count === 1) {
        await stampGameRevisionAfterWrite(this.prisma, userId);
        return;
      }
    }
    throw new Error('chest freeze contended');
  }

  /**
   * LE COURS DE LA PRIME DU JOUR (#10219) — les Meeshes frappées AVANT l'ouverture du jour de jeu (le tirage de ses
   * missions, `chestPriceCutoff`), gravées sur `GameDay.chestMintBase` à la première lecture (le bloc `game` ou la
   * réclamation) et relues ensuite telles quelles : l'affichage d'avant l'ouverture et la réclamation tirent la prime
   * au MÊME cours, et une frappe du jour n'y change rien. Le compte est UNE requête bornée par l'instant d'ouverture :
   * une frappe concurrente, postérieure, n'y entre pas ; le fuseau n'y entre pas non plus. La gravure est
   * conditionnelle (`chestMintBase` absent) : la première gagne. Une journée sans gravure (ouverte avant #10219) se
   * grave à sa lecture suivante.
   */
  async chestPriceBase(params: {
    readonly userId: string;
    readonly now?: Date;
    readonly dayKey?: string;
    /** La journée déjà lue ; `null` : elle n'est pas encore ouverte. */
    readonly day?: Pick<GameDay, 'chestMintBase'> | null;
  }): Promise<number> {
    const { userId } = params;
    const now = params.now ?? new Date();
    const dayKey = params.dayKey ?? (await this.gameDayKey(userId, (await this.userRow(userId))?.timezone, now));

    const engraved = (params.day === undefined ? await this.gameDay(userId, dayKey) : params.day)?.chestMintBase;
    if (typeof engraved === 'number') return engraved;

    const missions = await this.prisma.dailyMission.findMany({ where: { userId, dayKey }, select: { createdAt: true } });
    const cutoff = chestPriceCutoff({ missionsOpenedAt: missions.map((row) => row.createdAt), now });
    const base = await this.prisma.meeshLedger.count({ where: { userId, reason: 'mint', createdAt: { lt: cutoff } } });

    await this.ensureGameDay(userId, dayKey);
    await this.prisma.gameDay.updateMany({ where: { userId, dayKey, ...MINT_BASE_UNSET }, data: { chestMintBase: base } });
    const settled = (await this.gameDay(userId, dayKey))?.chestMintBase;
    return typeof settled === 'number' ? settled : base;
  }

  /** Rejouer rend le contenu GRAVÉ, et le même total : une réclamation rejouée ne compte jamais deux fois. */
  private async alreadyClaimed(userId: string, day: ChestDayColumns | null): Promise<ChestResult> {
    return {
      status: 'already-claimed',
      reward: chestRewardOf(day),
      score: levelSparksOf(sparksOf(await this.userRow(userId))),
      ...(await this.starFragmentsServed(userId)),
    };
  }

  /** Le total collecté : une LECTURE, qui ne retient jamais un coffre payé. */
  private async starFragmentsServed(userId: string): Promise<{ starFragments?: { collected: number } }> {
    const collected = await starFragmentsOf(this.prisma, userId).catch(() => null);
    return collected === null ? {} : { starFragments: { collected } };
  }
}
