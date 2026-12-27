/**
 * LES RATTRAPAGES D'UNE CONNEXION, DEMANDÉS ENSEMBLE (#26479) — chacun rend EXACTEMENT ce qu'il rend seul (le
 * bloqueur, le compte parti, le lien trop bas, l'exclu et le retrait d'accord restent fermés), pour une
 * fraction des lectures.
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { FALL_CONSENT_VERSION } from '@meeshy/shared/types/fall-detection';
import { SLEEP_CONSENT_VERSION } from '@meeshy/shared/types/sleep';
import { UNWELL_CONSENT_VERSION } from '@meeshy/shared/types/unwell';
import { activitySnapshotFor } from '../../../../services/activity/activityRelay';
import { batterySnapshotFor } from '../../../../services/battery/batteryRelay';
import { callAvailabilitySnapshotFor } from '../../../../services/callAvailability/callAvailabilityRelay';
import { fallSnapshotFor } from '../../../../services/fallDetection/fallRelay';
import { inactivitySnapshotFor } from '../../../../services/inactivityCheck/inactivityRelay';
import { localTimeSnapshotFor } from '../../../../services/localTime/localTimeRelay';
import { motionSnapshotFor } from '../../../../services/motion/motionRelay';
import { nowPlayingSnapshotFor } from '../../../../services/nowPlaying/nowPlayingRelay';
import { phoneCallSnapshotFor } from '../../../../services/phoneCall/phoneCallRelay';
import { storePhoneCall } from '../../../../services/phoneCall/phoneCallStore';
import { phoneReachabilitySnapshotFor } from '../../../../services/phoneReachability/phoneReachabilityRelay';
import { sleepSnapshotFor } from '../../../../services/sleep/sleepRelay';
import { storeSleep } from '../../../../services/sleep/sleepStore';
import { sosSnapshotFor } from '../../../../services/sos/sosRelay';
import { unwellSnapshotFor } from '../../../../services/unwell/unwellRelay';
import { storeUnwell } from '../../../../services/unwell/unwellStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const T0 = Date.UTC(2026, 11, 25, 12, 0, 0);
const MIN = 60_000;
const id = (suffixe: string): string => `6500000000000000000000${suffixe}`;
const LECTEUR = id('00');
const SANG = id('b1');
const SANG_SANS_ACCORD = id('b2');
const SANG_EXCLUANT = id('b3');
const BLOQUEUR = id('b4');
const PARTI = id('b5');
const PROCHE = id('c1');
const AMI = id('f1');
const EMETTEURS = [SANG, SANG_SANS_ACCORD, SANG_EXCLUANT, BLOQUEUR, PARTI, PROCHE, AMI];
const LIENS: readonly CircleLink[] = [
  [LECTEUR, SANG, 'BLOOD'],
  [LECTEUR, SANG_SANS_ACCORD, 'BLOOD'],
  [LECTEUR, SANG_EXCLUANT, 'BLOOD'],
  [LECTEUR, BLOQUEUR, 'BLOOD'],
  [LECTEUR, PARTI, 'BLOOD'],
  [LECTEUR, PROCHE, 'CLOSE'],
  [LECTEUR, AMI, 'FRIEND'],
];
const ACCORD = new Date(T0 - 24 * 60 * MIN);
const ACCORDS = {
  fallAlertConsentedAt: ACCORD,
  fallAlertConsentVersion: FALL_CONSENT_VERSION,
  sleepSharingConsentedAt: ACCORD,
  sleepSharingConsentVersion: SLEEP_CONSENT_VERSION,
  unwellAlertConsentedAt: ACCORD,
  unwellAlertConsentVersion: UNWELL_CONSENT_VERSION,
};
const SNAPSHOTS = {
  battery: batterySnapshotFor,
  sleep: sleepSnapshotFor,
  motion: motionSnapshotFor,
  unwell: unwellSnapshotFor,
  fall: fallSnapshotFor,
  inactivity: inactivitySnapshotFor,
  sos: sosSnapshotFor,
  phoneCall: phoneCallSnapshotFor,
  phoneReachability: phoneReachabilitySnapshotFor,
  localTime: localTimeSnapshotFor,
  activity: activitySnapshotFor,
  callAvailability: callAvailabilitySnapshotFor,
  nowPlaying: nowPlayingSnapshotFor,
} as const;
type Snapshot = (deps: object, readerId: string) => Promise<{ readonly items: readonly unknown[] }>;

/** Chaque émetteur a un malaise, un sommeil et un appel en cours, sauf `auRepos` ; la loi seule dit lesquels se voient. */
async function monde({ auRepos = false }: { readonly auRepos?: boolean } = {}) {
  const world = messagingWorld({
    links: LIENS,
    users: [LECTEUR, ...EMETTEURS].map((userId) => ({
      id: userId,
      birthDate: ADULT_BIRTH,
      role: 'USER',
      deviceTimeZone: 'Europe/Paris',
      ...(userId === SANG_SANS_ACCORD ? {} : ACCORDS),
      ...(userId === BLOQUEUR ? { blockedUserIds: [LECTEUR] } : {}),
      ...(userId === PARTI ? { isActive: false, deletedAt: new Date(T0 - MIN) } : {}),
    })),
  });
  const settings = table(EMETTEURS.map((ownerId) => (ownerId === SANG_EXCLUANT
    ? { ownerId, otherId: LECTEUR, unwellShared: false, sleepShared: false, callShared: false }
    : { ownerId, otherId: LECTEUR, sleepShared: true })));
  const lectures: string[] = [];
  const compter = <T extends object>(nom: string, model: T): T =>
    new Proxy(model, {
      get: (target, name) => {
        const member: unknown = Reflect.get(target, name, target);
        if (typeof member !== 'function') return member;
        return (...args: unknown[]) => {
          lectures.push(`${nom}.${String(name)} ${JSON.stringify(args)}`);
          return member.apply(target, args) as unknown;
        };
      },
    });
  const prisma = Object.fromEntries(
    Object.entries({ ...world.prisma, relationFeatureSetting: settings }).map(([name, model]) => [name, typeof model === 'object' && model !== null ? compter(name, model) : model]),
  ) as unknown as PrismaClient;
  const cache = batteryCacheInMemory();
  await Promise.all((auRepos ? [] : EMETTEURS).map(async (userId) => {
    await storeUnwell(cache, userId, { declaredAt: new Date(T0 - 5 * MIN).toISOString(), servedTo: [], pushedTo: [], owed: [] }, T0);
    await storeSleep(cache, userId, { state: 'asleep', since: new Date(T0 - 60 * MIN).toISOString(), source: 'manual', reportedAt: new Date(T0 - 5 * MIN).toISOString(), servedTo: [] }, T0);
    await storePhoneCall(cache, userId, { since: new Date(T0 - 5 * MIN).toISOString(), reportedAt: new Date(T0 - MIN).toISOString(), servedTo: [] });
  }));
  const deps = { prisma, cache, io: undefined, now: () => T0, inConversation: async () => new Set<string>() };
  const demander = async ([nom, snapshot]: [string, unknown]) => [nom, await (snapshot as Snapshot)(deps, LECTEUR)] as const;
  return {
    lectures,
    unParUn: async () => {
      const rendus: Array<readonly [string, { readonly items: readonly unknown[] }]> = [];
      for (const entree of Object.entries(SNAPSHOTS)) rendus.push(await demander(entree));
      return Object.fromEntries(rendus);
    },
    ensemble: async () => Object.fromEntries(await Promise.all(Object.entries(SNAPSHOTS).map(demander))),
  };
}

const vus = (rendu: { readonly items: readonly unknown[] } | undefined): readonly string[] =>
  (rendu?.items ?? []).map((item) => (item as { readonly userId: string }).userId).sort();

/** Combien de fois la lecture la plus répétée est partie. */
const repetition = (lectures: readonly string[]): number =>
  Math.max(...[...new Set(lectures)].map((lecture) => lectures.filter((autre) => autre === lecture).length));

describe('les rattrapages demandés ensemble (#26479)', () => {
  it('rendent exactement ce que chacun rend seul : mêmes personnes, mêmes états', async () => {
    const seuls = await (await monde()).unParUn();
    const ensemble = await (await monde()).ensemble();

    expect(vus(seuls.unwell)).toEqual([SANG]);
    expect(vus(seuls.sleep)).toEqual([SANG, PROCHE].sort());
    expect(vus(seuls.phoneCall)).toEqual([SANG, SANG_SANS_ACCORD]);
    expect(vus(seuls.localTime)).toEqual([SANG, SANG_SANS_ACCORD, SANG_EXCLUANT, PROCHE, AMI].sort());
    expect(ensemble).toEqual(seuls);
  });

  it('ne posent plus chacun la même question : la lecture la plus répétée part trois fois moins, et aucune ne manque', async () => {
    const seuls = await monde({ auRepos: true });
    await seuls.unParUn();
    const ensemble = await monde({ auRepos: true });
    await ensemble.ensemble();

    expect(repetition(seuls.lectures)).toBeGreaterThanOrEqual(10);
    expect(repetition(ensemble.lectures)).toBeLessThanOrEqual(repetition(seuls.lectures) / 3);
    expect(new Set(ensemble.lectures)).toEqual(new Set(seuls.lectures));
  });
});
