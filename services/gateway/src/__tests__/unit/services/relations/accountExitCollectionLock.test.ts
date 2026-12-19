/**
 * UNE COLLECTE QUI CROISE LA SORTIE NE LAISSE RIEN AU REPOS (#20852) — suivi de l'audit de #20833.
 *
 * L'écoute et la batterie jugeaient l'état du compte de l'émetteur HORS du verrou, puis rangeaient.
 * Une sortie (désactivation, suppression demandée) écrite entre ce jugement et l'écriture laissait
 * un état scellé au repos, servable de nouveau à une réactivation. Et le signe de vie comme le
 * balayage d'extinction faisaient avancer — donc réécrire, TTL compris — l'épisode d'un compte parti.
 *
 * - l'écoute relit l'état du compte APRÈS avoir rangé : une sortie écrite entre-temps efface ce qui
 *   vient d'être rangé, et rien ne part (l'effacement de la sortie, qui suit son écriture, couvre
 *   l'ordre inverse) ;
 * - la batterie juge l'état du compte SOUS le verrou de l'émetteur, pour toutes ses entrées
 *   (relevé, signe de vie, balayage) : l'oubli de la sortie, qui prend le même verrou, ne se fait
 *   plus doubler ; un compte parti n'est plus surveillé par le balayage.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { publishNowPlaying, type NowPlayingRelayDeps } from '../../../../services/nowPlaying/nowPlayingRelay';
import { readNowPlaying } from '../../../../services/nowPlaying/nowPlayingStore';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { batteryStateFor, markBatteryAlive, reportBattery, sweepBatteryOff, type BatteryReaderContext, type BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { readBatteryRecord, watchedBatteryEmitters } from '../../../../services/battery/batteryStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PARTANT = '6500000000000000000000e2';
const SANG = '6500000000000000000000b2';
const PROCHE = '6500000000000000000000c2';

const T0 = Date.parse('2026-11-28T23:00:00.000Z');
const ECOUTE = { category: 'music', title: 'Nuit blanche — Les Étoiles', source: 'Spotify' } as const;
const RELEVE = { level: 12, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } as const;
const SORTIE: Row = { isActive: false, deletedAt: new Date(T0 - 60_000) };

const LIENS: readonly CircleLink[] = [
  [PARTANT, SANG, 'BLOOD'],
  [PARTANT, PROCHE, 'CLOSE'],
];

type Emission = { readonly room: string; readonly event: string };

function monde() {
  const world = messagingWorld({
    links: LIENS,
    users: [PARTANT, SANG, PROCHE].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })),
  });
  const settings = table([
    { ownerId: PARTANT, otherId: SANG, listeningCategoryShared: true, listeningTitleShared: true },
    { ownerId: PARTANT, otherId: PROCHE, listeningCategoryShared: true, batteryShared: true },
  ]);
  const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
  const emissions: Emission[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => emissions.push({ room, event }) }) };
  const memoire = batteryCacheInMemory();
  const ecritures: string[] = [];
  const crochets: Array<{ readonly prefixe: string; readonly avant: () => void }> = [];
  const declencher = (cle: string) => {
    const i = crochets.findIndex((c) => cle.startsWith(c.prefixe));
    if (i < 0) return;
    const [crochet] = crochets.splice(i, 1);
    crochet.avant();
  };
  const cache = {
    ...memoire,
    set: (key: string, value: string, ttl?: number) => {
      declencher(key);
      ecritures.push(key);
      return memoire.set(key, value, ttl);
    },
    setnx: (key: string, value: string, ttl?: number) => {
      declencher(key);
      return memoire.setnx(key, value, ttl);
    },
  };
  const commun = { prisma, cache, io, now: () => T0 };
  const nowPlaying = commun as unknown as NowPlayingRelayDeps;
  const contexte = async ({ readerIds }: { readonly readerIds: readonly string[] }) =>
    new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: true, lastExchangeAt: null, awaitingReply: false }]));
  const battery = {
    ...commun,
    context: contexte,
    push: async () => true,
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async () => undefined,
  } as unknown as BatteryRelayDeps;
  const partir = () => {
    const row = (world.users as unknown as { rows: Row[] }).rows.find((r) => r.id === PARTANT)!;
    Object.assign(row, SORTIE);
  };
  const revenir = () => {
    const row = (world.users as unknown as { rows: Row[] }).rows.find((r) => r.id === PARTANT)!;
    Object.assign(row, { isActive: true, deletedAt: null });
  };
  /** La sortie s'écrit JUSTE avant la prochaine écriture (ou prise de verrou) dont la clé commence ainsi. */
  const partirAvant = (prefixe: string) => crochets.push({ prefixe, avant: partir });
  return { nowPlaying, battery, cache, emissions, ecritures, partir, revenir, partirAvant };
}

const EFFACEMENTS: readonly Emission[] = [SANG, PROCHE].map((id) => ({ room: ROOMS.user(id), event: SERVER_EVENTS.BATTERY_CLEARED }));

const ecrituresDe = (ecritures: readonly string[], prefixe: string) => ecritures.filter((cle) => cle.startsWith(prefixe));

describe('l\'écoute relit l\'état du compte après avoir rangé', () => {
  it('une sortie écrite entre le jugement et l\'écriture efface ce qui vient d\'être rangé, et rien ne part', async () => {
    const m = monde();
    m.partirAvant('now-playing:');

    const ack = await publishNowPlaying(m.nowPlaying, PARTANT, ECOUTE);

    expect(await readNowPlaying(m.cache, PARTANT, T0)).toBeNull();
    expect(m.emissions).toEqual([]);
    expect(ack).toEqual(expect.objectContaining({ success: false, code: 'NOW_PLAYING_UNAVAILABLE' }));
  });

  it('témoin de contrôle : sans sortie, l\'écoute se range et part chez le Sang et le Proche', async () => {
    const m = monde();

    const ack = await publishNowPlaying(m.nowPlaying, PARTANT, ECOUTE);

    expect(ack.success).toBe(true);
    expect(await readNowPlaying(m.cache, PARTANT, T0)).not.toBeNull();
    expect(m.emissions.length).toBe(2);
  });
});

describe('la batterie juge l\'état du compte sous le verrou de l\'émetteur', () => {
  it('une sortie écrite pendant l\'attente du verrou ne laisse aucun relevé rangé, ni surveillé', async () => {
    const m = monde();
    m.partirAvant('battery:lock:');

    const ack = await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });

    expect(await readBatteryRecord(m.cache, PARTANT)).toBeNull();
    expect(await watchedBatteryEmitters(m.cache)).not.toContain(PARTANT);
    expect(m.emissions).toEqual([]);
    expect(ack).toEqual({ success: true, data: { tracked: false } });
  });

  it('un signe de vie ne fait pas avancer l\'épisode d\'un compte parti : il s\'efface, et seul qui le voyait reçoit l\'effacement', async () => {
    const m = monde();
    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    const avant = await readBatteryRecord(m.cache, PARTANT);
    m.partir();
    m.ecritures.length = 0;
    m.emissions.length = 0;

    await markBatteryAlive(m.battery, PARTANT);

    expect([...(avant?.servedTo ?? [])].sort()).toEqual([SANG, PROCHE].sort());
    expect(ecrituresDe(m.ecritures, 'battery:state:')).toEqual([]);
    expect(await readBatteryRecord(m.cache, PARTANT)).toBeNull();
    expect(m.emissions).toEqual(expect.arrayContaining(EFFACEMENTS));
    expect(m.emissions.length).toBe(EFFACEMENTS.length);
  });

  it('une réactivation ne ressert pas l\'épisode mesuré avant la sortie', async () => {
    const m = monde();
    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    m.partir();
    await sweepBatteryOff({ ...m.battery, now: () => T0 + 60_000 });
    m.revenir();

    expect(await batteryStateFor(m.battery, { readerId: PROCHE, emitterId: PARTANT })).toBeNull();
  });

  it('le balayage n\'avance pas l\'épisode d\'un compte parti et cesse de le surveiller', async () => {
    const m = monde();
    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    expect(await watchedBatteryEmitters(m.cache)).toContain(PARTANT);
    m.partir();
    m.ecritures.length = 0;
    m.emissions.length = 0;

    const annonces = await sweepBatteryOff({ ...m.battery, now: () => T0 + 6 * 3_600_000 });

    expect(annonces).toBe(0);
    expect(ecrituresDe(m.ecritures, 'battery:state:')).toEqual([]);
    expect(await watchedBatteryEmitters(m.cache)).not.toContain(PARTANT);
    expect(await readBatteryRecord(m.cache, PARTANT)).toBeNull();
    expect(m.emissions).toEqual(expect.arrayContaining(EFFACEMENTS));
    expect(m.emissions.length).toBe(EFFACEMENTS.length);
  });

  it('témoin de contrôle : un compte utilisable voit son signe de vie avancer l\'épisode', async () => {
    const m = monde();
    await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    m.ecritures.length = 0;

    await markBatteryAlive(m.battery, PARTANT);

    expect(ecrituresDe(m.ecritures, 'battery:state:').length).toBe(1);
  });
});
