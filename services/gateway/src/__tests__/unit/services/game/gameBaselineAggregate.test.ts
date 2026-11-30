import { describe, it, expect } from '@jest/globals';
import {
  classicMeasuredSince,
  countAliveLongFlames,
  summarizeDailyGameCounters,
  summarizeRollingRetention,
  signupWeekOf,
  type SignupActivityRow,
} from '../../../../services/game/gameBaselineAggregate';

const DAY = 24 * 60 * 60 * 1000;
const at = (iso: string): Date => new Date(iso);
const account = (createdAt: string, activeDaysLater: number): SignupActivityRow => ({
  createdAt: at(createdAt),
  lastActiveAt: new Date(at(createdAt).getTime() + activeDaysLater * DAY),
});

describe('signupWeekOf', () => {
  it('rend le lundi UTC de la semaine du compte', () => {
    expect(signupWeekOf(at('2026-11-04T15:30:00Z'))).toBe('2026-11-02');
    expect(signupWeekOf(at('2026-11-02T00:00:00Z'))).toBe('2026-11-02');
    expect(signupWeekOf(at('2026-11-08T23:59:59Z'))).toBe('2026-11-02');
  });
});

describe('summarizeRollingRetention', () => {
  const now = at('2026-11-10T12:00:00Z');

  it('compte revenu au jour N un compte encore actif N jours pleins après son inscription', () => {
    const [cohort] = summarizeRollingRetention({
      minCellAccounts: 1,
      rows: [account('2026-09-01T10:00:00Z', 0), account('2026-09-01T10:00:00Z', 1), account('2026-09-02T10:00:00Z', 8), account('2026-09-03T10:00:00Z', 40)],
      now,
    });

    expect(cohort).toEqual({
      weekStart: '2026-08-31',
      accounts: 4,
      day1: { eligible: 4, returned: 3, rate: 75 },
      day7: { eligible: 4, returned: 2, rate: 50 },
      day30: { eligible: 4, returned: 1, rate: 25 },
      classic: {
        day1: { eligible: 0, returned: 0, rate: null },
        day7: { eligible: 0, returned: 0, rate: null },
        day30: { eligible: 0, returned: 0, rate: null },
      },
    });
  });

  it("n'observe pas un horizon que le compte n'a pas encore pu atteindre", () => {
    const [cohort] = summarizeRollingRetention({
      minCellAccounts: 1,
      rows: [account('2026-11-09T00:30:00Z', 1), account('2026-11-10T06:00:00Z', 0)],
      now,
    });

    expect(cohort?.day1).toEqual({ eligible: 1, returned: 1, rate: 100 });
    expect(cohort?.day7).toEqual({ eligible: 0, returned: 0, rate: null });
    expect(cohort?.day30).toEqual({ eligible: 0, returned: 0, rate: null });
  });

  it('range les cohortes de la plus récente à la plus ancienne', () => {
    const cohorts = summarizeRollingRetention({
      minCellAccounts: 1,
      rows: [account('2026-10-06T10:00:00Z', 2), account('2026-10-20T10:00:00Z', 2), account('2026-10-13T10:00:00Z', 2)],
      now,
    });

    expect(cohorts.map((cohort) => cohort.weekStart)).toEqual(['2026-10-19', '2026-10-12', '2026-10-05']);
  });

  it("ignore une date illisible, et compte non revenu un compte dont l'activité précède l'inscription", () => {
    const cohorts = summarizeRollingRetention({
      minCellAccounts: 1,
      rows: [
        { createdAt: at('2026-10-06T10:00:00Z'), lastActiveAt: at('2026-10-01T10:00:00Z') },
        { createdAt: new Date(Number.NaN), lastActiveAt: at('2026-10-08T10:00:00Z') },
        account('2026-10-06T10:00:00Z', 2),
      ],
      now,
    });

    expect(cohorts).toHaveLength(1);
    expect(cohorts[0]?.accounts).toBe(2);
    expect(cohorts[0]?.day1).toEqual({ eligible: 2, returned: 1, rate: 50 });
  });

  it('rend une liste vide sans compte', () => {
    expect(summarizeRollingRetention({ minCellAccounts: 1, rows: [], now })).toEqual([]);
  });
});

describe('summarizeRollingRetention — le retour CLASSIQUE au jour N (#20620)', () => {
  const now = at('2026-11-10T12:00:00Z');
  const tracked = (createdAt: string, activeDays: readonly number[]): SignupActivityRow => ({
    createdAt: at(createdAt),
    lastActiveAt: new Date(at(createdAt).getTime() + Math.max(...activeDays) * DAY),
    activeDays,
  });

  it('compte revenu au jour N un compte actif CE jour-là, pas seulement plus tard', () => {
    const [cohort] = summarizeRollingRetention({
      minCellAccounts: 1,
      rows: [tracked('2026-09-01T10:00:00Z', [0, 1, 30]), tracked('2026-09-01T10:00:00Z', [0, 8]), tracked('2026-09-02T10:00:00Z', [0, 7])],
      now,
    });

    expect(cohort?.classic).toEqual({
      day1: { eligible: 3, returned: 1, rate: 33 },
      day7: { eligible: 3, returned: 1, rate: 33 },
      day30: { eligible: 3, returned: 1, rate: 33 },
    });
    expect(cohort?.day7).toEqual({ eligible: 3, returned: 3, rate: 100 });
  });

  it('n’observe le jour N qu’une fois ce jour entièrement passé', () => {
    const [cohort] = summarizeRollingRetention({ minCellAccounts: 1, rows: [tracked('2026-11-09T06:00:00Z', [0])], now });

    expect(cohort?.classic.day1).toEqual({ eligible: 0, returned: 0, rate: null });
  });

  it('écarte un compte dont le jour de l’inscription n’est pas gardé (inscrit avant la mesure)', () => {
    const [cohort] = summarizeRollingRetention({
      minCellAccounts: 1,
      rows: [tracked('2026-10-06T10:00:00Z', [3, 7]), tracked('2026-10-06T10:00:00Z', [0, 7]), account('2026-10-06T10:00:00Z', 9)],
      now,
    });

    expect(cohort?.accounts).toBe(3);
    expect(cohort?.classic.day7).toEqual({ eligible: 1, returned: 1, rate: 100 });
  });

  it('lit un jour gardé deux fois comme un seul', () => {
    const [cohort] = summarizeRollingRetention({ minCellAccounts: 1, rows: [tracked('2026-10-06T10:00:00Z', [0, 1, 1, 0])], now });

    expect(cohort?.classic.day1).toEqual({ eligible: 1, returned: 1, rate: 100 });
  });
});

describe('classicMeasuredSince — la semaine où la mesure du retour classique a commencé (#20638)', () => {
  const tracked = (createdAt: string, activeDays: readonly number[] | null): SignupActivityRow => ({
    createdAt: at(createdAt),
    lastActiveAt: at(createdAt),
    activeDays,
  });

  it('rend le lundi de la plus ancienne semaine dont un compte a son jour d’inscription gardé', () => {
    expect(
      classicMeasuredSince([
        tracked('2026-11-25T10:00:00Z', [0]),
        tracked('2026-11-12T10:00:00Z', [0, 1]),
        tracked('2026-10-01T10:00:00Z', [3, 7]),
        tracked('2026-09-01T10:00:00Z', null),
      ]),
    ).toBe('2026-11-09');
  });

  it('rend null tant qu’aucun compte n’a son jour d’inscription gardé', () => {
    expect(classicMeasuredSince([tracked('2026-10-01T10:00:00Z', [3]), tracked('2026-09-01T10:00:00Z', null)])).toBeNull();
    expect(classicMeasuredSince([])).toBeNull();
  });

  it('ignore une date illisible', () => {
    expect(classicMeasuredSince([{ createdAt: new Date(Number.NaN), lastActiveAt: new Date(Number.NaN), activeDays: [0] }, tracked('2026-11-25T10:00:00Z', [0])])).toBe('2026-11-23');
  });
});

describe('summarizeRollingRetention — la cellule tue sous dix comptes observables (#20636)', () => {
  const now = at('2026-11-10T12:00:00Z');
  const accounts = (count: number, activeDaysLater: number, activeDays?: readonly number[]): SignupActivityRow[] =>
    Array.from({ length: count }, () => ({ ...account('2026-09-01T10:00:00Z', activeDaysLater), ...(activeDays ? { activeDays } : {}) }));

  it('tait le taux et les comptes revenus d’une cellule de 1 à 9 comptes, glissant comme classique', () => {
    const [cohort] = summarizeRollingRetention({ rows: accounts(3, 40, [0, 1, 7, 30]), now });

    const tue = { eligible: 3, returned: null, rate: null, suppressed: true };
    expect(cohort).toMatchObject({ accounts: 3, day1: tue, day7: tue, day30: tue });
    expect(cohort?.classic).toEqual({ day1: tue, day7: tue, day30: tue });
  });

  it('sert le taux dès dix comptes observables', () => {
    const [cohort] = summarizeRollingRetention({ rows: [...accounts(9, 40), ...accounts(1, 0)], now });

    expect(cohort?.day7).toEqual({ eligible: 10, returned: 9, rate: 90 });
  });

  it('ne tait pas une cellule sans compte observable : rien n’y est à taire', () => {
    const [cohort] = summarizeRollingRetention({ rows: accounts(3, 40), now });

    expect(cohort?.classic.day1).toEqual({ eligible: 0, returned: 0, rate: null });
  });
});

describe('summarizeDailyGameCounters', () => {
  const now = at('2026-11-26T15:00:00Z');

  it('rend un jour UTC par entrée, du plus ancien à aujourd’hui, zéros compris', () => {
    const daily = summarizeDailyGameCounters({ offeringsOpenedAt: [], ledger: [], days: 3, now });

    expect(daily).toEqual([
      { day: '2026-11-24', offeringsOpened: 0, meeshesMinted: 0, meeshesSpent: 0, sparksEarned: 0, sparkEarners: 0 },
      { day: '2026-11-25', offeringsOpened: 0, meeshesMinted: 0, meeshesSpent: 0, sparksEarned: 0, sparkEarners: 0 },
      { day: '2026-11-26', offeringsOpened: 0, meeshesMinted: 0, meeshesSpent: 0, sparksEarned: 0, sparkEarners: 0 },
    ]);
  });

  it('compte les Offrandes ouvertes et les Meeshes frappées et dépensées en unités, par jour UTC', () => {
    const daily = summarizeDailyGameCounters({
      offeringsOpenedAt: [at('2026-11-25T23:59:00Z'), at('2026-11-26T00:01:00Z'), at('2026-11-26T09:00:00Z')],
      ledger: [
        { reason: 'mint', delta: 1, createdAt: at('2026-11-25T08:00:00Z') },
        { reason: 'mint', delta: 2, createdAt: at('2026-11-25T09:00:00Z') },
        { reason: 'spend', delta: -3, createdAt: at('2026-11-26T10:00:00Z') },
        { reason: 'transfer_in', delta: 5, createdAt: at('2026-11-26T10:00:00Z') },
      ],
      days: 2,
      now,
    });

    expect(daily).toEqual([
      { day: '2026-11-25', offeringsOpened: 1, meeshesMinted: 3, meeshesSpent: 0, sparksEarned: 0, sparkEarners: 0 },
      { day: '2026-11-26', offeringsOpened: 2, meeshesMinted: 0, meeshesSpent: 3, sparksEarned: 0, sparkEarners: 0 },
    ]);
  });

  it('ignore ce qui tombe hors de la fenêtre', () => {
    const daily = summarizeDailyGameCounters({
      offeringsOpenedAt: [at('2026-11-20T12:00:00Z')],
      ledger: [{ reason: 'mint', delta: 1, createdAt: at('2026-11-20T12:00:00Z') }],
      days: 1,
      now,
    });

    expect(daily).toEqual([{ day: '2026-11-26', offeringsOpened: 0, meeshesMinted: 0, meeshesSpent: 0, sparksEarned: 0, sparkEarners: 0 }]);
  });

  it('sert les étincelles gagnées et les joueurs qui en ont gagné, par jour UTC, zéro sans seau (#20619)', () => {
    const daily = summarizeDailyGameCounters({
      offeringsOpenedAt: [],
      ledger: [],
      sparksDays: [
        { day: '2026-11-26', sparks: 340, earners: 4 },
        { day: '2026-11-20', sparks: 99, earners: 9 },
      ],
      days: 2,
      now,
    });

    expect(daily.map(({ day, sparksEarned, sparkEarners }) => ({ day, sparksEarned, sparkEarners }))).toEqual([
      { day: '2026-11-25', sparksEarned: 0, sparkEarners: 0 },
      { day: '2026-11-26', sparksEarned: 340, sparkEarners: 4 },
    ]);
  });
});

describe('countAliveLongFlames', () => {
  const now = at('2026-11-26T15:00:00Z');
  const flame = (streak: number, lastDay: string, freezes = 0) => ({
    currentStreakDays: streak,
    lastStreakDate: at(`${lastDay}T00:00:00Z`),
    timezone: null,
    flameFreezes: freezes,
  });

  it('compte une Flamme de sept jours ou plus allumée, à risque ou couverte par ses Veilleuses', () => {
    const alive = countAliveLongFlames({
      rows: [flame(7, '2026-11-26'), flame(12, '2026-11-25'), flame(30, '2026-11-23', 2)],
      now,
      minDays: 7,
    });

    expect(alive).toBe(3);
  });

  it('ne compte ni une Flamme éteinte ni une Flamme de moins de sept jours', () => {
    const alive = countAliveLongFlames({
      rows: [flame(20, '2026-11-20'), flame(6, '2026-11-26'), flame(9, '2026-11-23', 1)],
      now,
      minDays: 7,
    });

    expect(alive).toBe(0);
  });
});
