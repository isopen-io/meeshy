/**
 * QUAND UN COMPTE DEVIENT INUTILISABLE (#20805) — désactivation, suppression immédiate, fin
 * de grâce — son écoute et sa batterie s'effacent TOUT DE SUITE chez ceux qui les voyaient.
 *
 * Après l'écriture, la loi refuse tout lecteur : une audience recalculée APRÈS est vide, et
 * l'effacement ne partait vers personne (l'écoute restait affichée 15 minutes). L'audience de
 * l'écoute se capture donc AVANT l'écriture ; celle de la batterie vit déjà dans le registre
 * des lecteurs servis. Rien ne part vers qui ne voyait rien — pas même un effacement.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { nowPlayingSnapshotFor, publishNowPlaying, type NowPlayingRelayDeps } from '../../../../services/nowPlaying/nowPlayingRelay';
import { reportBattery, type BatteryReaderContext, type BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { readBatteryRecord } from '../../../../services/battery/batteryStore';
import { readNowPlaying } from '../../../../services/nowPlaying/nowPlayingStore';
import { prepareAccountExit, withAccountExit } from '../../../../services/relations/accountExitLive';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';
import { accountExitDepsAround } from './accountExitWorld';

const PARTANT = '6500000000000000000000e1';
const SANG = '6500000000000000000000b1';
const PROCHE = '6500000000000000000000c1';
const AMI = '6500000000000000000000f1';

const T0 = Date.parse('2026-11-28T17:00:00.000Z');
const ECOUTE = { category: 'music', title: 'Nuit blanche — Les Étoiles', source: 'Spotify' } as const;

type Emission = { readonly room: string; readonly event: string; readonly data: Record<string, unknown> };

const LIENS: readonly CircleLink[] = [
  [PARTANT, SANG, 'BLOOD'],
  [PARTANT, PROCHE, 'CLOSE'],
  [PARTANT, AMI, 'FRIEND'],
];

const reglage = (otherId: string, extra: Row): Row => ({ ownerId: PARTANT, otherId, ...extra });

function monde() {
  const world = messagingWorld({
    links: LIENS,
    users: [PARTANT, SANG, PROCHE, AMI].map((id) => ({ id, birthDate: ADULT_BIRTH, role: 'USER' })),
  });
  const settings = table([
    reglage(SANG, { listeningCategoryShared: true, listeningTitleShared: true }),
    reglage(PROCHE, { listeningCategoryShared: true, listeningTitleShared: false, batteryShared: true }),
    reglage(AMI, { listeningCategoryShared: true, listeningTitleShared: true, batteryShared: true }),
  ]);
  const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
  const emissions: Emission[] = [];
  const io = { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => emissions.push({ room, event, data }) }) };
  const retraits: { emitterId: string; readerId: string }[] = [];
  const nowPlaying: NowPlayingRelayDeps = {
    prisma,
    cache: batteryCacheInMemory(),
    io: io as unknown as NowPlayingRelayDeps['io'],
    now: () => T0,
  };
  const battery: BatteryRelayDeps = {
    prisma,
    cache: batteryCacheInMemory(),
    io: io as unknown as BatteryRelayDeps['io'],
    now: () => T0,
    context: async ({ readerIds }) => new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: true, lastExchangeAt: null, awaitingReply: false }])),
    push: async () => true,
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async (pairs) => {
      retraits.push(...pairs);
    },
  };
  const rapports: unknown[] = [];
  const partir = () => {
    const row = (world.users as unknown as { rows: Row[] }).rows.find((r) => r.id === PARTANT)!;
    row.isActive = false;
    row.deletedAt = new Date(T0);
  };
  return {
    deps: accountExitDepsAround(nowPlaying, { nowPlaying, battery }, (error: unknown) => rapports.push(error)),
    nowPlaying,
    battery,
    emissions,
    retraits,
    rapports,
    partir,
    vers: (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event),
  };
}

async function enDirect(m: ReturnType<typeof monde>) {
  await publishNowPlaying(m.nowPlaying, PARTANT, ECOUTE);
  await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: { level: 12, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } });
  m.emissions.length = 0;
}

describe('un compte qui devient inutilisable efface son écoute et sa batterie chez ceux qui les voyaient', () => {
  it('le Sang et le Proche voient l\'écoute s\'effacer ; la batterie s\'efface chez le Proche qui la voyait', async () => {
    const m = monde();
    await enDirect(m);

    const finir = await prepareAccountExit(m.deps, PARTANT);
    m.partir();
    await finir({ forget: true });

    expect(m.vers(SANG)).toEqual(expect.arrayContaining([SERVER_EVENTS.NOW_PLAYING_CLEARED, SERVER_EVENTS.BATTERY_CLEARED]));
    expect(m.vers(PROCHE)).toEqual(expect.arrayContaining([SERVER_EVENTS.NOW_PLAYING_CLEARED, SERVER_EVENTS.BATTERY_CLEARED]));
    expect(m.retraits).toEqual(expect.arrayContaining([expect.objectContaining({ emitterId: PARTANT, readerId: PROCHE })]));
    expect(m.rapports).toEqual([]);
  });

  it('un Ami, qui ne voyait rien, ne reçoit rien — pas même un effacement', async () => {
    const m = monde();
    await enDirect(m);

    const finir = await prepareAccountExit(m.deps, PARTANT);
    m.partir();
    await finir({ forget: true });

    expect(m.vers(AMI)).toEqual([]);
  });

  it('l\'écoute est effacée du cache, et la batterie oubliée quand le compte part pour de bon', async () => {
    const m = monde();
    await enDirect(m);

    const finir = await prepareAccountExit(m.deps, PARTANT);
    m.partir();
    await finir({ forget: true });

    expect(await readNowPlaying(m.nowPlaying.cache, PARTANT, T0)).toBeNull();
    expect(await readBatteryRecord(m.battery.cache, PARTANT)).toBeNull();
    expect((await nowPlayingSnapshotFor(m.nowPlaying, SANG)).items).toEqual([]);
  });

  it('une désactivation (réversible) efface l\'écoute et la batterie chez les lecteurs sans oublier l\'épisode', async () => {
    const m = monde();
    await enDirect(m);

    const finir = await prepareAccountExit(m.deps, PARTANT);
    m.partir();
    await finir({ forget: false });

    expect(m.vers(PROCHE)).toEqual(expect.arrayContaining([SERVER_EVENTS.NOW_PLAYING_CLEARED, SERVER_EVENTS.BATTERY_CLEARED]));
    expect(await readBatteryRecord(m.battery.cache, PARTANT)).not.toBeNull();
  });

  it('sans écoute en cours, rien ne part au titre de l\'écoute', async () => {
    const m = monde();

    const finir = await prepareAccountExit(m.deps, PARTANT);
    m.partir();
    await finir({ forget: true });

    expect(m.emissions.filter((e) => e.event === SERVER_EVENTS.NOW_PLAYING_CLEARED)).toEqual([]);
  });

  it('une capture qui échoue ne fait rien échouer : l\'écoute est quand même effacée du cache, et l\'échec rapporté', async () => {
    const m = monde();
    await enDirect(m);
    const enPanne = { ...m.deps, nowPlaying: { ...m.nowPlaying, cache: { ...m.nowPlaying.cache, get: async () => { throw new Error('redis down'); } } } };

    const finir = await prepareAccountExit(enPanne, PARTANT);
    m.partir();
    await expect(finir({ forget: true })).resolves.toBeUndefined();

    expect(await readNowPlaying(m.nowPlaying.cache, PARTANT, T0)).toBeNull();
    expect(m.rapports.length).toBeGreaterThan(0);
  });

  it('une écoute publiée ENTRE la capture et l\'écriture s\'efface aussi chez ceux à qui elle a été servie', async () => {
    const m = monde();

    const finir = await prepareAccountExit(m.deps, PARTANT);
    await publishNowPlaying(m.nowPlaying, PARTANT, ECOUTE);
    m.partir();
    await finir({ forget: true });

    expect(m.vers(SANG)).toEqual([SERVER_EVENTS.NOW_PLAYING_CHANGED, SERVER_EVENTS.NOW_PLAYING_CLEARED]);
    expect(m.vers(AMI)).toEqual([]);
  });

  it('les notifications de batterie se retirent chez tout lecteur, même quand l\'épisode est déjà clos (registre vide)', async () => {
    const m = monde();

    const finir = await prepareAccountExit(m.deps, PARTANT);
    m.partir();
    await finir({ forget: true });

    expect(m.retraits).toEqual(expect.arrayContaining([expect.objectContaining({ emitterId: PARTANT, readerId: PROCHE }), expect.objectContaining({ emitterId: PARTANT, readerId: SANG })]));
    expect(m.emissions.filter((e) => e.event === SERVER_EVENTS.BATTERY_CLEARED)).toEqual([]);
  });

  it('withAccountExit : l\'effacement suit la révocation des sessions ; une écriture qui lève n\'efface rien', async () => {
    const m = monde();
    await enDirect(m);
    const ordre: string[] = [];

    await withAccountExit(m.deps, PARTANT, {
      write: async () => { ordre.push('écrit'); m.partir(); },
      afterWrite: async () => { ordre.push(`révoqué:${m.vers(SANG).length}`); },
      forget: true,
    });
    expect(ordre).toEqual(['écrit', 'révoqué:0']);
    expect(m.vers(SANG)).toEqual(expect.arrayContaining([SERVER_EVENTS.NOW_PLAYING_CLEARED]));

    const n = monde();
    await enDirect(n);
    await expect(withAccountExit(n.deps, PARTANT, { write: async () => { throw new Error('conflit'); }, forget: true })).rejects.toThrow('conflit');
    expect(n.emissions).toEqual([]);
    expect(await readNowPlaying(n.nowPlaying.cache, PARTANT, T0)).not.toBeNull();
  });
});
