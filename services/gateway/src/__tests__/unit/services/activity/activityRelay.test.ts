/**
 * MES PAS DU JOUR (#18750, SAN-04) — le podomètre rapporte, le serveur arrondit et sert à mes Sangs
 * `activity:updated` dans `user:<Sang>`, seulement quand la valeur ARRONDIE change. Rien sans mon accord
 * global propre ; chaque Sang servi par défaut, chacun excluable ; un collègue de l'équipe sans lien n'est
 * servi que par un accord stocké (G2). Aucun push, aucune annonce. Le retrait efface chez le registre seul.
 *
 * @jest-environment node
 */
import { afterEach, describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ACTIVITY_CONSENT_VERSION } from '@meeshy/shared/types/activity';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  activitySnapshotFor,
  reconcileActivityOfAccount,
  refreshActivityBetween,
  reportActivity,
  withdrawActivityConsent,
  type ActivityRelayDeps,
} from '../../../../services/activity/activityRelay';
import { ReachabilityBusyError } from '../../../../services/phoneReachability/phoneReachabilityStore';
import { prepareAccountExit } from '../../../../services/relations/accountExitLive';
import { revokeTeamSharesOf } from '../../../../services/relations/teamShareGrant';
import { accountExitDepsAround } from '../relations/accountExitWorld';
import { withdrawRitualSharesOfUser, withdrawSharesAfterDrop, withdrawSharesTheLinkDoesNotOpen } from '../../../../services/relations/ritualShareWithdrawal';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PERSONNE = '6400000000000000000000e1';
const SANG = '6400000000000000000000b1';
const SANG_EXCLU = '6400000000000000000000b2';
const SANG_2 = '6400000000000000000000b3';
const PROCHE = '6400000000000000000000c1';
const BLOQUEUR = '6400000000000000000000d1';
const ANALYSTE = '6400000000000000000000a1';
const ADMIN = '6400000000000000000000a2';

const KEY = Buffer.alloc(32, 7).toString('base64');
const T0 = Date.parse('2026-12-04T14:10:37.000Z');
const MIN = 60_000;
const CONSENT = { activitySharingConsentedAt: new Date('2026-12-04T09:00:00.000Z'), activitySharingConsentVersion: ACTIVITY_CONSENT_VERSION };
const MINOR_BIRTH = new Date('2014-01-01T00:00:00.000Z');

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, SANG_EXCLU, 'BLOOD'],
  [PERSONNE, SANG_2, 'BLOOD'],
  [PERSONNE, PROCHE, 'CLOSE'],
  [PERSONNE, BLOQUEUR, 'BLOOD'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };

type Options = {
  readonly role?: string;
  readonly consent?: Readonly<Record<string, unknown>>;
  readonly birthDate?: Date;
  readonly accordsStockes?: readonly string[];
};

const rapport = (over: Partial<{ day: string; steps: number; distanceMeters: number; timezone: string }> = {}) =>
  ({ day: '2026-12-04', steps: 6_437, distanceMeters: 4_249, timezone: 'Europe/Paris', ...over });

function monde(options: Options = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [PERSONNE, SANG, SANG_EXCLU, SANG_2, PROCHE, BLOQUEUR, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: id === PERSONNE ? (options.birthDate ?? ADULT_BIRTH) : ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE ? (options.consent ?? CONSENT) : {}),
    })),
  });
  const settings = table([
    { ownerId: PERSONNE, otherId: SANG_EXCLU, activityShared: false },
    { ownerId: PERSONNE, otherId: PROCHE, activityShared: true },
    ...(options.accordsStockes ?? []).map((otherId) => ({ ownerId: PERSONNE, otherId, activityShared: true })),
  ]);
  const emissions: Emission[] = [];
  const cache = batteryCacheInMemory();
  const clock = { now: T0 };
  const verrou = { pris: false };
  const deps: ActivityRelayDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient,
    cache: { ...cache, setnx: (key: string, value: string, ttl?: number) => (verrou.pris ? Promise.resolve(false) : cache.setnx(key, value, ttl)) },
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as ActivityRelayDeps['io'],
    now: () => clock.now,
  };
  const user = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  const setting = (otherId: string) => settings.rows.find((r) => r.ownerId === PERSONNE && r.otherId === otherId);
  return {
    deps,
    cache,
    emissions,
    rapporter: (over: Parameters<typeof rapport>[0] = {}) => reportActivity(deps, { userId: PERSONNE, report: rapport(over) }),
    avancer: (ms: number) => {
      clock.now += ms;
    },
    prendreVerrou: () => {
      verrou.pris = true;
    },
    partager: (otherId: string, shared: boolean) => {
      const row = setting(otherId);
      if (row) row.activityShared = shared;
      else settings.rows.push({ ownerId: PERSONNE, otherId, activityShared: shared });
    },
    retirerAccord: () => withdrawActivityConsent(deps, PERSONNE, async () => {
      Object.assign(user(PERSONNE), { activitySharingConsentedAt: null, activitySharingConsentVersion: null });
    }),
    reglages: settings,
    perimerAccord: () => Object.assign(user(PERSONNE), { activitySharingConsentVersion: '2026-11-30' }),
    changerRole: (id: string, role: string) => Object.assign(user(id), { role }),
    desactiver: (id: string) => Object.assign(user(id), { deactivatedAt: new Date(clock.now) }),
    vers: (id: string) => emissions.filter((e) => e.room === ROOMS.user(id)),
  };
}

const ETAT = { userId: PERSONNE, day: '2026-12-04', steps: 6_400, distanceMeters: 4_200, updatedAt: '2026-12-04T14:00:00.000Z', expiresAt: '2026-12-05T01:00:00.000Z' };
const mis = (id: string, state: Record<string, unknown> = ETAT) => ({ room: ROOMS.user(id), event: SERVER_EVENTS.ACTIVITY_UPDATED, data: { userId: PERSONNE, state } });
const efface = (id: string) => ({ room: ROOMS.user(id), event: SERVER_EVENTS.ACTIVITY_CLEARED, data: { userId: PERSONNE } });

afterEach(() => {
  delete process.env.SECRETS_AT_REST_KEY;
});

describe('le rapport', () => {
  it('chaque Sang est servi par défaut : les valeurs ARRONDIES dans user:<Sang>, rien d\'autre', async () => {
    const m = monde();
    expect(await m.rapporter()).toMatchObject({ kind: 'recorded', record: { steps: 6_400, distanceMeters: 4_200 } });
    expect(m.vers(SANG)).toEqual([mis(SANG)]);
    expect(m.vers(SANG_2)).toEqual([mis(SANG_2)]);
  });

  it('un Sang exclu, un Proche (même avec un accord stocké), un bloqueur, l\'équipe face à un utilisateur : rien', async () => {
    const m = monde();
    await m.rapporter();
    for (const id of [SANG_EXCLU, PROCHE, BLOQUEUR, ANALYSTE, ADMIN]) expect(m.vers(id)).toEqual([]);
  });

  it('sans accord global, avec une version périmée, ou sous 15 ans déclarés : refusé, rien n\'est rangé ni servi', async () => {
    for (const options of [{ consent: {} }, { consent: { ...CONSENT, activitySharingConsentVersion: '2026-11-30' } }, { birthDate: MINOR_BIRTH }]) {
      const m = monde(options);
      expect(await m.rapporter()).toEqual({ kind: 'consent-required' });
      expect(m.emissions).toEqual([]);
      expect(m.cache.entries.size).toBe(0);
    }
  });

  it('un jour qui n\'est pas le jour local courant de l\'émetteur : refusé, rien n\'est rangé', async () => {
    const m = monde();
    expect(await m.rapporter({ day: '2026-12-02' })).toEqual({ kind: 'wrong-day' });
    expect(m.emissions).toEqual([]);
    expect(m.cache.entries.size).toBe(0);
  });

  it('G2 — entre comptes de l\'équipe sans lien : rien par défaut ; servi sur un accord stocké', async () => {
    const parDefaut = monde({ role: 'ANALYST' });
    await parDefaut.rapporter();
    expect(parDefaut.vers(ANALYSTE)).toEqual([]);
    expect(parDefaut.vers(ADMIN)).toEqual([]);
    const accorde = monde({ role: 'ANALYST', accordsStockes: [ADMIN] });
    await accorde.rapporter();
    expect(accorde.vers(ADMIN)).toEqual([mis(ADMIN)]);
  });

  it('anti-bruit : une valeur arrondie identique n\'émet rien ; la centaine suivante est RANGÉE, pas encore servie', async () => {
    const m = monde();
    await m.rapporter();
    m.avancer(5 * MIN);
    expect(await m.rapporter({ steps: 6_499, distanceMeters: 4_230 })).toMatchObject({ kind: 'unchanged', record: { steps: 6_400 } });
    expect(m.vers(SANG)).toHaveLength(1);
    expect(await m.rapporter({ steps: 6_500 })).toMatchObject({ kind: 'recorded', record: { steps: 6_500 } });
    expect(m.vers(SANG)).toHaveLength(1);
  });
  it('au repos, scellé : aucune clé ne porte l\'identifiant du compte, aucune valeur les pas en clair', async () => {
    process.env.SECRETS_AT_REST_KEY = KEY;
    const m = monde();
    await m.rapporter();
    expect([...m.cache.entries.keys()].some((key) => key.includes(PERSONNE))).toBe(false);
    expect([...m.cache.entries.values()].some((entry) => /6400|steps|2026-12-04/.test(entry.value))).toBe(false);
  });

  it('un verrou resté pris : le rapport lève (503 côté route), rien n\'est émis', async () => {
    const m = monde();
    m.prendreVerrou();
    await expect(m.rapporter()).rejects.toBeInstanceOf(ReachabilityBusyError);
    expect(m.emissions).toEqual([]);
  });
});

describe('le retrait et la caducité', () => {
  it('le retrait de l\'accord global efface chez le registre (et lui seul), et ferme la collecte', async () => {
    const m = monde();
    await m.rapporter();
    await m.retirerAccord();
    expect(m.vers(SANG).at(-1)).toEqual(efface(SANG));
    expect(m.vers(SANG_2).at(-1)).toEqual(efface(SANG_2));
    expect(m.vers(SANG_EXCLU)).toEqual([]);
    expect(await m.rapporter()).toEqual({ kind: 'consent-required' });
    expect(await activitySnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });

  it('un accord devenu caduc (texte changé) : le rapport suivant est refusé ET efface chez tout le registre', async () => {
    const m = monde();
    await m.rapporter();
    m.perimerAccord();
    expect(await m.rapporter({ steps: 9_000 })).toEqual({ kind: 'consent-required' });
    expect(m.vers(SANG).at(-1)).toEqual(efface(SANG));
    expect(m.vers(SANG_2).at(-1)).toEqual(efface(SANG_2));
  });

  it('sans rien de rangé, un retrait n\'émet rien', async () => {
    const m = monde();
    await m.retirerAccord();
    expect(m.emissions).toEqual([]);
  });

  it('exclure UN Sang : lui seul perd l\'état ; le réinclure le lui rend', async () => {
    const m = monde();
    await m.rapporter();
    m.partager(SANG, false);
    await refreshActivityBetween(m.deps, { userA: PERSONNE, userB: SANG });
    expect(m.vers(SANG).at(-1)).toEqual(efface(SANG));
    expect(m.vers(SANG_2)).toHaveLength(1);
    m.partager(SANG, true);
    await refreshActivityBetween(m.deps, { userA: PERSONNE, userB: SANG });
    expect(m.vers(SANG).at(-1)).toEqual(mis(SANG));
  });

  it('un collègue qui perd son rôle d\'équipe perd l\'état', async () => {
    const m = monde({ role: 'ANALYST', accordsStockes: [ADMIN] });
    await m.rapporter();
    m.changerRole(ADMIN, 'USER');
    await reconcileActivityOfAccount(m.deps, ADMIN);
    expect(m.vers(ADMIN).at(-1)).toEqual(efface(ADMIN));
  });
});

describe('le rattrapage', () => {
  it('le Sang servi retrouve l\'état ; un exclu, un Proche : rien ; après minuit local + 2 h : rien', async () => {
    const m = monde();
    await m.rapporter();
    expect(await activitySnapshotFor(m.deps, SANG)).toEqual({ items: [ETAT] });
    expect(await activitySnapshotFor(m.deps, SANG_EXCLU)).toEqual({ items: [] });
    expect(await activitySnapshotFor(m.deps, PROCHE)).toEqual({ items: [] });
    m.avancer(Date.parse('2026-12-05T01:00:00.000Z') - T0);
    expect(await activitySnapshotFor(m.deps, SANG)).toEqual({ items: [] });
  });

  it('sans état servi, le rattrapage n\'inscrit aucun lecteur : rien n\'est rangé', async () => {
    const m = monde();
    expect(await activitySnapshotFor(m.deps, SANG)).toEqual({ items: [] });
    expect([...m.cache.entries.keys()].filter((key) => !key.includes(':lock:'))).toEqual([]);
  });

  it('le jour suivant remplace la veille, et chaque Sang le reçoit', async () => {
    const m = monde();
    await m.rapporter();
    m.avancer(Date.parse('2026-12-04T23:20:00.000Z') - T0);
    expect(await m.rapporter({ day: '2026-12-05', steps: 120, distanceMeters: 90 })).toMatchObject({ kind: 'recorded' });
    expect(m.vers(SANG).at(-1)).toEqual(mis(SANG, { userId: PERSONNE, day: '2026-12-05', steps: 100, distanceMeters: 100, updatedAt: '2026-12-04T23:00:00.000Z', expiresAt: '2026-12-06T01:00:00.000Z' }));
  });
});

describe('l\'accord stocké par personne', () => {
  it('s\'éteint quand le lien tombe sous le Sang, quand le lien n\'ouvre plus rien (équipe) et avec le compte ; une exclusion reste', async () => {
    const m = monde({ accordsStockes: [SANG, ANALYSTE] });
    const now = new Date(T0);
    const stocke = (otherId: string) => m.reglages.rows.find((r) => r.ownerId === PERSONNE && r.otherId === otherId);
    const parCle = { findUnique: async (args: { where: { ownerId_otherId: { ownerId: string; otherId: string } } }) =>
      m.reglages.rows.find((r) => r.ownerId === args.where.ownerId_otherId.ownerId && r.otherId === args.where.ownerId_otherId.otherId) ?? null };
    await withdrawSharesAfterDrop({ ...m.deps.prisma, relationFeatureSetting: { ...m.reglages, ...parCle } } as never, { actorId: PERSONNE, otherId: PROCHE, level: 'CLOSE', at: now });
    expect(stocke(PROCHE)).toMatchObject({ activityShared: null, activityWithdrawnAt: now });
    await withdrawSharesTheLinkDoesNotOpen(m.deps.prisma as never, { userId: PERSONNE, at: now });
    expect(stocke(ANALYSTE)).toMatchObject({ activityShared: null, activityWithdrawnAt: now });
    expect(stocke(SANG)?.activityShared).toBe(true);
    await withdrawRitualSharesOfUser({ ...m.deps.prisma, notification: { findRaw: async () => [] } } as never, { userId: PERSONNE });
    expect(m.reglages.rows.filter((r) => r.ownerId === PERSONNE && r.activityShared === true)).toEqual([]);
    expect(stocke(SANG_EXCLU)?.activityShared).toBe(false);
  });
});

describe('les sorties branchées sur le relais', () => {
  it('la sortie d\'un compte lecteur (désactivation) efface l\'état chez lui', async () => {
    const m = monde();
    await m.rapporter();
    const finir = await prepareAccountExit({ ...accountExitDepsAround(m.deps as never, {}), activity: m.deps }, SANG);
    m.desactiver(SANG);
    await finir({ forget: false });
    expect(m.vers(SANG).at(-1)).toEqual(efface(SANG));
  });

  it('la fin d\'un rôle d\'équipe efface l\'état chez l\'ancien collègue servi par accord stocké', async () => {
    const m = monde({ role: 'ANALYST', accordsStockes: [ADMIN] });
    await m.rapporter();
    m.changerRole(ADMIN, 'USER');
    await revokeTeamSharesOf(m.deps.prisma as never, { userId: ADMIN, now: new Date(T0), activity: m.deps });
    expect(m.vers(ADMIN).at(-1)).toEqual(efface(ADMIN));
  });
});

describe('la publication grossière (audit #18750, constat 1)', () => {
  it('dans les 2 h, rien de neuf ne part ; le premier rapport après la fenêtre publie la dernière valeur rangée, datée à l\'heure', async () => {
    const m = monde();
    await m.rapporter();
    m.avancer(30 * MIN);
    await m.rapporter({ steps: 7_050, distanceMeters: 5_010 });
    m.avancer(60 * MIN);
    await m.rapporter({ steps: 7_380, distanceMeters: 5_300 });
    expect(m.vers(SANG)).toEqual([mis(SANG)]);
    m.avancer(30 * MIN);
    expect(await m.rapporter({ steps: 7_300 })).toMatchObject({ kind: 'unchanged' });
    expect(m.vers(SANG).at(-1)).toEqual(mis(SANG, { ...ETAT, steps: 7_300, distanceMeters: 5_300, updatedAt: '2026-12-04T16:00:00.000Z' }));
    expect(m.vers(SANG_2).at(-1)).toEqual(mis(SANG_2, { ...ETAT, steps: 7_300, distanceMeters: 5_300, updatedAt: '2026-12-04T16:00:00.000Z' }));
  });

  it('le rattrapage sert la valeur PUBLIÉE, jamais la rangée', async () => {
    const m = monde();
    await m.rapporter();
    m.avancer(20 * MIN);
    await m.rapporter({ steps: 8_000 });
    expect(await activitySnapshotFor(m.deps, SANG)).toEqual({ items: [ETAT] });
  });

  it('un lecteur qui arrive reçoit tout de suite la valeur publiée — pas la rangée', async () => {
    const m = monde();
    await m.rapporter();
    m.avancer(20 * MIN);
    await m.rapporter({ steps: 8_000 });
    m.partager(SANG_EXCLU, true);
    await refreshActivityBetween(m.deps, { userA: PERSONNE, userB: SANG_EXCLU });
    expect(m.vers(SANG_EXCLU)).toEqual([mis(SANG_EXCLU)]);
    expect(await activitySnapshotFor(m.deps, SANG_EXCLU)).toEqual({ items: [ETAT] });
  });
});
