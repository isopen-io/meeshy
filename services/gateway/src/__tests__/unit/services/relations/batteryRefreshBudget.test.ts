/**
 * UN RAFRAÎCHISSEMENT DE LA BATTERIE NE RETARDE PAS LA ROUTE, ET UN RETRAIT DIFFÉRÉ RESTE FAIL-CLOSED
 * (#21003) — suivi de l'audit de #20944.
 *
 * - les deux sens d'une paire se rafraîchissent ensemble (deux verrous distincts) : sous deux verrous
 *   restés pris, la paire rend la main en une attente, pas deux ;
 * - les lecteurs touchés par un partage de position se jugent en une lecture de la loi et une prise du
 *   verrou de l'émetteur : tous sont servis, et le délai ne croît pas avec leur nombre ;
 * - arbitrage, retrait sans borne de date : un pas jugé AVANT la perte qui pousse APRÈS elle voit sa
 *   notification retirée (un retrait borné par `createdAt` la laissait chez qui ne voit plus) ;
 * - arbitrage, une lecture ratée des accords de partage n'ouvre rien ; le lecteur qu'elle a effacé à
 *   tort est resservi au pas suivant.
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
  const porte: { attente?: Promise<void> } = {};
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
      if (porte.attente && readerId === PROCHE) await porte.attente;
      notifications.push({ readerId, createdAt: horloge.t });
      return true;
    },
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async (pairs: readonly BatteryPushPair[]) => {
      retraits.push(...pairs);
      const gone = notifications.filter((n) => pairs.some((p) => p.readerId === n.readerId));
      gone.forEach((n) => notifications.splice(notifications.indexOf(n), 1));
    },
    sharedBatteryGrants: (ids: readonly string[]) => accords.lire(ids),
  } as unknown as BatteryRelayDeps;
  const accorder = (lecteur: string, valeur: boolean) => {
    const row = (settings as unknown as { rows: Row[] }).rows.find((r) => r.otherId === lecteur)!;
    Object.assign(row, { batteryShared: valeur });
  };
  const bloquerVerrou = (id: string) => cache.set(`battery:lock:${id}`, 'un-processus-tombe', 10);
  return { porte, battery, cache, events, horloge, notifications, retraits, accords, accorder, bloquerVerrou };
}


const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

const servisDe = async (m: ReturnType<typeof monde>): Promise<readonly string[]> => (await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? [];

const ACCORD_AU_PROCHE = async () => new Map([[EMETTEUR.toLowerCase(), new Set([PROCHE.toLowerCase()])]]);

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
});

describe('les lecteurs d\'un partage se jugent en une prise du verrou de l\'émetteur', () => {
  const N = 50;
  const LECTEURS = Array.from({ length: N }, (_, i) => `65000000000000000000${(0x1000 + i).toString(16)}`);

  function mondeNombreux() {
    const world = messagingWorld({
      links: LECTEURS.map((r): CircleLink => [EMETTEUR, r, 'CLOSE']),
      users: [EMETTEUR, ...LECTEURS].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })),
    });
    const settings = table(LECTEURS.map((r) => ({ ownerId: EMETTEUR, otherId: r, batteryShared: false })));
    const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
    const cache = batteryCacheInMemory();
    const accords = { valeur: new Map<string, ReadonlySet<string>>() };
    const battery = {
      prisma,
      cache,
      io: { to: () => ({ emit: () => undefined }) },
      now: () => T0,
      context: async ({ readerIds }: { readonly readerIds: readonly string[] }) =>
        new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: false, lastExchangeAt: null, awaitingReply: false }])),
      push: async () => true,
      isTrackedDevice: async () => true,
      trackedDeviceConnected: async () => false,
      retractPushes: async () => undefined,
      sharedBatteryGrants: async () => {
        await new Promise((resolve) => setTimeout(resolve, 40));
        return accords.valeur;
      },
    } as unknown as BatteryRelayDeps;
    return { battery, cache, accords };
  }

  it('cinquante lecteurs gagnés ensemble sous une loi lente : tous servis, sans attendre cinquante fois', async () => {
    const m = mondeNombreux();
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.accords.valeur = new Map([[EMETTEUR.toLowerCase(), new Set(LECTEURS.map((r) => r.toLowerCase()))]]);
    const erreurs: unknown[] = [];

    const debut = Date.now();
    await refreshBatteryReaders(m.battery, { emitterId: EMETTEUR, readerIds: LECTEURS, report: (error) => void erreurs.push(error) });

    expect([...((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? [])].sort()).toEqual([...LECTEURS].sort());
    expect(erreurs).toEqual([]);
    expect(Date.now() - debut).toBeLessThan(1_500);
  }, 20_000);

  it('un lecteur qui perd l\'accord sort du registre, ceux qui le gardent y restent', async () => {
    const m = mondeNombreux();
    m.accords.valeur = new Map([[EMETTEUR.toLowerCase(), new Set(LECTEURS.slice(0, 3).map((r) => r.toLowerCase()))]]);
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    m.accords.valeur = new Map([[EMETTEUR.toLowerCase(), new Set(LECTEURS.slice(1, 3).map((r) => r.toLowerCase()))]]);

    await refreshBatteryReaders(m.battery, { emitterId: EMETTEUR, readerIds: LECTEURS.slice(0, 3), report: () => undefined });

    expect([...((await readBatteryRecord(m.cache, EMETTEUR))?.servedTo ?? [])].sort()).toEqual(LECTEURS.slice(1, 3).sort());
  }, 20_000);
});

describe('un retrait différé reste fail-closed', () => {
  it('un pas jugé avant la perte qui pousse après elle voit sa notification retirée', async () => {
    const m = monde();
    m.accorder(PROCHE, true);
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    let ouvrir!: () => void;
    m.porte.attente = new Promise<void>((resolve) => { ouvrir = resolve; });
    m.horloge.t = T0 + 120_000;
    const s2 = reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: { ...RELEVE, level: 5, charging: true, measuredAt: new Date(T0 + 120_000).toISOString() } });
    for (let i = 0; i < 50; i += 1) await tick();
    await m.bloquerVerrou(EMETTEUR);
    m.accorder(PROCHE, false);
    m.horloge.t = T0 + 130_000;
    const lireAvant = m.accords.lire;
    let lu = false;
    m.accords.lire = async (ids) => {
      if (!lu && ids.map((i) => i.toLowerCase()).includes(EMETTEUR.toLowerCase())) {
        lu = true;
        m.horloge.t = T0 + 135_000;
        ouvrir();
        m.porte.attente = undefined;
        for (let i = 0; i < 20; i += 1) await tick();
      }
      return lireAvant(ids);
    };

    await Promise.all([refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE }), s2]);

    expect(m.notifications.filter((n) => n.readerId === PROCHE)).toEqual([]);
  }, 20_000);
});

describe('une lecture ratée des accords de partage n\'ouvre rien, et le pas suivant rattrape', () => {
  it('le lecteur servi par un partage, effacé sur une panne, est resservi au relevé suivant', async () => {
    const m = monde();
    m.accords.lire = ACCORD_AU_PROCHE;
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: RELEVE });
    expect(await servisDe(m)).toContain(PROCHE);

    m.accords.lire = async () => Promise.reject(new Error('cache indisponible'));
    await refreshBatteryBetween(m.battery, { userA: EMETTEUR, userB: PROCHE });
    expect(await servisDe(m)).not.toContain(PROCHE);

    m.accords.lire = ACCORD_AU_PROCHE;
    m.events.length = 0;
    await reportBattery(m.battery, { emitterId: EMETTEUR, sessionId: 's1', payload: { ...RELEVE, level: 3, measuredAt: new Date(T0 + 120_000).toISOString() } });

    expect(await servisDe(m)).toContain(PROCHE);
    expect(m.events).toContainEqual({ room: ROOMS.user(PROCHE), event: SERVER_EVENTS.BATTERY_CHANGED });
  });
});
