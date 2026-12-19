import { describe, expect, test } from 'bun:test';

import { statsGateway } from '@/lib/admin/analytics-fixtures';
import type { AdminDeps } from '@/lib/api/admin';
import { decodeGameBaseline } from '@/lib/api/admin-analytics-game';
import { adminIdentityFixture, expectNoRawIdentifiers } from '@/test-support/admin-assertions';
import { setupAdminKitTests } from '@/test-support/admin-harness';

import { AdminGameTab } from './admin-analytics-game';

const { mount, mounter } = setupAdminKitTests();

const BIGBOSS = adminIdentityFixture({ role: 'BIGBOSS' });
const STILL_LOADING = '[data-admin-stat-state="loading"], [data-admin-chart-skeleton]';
const PATH = '/api/v1/admin/analytics/game';

const cellOf = (eligible: number, returned: number, rate: number | null) => ({ eligible, returned, rate });

const cohort = (over: Record<string, unknown> = {}) => ({
  weekStart: '2026-11-16',
  accounts: 40,
  day1: cellOf(40, 18, 45),
  day7: cellOf(0, 0, null),
  day30: cellOf(0, 0, null),
  ...over,
});

const baseline = (over: Record<string, unknown> = {}) => ({
  windowDays: 7,
  cohortWeeks: 13,
  sampled: false,
  retention: [
    cohort(),
    cohort({ weekStart: '2026-10-05', accounts: 25, day1: cellOf(25, 15, 60), day7: cellOf(25, 8, 32), day30: cellOf(25, 4, 16) }),
  ],
  daily: [
    { day: '2026-11-25', offeringsOpened: 12, meeshesMinted: 30, meeshesSpent: 5, sparksEarned: 50, sparkEarners: 4 },
    { day: '2026-11-26', offeringsOpened: 7, meeshesMinted: 0, meeshesSpent: 20, sparksEarned: 0, sparkEarners: 0 },
  ],
  longFlames: { minDays: 7, alive: 9 },
  guards: { gameHidden: 4, gameNotificationsOff: 11 },
  ...over,
});

async function openTab(deps: AdminDeps): Promise<HTMLDivElement> {
  const host = await mount(<AdminGameTab language="fr" deps={deps} period="7d" />, BIGBOSS);
  for (let attempt = 0; attempt < 20 && host.querySelector(STILL_LOADING) !== null; attempt += 1) await mounter.settle();
  await mounter.settle();
  return host;
}

const seen = (cell: Element): string => {
  const copy = cell.cloneNode(true) as Element;
  copy.querySelectorAll('.sr-only').forEach((node) => node.remove());
  return (copy.textContent ?? '').replace(/\s+/g, ' ').trim();
};

const rowsOf = (host: Element, table: string): readonly (readonly string[])[] =>
  [...host.querySelectorAll(`[${table}] tbody tr`)].map((row) => [...row.children].map(seen));

const stat = (host: Element, anchor: string): string => host.querySelector(`[data-admin-stat="${anchor}"]`)?.textContent ?? '';

describe('l’onglet Jeu — le retour à 1, 7 et 30 jours et les compteurs du Jeu (#20618, #17363)', () => {
  test('lit GET /admin/analytics/game sur la fenêtre de la période', async () => {
    const gateway = statsGateway({ [PATH]: { ok: true, data: baseline() } });
    await openTab(gateway.deps);

    const request = gateway.calls().find((call) => call.path.startsWith(PATH));
    expect(request?.path).toBe(`${PATH}?days=7`);
  });

  test('une ligne par semaine d’inscription, de la plus récente à la plus ancienne, avec ses comptes et ses trois taux', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const table = rowsOf(host, 'data-admin-game-retention-table');
    expect(table).toHaveLength(2);
    expect(table[0]?.[0]).toContain('16');
    expect(table[0]?.[1]).toBe('40');
    expect(table[0]?.[2]).toMatch(/45\s*%/);
    expect(table[1]?.join(' ')).toMatch(/60\s*%/);
    expect(table[1]?.join(' ')).toMatch(/32\s*%/);
    expect(table[1]?.join(' ')).toMatch(/16\s*%/);
  });

  test('un horizon qu’aucun compte n’a encore pu atteindre se dit « — », jamais « 0 % »', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const recent = rowsOf(host, 'data-admin-game-retention-table')[0] ?? [];
    expect(recent[4]).toBe('—');
    expect(recent[6]).toBe('—');
  });

  test('une cellule de moins de dix comptes se dit « moins de 10 », jamais un taux ni « — » (#20636)', async () => {
    const tue = { eligible: 3, returned: null, rate: null, suppressed: true };
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline({ retention: [cohort({ accounts: 3, day1: tue })] }) } }).deps);

    const recent = rowsOf(host, 'data-admin-game-retention-table')[0] ?? [];
    expect(recent[2]).toBe('moins de 10');
    expect(recent[3]).toBe('—');
    expect(host.querySelector('#game-retention')?.textContent ?? host.textContent).toContain('trop peu de comptes');
  });

  test('au lecteur d’écran, « — » se dit « aucune donnée », jamais « tiret » (#20628)', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const cell = host.querySelectorAll('[data-admin-game-retention-table] tbody tr')[0]?.children[3];
    expect(cell?.querySelector('[aria-hidden="true"]')?.textContent).toBe('—');
    expect(cell?.querySelector('.sr-only')?.textContent).toBe('aucune donnée');
  });

  test('chaque tableau s’annonce par sa légende et défile au clavier ; chaque (i) est un bouton (#20628)', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    for (const table of ['data-admin-game-retention-table', 'data-admin-game-daily-table']) {
      const zone = host.querySelector(`[${table}] [role="region"]`);
      expect(zone?.getAttribute('tabindex')).toBe('0');
      expect(zone?.getAttribute('aria-label')).toBe(host.querySelector(`[${table}] caption`)?.textContent ?? '∅');
      expect(host.querySelectorAll(`[${table}] th[scope="col"]`).length).toBeGreaterThan(0);
    }
    for (const section of ['game-today', 'game-retention', 'game-daily']) {
      const info = host.querySelector(`[data-admin-stats-section="${section}"] button`);
      expect(info).not.toBeNull();
      expect(info?.getAttribute('tabindex')).not.toBe('-1');
    }
  });

  test('un jour par ligne, du plus récent au plus ancien : Offrandes ouvertes, Meeshes frappées et dépensées', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const table = rowsOf(host, 'data-admin-game-daily-table');
    expect(table).toHaveLength(2);
    expect(table[0]?.[0]).toContain('26');
    expect(table[0]?.slice(1, 4)).toEqual(['7', '0', '20']);
    expect(table[1]?.slice(1, 4)).toEqual(['12', '30', '5']);
  });

  test('chaque jour dit les étincelles gagnées, les joueurs qui en ont gagné et leur quotient par joueur actif (#20629)', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const headers = [...host.querySelectorAll('[data-admin-game-daily-table] th[scope="col"]')].map(seen);
    expect(headers.slice(4)).toEqual(['Étincelles gagnées', 'Joueurs qui en ont gagné', 'Étincelles par joueur actif']);
    const older = rowsOf(host, 'data-admin-game-daily-table')[1] ?? [];
    expect(older.slice(4)).toEqual(['50', '4', '12,5']);
  });

  test('un jour sans joueur qui ait gagné une étincelle dit « — » pour le quotient, jamais « 0 » ni « NaN » (#20629)', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const recent = rowsOf(host, 'data-admin-game-daily-table')[0] ?? [];
    expect(recent.slice(4)).toEqual(['0', '0', '—']);
  });

  test('une passerelle d’avant #20619, qui ne sert pas les étincelles, rend « — » dans les trois colonnes (#20629)', async () => {
    const legacy = baseline({ daily: [{ day: '2026-11-26', offeringsOpened: 7, meeshesMinted: 0, meeshesSpent: 20 }] });
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: legacy } }).deps);

    const row = rowsOf(host, 'data-admin-game-daily-table')[0] ?? [];
    expect(row.slice(1, 4)).toEqual(['7', '0', '20']);
    expect(row.slice(4)).toEqual(['—', '—', '—']);
  });

  test('les Flammes longues encore vivantes, les comptes en « Jeu masqué » et sans notifications de jeu', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    expect(stat(host, 'game-long-flames')).toContain('9');
    expect(stat(host, 'game-long-flames')).toContain('7');
    expect(stat(host, 'game-hidden')).toContain('4');
    expect(stat(host, 'game-notifications-off')).toContain('11');
    expectNoRawIdentifiers(host);
  });

  test('une lecture plafonnée le dit', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline({ sampled: true }) } }).deps);
    expect(host.querySelector('[data-admin-game-sampled]')).not.toBeNull();
  });

  test('sans aucune inscription sur les treize semaines, un état vide le dit à la place du tableau du retour', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline({ retention: [] }) } }).deps);
    expect(host.querySelector('[data-admin-game-retention-table]')).toBeNull();
    expect(host.querySelector('[data-admin-empty]')).not.toBeNull();
    expect(host.querySelector('[data-admin-game-daily-table]')).not.toBeNull();
  });

  test('une passerelle en panne rend une erreur avec son « Réessayer », jamais des zéros', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: false, status: 500, error: 'boom' } }).deps);
    expect(host.querySelector('[data-admin-game-retention-table]')).toBeNull();
    expect(host.querySelector('[data-admin-stat="game-long-flames"]')?.textContent ?? '').not.toContain('0');
    expect(host.textContent).toContain('Réessayer');
  });
});

describe('l’onglet Jeu — le retour classique au jour N à côté du glissant (#20638, #20620)', () => {
  const classicOf = (day1: unknown, day7: unknown, day30: unknown) => ({ day1, day7, day30 });
  const measured = (over: Record<string, unknown> = {}) =>
    baseline({
      classicSince: '2026-10-05',
      retention: [
        cohort({ classic: classicOf(cellOf(40, 10, 25), cellOf(0, 0, null), cellOf(0, 0, null)) }),
        cohort({ weekStart: '2026-10-05', accounts: 25, day1: cellOf(25, 15, 60), day7: cellOf(25, 8, 32), day30: cellOf(25, 4, 16), classic: classicOf(cellOf(25, 11, 44), cellOf(25, 5, 20), cellOf(25, 2, 8)) }),
      ],
      ...over,
    });

  test('chaque horizon a deux colonnes côte à côte : « Après N jours » (glissant) puis « Le jour N » (classique)', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: measured() } }).deps);

    const headers = [...host.querySelectorAll('[data-admin-game-retention-table] th[scope="col"]')].map(seen);
    expect(headers.slice(2)).toEqual(['Après 1 jour', 'Le jour 1', 'Après 7 jours', 'Le jour 7', 'Après 30 jours', 'Le jour 30']);
    const older = rowsOf(host, 'data-admin-game-retention-table')[1] ?? [];
    expect(older.slice(2).map((cell) => cell.replace(/\s/g, ''))).toEqual(['60%', '44%', '32%', '20%', '16%', '8%']);
  });

  test('une ligne visible dit la différence entre les deux lectures', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: measured() } }).deps);

    const line = host.querySelector('[data-admin-game-retention-difference]')?.textContent ?? '';
    expect(line).toContain('Après N jours');
    expect(line).toContain('Le jour N');
    expect(host.querySelector('[data-admin-game-classic-pending]')).toBeNull();
  });

  test('une cellule classique de moins de dix comptes se dit « moins de 10 » (#20636)', async () => {
    const tue = { eligible: 4, returned: null, rate: null, suppressed: true };
    const data = measured({ retention: [cohort({ classic: classicOf(tue, cellOf(0, 0, null), cellOf(0, 0, null)) })] });
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data } }).deps);

    expect(rowsOf(host, 'data-admin-game-retention-table')[0]?.[3]).toBe('moins de 10');
  });

  test('tant qu’aucun compte n’est observable, un état dit la semaine où la mesure a commencé', async () => {
    const data = measured({ classicSince: '2026-11-23', retention: [cohort({ weekStart: '2026-11-23', classic: classicOf(cellOf(0, 0, null), cellOf(0, 0, null), cellOf(0, 0, null)) })] });
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data } }).deps);

    const pending = host.querySelector('[data-admin-game-classic-pending]')?.textContent ?? '';
    expect(pending).toContain('Mesure commencée la semaine du');
    expect(pending).toContain('23');
    expect(rowsOf(host, 'data-admin-game-retention-table')[0]?.[3]).toBe('—');
  });

  test('sans compte encore mesuré, l’état dit que la mesure commence au prochain inscrit', async () => {
    const data = measured({ classicSince: null, retention: [cohort({ classic: classicOf(cellOf(0, 0, null), cellOf(0, 0, null), cellOf(0, 0, null)) })] });
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data } }).deps);

    expect(host.querySelector('[data-admin-game-classic-pending]')?.textContent ?? '').toContain('prochain inscrit');
  });

  test('une passerelle d’avant #20620, sans retour classique, rend « — » dans ses colonnes et n’annonce aucune mesure', async () => {
    const host = await openTab(statsGateway({ [PATH]: { ok: true, data: baseline() } }).deps);

    const older = rowsOf(host, 'data-admin-game-retention-table')[1] ?? [];
    expect([older[3], older[5], older[7]]).toEqual(['—', '—', '—']);
    expect(host.querySelector('[data-admin-game-classic-pending]')).toBeNull();
  });
});

describe('decodeGameBaseline', () => {
  test('refuse une réponse sans retour ni jours', () => {
    expect(decodeGameBaseline({ windowDays: 7 })).toBeNull();
    expect(decodeGameBaseline(baseline({ retention: 'x' }))).toBeNull();
    expect(decodeGameBaseline(baseline({ daily: null }))).toBeNull();
  });

  test('écarte une semaine ou un jour illisible seul ; un taux illisible devient null', () => {
    const decoded = decodeGameBaseline(
      baseline({
        retention: [cohort(), { weekStart: 3 }, cohort({ weekStart: '2026-11-09', day1: cellOf(10, 3, Number.NaN) })],
        daily: [{ day: 'hier', offeringsOpened: 1, meeshesMinted: 1, meeshesSpent: 1 }, { day: '2026-11-26', offeringsOpened: 2, meeshesMinted: 3, meeshesSpent: 4 }],
      }),
    );
    expect(decoded?.retention).toHaveLength(2);
    expect(decoded?.retention[1]?.day1.rate).toBeNull();
    expect(decoded?.daily).toEqual([{ day: '2026-11-26', offeringsOpened: 2, meeshesMinted: 3, meeshesSpent: 4, sparksEarned: null, sparkEarners: null }]);
  });

  test('les étincelles d’un jour se décodent ; un compteur illisible devient null (#20629)', () => {
    const decoded = decodeGameBaseline(
      baseline({ daily: [{ day: '2026-11-26', offeringsOpened: 2, meeshesMinted: 3, meeshesSpent: 4, sparksEarned: 9, sparkEarners: -1 }] }),
    );
    expect(decoded?.daily[0]?.sparksEarned).toBe(9);
    expect(decoded?.daily[0]?.sparkEarners).toBeNull();
  });

  test('une cellule tue se décode tue ; un marqueur absent ou faux ne tait rien (#20636)', () => {
    const decoded = decodeGameBaseline(
      baseline({ retention: [cohort({ day1: { eligible: 3, returned: null, rate: null, suppressed: true }, day7: { ...cellOf(10, 1, 10), suppressed: 'oui' } })] }),
    );
    expect(decoded?.retention[0]?.day1).toEqual({ eligible: 3, returned: null, rate: null, suppressed: true });
    expect(decoded?.retention[0]?.day7).toEqual({ eligible: 10, returned: 1, rate: 10, suppressed: false });
  });

  test('le retour classique et la semaine de début se décodent ; absents, ils restent null (#20638)', () => {
    const decoded = decodeGameBaseline(baseline({ classicSince: '2026-11-09', retention: [cohort({ classic: { day1: cellOf(12, 3, 25), day7: 'x' } })] }));
    expect(decoded?.classicSince).toBe('2026-11-09');
    expect(decoded?.retention[0]?.classic?.day1).toEqual({ eligible: 12, returned: 3, rate: 25, suppressed: false });
    expect(decoded?.retention[0]?.classic?.day7).toEqual({ eligible: null, returned: null, rate: null, suppressed: false });
    const legacy = decodeGameBaseline(baseline({ classicSince: 'hier' }));
    expect(legacy?.classicSince).toBeNull();
    expect(legacy?.retention[0]?.classic).toBeNull();
  });

  test('des compteurs absents restent null — jamais un zéro fabriqué', () => {
    const decoded = decodeGameBaseline(baseline({ longFlames: undefined, guards: { gameHidden: 'x' } }));
    expect(decoded?.longFlames).toBeNull();
    expect(decoded?.guards.gameHidden).toBeNull();
    expect(decoded?.guards.gameNotificationsOff).toBeNull();
  });
});
