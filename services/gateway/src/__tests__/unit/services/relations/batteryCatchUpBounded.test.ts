/**
 * LE RATTRAPAGE DE LA BATTERIE NE REMET AU REGISTRE QUE CE QUE LA LOI SERT, ET LE VERROU SE TIENT
 * COURT (#20944) — suivi de l'audit de #20912.
 *
 * - un second jugement de la collecte illisible deux fois ne remet au registre que les lecteurs que
 *   la loi sert encore, et rien sur un épisode clos ; les autres reçoivent l'effacement et le retrait ;
 * - `refreshBatteryAudience` retire les notifications hors du verrou de l'émetteur ;
 * - un gain refusé, ou une perte émise sans réécrire le registre, sous un verrou pris se rejoue une
 *   fois, sous le verrou ;
 * - une loi illisible remet au registre chaque lecteur servi, épisode clos compris : le balayage tranche ;
 * - la loi se relit SOUS le verrou du rattrapage : une sortie écrite entre la lecture et la prise ne
 *   remet pas le compte parti au registre (#21019).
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
  type BatteryPush,
  type BatteryPushPair,
  type BatteryReaderContext,
  type BatteryRelayDeps,
} from '../../../../services/battery/batteryRelay';
import { readBatteryRecord, watchedBatteryEmitters } from '../../../../services/battery/batteryStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const EMETTEUR = '6500000000000000000000e4';
const SANG = '6500000000000000000000b4';
const PROCHE = '6500000000000000000000c4';

const T0 = Date.parse('2026-11-29T07:00:00.000Z');
const RELEVE = { level: 4, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } as const;
const RECHARGE = { level: 100, charging: true, lowPower: false, measuredAt: new Date(T0 + 60_000).toISOString() } as const;
const SORTIE: Row = { isActive: false, deletedAt: new Date(T0 - 60_000) };

const LIENS: readonly CircleLink[] = [
  [EMETTEUR, SANG, 'BLOOD'],
  [EMETTEUR, PROCHE, 'CLOSE'],
];

type Trace = { readonly room: string; readonly event: string } | { readonly push: string } | { readonly retract: string; readonly underLock: boolean };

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
      const underLock = (await cache.get(`battery:lock:${EMETTEUR}`)) !== null;
      pairs.forEach((pair) => trace.push({ retract: pair.readerId, underLock }));
    },
  } as unknown as BatteryRelayDeps;
  const rows = () => (world.users as unknown as { rows: Row[] }).rows;
  const partir = (id: string) => Object.assign(rows().find((r) => r.id === id)!, SORTIE);
  const accorderAuProche = () => {
    const row = (settings as unknown as { rows: Row[] }).rows.find((r) => r.otherId === PROCHE)!;
    Object.assign(row, { batteryShared: true });
  };
  const lecturesEnPanne = () => {
    const users = prisma.user as unknown as { findUnique: (args: unknown) => Promise<unknown> };
    const lire = users.findUnique.bind(users);
    const etat = { pannes: 0 };
    users.findUnique = (args: unknown) => {
      if (etat.pannes > 0) {
        etat.pannes -= 1;
        return Promise.reject(new Error('secondaire indisponible'));
      }
      return lire(args);
    };
    return etat;
  };
  return { prisma, battery, cache, trace, crochets, partir, accorderAuProche, lecturesEnPanne };
}

const evenementsDe = (trace: readonly Trace[], lecteur: string): readonly string[] =>
  trace.flatMap((t) => ('room' in t && t.room === ROOMS.user(lecteur) && t.event.startsWith('battery:') ? [t.event] : []));

const pushRetire = (trace: readonly Trace[], lecteur: string): boolean => {
  const dernierPush = trace.map((t, i) => ('push' in t && t.push === lecteur ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  return dernierPush < 0 || trace.slice(dernierPush + 1).some((t) => 'retract' in t && t.retract === lecteur);
};

const servisDe = async (m: { readonly cache: ReturnType<typeof batteryCacheInMemory> }): Promise<readonly string[]> =>
  (await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? [];

const relacherApres = (cache: ReturnType<typeof batteryCacheInMemory>, ms: number): void => {
  setTimeout(() => void cache.del(`battery:lock:${EMETTEUR}`), ms);
};

describe('un second jugement illisible deux fois ne remet au registre que ce que la loi sert', () => {
  it('le Proche sort pendant les pushs : il ne revient pas au registre, et son état et sa notification s\'effacent', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    const panne = m.lecturesEnPanne();
    m.crochets.push = async () => {
      m.partir(PROCHE);
      await reconcileBatteryOfAccount(m.battery, PROCHE);
      panne.pannes = 2;
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });

    expect(await servisDe(m)).toEqual([SANG]);
    expect(evenementsDe(m.trace, PROCHE).at(-1)).toBe(SERVER_EVENTS.BATTERY_CLEARED);
    expect(pushRetire(m.trace, PROCHE)).toBe(true);
    expect(pushRetire(m.trace, SANG)).toBe(false);
    expect(await watchedBatteryEmitters(m.cache)).toContain(EMETTEUR.toLowerCase());
  });

  it('un épisode clos n\'a rien à resservir : la liste servie n\'y revient pas', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    expect(await servisDe(m)).toEqual(expect.arrayContaining([SANG, PROCHE]));
    const panne = m.lecturesEnPanne();
    m.crochets.push = async () => {
      panne.pannes = 2;
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RECHARGE });

    expect((await readBatteryRecord(m.cache, EMETTEUR))?.episode.phase).toBe('normal');
    expect(await servisDe(m)).toEqual([]);
    expect(await watchedBatteryEmitters(m.cache)).not.toContain(EMETTEUR.toLowerCase());
  });
});

describe('le rattrapage relit la loi sous son verrou (#21019)', () => {
  it('le Proche sort entre la lecture de la loi et la prise du verrou : il ne revient pas au registre, et son état et sa notification s\'effacent', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    const panne = m.lecturesEnPanne();
    const prendre = m.cache.setnx.bind(m.cache);
    const avantLeVerrou: { sortie?: () => Promise<void> } = {};
    m.cache.setnx = async (key: string, value: string, ttl?: number) => {
      const sortie = key === `battery:lock:${EMETTEUR}` ? avantLeVerrou.sortie : undefined;
      if (sortie) {
        avantLeVerrou.sortie = undefined;
        await sortie();
      }
      return prendre(key, value, ttl);
    };
    m.crochets.push = async () => {
      panne.pannes = 2;
      avantLeVerrou.sortie = async () => {
        m.partir(PROCHE);
        await reconcileBatteryOfAccount(m.battery, PROCHE);
      };
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });

    expect(avantLeVerrou.sortie).toBeUndefined();
    expect(await servisDe(m)).toEqual([SANG]);
    expect(evenementsDe(m.trace, PROCHE).at(-1)).toBe(SERVER_EVENTS.BATTERY_CLEARED);
    expect(pushRetire(m.trace, PROCHE)).toBe(true);
    expect(pushRetire(m.trace, SANG)).toBe(false);
    expect(await watchedBatteryEmitters(m.cache)).toContain(EMETTEUR.toLowerCase());
  });
});

describe('une loi illisible laisse le balayage trancher, quelle que soit la phase', () => {
  it('épisode clos, collecte et loi illisibles : les lecteurs servis restent au registre, sous surveillance', async () => {
    const m = monde({ procheAccorde: true, enConversation: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    const panne = m.lecturesEnPanne();
    const consentements = m.prisma.relationFeatureSetting as unknown as { findMany: (args: unknown) => Promise<unknown> };
    const lire = consentements.findMany.bind(consentements);
    let loiEnPanne = false;
    consentements.findMany = (args: unknown) => (loiEnPanne ? Promise.reject(new Error('secondaire indisponible')) : lire(args));
    m.crochets.push = async () => {
      panne.pannes = 2;
      loiEnPanne = true;
    };

    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RECHARGE });

    expect(await servisDe(m)).toEqual(expect.arrayContaining([SANG, PROCHE]));
    expect(await watchedBatteryEmitters(m.cache)).toContain(EMETTEUR.toLowerCase());
  });
});

describe('refreshBatteryAudience tient le verrou court', () => {
  it('le retrait des notifications part hors du verrou de l\'émetteur', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;

    await refreshBatteryAudience(m.battery, { emitterId: EMETTEUR, before: new Set([SANG]) });

    const retraits = m.trace.filter((t): t is Extract<Trace, { retract: string }> => 'retract' in t);
    expect(retraits.map((t) => t.retract)).toContain(PROCHE);
    retraits.forEach((t) => expect(t.underLock).toBe(false));
  });
});

describe('un gain refusé sous un verrou pris se rejoue une fois', () => {
  it('refreshBatteryBetween : le verrou se libère pendant le repli, le Proche reçoit l\'état et entre au registre', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();
    await m.cache.set(`battery:lock:${EMETTEUR}`, 'un-pas-lent', 10);
    relacherApres(m.cache, 1_300);

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });

    expect(evenementsDe(m.trace, PROCHE)).toEqual([SERVER_EVENTS.BATTERY_CHANGED]);
    expect(await servisDe(m)).toContain(PROCHE);
  });

  it('refreshBatteryAudience : même rattrapage', async () => {
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();
    await m.cache.set(`battery:lock:${EMETTEUR}`, 'un-pas-lent', 10);
    relacherApres(m.cache, 1_300);

    await refreshBatteryAudience(m.battery, { emitterId: EMETTEUR, before: new Set([SANG]) });

    expect(evenementsDe(m.trace, PROCHE)).toEqual([SERVER_EVENTS.BATTERY_CHANGED]);
    expect(await servisDe(m)).toEqual(expect.arrayContaining([SANG, PROCHE]));
  });

  it('une perte émise sous un verrou pris se rejoue : le pas qui tenait le verrou a rangé le lecteur, le rejeu l\'en sort', async () => {
    const m = monde({ procheAccorde: true });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    expect(await servisDe(m)).toContain(PROCHE);
    m.trace.length = 0;
    const row = (m.prisma.relationFeatureSetting as unknown as { rows: Row[] }).rows.find((r) => r.otherId === PROCHE)!;
    Object.assign(row, { batteryShared: false });
    await m.cache.set(`battery:lock:${EMETTEUR}`, 'un-pas-qui-sert-le-proche', 10);
    relacherApres(m.cache, 1_300);

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });

    expect(await servisDe(m)).not.toContain(PROCHE);
    expect(evenementsDe(m.trace, PROCHE).at(-1)).toBe(SERVER_EVENTS.BATTERY_CLEARED);
    expect(m.trace).toContainEqual(expect.objectContaining({ retract: PROCHE }));
  });

  it('la tentative est bornée : un verrou qui reste pris ne sert rien et rend la main', async () => {
    const debut = Date.now();
    const m = monde({ procheAccorde: false });
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.trace.length = 0;
    m.accorderAuProche();
    await m.cache.set(`battery:lock:${EMETTEUR}`, 'un-processus-tombe', 10);

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });

    expect(evenementsDe(m.trace, PROCHE)).toEqual([]);
    expect(await servisDe(m)).not.toContain(PROCHE);
    expect(Date.now() - debut).toBeLessThan(4_000);
  });
});
