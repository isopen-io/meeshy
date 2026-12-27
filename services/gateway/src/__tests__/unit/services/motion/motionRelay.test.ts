/**
 * LE MODE DE DÉPLACEMENT (#18742, TEL-06 ; ACT-02 #18754 en est une présentation) — l'appareil rapporte
 * son mode ; chaque Sang autorisé reçoit dans `user:<id>` l'état (début arrondi à la minute) ; aucun push,
 * aucune annonce. Le mode est HORS du pacte du Sang : seul un accord STOCKÉ par personne l'ouvre, l'accord
 * au pacte ne l'ouvre pas, et un retrait par personne ferme toujours (aucun verrou). La coupure GLOBALE
 * ferme la collecte, comme « en appel ». Le fantôme suit la position (`bloodLocationVeil`).
 *
 * @jest-environment node
 */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { describe, it, expect, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { relationPairKey } from '@meeshy/shared/types/relation';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import type { MotionMode } from '@meeshy/shared/types/motion';
import {
  cutMotionSharing,
  motionSnapshotFor,
  reconcileMotionOfAccount,
  refreshMotionAudience,
  refreshMotionBetween,
  reportMotion,
  type MotionRelayDeps,
} from '../../../../services/motion/motionRelay';
import { readMotion } from '../../../../services/motion/motionStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';
import { prepareAccountExit } from '../../../../services/relations/accountExitLive';
import { accountExitDepsAround } from '../relations/accountExitWorld';
import { withdrawRitualSharesOfUser, withdrawSharesAfterDrop } from '../../../../services/relations/ritualShareWithdrawal';

const PERSONNE = '6600000000000000000000e1';
const SANG = '6600000000000000000000b1';
const SANG_SANS_ACCORD = '6600000000000000000000b2';
const SANG_PACTE_SEUL = '6600000000000000000000b3';
const PROCHE = '6600000000000000000000c1';
const BLOQUEUR = '6600000000000000000000d1';
const ANALYSTE = '6600000000000000000000a1';
const ADMIN = '6600000000000000000000a2';

const T0 = Date.parse('2026-11-30T08:41:13.000Z');
const MIN = 60_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const PACTE = { bloodBundleAcceptedAt: new Date('2026-11-22T00:00:00.000Z'), bloodBundleVersion: BLOOD_BUNDLE_VERSION };
const PARTAGE = { motionShared: true };

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, SANG_SANS_ACCORD, 'BLOOD'],
  [PERSONNE, SANG_PACTE_SEUL, 'BLOOD'],
  [PERSONNE, PROCHE, 'CLOSE'],
  [PERSONNE, BLOQUEUR, 'BLOOD'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };

type Options = { readonly role?: string; readonly user?: Readonly<Record<string, unknown>> };

function monde(options: Options = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [PERSONNE, SANG, SANG_SANS_ACCORD, SANG_PACTE_SEUL, PROCHE, BLOQUEUR, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE ? (options.user ?? {}) : {}),
    })),
  });
  const rows = table([
    { ownerId: PERSONNE, otherId: SANG, ...PACTE, ...PARTAGE },
    { ownerId: PERSONNE, otherId: SANG_PACTE_SEUL, ...PACTE },
    { ownerId: PERSONNE, otherId: PROCHE, motionShared: true },
    { ownerId: PERSONNE, otherId: BLOQUEUR, ...PACTE, ...PARTAGE },
    { ownerId: PERSONNE, otherId: ADMIN, motionShared: true },
    { ownerId: PERSONNE, otherId: ANALYSTE, motionShared: true },
  ]);
  const settings = {
    ...rows,
    findUnique: (args: { where: Record<string, unknown>; select?: Record<string, unknown> }) =>
      rows.findUnique({ ...args, where: (args.where.ownerId_otherId as Record<string, unknown> | undefined) ?? args.where }),
  };
  const prisma = { ...world.prisma, relationFeatureSetting: settings, notification: { findRaw: async () => [], deleteMany: async () => ({ count: 0 }) } } as unknown as PrismaClient;
  const emissions: Emission[] = [];
  const clock = { now: T0 };
  const deps: MotionRelayDeps = {
    prisma,
    cache: batteryCacheInMemory(),
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as MotionRelayDeps['io'],
    now: () => clock.now,
    isTrackedDevice: async ({ sessionId }) => sessionId === 's1',
  };
  const user = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  const row = (otherId: string) => settings.rows.find((r) => r.ownerId === PERSONNE && r.otherId === otherId) as Record<string, unknown>;
  return {
    deps,
    prisma,
    emissions,
    settings,
    user,
    row,
    rapporter: (mode: MotionMode, opts: { readonly sinceMs?: number; readonly sessionId?: string; readonly via?: MotionRelayDeps } = {}) =>
      reportMotion(opts.via ?? deps, { userId: PERSONNE, sessionId: opts.sessionId ?? 's1', report: { mode, since: iso(opts.sinceMs ?? clock.now) } }),
    avancer: (ms: number) => {
      clock.now += ms;
    },
    couper: (via: MotionRelayDeps = deps) => cutMotionSharing(via, PERSONNE, async () => {
      Object.assign(user(PERSONNE), { motionSharingDisabledAt: new Date(clock.now) });
    }),
    baisser: (otherId: string, level: string) =>
      world.prisma.userRelation.updateMany({ where: relationPairKey(PERSONNE, otherId), data: { grantedByLow: level, grantedByHigh: level } }),
    desactiver: (userId: string) => Object.assign(user(userId), { deactivatedAt: new Date(clock.now) }),
    supprimer: (userId: string) => Object.assign(user(userId), { isActive: false, deletedAt: new Date(clock.now) }),
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)),
  };
}

describe('le rapport de l\'appareil', () => {
  it('le Sang qui a partagé son mode (accord stocké) le lit, début arrondi à la minute, expiration à 30 min — rien d\'autre', async () => {
    const m = monde();
    expect(await m.rapporter('automotive', { sinceMs: T0 - 3 * MIN })).toBe('recorded');
    expect(m.vers(SANG)).toEqual([{
      room: ROOMS.user(SANG),
      event: SERVER_EVENTS.MOTION_UPDATED,
      data: { userId: PERSONNE, state: { userId: PERSONNE, mode: 'automotive', since: '2026-11-30T08:38:00.000Z', expiresAt: '2026-11-30T09:12:00.000Z' } },
    }]);
  });

  it('opt-in : sans accord stocké, un Sang ne reçoit rien — l\'accord au pacte du Sang ne l\'ouvre pas', async () => {
    const m = monde();
    await m.rapporter('walking');
    expect(m.vers(SANG_SANS_ACCORD)).toEqual([]);
    expect(m.vers(SANG_PACTE_SEUL)).toEqual([]);
  });

  it('un Proche, même avec un accord stocké, un bloqueur, un admin face à un utilisateur : rien', async () => {
    const m = monde();
    await m.rapporter('walking');
    for (const id of [PROCHE, BLOQUEUR, ADMIN, ANALYSTE]) expect(m.vers(id)).toEqual([]);
  });

  it('entre comptes de l\'équipe sans lien, le niveau rendu est Sang (#16623) : l\'accord stocké ouvre', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.rapporter('cycling');
    expect(m.vers(ADMIN)).toHaveLength(1);
    expect(m.vers(ANALYSTE)).toHaveLength(1);
  });

  it('un autre appareil que le téléphone suivi ne dit rien', async () => {
    const m = monde();
    expect(await m.rapporter('walking', { sessionId: 'tablette' })).toBe('untracked');
    expect(m.emissions).toEqual([]);
  });

  it('un début dans le futur ou plus vieux qu\'un jour est refusé', async () => {
    const m = monde();
    expect(await m.rapporter('walking', { sinceMs: T0 + 10 * MIN })).toBe('in-future');
    expect(await m.rapporter('walking', { sinceMs: T0 - 25 * 60 * MIN })).toBe('too-old');
    expect(m.emissions).toEqual([]);
  });

  it('un même mode rappelé garde son début et repousse l\'expiration ; un nouveau mode remplace l\'état', async () => {
    const m = monde();
    await m.rapporter('walking');
    m.avancer(20 * MIN);
    await m.rapporter('walking');
    expect(m.vers(SANG).at(-1)?.data.state).toMatchObject({ mode: 'walking', since: '2026-11-30T08:41:00.000Z', expiresAt: '2026-11-30T09:32:00.000Z' });
    m.avancer(MIN);
    await m.rapporter('stationary');
    expect(m.vers(SANG).at(-1)?.data.state).toMatchObject({ mode: 'stationary', since: '2026-11-30T09:02:00.000Z', expiresAt: '2026-11-30T15:03:00.000Z' });
  });

  it('aucun push, aucune annonce : seul motion:updated part', async () => {
    const m = monde();
    await m.rapporter('automotive');
    m.avancer(5 * MIN);
    await m.rapporter('stationary');
    expect(new Set(m.emissions.map((e) => e.event))).toEqual(new Set([SERVER_EVENTS.MOTION_UPDATED]));
    expect(m.emissions.every((e) => !('announcement' in e.data))).toBe(true);
  });
});

describe('le rattrapage', () => {
  it('le Sang autorisé retrouve l\'état ; les autres rien', async () => {
    const m = monde();
    await m.rapporter('transit');
    expect((await motionSnapshotFor(m.deps, SANG)).items.map((i) => i.mode)).toEqual(['transit']);
    for (const id of [SANG_SANS_ACCORD, SANG_PACTE_SEUL, PROCHE, ADMIN, BLOQUEUR]) expect((await motionSnapshotFor(m.deps, id)).items).toEqual([]);
  });

  it('la coupure se relit une fois sous le verrou, par la loi : aucune lecture de plus ne la repose', async () => {
    const m = monde();
    await m.rapporter('walking');
    const compte = jest.spyOn(m.prisma.user, 'findUnique');
    expect((await motionSnapshotFor(m.deps, SANG)).items).toHaveLength(1);
    expect(compte.mock.calls.filter(([args]) => args.select && 'motionSharingDisabledAt' in args.select)).toEqual([]);
  });

  it('une coupure posée pendant la reconnexion ferme aussi au Sang qui a accepté le pacte : aucun verrou ne la lève', async () => {
    const m = monde();
    await m.rapporter('walking');
    const verrou = async (key: string, value: string, ttl?: number) => {
      Object.assign(m.user(PERSONNE), { motionSharingDisabledAt: new Date(T0) });
      return m.deps.cache.setnx(key, value, ttl);
    };
    expect(await motionSnapshotFor({ ...m.deps, cache: { ...m.deps.cache, setnx: verrou } }, SANG)).toEqual({ items: [] });
  });

  it('un mode en mouvement sans rappel au-delà de 30 min n\'est plus servi ; immobile, il tient 6 h', async () => {
    const m = monde();
    await m.rapporter('cycling');
    m.avancer(31 * MIN);
    expect((await motionSnapshotFor(m.deps, SANG)).items).toEqual([]);
    await m.rapporter('stationary');
    m.avancer(5 * 60 * MIN);
    expect((await motionSnapshotFor(m.deps, SANG)).items).toHaveLength(1);
  });
});

describe('la coupure globale', () => {
  it('« ne plus partager mon mode » efface l\'état chez tous, et rien ne se range ensuite', async () => {
    const m = monde();
    await m.rapporter('walking');
    await m.couper();
    expect(m.vers(SANG).at(-1)).toEqual({ room: ROOMS.user(SANG), event: SERVER_EVENTS.MOTION_CLEARED, data: { userId: PERSONNE } });
    expect(await m.rapporter('automotive')).toBe('disabled');
    expect(await readMotion(m.deps.cache, PERSONNE)).toBeNull();
    expect((await motionSnapshotFor(m.deps, SANG)).items).toEqual([]);
  });
});

describe('la perte d\'accès', () => {
  it('un retrait par personne efface l\'état chez ce lecteur seulement', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.rapporter('walking');
    m.row(ADMIN).motionShared = false;
    await refreshMotionBetween(m.deps, { userA: PERSONNE, userB: ADMIN });
    expect(m.vers(ADMIN).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
    expect(m.vers(ANALYSTE)).toHaveLength(1);
  });

  it('un retrait par personne envers un Sang qui a accepté le pacte ferme aussi : aucun verrou', async () => {
    const m = monde();
    await m.rapporter('walking');
    m.row(SANG).motionShared = false;
    await refreshMotionBetween(m.deps, { userA: PERSONNE, userB: SANG });
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
  });

  it('l\'accord stocké donné pendant un trajet sert l\'état en cours', async () => {
    const m = monde();
    await m.rapporter('automotive');
    m.settings.rows.push({ ownerId: PERSONNE, otherId: SANG_SANS_ACCORD, ...PARTAGE });
    await refreshMotionBetween(m.deps, { userA: PERSONNE, userB: SANG_SANS_ACCORD });
    expect(m.vers(SANG_SANS_ACCORD).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_UPDATED);
  });

  it('le lien qui baisse sous Sang efface l\'état chez l\'ancien Sang', async () => {
    const m = monde();
    await m.rapporter('walking');
    await m.baisser(SANG, 'CLOSE');
    await refreshMotionBetween(m.deps, { userA: PERSONNE, userB: SANG });
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
  });

  it('un lecteur désactivé perd l\'état', async () => {
    const m = monde();
    await m.rapporter('walking');
    m.desactiver(SANG);
    await reconcileMotionOfAccount(m.deps, SANG);
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
  });

  it('l\'accord stocké s\'éteint avec le lien et avec le compte : il ne se rallume pas seul', async () => {
    const m = monde({ role: 'ANALYST' });
    const now = new Date(T0);
    m.row(PROCHE).motionShared = true;
    await withdrawSharesAfterDrop(m.prisma as never, { actorId: PERSONNE, otherId: PROCHE, level: 'CLOSE', at: now });
    expect(m.row(PROCHE).motionShared).not.toBe(true);
    await withdrawRitualSharesOfUser(m.prisma as never, { userId: PERSONNE });
    expect(m.settings.rows.filter((r) => r.ownerId === PERSONNE && r.motionShared === true)).toEqual([]);
  });
});

describe('le mode fantôme suit la position', () => {
  it('en fantôme global, seuls les Sangs qui ont accepté le pacte (et partagé) gardent le mode, comme la position ; un accord stocké seul ne suffit plus', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.rapporter('walking');
    expect(m.vers(ADMIN)).toHaveLength(1);
    Object.assign(m.user(PERSONNE), { locationGhostAt: new Date(T0) });
    await refreshMotionAudience(m.deps, PERSONNE);
    expect(m.vers(ADMIN).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_UPDATED);
    expect((await motionSnapshotFor(m.deps, ADMIN)).items).toEqual([]);
  });

  it('un fantôme ciblé masque le mode à cette personne, sauf au Sang qui a accepté le pacte, comme la position', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.rapporter('walking');
    m.row(ADMIN).ghostAt = new Date(T0);
    m.row(SANG).ghostAt = new Date(T0);
    await refreshMotionAudience(m.deps, PERSONNE);
    expect(m.vers(ADMIN).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
    expect(m.vers(SANG).every((e) => e.event === SERVER_EVENTS.MOTION_UPDATED)).toBe(true);
  });
});

describe('quand la personne supprime son compte', () => {
  it('chaque lecteur qui voyait l\'état le voit s\'effacer ; qui ne le voyait pas ne reçoit rien', async () => {
    const m = monde();
    await m.rapporter('walking');
    const finir = await prepareAccountExit({ ...accountExitDepsAround(m.deps, {}), motion: m.deps }, PERSONNE);
    m.supprimer(PERSONNE);
    await finir({ forget: true });
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
    expect(m.vers(SANG_SANS_ACCORD)).toEqual([]);
    expect((await motionSnapshotFor(m.deps, SANG)).items).toEqual([]);
  });
});

describe('les corrections de l\'audit du sommeil (b8a0ce1fd), transposées', () => {
  it('1 — la coupure est RELUE sous le verrou : un rapport qui croise la coupure ne range rien', async () => {
    const m = monde();
    let crossed = false;
    const racing: MotionRelayDeps = {
      ...m.deps,
      isTrackedDevice: async () => {
        if (!crossed) {
          crossed = true;
          await m.couper(m.deps);
        }
        return true;
      },
    };
    expect(await m.rapporter('walking', { via: racing })).toBe('disabled');
    expect(await readMotion(m.deps.cache, PERSONNE)).toBeNull();
    expect(m.vers(SANG)).toEqual([]);
  });

  it('2 — une coupure ou un compte devenus caducs hors de la route effacent chez TOUT le registre au premier rejeu', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.rapporter('walking');
    Object.assign(m.user(PERSONNE), { motionSharingDisabledAt: new Date(T0) });
    await refreshMotionBetween(m.deps, { userA: PERSONNE, userB: ADMIN });
    for (const id of [SANG, ADMIN, ANALYSTE]) expect(m.vers(id).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
    expect(await readMotion(m.deps.cache, PERSONNE)).toBeNull();
  });

  it('2 bis — un rapport refusé parce que la coupure est posée efface l\'état déjà servi', async () => {
    const m = monde();
    await m.rapporter('walking');
    Object.assign(m.user(PERSONNE), { motionSharingDisabledAt: new Date(T0) });
    expect(await m.rapporter('automotive')).toBe('disabled');
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
  });

  it('3 — la coupure est ÉCRITE avant le verrou : un verrou resté pris ne la retient pas', async () => {
    const m = monde();
    await m.rapporter('walking');
    await m.deps.cache.setnx('motion:lock:' + PERSONNE.toLowerCase(), '1', 60);
    await m.couper().catch(() => undefined);
    expect(m.user(PERSONNE).motionSharingDisabledAt).toBeInstanceOf(Date);
  });

  it('4 — le rattrapage n\'inscrit aucun lecteur sans état servi : un état passé ne lui vaut aucun effacement ensuite', async () => {
    const m = monde();
    await m.rapporter('walking');
    m.avancer(31 * MIN);
    m.settings.rows.push({ ownerId: PERSONNE, otherId: SANG_SANS_ACCORD, ...PARTAGE });
    expect((await motionSnapshotFor(m.deps, SANG_SANS_ACCORD)).items).toEqual([]);
    await m.couper();
    expect(m.vers(SANG_SANS_ACCORD)).toEqual([]);
  });

  it('4 bis — un rattrapage sur un état vivant inscrit le lecteur, qui reçoit ensuite l\'effacement', async () => {
    const m = monde();
    await m.rapporter('walking');
    m.settings.rows.push({ ownerId: PERSONNE, otherId: SANG_SANS_ACCORD, ...PARTAGE });
    expect((await motionSnapshotFor(m.deps, SANG_SANS_ACCORD)).items).toHaveLength(1);
    await m.couper();
    expect(m.vers(SANG_SANS_ACCORD).at(-1)?.event).toBe(SERVER_EVENTS.MOTION_CLEARED);
  });

  it('5 — l\'effacement ne part que vers le registre : qui n\'a jamais vu l\'état n\'apprend rien', async () => {
    const m = monde();
    await m.rapporter('walking');
    await m.couper();
    for (const id of [SANG_SANS_ACCORD, SANG_PACTE_SEUL, PROCHE, ADMIN, ANALYSTE, BLOQUEUR]) expect(m.vers(id)).toEqual([]);
    await refreshMotionBetween(m.deps, { userA: PERSONNE, userB: PROCHE });
    expect(m.vers(PROCHE)).toEqual([]);
  });
});

describe('garde de source — c\'est l\'APPAREIL qui lit le mode, jamais le serveur', () => {
  const MODULE = join(__dirname, '../../../../services/motion');
  const files = readdirSync(MODULE).filter((name) => name.endsWith('.ts'));

  it('aucun journal ne porte le mode ni son début', () => {
    const offenders = files.filter((name) => /log\w*\(/i.test(readFileSync(join(MODULE, name), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('aucun push, aucune Notification, aucune annonce', () => {
    const offenders = files.filter((name) => /notification|sendPush|announcement/i.test(readFileSync(join(MODULE, name), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
