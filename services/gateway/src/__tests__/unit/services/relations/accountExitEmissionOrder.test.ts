/**
 * UNE SORTIE DE COMPTE N'EST PLUS DOUBLÉE PAR UNE ÉMISSION PARTIE HORS VERROU (#20879) — suivi de
 * l'audit de #20852.
 *
 * Le rangement de la batterie est jugé sous le verrou de l'émetteur, mais l'éventail (`fanOut`)
 * part APRÈS, hors verrou. Une sortie écrite entre l'audience et l'émission, suivie de sa
 * réconciliation, laissait partir un `battery:changed` APRÈS le `battery:cleared`, et une
 * notification jamais retirée :
 *
 * - l'éventail rejuge la collecte juste avant de servir : fermée, rien ne part ;
 * - il la rejuge après ses pushs : fermée entre-temps, l'épisode s'efface sous le verrou, et chaque
 *   lecteur servi par ce pas reçoit l'effacement et perd la notification ;
 * - la réconciliation de l'émetteur lit et retouche son registre sous `withBatteryLock`.
 *
 * L'écoute publie sous son verrou depuis #20834 et ses émissions suivent sans attente la relecture
 * de l'état du compte : la sortie, qui prend le même verrou pour effacer, passe après elles. Un
 * témoin le garde.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { clearNowPlayingFor, publishNowPlaying, type NowPlayingRelayDeps } from '../../../../services/nowPlaying/nowPlayingRelay';
import { reconcileBatteryOfAccount, reportBattery, type BatteryPush, type BatteryPushPair, type BatteryReaderContext, type BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { readBatteryRecord } from '../../../../services/battery/batteryStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PARTANT = '6500000000000000000000e3';
const SANG = '6500000000000000000000b3';
const PROCHE = '6500000000000000000000c3';
const LECTEURS = [SANG, PROCHE] as const;

const T0 = Date.parse('2026-11-29T03:00:00.000Z');
const ECOUTE = { category: 'music', title: 'Nuit blanche — Les Étoiles', source: 'Spotify' } as const;
const RELEVE = { level: 4, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } as const;
const SORTIE: Row = { isActive: false, deletedAt: new Date(T0 - 60_000) };

const LIENS: readonly CircleLink[] = [
  [PARTANT, SANG, 'BLOOD'],
  [PARTANT, PROCHE, 'CLOSE'],
];

type Trace = { readonly room: string; readonly event: string } | { readonly push: string } | { readonly retract: string };

function monde(options: { readonly enConversation: boolean }) {
  const world = messagingWorld({
    links: LIENS,
    users: [PARTANT, SANG, PROCHE].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })),
  });
  const settings = table([
    { ownerId: PARTANT, otherId: SANG, listeningCategoryShared: true, listeningTitleShared: true, batteryShared: true },
    { ownerId: PARTANT, otherId: PROCHE, listeningCategoryShared: true, batteryShared: true },
  ]);
  const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
  const trace: Trace[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => trace.push({ room, event }) }) };
  const cache = batteryCacheInMemory();
  const crochets: { context?: () => Promise<void>; push?: () => Promise<void> } = {};
  const contexte = async ({ readerIds }: { readonly readerIds: readonly string[] }) => {
    const avant = crochets.context;
    crochets.context = undefined;
    if (avant) await avant();
    return new Map<string, BatteryReaderContext>(
      readerIds.map((id) => [id, { roomOpen: options.enConversation, lastExchangeAt: null, awaitingReply: false }]),
    );
  };
  const push = async ({ readerId }: BatteryPush) => {
    const avant = crochets.push;
    crochets.push = undefined;
    if (avant) await avant();
    trace.push({ push: readerId });
    return true;
  };
  const retractPushes = async (pairs: readonly BatteryPushPair[]) => {
    pairs.forEach((pair) => trace.push({ retract: pair.readerId }));
  };
  const commun = { prisma, cache, io, now: () => T0 };
  const nowPlaying = commun as unknown as NowPlayingRelayDeps;
  const battery = {
    ...commun,
    context: contexte,
    push,
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes,
  } as unknown as BatteryRelayDeps;
  const partir = () => {
    const row = (world.users as unknown as { rows: Row[] }).rows.find((r) => r.id === PARTANT)!;
    Object.assign(row, SORTIE);
  };
  /** La sortie telle que `prepareAccountExit` la finit : écriture, puis réconciliation de la batterie. */
  const sortieBatterie = async () => {
    partir();
    await reconcileBatteryOfAccount(battery, PARTANT);
  };
  return { prisma, world, nowPlaying, battery, cache, trace, crochets, partir, sortieBatterie };
}

const evenementsDe = (trace: readonly Trace[], lecteur: string, prefixe: string): readonly string[] =>
  trace.flatMap((t) => ('room' in t && t.room === ROOMS.user(lecteur) && t.event.startsWith(prefixe) ? [t.event] : []));

/** Le dernier événement de batterie vu par `lecteur` n'est jamais un `changed` d'un compte parti. */
const dernierBatterie = (trace: readonly Trace[], lecteur: string): string | undefined => evenementsDe(trace, lecteur, 'battery:').at(-1);

/** Chaque push vers `lecteur` est suivi d'un retrait. */
const pushRetire = (trace: readonly Trace[], lecteur: string): boolean => {
  const dernierPush = trace.map((t, i) => ('push' in t && t.push === lecteur ? i : -1)).reduce((a, b) => Math.max(a, b), -1);
  return dernierPush < 0 || trace.slice(dernierPush + 1).some((t) => 'retract' in t && t.retract === lecteur);
};

describe('l\'éventail de la batterie rejuge la collecte avant et après avoir servi', () => {
  it('une sortie réconciliée entre l\'audience et l\'émission : ni changed ni push ne partent, seul l\'effacement', async () => {
    const m = monde({ enConversation: false });
    m.crochets.context = m.sortieBatterie;

    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });

    LECTEURS.forEach((lecteur) => expect(evenementsDe(m.trace, lecteur, 'battery:')).not.toContain(SERVER_EVENTS.BATTERY_CHANGED));
    LECTEURS.forEach((lecteur) => expect(dernierBatterie(m.trace, lecteur)).toBe(SERVER_EVENTS.BATTERY_CLEARED));
    expect(m.trace.some((t) => 'push' in t)).toBe(false);
  });

  it('une sortie réconciliée pendant les pushs efface chez chaque lecteur servi et retire sa notification', async () => {
    const m = monde({ enConversation: false });
    m.crochets.push = m.sortieBatterie;

    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });

    expect(m.trace.some((t) => 'push' in t)).toBe(true);
    LECTEURS.forEach((lecteur) => expect(dernierBatterie(m.trace, lecteur)).not.toBe(SERVER_EVENTS.BATTERY_CHANGED));
    LECTEURS.forEach((lecteur) => expect(pushRetire(m.trace, lecteur)).toBe(true));
    expect(await readBatteryRecord(m.cache, PARTANT)).toBeNull();
  });

  it('témoin de contrôle : sans sortie, le relevé critique part chez le Sang et le Proche, et rien n\'est retiré', async () => {
    const m = monde({ enConversation: false });

    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });

    LECTEURS.forEach((lecteur) => expect(m.trace).toContainEqual({ push: lecteur }));
    expect(m.trace.some((t) => 'retract' in t)).toBe(false);
    expect(await readBatteryRecord(m.cache, PARTANT)).not.toBeNull();
  });
});

describe('la réconciliation de l\'émetteur lit et retouche son registre sous son verrou', () => {
  it('elle attend le verrou d\'un pas en cours avant de lire le registre et d\'effacer', async () => {
    const m = monde({ enConversation: true });
    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    m.partir();
    m.trace.length = 0;
    const verrou = `battery:lock:${PARTANT}`;
    await m.cache.set(verrou, 'un-pas-en-cours', 10);

    const reconciliation = reconcileBatteryOfAccount(m.battery, PARTANT);
    await new Promise((resolve) => setTimeout(resolve, 60));
    const pendantLeVerrou = evenementsDe(m.trace, SANG, 'battery:');
    await m.cache.del(verrou);
    await reconciliation;

    expect(pendantLeVerrou).toEqual([]);
    LECTEURS.forEach((lecteur) => expect(evenementsDe(m.trace, lecteur, 'battery:')).toEqual([SERVER_EVENTS.BATTERY_CLEARED]));
    expect((await readBatteryRecord(m.cache, PARTANT))?.servedTo ?? []).toEqual([]);
  });
});

describe('un verrou qui reste pris ne retient pas l\'effacement de la sortie', () => {
  it('au-delà du budget du verrou, chaque lecteur servi reçoit l\'effacement et perd sa notification, et l\'erreur remonte', async () => {
    const m = monde({ enConversation: true });
    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    m.partir();
    m.trace.length = 0;
    await m.cache.set(`battery:lock:${PARTANT}`, 'un-processus-tombe', 10);

    await expect(reconcileBatteryOfAccount(m.battery, PARTANT)).rejects.toThrow();

    LECTEURS.forEach((lecteur) => expect(evenementsDe(m.trace, lecteur, 'battery:')).toEqual([SERVER_EVENTS.BATTERY_CLEARED]));
    LECTEURS.forEach((lecteur) => expect(m.trace).toContainEqual({ retract: lecteur }));
  });
});

describe('l\'écoute : la sortie efface après les émissions de la publication', () => {
  it('une sortie écrite juste après la relecture du compte efface APRÈS le changed, chez chaque lecteur servi', async () => {
    const m = monde({ enConversation: true });
    const users = m.prisma.user as unknown as { findMany: (args: unknown) => Promise<unknown> };
    const lire = users.findMany.bind(users);
    let rangee = false;
    const set = m.cache.set;
    m.cache.set = (key: string, value: string, ttl?: number) => {
      if (key.startsWith('now-playing:')) rangee = true;
      return set(key, value, ttl);
    };
    let sortie: Promise<void> | null = null;
    users.findMany = async (args: unknown) => {
      const rows = await lire(args);
      if (rangee && sortie === null) {
        m.partir();
        sortie = clearNowPlayingFor(m.nowPlaying, PARTANT, { readerIds: [...LECTEURS], hadListening: true });
      }
      return rows;
    };

    const ack = await publishNowPlaying(m.nowPlaying, PARTANT, ECOUTE);
    await sortie;

    expect(ack.success).toBe(true);
    LECTEURS.forEach((lecteur) =>
      expect(evenementsDe(m.trace, lecteur, 'now-playing:')).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]),
    );
  });
});
