/**
 * LE POINT DE DÉPART DU JEU (#17363, #20617) — ce que `GET /api/v1/admin/analytics/game` sert à l'administration.
 *
 * Des AGRÉGATS sans identité : aucun identifiant de compte, aucun pseudonyme, aucune ligne par compte.
 *
 * @see services/gateway/src/services/game/gameBaselineAggregate.ts (la loi)
 * @see schema.prisma — `User.createdAt` / `lastActiveAt` / `signupActiveDays`, `GameDay.chestClaimedAt`, `MeeshLedger`, `GameProfile.gameHiddenAt`, `GameSparksDay`
 */

export const GAME_BASELINE_DEFAULT_WINDOW_DAYS = 14;
export const GAME_BASELINE_MAX_WINDOW_DAYS = 30;
/** Treize semaines d'inscription : la plus ancienne a toujours eu le temps d'atteindre le trentième jour. */
export const GAME_BASELINE_COHORT_WEEKS = 13;
/** Une Flamme « longue » a sept jours ou plus. */
export const GAME_BASELINE_LONG_FLAME_DAYS = 7;

export const RETENTION_HORIZON_DAYS = { day1: 1, day7: 7, day30: 30 } as const;

/**
 * LES JOURS D'ACTIVITÉ DES TRENTE PREMIERS JOURS (#20620) — `User.signupActiveDays` garde, sans contenu, le rang des
 * jours où le compte a été actif depuis son inscription : 0 le jour même, puis 1 à 30. Rien n'y entre au-delà.
 */
export const SIGNUP_ACTIVE_DAYS_LAST_OFFSET = 30;
/**
 * Ces jours s'effacent quand le compte a quatorze semaines : la plus ancienne des treize semaines mesurées
 * (`GAME_BASELINE_COHORT_WEEKS`) ne peut plus les lire.
 */
export const SIGNUP_ACTIVE_DAYS_RETENTION_DAYS = 14 * 7;
export type RetentionHorizon = keyof typeof RETENTION_HORIZON_DAYS;

/**
 * LA CELLULE TUE (#20636) — sous dix comptes observables, un taux de 0 ou 100 % se lit comme le comportement d'une
 * personne qu'un administrateur sait inscrite cette semaine-là. Le précédent du registre (fiche I-3 de
 * `docs/product/jeu-meeshy-conformite-2026-10-05.md`) supprime ces cellules : ni taux, ni comptes revenus.
 */
export const GAME_BASELINE_MIN_CELL_ACCOUNTS = 10;

/**
 * `rate` en pour cent, `null` (jamais 0) quand aucun compte n'a encore pu atteindre l'horizon.
 * `suppressed` (#20636) : la cellule compte de 1 à 9 comptes observables, elle est tue — `returned` et `rate` valent
 * `null`, seul `eligible` reste servi. Absent d'une passerelle d'avant #20636, et de toute cellule servie.
 */
export type RetentionCell = {
  readonly eligible: number;
  readonly returned: number | null;
  readonly rate: number | null;
  readonly suppressed?: true;
};

/** `weekStart` : le lundi UTC de la semaine d'inscription, `AAAA-MM-JJ`. */
export type RetentionCohort = {
  readonly weekStart: string;
  readonly accounts: number;
  /**
   * Le retour CLASSIQUE (#20620) : un compte est revenu au jour N s'il a été actif CE jour-là — N jours pleins après
   * son inscription, pendant vingt-quatre heures. Seuls comptent les comptes dont le jour de l'inscription est gardé,
   * donc inscrits depuis le déploiement de la mesure ; avant, `eligible` vaut 0 et `rate` est `null`. Absent d'une
   * passerelle d'avant #20620.
   */
  readonly classic?: Readonly<Record<RetentionHorizon, RetentionCell>>;
} & Readonly<Record<RetentionHorizon, RetentionCell>>;

/** Un jour UTC de la fenêtre. Les Meeshes se comptent en unités (somme des écritures), pas en écritures. */
export type GameDailyCounters = {
  readonly day: string;
  readonly offeringsOpened: number;
  readonly meeshesMinted: number;
  readonly meeshesSpent: number;
  /**
   * Les étincelles gagnées ce jour-là, tous joueurs confondus, et le nombre de joueurs qui en ont gagné (#20619) —
   * leur quotient est l'« étincelles par joueur actif ». Bruts : une reprise de contenu retiré ne les baisse pas.
   * Zéro avant le déploiement du seau ; absents d'une passerelle d'avant #20619.
   */
  readonly sparksEarned?: number;
  readonly sparkEarners?: number;
};

export type GameBaselineSummary = {
  readonly windowDays: number;
  readonly cohortWeeks: number;
  /** Une lecture a atteint son plafond de lignes : les chiffres sont des minorants. */
  readonly sampled: boolean;
  /** De la semaine la plus récente à la plus ancienne. */
  readonly retention: readonly RetentionCohort[];
  /**
   * Le lundi UTC de la plus ancienne semaine d'inscription dont un compte a son jour d'inscription gardé (#20638) :
   * la semaine où la mesure du retour classique a commencé. `null` tant qu'aucun compte n'est mesuré. Une semaine,
   * jamais un jour : la même finesse que les cohortes. Absent d'une passerelle d'avant #20638.
   */
  readonly classicSince?: string | null;
  /** Du jour le plus ancien à aujourd'hui, un jour par entrée, zéros compris. */
  readonly daily: readonly GameDailyCounters[];
  /** Les Flammes d'au moins `minDays` jours encore vivantes aujourd'hui (allumées, à risque ou couvertes). */
  readonly longFlames: { readonly minDays: number; readonly alive: number };
  readonly guards: {
    /** Comptes en « Jeu masqué ». */
    readonly gameHidden: number;
    /** Comptes qui ont coupé `notification.gameEnabled`. */
    readonly gameNotificationsOff: number;
  };
};
