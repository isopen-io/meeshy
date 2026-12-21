/**
 * LE SOMMEIL DÉDUIT (#18740, TEL-04) — l'appareil rapporte « dort » / « réveillé·e » ; chaque lecteur
 * autorisé reçoit dans `user:<id>` l'état (début arrondi aux 5 minutes), l'annonce du réveil seulement
 * quand il est en conversation avec l'émetteur, au plus une par nuit. Rien sans l'accord GLOBAL propre
 * au sommeil, puis rien sans un accord STOCKÉ pour la personne — au Proche comme au Sang. Aucun push.
 *
 * @jest-environment node
 */
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SLEEP_CONSENT_VERSION } from '@meeshy/shared/types/sleep';
import { relationPairKey } from '@meeshy/shared/types/relation';
import { BLOOD_BUNDLE_VERSION } from '@meeshy/shared/utils/blood-bundle';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  reconcileSleepOfAccount,
  refreshSleepBetween,
  reportSleep,
  sleepSnapshotFor,
  withdrawSleepConsent,
  type SleepRelayDeps,
} from '../../../../services/sleep/sleepRelay';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';
import { prepareAccountExit } from '../../../../services/relations/accountExitLive';
import { accountExitDepsAround } from '../relations/accountExitWorld';

const PERSONNE = '6400000000000000000000e1';
const SANG = '6400000000000000000000b1';
const SANG_MUET = '6400000000000000000000b2';
const PROCHE = '6400000000000000000000c1';
const PROCHE_MUET = '6400000000000000000000c2';
const AMI = '6400000000000000000000f1';
const BLOQUEUR = '6400000000000000000000d1';
const ANALYSTE = '6400000000000000000000a1';
const ADMIN = '6400000000000000000000a2';

const T0 = Date.parse('2026-11-30T22:41:13.000Z');
const MIN = 60_000;
const iso = (ms: number): string => new Date(ms).toISOString();
const CONSENT = { sleepSharingConsentedAt: new Date('2026-11-29T00:00:00.000Z'), sleepSharingConsentVersion: SLEEP_CONSENT_VERSION };
const MINOR_BIRTH = new Date('2012-01-01T00:00:00.000Z');

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PERSONNE, SANG, 'BLOOD'],
  [PERSONNE, SANG_MUET, 'BLOOD'],
  [PERSONNE, PROCHE, 'CLOSE'],
  [PERSONNE, PROCHE_MUET, 'CLOSE'],
  [PERSONNE, AMI, 'FRIEND'],
  [PERSONNE, BLOQUEUR, 'BLOOD'],
];
const ROLE: Readonly<Record<string, string>> = { [ANALYSTE]: 'ANALYST', [ADMIN]: 'ADMIN' };
const PARTAGES = [SANG, PROCHE, AMI, BLOQUEUR, ADMIN, ANALYSTE];

type Options = {
  readonly role?: string;
  readonly consent?: Readonly<Record<string, unknown>>;
  readonly birthDate?: Date;
  readonly enConversation?: readonly string[];
  readonly bloodBundle?: boolean;
};

function monde(options: Options = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [PERSONNE, SANG, SANG_MUET, PROCHE, PROCHE_MUET, AMI, BLOQUEUR, ANALYSTE, ADMIN].map((id) => ({
      id,
      birthDate: id === PERSONNE ? (options.birthDate ?? ADULT_BIRTH) : ADULT_BIRTH,
      role: id === PERSONNE ? (options.role ?? 'USER') : (ROLE[id] ?? 'USER'),
      ...(id === BLOQUEUR ? { blockedUserIds: [PERSONNE] } : {}),
      ...(id === PERSONNE ? (options.consent ?? CONSENT) : {}),
    })),
  });
  const bundle = options.bloodBundle ? { bloodBundleAcceptedAt: new Date('2026-11-29T00:00:00.000Z'), bloodBundleVersion: BLOOD_BUNDLE_VERSION } : {};
  const settings = table([
    ...PARTAGES.map((otherId) => ({ ownerId: PERSONNE, otherId, sleepShared: true, ...bundle })),
    { ownerId: PERSONNE, otherId: SANG_MUET, ...bundle },
  ]);
  const emissions: Emission[] = [];
  const conversing = new Set(options.enConversation ?? []);
  const clock = { now: T0 };
  const deps: SleepRelayDeps = {
    prisma: { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient,
    cache: batteryCacheInMemory(),
    io: { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) } as unknown as SleepRelayDeps['io'],
    now: () => clock.now,
    inConversation: async ({ readerIds }) => new Set(readerIds.filter((id) => conversing.has(id))),
    isTrackedDevice: async ({ sessionId }) => sessionId === 's1',
  };
  const user = (id: string) => world.users.rows.find((r) => r.id === id) as Record<string, unknown>;
  return {
    deps,
    emissions,
    rapporter: (state: 'asleep' | 'awake', options: { readonly sinceMs?: number; readonly source?: 'inferred' | 'manual'; readonly sessionId?: string } = {}) =>
      reportSleep(deps, { userId: PERSONNE, sessionId: options.sessionId ?? 's1', report: { state, since: iso(options.sinceMs ?? clock.now), source: options.source ?? 'inferred' } }),
    avancer: (ms: number) => {
      clock.now += ms;
    },
    poser: (otherId: string, sleepShared: boolean) => {
      const row = settings.rows.find((r) => r.ownerId === PERSONNE && r.otherId === otherId);
      if (row) row.sleepShared = sleepShared;
    },
    retirerAccord: () => withdrawSleepConsent(deps, PERSONNE, async () => {
      Object.assign(user(PERSONNE), { sleepSharingConsentedAt: null, sleepSharingConsentVersion: null });
    }),
    baisser: (otherId: string, level: string) =>
      world.prisma.userRelation.updateMany({ where: relationPairKey(PERSONNE, otherId), data: { grantedByLow: level, grantedByHigh: level } }),
    supprimer: (userId: string) => Object.assign(user(userId), { isActive: false, deletedAt: new Date(clock.now) }),
    desactiver: (userId: string) => Object.assign(user(userId), { deactivatedAt: new Date(clock.now) }),
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)),
  };
}

describe('le rapport de l\'appareil', () => {
  it('le Proche et le Sang qui l\'ont reçu en partage lisent l\'état, début arrondi aux 5 minutes, rien d\'autre', async () => {
    const m = monde();
    expect(await m.rapporter('asleep')).toBe('recorded');
    for (const id of [SANG, PROCHE]) {
      expect(m.vers(id)).toEqual([{
        room: ROOMS.user(id),
        event: SERVER_EVENTS.SLEEP_UPDATED,
        data: { userId: PERSONNE, state: { userId: PERSONNE, state: 'asleep', since: '2026-11-30T22:40:00.000Z', source: 'inferred', expiresAt: '2026-12-01T14:45:00.000Z' } },
      }]);
    }
  });

  it('sans accord stocké pour la personne — Proche OU Sang, même après l\'accord au palier —, un Ami, un bloqueur, un admin face à un utilisateur : rien', async () => {
    const m = monde({ bloodBundle: true });
    await m.rapporter('asleep');
    for (const id of [SANG_MUET, PROCHE_MUET, AMI, BLOQUEUR, ADMIN, ANALYSTE]) expect(m.vers(id)).toEqual([]);
  });

  it('entre comptes de l\'équipe sans lien, le niveau rendu est Sang (#16623), sous l\'accord', async () => {
    const m = monde({ role: 'ANALYST' });
    await m.rapporter('asleep');
    expect(m.vers(ADMIN)).toHaveLength(1);
    expect(m.vers(ANALYSTE)).toHaveLength(1);
  });

  it('sans accord global à la version courante, rien n\'est rangé ni servi', async () => {
    for (const consent of [{ sleepSharingConsentedAt: null }, { ...CONSENT, sleepSharingConsentVersion: '2020-01-01' }, { fallAlertConsentedAt: new Date(), fallAlertConsentVersion: '2026-11-19' }]) {
      const m = monde({ consent });
      expect(await m.rapporter('asleep')).toBe('consent-required');
      expect(m.emissions).toEqual([]);
      expect((await sleepSnapshotFor(m.deps, SANG)).items).toEqual([]);
    }
  });

  it('sous 15 ans déclarés, l\'accord ne vaut pas : rien n\'est servi', async () => {
    const m = monde({ birthDate: MINOR_BIRTH });
    expect(await m.rapporter('asleep')).toBe('consent-required');
    expect(m.emissions).toEqual([]);
  });

  it('une inférence d\'un autre appareil que le téléphone suivi ne dit rien ; une correction manuelle, si', async () => {
    const m = monde();
    expect(await m.rapporter('asleep', { sessionId: 'tablette' })).toBe('untracked');
    expect(m.emissions).toEqual([]);
    expect(await m.rapporter('asleep', { sessionId: 'tablette', source: 'manual' })).toBe('recorded');
    expect(m.vers(SANG).at(-1)?.data.state).toMatchObject({ source: 'manual' });
  });

  it('un début dans le futur ou plus vieux qu\'un jour est refusé', async () => {
    const m = monde();
    expect(await m.rapporter('asleep', { sinceMs: T0 + 60 * MIN })).toBe('in-future');
    expect(await m.rapporter('asleep', { sinceMs: T0 - 25 * 60 * MIN })).toBe('too-old');
    expect(m.emissions).toEqual([]);
  });
});

describe('le réveil', () => {
  it('au passage « réveillé·e », l\'annonce part au lecteur en conversation (SyncPill), et une fois par nuit', async () => {
    const m = monde({ enConversation: [SANG] });
    await m.rapporter('asleep');
    m.avancer(8 * 60 * MIN);
    await m.rapporter('awake', { sinceMs: T0 + 8 * 60 * MIN - 20 * MIN });
    expect(m.vers(SANG).at(-1)?.data.announcement).toEqual({ kind: 'woke', at: '2026-12-01T06:20:00.000Z' });
    expect(m.vers(PROCHE).at(-1)?.data.announcement).toBeUndefined();
    m.avancer(30 * MIN);
    await m.rapporter('asleep', { source: 'manual' });
    m.avancer(30 * MIN);
    await m.rapporter('awake', { source: 'manual' });
    expect(m.vers(SANG).at(-1)?.data.announcement).toBeUndefined();
  });

  it('aucun push, aucune notification : seul le relais socket parle', async () => {
    const m = monde({ enConversation: [SANG] });
    await m.rapporter('asleep');
    m.avancer(8 * 60 * MIN);
    await m.rapporter('awake');
    expect(new Set(m.emissions.map((e) => e.event))).toEqual(new Set([SERVER_EVENTS.SLEEP_UPDATED]));
  });

  it('une inférence pendant la tenue d\'une correction manuelle ne change rien', async () => {
    const m = monde();
    await m.rapporter('awake', { source: 'manual' });
    const before = m.emissions.length;
    expect(await m.rapporter('asleep')).toBe('unchanged');
    expect(m.emissions).toHaveLength(before);
  });
});

describe('le rattrapage et la perte d\'accès', () => {
  it('le lecteur autorisé retrouve l\'état ; les autres rien', async () => {
    const m = monde();
    await m.rapporter('asleep');
    expect((await sleepSnapshotFor(m.deps, PROCHE)).items.map((i) => i.userId)).toEqual([PERSONNE]);
    for (const id of [PROCHE_MUET, SANG_MUET, AMI, ADMIN]) expect((await sleepSnapshotFor(m.deps, id)).items).toEqual([]);
  });

  it('un état sans rappel au-delà de 16 h n\'est plus servi', async () => {
    const m = monde();
    await m.rapporter('asleep');
    m.avancer(16 * 60 * MIN + 5 * MIN);
    expect((await sleepSnapshotFor(m.deps, SANG)).items).toEqual([]);
  });

  it('un retrait par personne efface l\'état chez ce lecteur, et seulement chez lui', async () => {
    const m = monde();
    await m.rapporter('asleep');
    m.poser(PROCHE, false);
    await refreshSleepBetween(m.deps, { userA: PERSONNE, userB: PROCHE });
    expect(m.vers(PROCHE).at(-1)).toEqual({ room: ROOMS.user(PROCHE), event: SERVER_EVENTS.SLEEP_CLEARED, data: { userId: PERSONNE } });
    expect(m.vers(SANG)).toHaveLength(1);
  });

  it('un accord donné pendant la nuit sert l\'état en cours ; qui n\'a jamais vu l\'état ne reçoit aucun effacement', async () => {
    const m = monde();
    await m.rapporter('asleep');
    await refreshSleepBetween(m.deps, { userA: PERSONNE, userB: PROCHE_MUET });
    expect(m.vers(PROCHE_MUET)).toEqual([]);
    m.poser(PROCHE_MUET, true);
    const row = (m.deps.prisma as unknown as { relationFeatureSetting: { rows: Record<string, unknown>[] } }).relationFeatureSetting.rows;
    row.push({ ownerId: PERSONNE, otherId: PROCHE_MUET, sleepShared: true });
    await refreshSleepBetween(m.deps, { userA: PERSONNE, userB: PROCHE_MUET });
    expect(m.vers(PROCHE_MUET).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_UPDATED);
  });

  it('le lien qui baisse sous Proche efface l\'état chez l\'ancien Proche', async () => {
    const m = monde();
    await m.rapporter('asleep');
    await m.baisser(PROCHE, 'FRIEND');
    await refreshSleepBetween(m.deps, { userA: PERSONNE, userB: PROCHE });
    expect(m.vers(PROCHE).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
  });

  it('le retrait de l\'accord global efface l\'état chez tous, et rien ne se range ensuite', async () => {
    const m = monde();
    await m.rapporter('asleep');
    await m.retirerAccord();
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
    expect(m.vers(PROCHE).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
    expect((await sleepSnapshotFor(m.deps, SANG)).items).toEqual([]);
    expect(await m.rapporter('awake')).toBe('consent-required');
  });

  it('un lecteur désactivé perd l\'état', async () => {
    const m = monde();
    await m.rapporter('asleep');
    m.desactiver(SANG);
    await reconcileSleepOfAccount(m.deps, SANG);
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
  });
});

describe('quand la personne supprime son compte', () => {
  it('chaque lecteur qui voyait l\'état le voit s\'effacer ; qui ne le voyait pas ne reçoit rien', async () => {
    const m = monde();
    await m.rapporter('asleep');
    const finir = await prepareAccountExit({ ...accountExitDepsAround(m.deps, {}), sleep: m.deps }, PERSONNE);
    m.supprimer(PERSONNE);
    await finir({ forget: true });
    expect(m.vers(SANG).at(-1)?.event).toBe(SERVER_EVENTS.SLEEP_CLEARED);
    expect(m.vers(PROCHE_MUET)).toEqual([]);
    expect((await sleepSnapshotFor(m.deps, SANG)).items).toEqual([]);
  });
});

describe('garde de source — c\'est l\'APPAREIL qui déduit le sommeil, jamais le serveur', () => {
  const MODULE = join(__dirname, '../../../../services/sleep');
  const files = readdirSync(MODULE).filter((name) => name.endsWith('.ts'));

  it('le module sommeil n\'importe rien de la batterie, hors câblage du cache et du contexte de conversation', () => {
    const offenders = files.flatMap((name) => {
      const source = readFileSync(join(MODULE, name), 'utf8');
      const imports = [...source.matchAll(/from\s+'([^']+)'/g)].map((match) => match[1]);
      const allowed = name === 'sleepDeps.ts' ? ['../battery/batteryDeps', '../battery/batteryContext', '@meeshy/shared/types/battery', '@meeshy/shared/utils/battery-episode'] : [];
      return imports.filter((path) => /battery/i.test(path) && !allowed.includes(path)).map((path) => `${name} → ${path}`);
    });
    expect(offenders).toEqual([]);
  });

  it('aucun fichier du module ne lit un état de batterie (charge, niveau, relevé)', () => {
    const offenders = files.filter((name) => /\b(?:readBattery|charging|batteryLevel|BatteryReport|BatteryState)\b/.test(readFileSync(join(MODULE, name), 'utf8')));
    expect(offenders).toEqual([]);
  });

  it('aucun journal ne porte l\'état ni son début', () => {
    const offenders = files.filter((name) => /log\w*\([^)]*(?:since|\.state)/.test(readFileSync(join(MODULE, name), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
