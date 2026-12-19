/**
 * UN COMPTE INUTILISABLE NE RANGE PLUS RIEN (#20833) — suivi de #20805 et #20832.
 *
 * La sortie d'un compte (désactivation, suppression demandée, fin de grâce) efface ce que ses
 * proches voyaient. Mais une socket ou un jeton encore valides recréaient ensuite l'état : chaque
 * collecte RANGEAIT avant de juger l'audience, et la loi de paire, qui refuse tout lecteur d'un
 * compte parti, ne jugeait que ce qui PART. Rien n'était servi, mais l'état scellé d'un compte
 * supprimé revenait au repos (24 h pour la batterie, remis sous balayage).
 *
 * La collecte juge donc l'état du compte de l'émetteur avant de ranger, sur les six relais :
 * écoute, batterie, injoignabilité, inactivité, appel et chute. Un compte utilisable range
 * comme avant (témoin de contrôle).
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { FALL_CONSENT_VERSION } from '@meeshy/shared/types/fall-detection';
import { publishNowPlaying, type NowPlayingRelayDeps } from '../../../../services/nowPlaying/nowPlayingRelay';
import { readNowPlaying } from '../../../../services/nowPlaying/nowPlayingStore';
import { reportBattery, type BatteryReaderContext, type BatteryRelayDeps } from '../../../../services/battery/batteryRelay';
import { readBatteryRecord } from '../../../../services/battery/batteryStore';
import { notePhoneAlive, type PhoneReachabilityRelayDeps } from '../../../../services/phoneReachability/phoneReachabilityRelay';
import { readReachability } from '../../../../services/phoneReachability/phoneReachabilityStore';
import { noteInactivityActivity, type InactivityRelayDeps } from '../../../../services/inactivityCheck/inactivityRelay';
import { readInactivity } from '../../../../services/inactivityCheck/inactivityStore';
import { reportPhoneCall, type PhoneCallRelayDeps } from '../../../../services/phoneCall/phoneCallRelay';
import { readPhoneCall } from '../../../../services/phoneCall/phoneCallStore';
import { reportFall, type FallRelayDeps } from '../../../../services/fallDetection/fallRelay';
import { readFall } from '../../../../services/fallDetection/fallStore';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { storeInactivity } from '../../../../services/inactivityCheck/inactivityStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const PARTANT = '6500000000000000000000e1';
const SANG = '6500000000000000000000b1';
const PROCHE = '6500000000000000000000c1';

const T0 = Date.parse('2026-11-28T19:00:00.000Z');
const ECOUTE = { category: 'music', title: 'Nuit blanche — Les Étoiles', source: 'Spotify' } as const;
const RELEVE = { level: 12, charging: false, lowPower: false, measuredAt: new Date(T0).toISOString() } as const;
const CHUTE = new Date(T0 - 30_000).toISOString();

type Emission = { readonly room: string; readonly event: string };

const LIENS: readonly CircleLink[] = [
  [PARTANT, SANG, 'BLOOD'],
  [PARTANT, PROCHE, 'CLOSE'],
];

type Depart = 'actif' | 'suppression-demandee' | 'desactive' | 'inactif';

const ETAT: Readonly<Record<Depart, Row>> = {
  actif: {},
  'suppression-demandee': { isActive: false, deletedAt: new Date(T0 - 60_000) },
  desactive: { isActive: false, deactivatedAt: new Date(T0 - 60_000) },
  inactif: { isActive: false },
};

function monde(depart: Depart) {
  const etat: Row = { ...ETAT[depart] };
  const world = messagingWorld({
    links: LIENS,
    users: [PARTANT, SANG, PROCHE].map((id) => ({
      id,
      birthDate: ADULT_BIRTH,
      role: 'USER',
      ...(id === PARTANT
        ? {
            inactivityCheckDelayHours: 12,
            fallAlertConsentedAt: new Date('2026-11-01T00:00:00.000Z'),
            fallAlertConsentVersion: FALL_CONSENT_VERSION,
            ...etat,
          }
        : {}),
    })),
  });
  const settings = table([
    { ownerId: PARTANT, otherId: SANG, listeningCategoryShared: true, listeningTitleShared: true },
    { ownerId: PARTANT, otherId: PROCHE, listeningCategoryShared: true, batteryShared: true, callShared: true, fallShared: true },
  ]);
  const prisma = { ...world.prisma, relationFeatureSetting: settings } as unknown as PrismaClient;
  const emissions: Emission[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => emissions.push({ room, event }) }) };
  const cache = batteryCacheInMemory();
  const contexte = async ({ readerIds }: { readonly readerIds: readonly string[] }) =>
    new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: true, lastExchangeAt: null, awaitingReply: false }]));
  const commun = { prisma, cache, io, now: () => T0 };
  const nowPlaying = commun as unknown as NowPlayingRelayDeps;
  const battery = {
    ...commun,
    context: contexte,
    push: async () => true,
    isTrackedDevice: async () => true,
    trackedDeviceConnected: async () => false,
    retractPushes: async () => undefined,
  } as unknown as BatteryRelayDeps;
  const reachability = {
    ...commun,
    context: contexte,
    push: async () => true,
    probe: async () => undefined,
    isTrackedDevice: async () => true,
    trackedSession: async () => 's1',
    trackedDeviceConnected: async () => false,
    batteryLow: async () => false,
  } as unknown as PhoneReachabilityRelayDeps;
  const inactivity = {
    ...commun,
    isTrackedDevice: async () => true,
    trackedSession: async () => 's1',
    trackedDeviceConnected: async () => false,
    askWellness: async () => undefined,
    retractWellness: async () => undefined,
    push: async () => true,
    lastPositionFor: async () => null,
    lastBatteryFor: async () => null,
  } as unknown as InactivityRelayDeps;
  const phoneCall = { ...commun, context: contexte, isTrackedDevice: async () => true } as unknown as PhoneCallRelayDeps;
  const fall = { ...commun, push: async () => true, lastPositionFor: async () => null, lastBatteryFor: async () => null } as unknown as FallRelayDeps;

  const collecter = async () => {
    await publishNowPlaying(nowPlaying, PARTANT, ECOUTE);
    await reportBattery(battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });
    await notePhoneAlive(reachability, { userId: PARTANT, sessionId: 's1' });
    await noteInactivityActivity(inactivity, { userId: PARTANT, sessionId: 's1' });
    await reportPhoneCall(phoneCall, { userId: PARTANT, sessionId: 's1', active: true });
    await reportFall(fall, { userId: PARTANT, detectedAt: CHUTE });
  };
  const range = async () => ({
    ecoute: (await readNowPlaying(cache, PARTANT, T0)) !== null,
    batterie: (await readBatteryRecord(cache, PARTANT)) !== null,
    injoignabilite: (await readReachability(cache, PARTANT)) !== null,
    inactivite: (await readInactivity(cache, PARTANT)) !== null,
    appel: (await readPhoneCall(cache, PARTANT)) !== null,
    chute: (await readFall(cache, PARTANT)) !== null,
  });
  const partir = () => {
    const row = (world.users as unknown as { rows: Row[] }).rows.find((r) => r.id === PARTANT)!;
    Object.assign(row, ETAT['suppression-demandee']);
  };
  const retraits: unknown[] = [];
  const inactiviteRetiree = { ...inactivity, retractAlerts: async (pairs: readonly unknown[]) => void retraits.push(...pairs) } as InactivityRelayDeps;
  return { collecter, range, emissions, nowPlaying, battery, phoneCall, inactivity: inactiviteRetiree, cache, partir, retraits };
}

const RIEN = { ecoute: false, batterie: false, injoignabilite: false, inactivite: false, appel: false, chute: false };
const TOUT = { ecoute: true, batterie: true, injoignabilite: true, inactivite: true, appel: true, chute: true };

describe('la collecte refuse avant de ranger quand le compte de l\'émetteur est inutilisable', () => {
  it('témoin de contrôle : un compte utilisable range ses six états', async () => {
    const m = monde('actif');

    await m.collecter();

    expect(await m.range()).toEqual(TOUT);
    expect(m.emissions.length).toBeGreaterThan(0);
  });

  it.each<Depart>(['suppression-demandee', 'desactive', 'inactif'])('un compte %s ne range rien, et rien ne part', async (depart) => {
    const m = monde(depart);

    await m.collecter();

    expect(await m.range()).toEqual(RIEN);
    expect(m.emissions).toEqual([]);
  });

  it('un compte parti n\'apprend rien de son état : l\'écoute répond comme une indisponibilité, la batterie comme un appareil non suivi', async () => {
    const m = monde('suppression-demandee');

    const ecoute = await publishNowPlaying(m.nowPlaying, PARTANT, ECOUTE);
    const batterie = await reportBattery(m.battery, { emitterId: PARTANT, sessionId: 's1', payload: RELEVE });

    expect(ecoute).toEqual(expect.objectContaining({ success: false, code: 'NOW_PLAYING_UNAVAILABLE' }));
    expect(batterie).toEqual({ success: true, data: { tracked: false } });
  });

  it('un appel DÉJÀ servi s\'efface chez qui le voyait quand un rapport arrive après la sortie', async () => {
    const m = monde('actif');
    await reportPhoneCall(m.phoneCall, { userId: PARTANT, sessionId: 's1', active: true });
    m.emissions.length = 0;

    m.partir();
    await reportPhoneCall(m.phoneCall, { userId: PARTANT, sessionId: 's1', active: true });

    expect(await readPhoneCall(m.cache, PARTANT)).toBeNull();
    expect(m.emissions).toEqual([{ room: ROOMS.user(SANG), event: SERVER_EVENTS.PHONE_CALL_ENDED }]);
  });

  it('une alerte d\'inactivité DÉJÀ servie s\'efface et se retire chez le Sang qui la voyait', async () => {
    const m = monde('actif');
    await noteInactivityActivity(m.inactivity, { userId: PARTANT, sessionId: 's1' });
    const repos = (await readInactivity(m.cache, PARTANT))!;
    await storeInactivity(m.cache, PARTANT, { ...repos, phase: 'alerted', alertedAt: new Date(T0).toISOString(), alertedTo: [SANG] });
    m.emissions.length = 0;

    m.partir();
    await noteInactivityActivity(m.inactivity, { userId: PARTANT, sessionId: 's1' });

    expect(await readInactivity(m.cache, PARTANT)).toBeNull();
    expect(m.emissions).toEqual([{ room: ROOMS.user(SANG), event: SERVER_EVENTS.INACTIVITY_CLEARED }]);
    expect(m.retraits).toEqual([{ emitterId: PARTANT, readerId: SANG }]);
  });
});
