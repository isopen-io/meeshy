/**
 * LA VIE D'UN ÉTAT RANGÉ AVEC SES LECTEURS — sommeil, déplacement, pas du jour : le même parcours, joué sur chacun,
 * rend les mêmes gestes vers les mêmes salons. Il fixe ce que reçoit chaque lecteur (événement, salon, champs) quand
 * l'état paraît, quand un lien se ferme et se rouvre, à la reconnexion, quand un compte part et au retrait de l'accord.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ACTIVITY_CONSENT_VERSION } from '@meeshy/shared/types/activity';
import { relationPairKey, type RelationLevel } from '@meeshy/shared/types/relation';
import { SLEEP_CONSENT_VERSION } from '@meeshy/shared/types/sleep';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { ADULT_BIRTH, messagingWorld, table } from '../../../__tests__/helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../../../__tests__/unit/services/battery/batteryWorld';
import { activitySnapshotFor, reconcileActivityOfAccount, refreshActivityBetween, reportActivity, withdrawActivityConsent } from '../../activity/activityRelay';
import { cutMotionSharing, motionSnapshotFor, reconcileMotionOfAccount, refreshMotionBetween, reportMotion } from '../../motion/motionRelay';
import { reconcileSleepOfAccount, refreshSleepBetween, reportSleep, sleepSnapshotFor, withdrawSleepConsent } from '../../sleep/sleepRelay';

const PERSONNE = '6400000000000000000000e1';
const ANNA = '6400000000000000000000b1';
const BRUNO = '6400000000000000000000b2';
const INCONNU = '6400000000000000000000b3';
const T0 = Date.parse('2026-12-04T14:10:37.000Z');
const SINCE = new Date(T0).toISOString();
const ACCORDS = {
  sleepSharingConsentedAt: new Date('2026-12-01T00:00:00.000Z'),
  sleepSharingConsentVersion: SLEEP_CONSENT_VERSION,
  activitySharingConsentedAt: new Date('2026-12-01T00:00:00.000Z'),
  activitySharingConsentVersion: ACTIVITY_CONSENT_VERSION,
};
/** Au-delà de la durée de vie des trois états. */
const PERIME = T0 + 48 * 3_600_000;
const RETRAIT = { sleepSharingConsentedAt: null, activitySharingConsentedAt: null, motionSharingDisabledAt: new Date(T0) };

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

function monde() {
  const world = messagingWorld({
    links: [[PERSONNE, ANNA, 'BLOOD'], [PERSONNE, BRUNO, 'BLOOD']],
    users: [PERSONNE, ANNA, BRUNO, INCONNU].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER', ...(id === PERSONNE ? ACCORDS : {}) })),
  });
  const rows = table([ANNA, BRUNO, INCONNU].map((otherId) => ({ ownerId: PERSONNE, otherId, sleepShared: true, motionShared: true, activityShared: true })));
  const settings = {
    ...rows,
    findUnique: (args: { where: Record<string, unknown>; select?: Record<string, unknown> }) =>
      rows.findUnique({ ...args, where: (args.where.ownerId_otherId as Record<string, unknown> | undefined) ?? args.where }),
  };
  const emissions: Emission[] = [];
  const io = { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) };
  const deps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient,
    cache: batteryCacheInMemory(),
    io: io as never,
    now: () => T0,
    inConversation: async () => new Set<string>(),
    isTrackedDevice: async () => true,
  };
  const user = (id: string) => world.users.rows.find((row) => row.id === id) as Record<string, unknown>;
  return {
    deps,
    emissions,
    /** Rangées par salon : l'ordre entre deux lecteurs ne se voit d'aucun client. */
    depuis: async (geste: () => Promise<unknown>): Promise<readonly Emission[]> => {
      emissions.length = 0;
      await geste();
      return [...emissions].sort((left, right) => (left.room < right.room ? -1 : left.room > right.room ? 1 : 0));
    },
    lien: (otherId: string, level: RelationLevel) =>
      world.prisma.userRelation.updateMany({ where: relationPairKey(PERSONNE, otherId), data: { grantedByLow: level, grantedByHigh: level } }),
    partir: (id: string) => Object.assign(user(id), { deactivatedAt: new Date(T0) }),
    supprimer: (id: string) => Object.assign(user(id), { isActive: false, deletedAt: new Date(T0) }),
    retirer: async () => {
      Object.assign(user(PERSONNE), RETRAIT);
    },
  };
}

type Deps = ReturnType<typeof monde>['deps'];
type Pair = { readonly userA: string; readonly userB: string };

type Life = {
  readonly updated: string;
  readonly cleared: string;
  readonly stateFields: readonly string[];
  /** Au rejeu d'un état périmé : effacé chez tous ceux qui l'avaient, ou laissé s'éteindre à l'heure qu'ils connaissent. */
  readonly unservable: 'efface' | 'se tait';
  readonly report: (deps: Deps) => Promise<unknown>;
  readonly refresh: (deps: Deps, pair: Pair) => Promise<void>;
  readonly snapshot: (deps: Deps, readerId: string) => Promise<{ readonly items: readonly unknown[] }>;
  readonly reconcile: (deps: Deps, userId: string) => Promise<void>;
  readonly withdraw: (deps: Deps, write: () => Promise<void>) => Promise<void>;
};

const LIVES: Readonly<Record<string, Life>> = {
  sleep: {
    updated: SERVER_EVENTS.SLEEP_UPDATED,
    cleared: SERVER_EVENTS.SLEEP_CLEARED,
    stateFields: ['expiresAt', 'since', 'source', 'state', 'userId'],
    unservable: 'efface',
    report: (deps) => reportSleep(deps, { userId: PERSONNE, sessionId: 's1', report: { state: 'asleep', since: SINCE, source: 'inferred' } }),
    refresh: refreshSleepBetween,
    snapshot: sleepSnapshotFor,
    reconcile: reconcileSleepOfAccount,
    withdraw: (deps, write) => withdrawSleepConsent(deps, PERSONNE, write),
  },
  motion: {
    updated: SERVER_EVENTS.MOTION_UPDATED,
    cleared: SERVER_EVENTS.MOTION_CLEARED,
    stateFields: ['expiresAt', 'mode', 'since', 'userId'],
    unservable: 'efface',
    report: (deps) => reportMotion(deps, { userId: PERSONNE, sessionId: 's1', report: { mode: 'walking', since: SINCE } }),
    refresh: refreshMotionBetween,
    snapshot: motionSnapshotFor,
    reconcile: reconcileMotionOfAccount,
    withdraw: (deps, write) => cutMotionSharing(deps, PERSONNE, write),
  },
  activity: {
    updated: SERVER_EVENTS.ACTIVITY_UPDATED,
    cleared: SERVER_EVENTS.ACTIVITY_CLEARED,
    stateFields: ['day', 'distanceMeters', 'expiresAt', 'steps', 'updatedAt', 'userId'],
    unservable: 'se tait',
    report: (deps) => reportActivity(deps, { userId: PERSONNE, report: { day: '2026-12-04', steps: 6_437, distanceMeters: 4_249, timezone: 'Europe/Paris' } }),
    refresh: refreshActivityBetween,
    snapshot: activitySnapshotFor,
    reconcile: reconcileActivityOfAccount,
    withdraw: (deps, write) => withdrawActivityConsent(deps, PERSONNE, write),
  },
};

describe.each(Object.entries(LIVES))('la vie de l’état « %s »', (_name, life) => {
  const paru = (id: string, state: unknown): Emission => ({ room: ROOMS.user(id), event: life.updated, data: { userId: PERSONNE, state } });
  const efface = (id: string): Emission => ({ room: ROOMS.user(id), event: life.cleared, data: { userId: PERSONNE } });
  const avecAnna = { userA: ANNA, userB: PERSONNE };

  it('chaque lecteur autorisé le reçoit dans son salon, et le perd dans le même', async () => {
    const m = monde();
    const parution = await m.depuis(() => life.report(m.deps));
    const state = parution[0]?.data.state as Record<string, unknown>;
    expect(Object.keys(state).sort()).toEqual(life.stateFields);
    expect(parution).toEqual([paru(ANNA, state), paru(BRUNO, state)]);

    expect(await m.depuis(() => life.refresh(m.deps, avecAnna))).toEqual([]);
    await m.lien(ANNA, 'FRIEND');
    expect(await m.depuis(() => life.refresh(m.deps, avecAnna))).toEqual([efface(ANNA)]);
    expect(await m.depuis(() => life.refresh(m.deps, avecAnna))).toEqual([]);
    expect(await life.snapshot(m.deps, ANNA)).toEqual({ items: [] });
    await m.lien(ANNA, 'BLOOD');
    expect(await m.depuis(() => life.refresh(m.deps, avecAnna))).toEqual([paru(ANNA, state)]);

    m.partir(BRUNO);
    expect(await m.depuis(() => life.reconcile(m.deps, BRUNO))).toEqual([efface(BRUNO)]);
    expect(await m.depuis(() => life.withdraw(m.deps, m.retirer))).toEqual([efface(ANNA)]);
    expect(await life.snapshot(m.deps, ANNA)).toEqual({ items: [] });
  });

  it('la reconnexion rend l’état et inscrit le lecteur : il le perdra comme les autres', async () => {
    const m = monde();
    await m.lien(ANNA, 'FRIEND');
    const [parution] = await m.depuis(() => life.report(m.deps));
    await m.lien(ANNA, 'BLOOD');
    expect(await m.depuis(async () => expect(await life.snapshot(m.deps, ANNA)).toEqual({ items: [parution?.data.state] }))).toEqual([]);
    expect(await m.depuis(() => life.withdraw(m.deps, m.retirer))).toEqual([efface(ANNA), efface(BRUNO)]);
  });

  it('un émetteur dont le verrou reste pris se tait à la reconnexion, sans la faire échouer', async () => {
    const m = monde();
    await life.report(m.deps);
    const pris = { ...m.deps, cache: { ...m.deps.cache, setnx: async () => false } };
    expect(await life.snapshot(pris, ANNA)).toEqual({ items: [] });
  });

  it('un lien fermé pendant la reconnexion ne sert rien et n’inscrit pas le lecteur', async () => {
    const m = monde();
    await m.lien(ANNA, 'FRIEND');
    await life.report(m.deps);
    await m.lien(ANNA, 'BLOOD');
    const verrou = async (key: string, value: string, ttl?: number) => {
      await m.lien(ANNA, 'FRIEND');
      return m.deps.cache.setnx(key, value, ttl);
    };
    expect(await life.snapshot({ ...m.deps, cache: { ...m.deps.cache, setnx: verrou } }, ANNA)).toEqual({ items: [] });
    expect(await m.depuis(() => life.withdraw(m.deps, m.retirer))).toEqual([efface(BRUNO)]);
  });

  it.each([
    ['coupe son partage', (m: ReturnType<typeof monde>) => m.retirer()],
    ['désactive son compte', async (m: ReturnType<typeof monde>) => void m.partir(PERSONNE)],
    ['supprime son compte', async (m: ReturnType<typeof monde>) => void m.supprimer(PERSONNE)],
  ] as const)('un émetteur qui %s pendant la reconnexion ne sert rien : la loi le relit sous le verrou', async (_geste, faire) => {
    const m = monde();
    await m.lien(ANNA, 'FRIEND');
    await life.report(m.deps);
    await m.lien(ANNA, 'BLOOD');
    const verrou = async (key: string, value: string, ttl?: number) => {
      await faire(m);
      return m.deps.cache.setnx(key, value, ttl);
    };
    expect(await life.snapshot({ ...m.deps, cache: { ...m.deps.cache, setnx: verrou } }, ANNA)).toEqual({ items: [] });
    expect(await m.depuis(() => life.reconcile(m.deps, PERSONNE))).toEqual([efface(BRUNO)]);
  });

  it('un canal en panne ne perd pas l’état rangé', async () => {
    const m = monde();
    const muet = { ...m.deps, io: { to: () => { throw new Error('canal'); } } as never };
    await expect(life.report(muet)).resolves.toBeDefined();
    expect((await life.snapshot(m.deps, ANNA)).items).toHaveLength(1);
  });

  it(`périmé, un état rejoué ${life.unservable === 'efface' ? 's’efface chez tous ceux qui l’avaient, une seule fois' : 'se tait'}`, async () => {
    const m = monde();
    await life.report(m.deps);
    const plusTard = { ...m.deps, now: () => PERIME };
    const attendu = life.unservable === 'efface' ? [efface(ANNA), efface(BRUNO)] : [];
    expect(await m.depuis(() => life.refresh(plusTard, avecAnna))).toEqual(attendu);
    expect(await m.depuis(() => life.refresh(plusTard, avecAnna))).toEqual([]);
    expect(await life.snapshot(plusTard, ANNA)).toEqual({ items: [] });
  });

  it('le départ de l’émetteur l’efface chez tous ses lecteurs', async () => {
    const m = monde();
    await life.report(m.deps);
    m.partir(PERSONNE);
    expect(await m.depuis(() => life.reconcile(m.deps, PERSONNE))).toEqual([efface(ANNA), efface(BRUNO)]);
  });
});
