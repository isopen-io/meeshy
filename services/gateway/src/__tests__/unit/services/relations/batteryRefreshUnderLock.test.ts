/**
 * LES RAFRAÎCHISSEMENTS DE LA BATTERIE NE LAISSENT AUCUN `changed` APRÈS LA SORTIE D'UN COMPTE
 * (#20912) — suivi de l'audit de #20879.
 *
 * - `refreshBatteryBetween` et `refreshBatteryAudience` jugent l'accès, lisent le registre, émettent
 *   et le retouchent sous le verrou de l'émetteur : un gain jugé avant une sortie ne part plus après
 *   la réconciliation de cette sortie, qui prend le même verrou ;
 * - la réconciliation d'un LECTEUR retire son effacement sous le verrou de chaque émetteur ;
 * - un second jugement de la collecte illisible deux fois laisse l'émetteur sous la surveillance du
 *   balayage, avec chaque lecteur servi au registre : le balayage rejoue la collecte et compense.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  reconcileBatteryOfAccount,
  refreshBatteryAudience,
  refreshBatteryBetween,
  reportBattery,
  sweepBatteryOff,
  type BatteryPush,
  type BatteryPushPair,
  type BatteryReaderContext,
  type BatteryRelayDeps,
} from '../../../../services/battery/batteryRelay';
import { readBatteryRecord, storeBatteryRecord, watchedBatteryEmitters } from '../../../../services/battery/batteryStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const EMETTEUR = '6500000000000000000000e4';
const SANG = '6500000000000000000000b4';
const PROCHE = '6500000000000000000000c4';

const T0 = Date.parse('2026-11-29T07:00:00.000Z');
const RELEVE = { level: 4, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } as const;
const SORTIE: Row = { isActive: false, deletedAt: new Date(T0 - 60_000) };

const LIENS: readonly CircleLink[] = [
  [EMETTEUR, SANG, 'BLOOD'],
  [EMETTEUR, PROCHE, 'CLOSE'],
];

type Trace = { readonly room: string; readonly event: string } | { readonly push: string } | { readonly retract: string };

function monde(options: { readonly procheAccorde: boolean; readonly enConversation?: boolean }) {
  const world = messagingWorld({
    links: LIENS,
    users: [EMETTEUR, SANG, PROCHE].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })),
  });
  const settings = table([
    { ownerId: EMETTEUR, otherId: SANG, batteryShared: true },
    { ownerId: EMETTEUR, otherId: PROCHE, batteryShared: options.procheAccorde },
  ]);
  const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
  const trace: Trace[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => trace.push({ room, event }) }) };
  const cache = batteryCacheInMemory();
  const crochets: { push?: () => Promise<void>; context?: () => Promise<void> } = {};
  const battery = {
    prisma,
    cache,
    io,
    now: () => T0,
    context: async ({ readerIds }: { readonly readerIds: readonly string[] }) => {
      const avant = crochets.context;
      crochets.context = undefined;
      if (avant) await avant();
      return new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: options.enConversation ?? true, lastExchangeAt: null, awaitingReply: false }]));
    },
    push: async ({ readerId }: BatteryPush) => {
      const avant = crochets.push;
      crochets.push = undefined;
      if (avant) await avant();
      trace.push({ push: readerId });
      return true;
    },
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async (pairs: readonly BatteryPushPair[]) => {
      pairs.forEach((pair) => trace.push({ retract: pair.readerId }));
    },
  } as unknown as BatteryRelayDeps;
  const rows = () => (world.users as unknown as { rows: Row[] }).rows;
  const partir = (id: string) => Object.assign(rows().find((r) => r.id === id)!, SORTIE);
  const accorderAuProche = () => {
    const row = (settings as unknown as { rows: Row[] }).rows.find((r) => r.otherId === PROCHE)!;
    Object.assign(row, { batteryShared: true });
  };
  /**
   * Au premier relevé du registre de l'émetteur qui suit l'armement : la sortie de `partant` s'écrit
   * et sa réconciliation démarre, SANS être attendue (elle prend le verrou de l'émetteur, que le
   * rafraîchissement tient peut-être).
   */
  const sortieAuRelevéDuRegistre = (partant: string): { readonly fin: () => Promise<void> } => {
    let reconciliation: Promise<void> = Promise.resolve();
    let armee = true;
    const get = cache.get;
    cache.get = (key: string) => {
      if (armee && key === `battery:state:${EMETTEUR}`) {
        armee = false;
        partir(partant);
        reconciliation = reconcileBatteryOfAccount(battery, partant).catch(() => undefined);
      }
      return get(key);
    };
    return { fin: () => reconciliation };
  };
  return { prisma, battery, cache, trace, crochets, partir, accorderAuProche, sortieAuRelevéDuRegistre };
}

const evenementsDe = (trace: readonly Trace[], lecteur: string): readonly string[] =>
  trace.flatMap((t) => ('room' in t && t.room === ROOMS.user(lecteur) && t.event.startsWith('battery:') ? [t.event] : []));

const pushRetire = (trace: readonly Trace[], lecteur: string): boolean => {
  const dernierPush = trace.map((t, i) => ('push' in t && t.push === lecteur ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  return dernierPush < 0 || trace.slice(dernierPush + 1).some((t) => 'retract' in t && t.retract === lecteur);
};

describe('refreshBatteryBetween émet sous le verrou de l\'émetteur', () => {
  it('l\'émetteur sort pendant que le Proche gagne l\'accès : le dernier mot chez le Proche n\'est jamais un changed', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();
    const sortie = m.sortieAuRelevéDuRegistre(EMETTEUR);

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });
    await sortie.fin();

    expect(evenementsDe(m.trace, PROCHE).at(-1)).not.toBe(SERVER_EVENTS.BATTERY_CHANGED);
    expect((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? []).not.toContain(PROCHE);
  });

  it('le Proche sort pendant qu\'un rafraîchissement le sert : sa réconciliation de lecteur attend le verrou de l\'émetteur, puis efface', async () => {
    const m = monde({ procheAccorde: true });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    const servi = (await readBatteryRecord(m.cache, EMETTEUR))!;
    await storeBatteryRecord(m.cache, EMETTEUR, { ...servi, servedTo: servi.servedTo.filter((id) => id !== PROCHE) });
    m.trace.length = 0;
    const verrou = `battery:lock:${EMETTEUR}`;
    await m.cache.set(verrou, 'un-rafraichissement-en-cours', 10);
    m.partir(PROCHE);

    const reconciliation = reconcileBatteryOfAccount(m.battery, PROCHE);
    await new Promise((resolve) => setTimeout(resolve, 60));
    // Le rafraîchissement, jugé avant la sortie, range son gain puis rend le verrou.
    await storeBatteryRecord(m.cache, EMETTEUR, servi);
    await m.cache.del(verrou);
    await reconciliation;

    expect(evenementsDe(m.trace, PROCHE)).toEqual([SERVER_EVENTS.BATTERY_CLEARED]);
    expect((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? []).not.toContain(PROCHE);
  });

  it('témoin de contrôle : sans sortie, le gain part chez le Proche et entre au registre', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });

    expect(evenementsDe(m.trace, PROCHE)).toEqual([SERVER_EVENTS.BATTERY_CHANGED]);
    expect((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo).toContain(PROCHE);
  });

  it('un verrou resté pris ne sert aucun gain, mais n\'empêche pas une perte d\'accès d\'effacer', async () => {
    const m = monde({ procheAccorde: true });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.partir(SANG);
    await m.cache.set(`battery:lock:${EMETTEUR}`, 'un-processus-tombe', 10);

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: SANG });

    expect(evenementsDe(m.trace, SANG)).toEqual([SERVER_EVENTS.BATTERY_CLEARED]);
    expect(m.trace).toContainEqual({ retract: SANG });
  });
});

describe('refreshBatteryAudience émet sous le verrou de l\'émetteur', () => {
  it('l\'émetteur sort pendant que l\'audience est rejouée : aucun lecteur ne garde un changed', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();
    const sortie = m.sortieAuRelevéDuRegistre(EMETTEUR);

    await refreshBatteryAudience(m.battery, { emitterId: EMETTEUR, before: new Set([SANG]) });
    await sortie.fin();

    [SANG, PROCHE].forEach((lecteur) => expect(evenementsDe(m.trace, lecteur).at(-1)).not.toBe(SERVER_EVENTS.BATTERY_CHANGED));
    expect((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? []).toEqual([]);
  });

  it('témoin de contrôle : sans sortie, le Proche qui gagne l\'accès reçoit l\'état et entre au registre', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();

    await refreshBatteryAudience(m.battery, { emitterId: EMETTEUR, before: new Set([SANG]) });

    expect(evenementsDe(m.trace, PROCHE)).toEqual([SERVER_EVENTS.BATTERY_CHANGED]);
    expect(evenementsDe(m.trace, SANG)).toEqual([]);
    expect((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo).toEqual(expect.arrayContaining([SANG, PROCHE]));
  });
});

describe('un second jugement illisible deux fois laisse un rattrapage au balayage', () => {
  it('la sortie tombe pendant les pushs, la collecte ne se relit pas : le balayage efface et retire chez chaque lecteur servi', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    const users = m.prisma.user as unknown as { findUnique: (args: unknown) => Promise<unknown> };
    const lire = users.findUnique.bind(users);
    let pannes = 0;
    users.findUnique = (args: unknown) => {
      if (pannes > 0) {
        pannes -= 1;
        return Promise.reject(new Error('secondaire indisponible'));
      }
      return lire(args);
    };
    m.crochets.push = async () => {
      m.partir(EMETTEUR);
      await reconcileBatteryOfAccount(m.battery, EMETTEUR);
      pannes = 2;
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    expect(await watchedBatteryEmitters(m.cache)).toContain(EMETTEUR);
    await sweepBatteryOff(m.battery);

    [SANG, PROCHE].forEach((lecteur) => expect(pushRetire(m.trace, lecteur)).toBe(true));
    [SANG, PROCHE].forEach((lecteur) => expect(evenementsDe(m.trace, lecteur).at(-1)).not.toBe(SERVER_EVENTS.BATTERY_CHANGED));
    expect(await readBatteryRecord(m.cache, EMETTEUR)).toBeNull();
  });
});

describe('un lecteur qui perd l\'accès pendant l\'éventail ne garde ni l\'état ni le push', () => {
  it('le Proche sort entre l\'audience et l\'émission : l\'éventail efface derrière lui et retire sa notification', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    m.crochets.context = async () => {
      m.partir(PROCHE);
      await reconcileBatteryOfAccount(m.battery, PROCHE);
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });

    expect(evenementsDe(m.trace, PROCHE).at(-1)).not.toBe(SERVER_EVENTS.BATTERY_CHANGED);
    expect(pushRetire(m.trace, PROCHE)).toBe(true);
    expect(m.trace).toContainEqual({ push: SANG });
    expect(pushRetire(m.trace, SANG)).toBe(false);
  });

  it('le partage est retiré au Proche entre l\'audience et l\'émission : même effacement', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    m.crochets.context = async () => {
      const row = (m.prisma.relationFeatureSetting as unknown as { rows: Row[] }).rows.find((r) => r.otherId === PROCHE)!;
      Object.assign(row, { batteryShared: false });
      await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });

    expect(evenementsDe(m.trace, PROCHE).at(-1)).not.toBe(SERVER_EVENTS.BATTERY_CHANGED);
    expect(pushRetire(m.trace, PROCHE)).toBe(true);
  });
});

describe('le rattrapage du balayage survit à un verrou pris', () => {
  it('second jugement illisible deux fois et verrou pris : l\'émetteur reste surveillé', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    const users = m.prisma.user as unknown as { findUnique: (args: unknown) => Promise<unknown> };
    const lire = users.findUnique.bind(users);
    let pannes = 0;
    users.findUnique = (args: unknown) => {
      if (pannes > 0) {
        pannes -= 1;
        return Promise.reject(new Error('secondaire indisponible'));
      }
      return lire(args);
    };
    m.crochets.push = async () => {
      m.partir(EMETTEUR);
      await reconcileBatteryOfAccount(m.battery, EMETTEUR);
      await m.cache.set(`battery:lock:${EMETTEUR}`, 'une-reconciliation-lente', 10);
      await m.cache.removeMember('battery:watched', EMETTEUR.toLowerCase());
      pannes = 2;
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });

    expect(await watchedBatteryEmitters(m.cache)).toContain(EMETTEUR.toLowerCase());
  });
});
