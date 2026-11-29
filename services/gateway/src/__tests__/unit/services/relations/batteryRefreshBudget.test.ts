/**
 * UN RAFRAÎCHISSEMENT DE LA BATTERIE NE RETARDE PAS LA ROUTE, ET UN RETRAIT DIFFÉRÉ N'EMPORTE AUCUNE
 * NOTIFICATION PLUS RÉCENTE (#21003) — suivi de l'audit de #20944.
 *
 * - les deux sens d'une paire se rafraîchissent ensemble (deux verrous distincts) : sous deux verrous
 *   restés pris, la paire rend la main en une attente, pas deux ;
 * - les lecteurs touchés par un partage de position se rafraîchissent ensemble : le délai ne croît
 *   pas avec leur nombre ;
 * - un retrait porte l'instant du jugement qui l'a décidé : une notification créée après lui (un pas
 *   suivant qui a rétabli l'accès) n'est pas supprimée ;
 * - une lecture ratée des accords de partage n'ouvre rien ; le lecteur qu'elle a effacé à tort est
 *   resservi au pas suivant (arbitrage écrit dans #21003 : l'effacement est le côté sûr).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import {
  refreshBatteryBetween,
  refreshBatteryReaders,
  reportBattery,
  type BatteryPushPair,
  type BatteryReaderContext,
  type BatteryRelayDeps,
} from '../../../../services/battery/batteryRelay';
import { readBatteryRecord } from '../../../../services/battery/batteryStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const EMETTEUR = '6500000000000000000000e5';
const SANG = '6500000000000000000000b5';
const PROCHE = '6500000000000000000000c5';
const PROCHE_BIS = '6500000000000000000000d5';

const T0 = Date.parse('2026-11-29T21:00:00.000Z');
const RELEVE = { level: 4, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } as const;

const LIENS: readonly CircleLink[] = [
  [EMETTEUR, SANG, 'BLOOD'],
  [EMETTEUR, PROCHE, 'CLOSE'],
  [EMETTEUR, PROCHE_BIS, 'CLOSE'],
];

type Notification = { readonly readerId: string; readonly createdAt: number };

function monde() {
  const world = messagingWorld({
    links: LIENS,
    users: [EMETTEUR, SANG, PROCHE, PROCHE_BIS].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })),
  });
  const settings = table([
    { ownerId: EMETTEUR, otherId: SANG, batteryShared: true },
    { ownerId: EMETTEUR, otherId: PROCHE, batteryShared: false },
    { ownerId: EMETTEUR, otherId: PROCHE_BIS, batteryShared: false },
  ]);
  const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
  const events: { room: string; event: string }[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => void events.push({ room, event }) }) };
  const cache = batteryCacheInMemory();
  const horloge = { t: T0 };
  const notifications: Notification[] = [];
  const avantRetrait: { crochet?: () => void } = {};
  const retraits: BatteryPushPair[] = [];
  const accords: { lire: (ids: readonly string[]) => Promise<ReadonlyMap<string, ReadonlySet<string>>> } = { lire: async () => new Map() };
  const battery = {
    prisma,
    cache,
    io,
    now: () => horloge.t,
    context: async ({ readerIds }: { readonly readerIds: readonly string[] }) =>
      new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: false, lastExchangeAt: null, awaitingReply: false }])),
    push: async ({ readerId }: { readonly readerId: string }) => {
      notifications.push({ readerId, createdAt: horloge.t });
      return true;
    },
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async (pairs: readonly BatteryPushPair[]) => {
      avantRetrait.crochet?.();
      avantRetrait.crochet = undefined;
      retraits.push(...pairs);
      const gone = notifications.filter((n) => pairs.some((p) => p.readerId === n.readerId && (p.judgedAt === undefined || n.createdAt <= p.judgedAt)));
      gone.forEach((n) => notifications.splice(notifications.indexOf(n), 1));
    },
    sharedBatteryGrants: (ids: readonly string[]) => accords.lire(ids),
  } as unknown as BatteryRelayDeps;
  const accorder = (lecteur: string, valeur: boolean) => {
    const row = (settings as unknown as { rows: Row[] }).rows.find((r) => r.otherId === lecteur)!;
    Object.assign(row, { batteryShared: valeur });
  };
  const bloquerVerrou = (id: string) => cache.set(`battery:lock:${id}`, 'un-processus-tombe', 10);
  return { battery, cache, events, horloge, notifications, avantRetrait, retraits, accords, accorder, bloquerVerrou };
}

const servisDe = async (m: ReturnType<typeof monde>): Promise<readonly string[]> => (await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? [];

describe('un rafraîchissement ne retarde pas la route au-delà d\'une attente de verrou', () => {
  it('refreshBatteryBetween : deux verrous restés pris, la paire rend la main en une attente', async () => {
    const m = monde();
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    await m.bloquerVerrou(EMETTEUR);
    await m.bloquerVerrou(SANG);

    const debut = Date.now();
    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: SANG });

    expect(Date.now() - debut).toBeLessThan(1_700);
  });

  it('refreshBatteryReaders : le délai ne croît pas avec le nombre de lecteurs touchés', async () => {
    const m = monde();
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.accorder(PROCHE, true);
    m.accorder(PROCHE_BIS, true);
    await m.bloquerVerrou(EMETTEUR);

    const debut = Date.now();
    await refreshBatteryReaders(m.battery, { emitterId: EMETTEUR, readerIds: [SANG, PROCHE, PROCHE_BIS], report: () => undefined });

    expect(Date.now() - debut).toBeLessThan(3_200);
  });
});

describe('un retrait différé n\'emporte aucune notification créée après son jugement', () => {
  it('le retrait porte l\'instant du jugement, et une notification plus récente survit', async () => {
    const m = monde();
    m.accorder(PROCHE, true);
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    expect(m.notifications.map((n) => n.readerId)).toContain(PROCHE);
    m.accorder(PROCHE, false);
    m.horloge.t = T0 + 10_000;
    m.avantRetrait.crochet = () => {
      m.horloge.t = T0 + 20_000;
      m.notifications.push({ readerId: PROCHE, createdAt: m.horloge.t });
    };

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });

    const retrait = m.retraits.find((p) => p.readerId === PROCHE);
    expect(retrait?.judgedAt).toBe(T0 + 10_000);
    expect(m.notifications.filter((n) => n.readerId === PROCHE)).toEqual([{ readerId: PROCHE, createdAt: T0 + 20_000 }]);
  });

  it('chaque retrait de la batterie porte son instant de jugement', async () => {
    const m = monde();
    m.accorder(PROCHE, true);
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.accorder(PROCHE, false);

    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });

    expect(m.retraits.length).toBeGreaterThan(0);
    m.retraits.forEach((p) => expect(typeof p.judgedAt).toBe('number'));
  });
});

describe('une lecture ratée des accords de partage n\'ouvre rien, et le pas suivant rattrape', () => {
  it('le lecteur servi par un partage, effacé sur une panne, est resservi au relevé suivant', async () => {
    const m = monde();
    m.accords.lire = async () => new Map([[EMETTEUR.toLowerCase(), new Set([PROCHE.toLowerCase()])]]);
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    expect(await servisDe(m)).toContain(PROCHE);

    m.accords.lire = async () => Promise.reject(new Error('cache indisponible'));
    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });
    expect(await servisDe(m)).not.toContain(PROCHE);

    m.accords.lire = async () => new Map([[EMETTEUR.toLowerCase(), new Set([PROCHE.toLowerCase()])]]);
    m.events.length = 0;
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: { ...RELEVE, level: 3, measuredAt: new Date(T0 + 120_000).toISOString() } });

    expect(await servisDe(m)).toContain(PROCHE);
    expect(m.events).toContainEqual({ room: ROOMS.user(PROCHE), event: SERVER_EVENTS.BATTERY_CHANGED });
  });
});
