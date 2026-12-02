/**
 * LA SORTIE D'UN COMPTE DE L'ÉQUIPE, ET LA FENÊTRE REGISTRE/ÉCRITURE (#20840) — suivi de #20832.
 *
 * 1. Volet LECTEUR. Un compte de l'équipe voit l'état de ses collègues sans lien (#16623). Quand il
 *    devient inutilisable, `batteryCandidatesOf` ne lui rend plus aucun collègue : l'injoignabilité,
 *    l'inactivité et l'appel ne retiraient donc rien des registres « servie à » des collègues qui le
 *    lui servaient. La batterie et la chute joignaient déjà `teamAccountIds` ; les cinq relais lisent
 *    désormais les mêmes émetteurs possibles (`formerEmittersOf`).
 *
 * 2. Volet ÉMETTEUR. Les `reconcile*OfAccount` lisaient l'état rangé et l'audience HORS du verrou :
 *    un rapport qui avait jugé l'audience avant la sortie rangeait ses lecteurs APRÈS cette lecture,
 *    et le registre se rouvrait sur un compte parti (l'appel partait même chez le Sang). Le départ se
 *    calcule désormais sous le verrou de l'émetteur, qui sérialise avec le rapport.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { FALL_CONSENT_VERSION } from '@meeshy/shared/types/fall-detection';
import { ROOMS, SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { reconcilePhoneCallOfAccount, reportPhoneCall, type PhoneCallRelayDeps } from '../../../../services/phoneCall/phoneCallRelay';
import { readPhoneCall } from '../../../../services/phoneCall/phoneCallStore';
import { reconcileInactivityOfAccount, type InactivityRelayDeps } from '../../../../services/inactivityCheck/inactivityRelay';
import { readInactivity, storeInactivity } from '../../../../services/inactivityCheck/inactivityStore';
import { reconcilePhoneReachabilityOfAccount, type PhoneReachabilityRelayDeps } from '../../../../services/phoneReachability/phoneReachabilityRelay';
import { readReachability, storeReachability } from '../../../../services/phoneReachability/phoneReachabilityStore';
import { reconcileFallOfAccount, reportFall, type FallRelayDeps } from '../../../../services/fallDetection/fallRelay';
import { readFall } from '../../../../services/fallDetection/fallStore';
import type { BatteryReaderContext } from '../../../../services/battery/batteryRelay';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const COLLEGUE = '6600000000000000000000a1';
const COLLEGUE_2 = '6600000000000000000000a3';
const PARTANT = '6600000000000000000000a2';
const SANG = '6600000000000000000000b1';

const T0 = Date.parse('2026-11-28T21:00:00.000Z');
const PARTI: Row = { isActive: false, deletedAt: new Date(T0 - 60_000) };

type Emission = { readonly room: string; readonly event: string };

const LIENS: readonly CircleLink[] = [[PARTANT, SANG, 'BLOOD']];

function monde() {
  const world = messagingWorld({
    links: LIENS,
    users: [
      { id: COLLEGUE, birthDate: ADULT_BIRTH, role: 'ADMIN' },
      { id: COLLEGUE_2, birthDate: ADULT_BIRTH, role: 'MODERATOR' },
      {
        id: PARTANT,
        birthDate: ADULT_BIRTH,
        role: 'ANALYST',
        fallAlertConsentedAt: new Date('2026-11-01T00:00:00.000Z'),
        fallAlertConsentVersion: FALL_CONSENT_VERSION,
      },
      { id: SANG, birthDate: ADULT_BIRTH, role: 'USER' },
    ],
  });
  const prisma = { ...world.prisma, relationFeatureSetting: table([]) } as unknown as PrismaClient;
  const emissions: Emission[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => emissions.push({ room, event }) }) };
  const memoire = batteryCacheInMemory();
  let retenue: { readonly armee: boolean; readonly atteinte: () => void; readonly relache: Promise<void> } | null = null;
  const cache = {
    ...memoire,
    set: async (key: string, value: string, ttl?: number) => {
      const r = retenue;
      if (r?.armee) {
        retenue = null;
        r.atteinte();
        await r.relache;
      }
      return memoire.set(key, value, ttl);
    },
  };
  const contexte = async ({ readerIds }: { readonly readerIds: readonly string[] }) =>
    new Map<string, BatteryReaderContext>(readerIds.map((id) => [id, { roomOpen: false, lastExchangeAt: null, awaitingReply: false }]));
  const commun = { prisma, cache, io, now: () => T0 };
  const phoneCall = { ...commun, context: contexte, isTrackedDevice: async () => true } as unknown as PhoneCallRelayDeps;
  const retraits: unknown[] = [];
  const inactivity = {
    ...commun,
    isTrackedDevice: async () => true,
    trackedSession: async () => 's1',
    trackedDeviceConnected: async () => false,
    askWellness: async () => undefined,
    retractWellness: async () => undefined,
    retractAlerts: async (pairs: readonly unknown[]) => void retraits.push(...pairs),
    push: async () => true,
    lastPositionFor: async () => null,
    lastBatteryFor: async () => null,
  } as unknown as InactivityRelayDeps;
  const reachability = {
    ...commun,
    context: contexte,
    push: async () => true,
    probe: async () => undefined,
    retractPushes: async (pairs: readonly unknown[]) => void retraits.push(...pairs),
    isTrackedDevice: async () => true,
    trackedSession: async () => 's1',
    trackedDeviceConnected: async () => false,
    batteryLow: async () => false,
  } as unknown as PhoneReachabilityRelayDeps;
  const fall = { ...commun, push: async () => true, lastPositionFor: async () => null, lastBatteryFor: async () => null } as unknown as FallRelayDeps;
  const partir = (userId: string) => {
    const row = world.users.rows.find((r) => r.id === userId);
    if (row) Object.assign(row, PARTI);
  };
  /** La prochaine écriture d'état attend : rend la promesse de son arrivée et de quoi la relâcher. */
  const retenir = () => {
    let atteinte = () => undefined as void;
    let relacher = () => undefined as void;
    const arrivee = new Promise<void>((resolve) => (atteinte = resolve));
    const relache = new Promise<void>((resolve) => (relacher = resolve));
    retenue = { armee: true, atteinte, relache };
    return { arrivee, relacher };
  };
  const vers = (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event);
  return { phoneCall, inactivity, reachability, fall, cache: memoire, emissions, retraits, partir, retenir, vers };
}

describe('volet lecteur : un compte de l\'équipe qui part sort des registres de ses collègues', () => {
  it('l\'appel du collègue s\'efface chez le compte parti, et son registre ne le garde plus', async () => {
    const m = monde();
    await reportPhoneCall(m.phoneCall, { userId: COLLEGUE, sessionId: 's1', active: true });
    expect((await readPhoneCall(m.cache, COLLEGUE))?.servedTo).toContain(PARTANT);

    m.partir(PARTANT);
    await reconcilePhoneCallOfAccount(m.phoneCall, PARTANT);

    expect((await readPhoneCall(m.cache, COLLEGUE))?.servedTo).toEqual([COLLEGUE_2]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.PHONE_CALL_STARTED, SERVER_EVENTS.PHONE_CALL_ENDED]);
  });

  it('l\'alerte d\'inactivité du collègue se retire chez le compte parti', async () => {
    const m = monde();
    await storeInactivity(m.cache as never, COLLEGUE, {
      delayHours: 12,
      lastActiveAt: new Date(T0 - 13 * 3_600_000).toISOString(),
      phase: 'alerted',
      alertedAt: new Date(T0).toISOString(),
      alertedTo: [PARTANT],
    } as never);

    m.partir(PARTANT);
    await reconcileInactivityOfAccount(m.inactivity, PARTANT);

    expect((await readInactivity(m.cache as never, COLLEGUE))?.alertedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.INACTIVITY_CLEARED]);
    expect(m.retraits).toContainEqual({ emitterId: COLLEGUE, readerId: PARTANT });
  });

  it('l\'injoignabilité du collègue sort de son registre et se retire chez le compte parti', async () => {
    const m = monde();
    await storeReachability(m.cache as never, COLLEGUE, {
      lastAliveAt: new Date(T0 - 3 * 3_600_000).toISOString(),
      unreachableSince: new Date(T0 - 3_600_000).toISOString(),
      servedTo: [PARTANT],
    } as never);

    m.partir(PARTANT);
    await reconcilePhoneReachabilityOfAccount(m.reachability, PARTANT);

    expect((await readReachability(m.cache as never, COLLEGUE))?.servedTo ?? []).toEqual([]);
    expect(m.retraits).toContainEqual({ emitterId: COLLEGUE, readerId: PARTANT });
  });
});

describe('un émetteur dont le verrou reste pris n\'arrête pas la réconciliation des autres', () => {
  const prendre = (cache: { readonly entries: Map<string, { value: string }> }, key: string) => cache.entries.set(key, { value: 'autre-instance' });

  it('appel : le second collègue est soldé, et l\'échec est relevé', async () => {
    const m = monde();
    await reportPhoneCall(m.phoneCall, { userId: COLLEGUE, sessionId: 's1', active: true });
    await reportPhoneCall(m.phoneCall, { userId: COLLEGUE_2, sessionId: 's1', active: true });
    prendre(m.cache, `pcall:lock:${COLLEGUE}`);

    m.partir(PARTANT);
    await expect(reconcilePhoneCallOfAccount(m.phoneCall, PARTANT)).rejects.toThrow();

    expect((await readPhoneCall(m.cache, COLLEGUE_2))?.servedTo).toEqual([COLLEGUE]);
  });

  it('inactivité : les notifications se retirent même quand un émetteur est occupé', async () => {
    const m = monde();
    const alerte = {
      delayHours: 12,
      lastActiveAt: new Date(T0 - 13 * 3_600_000).toISOString(),
      phase: 'alerted',
      alertedAt: new Date(T0).toISOString(),
      alertedTo: [PARTANT],
    } as never;
    await storeInactivity(m.cache as never, COLLEGUE, alerte);
    await storeInactivity(m.cache as never, COLLEGUE_2, alerte);
    prendre(m.cache, `inact:lock:${COLLEGUE}`);

    m.partir(PARTANT);
    await expect(reconcileInactivityOfAccount(m.inactivity, PARTANT)).rejects.toThrow();

    expect((await readInactivity(m.cache as never, COLLEGUE_2))?.alertedTo).toEqual([]);
    expect(m.retraits).toEqual(expect.arrayContaining([{ emitterId: COLLEGUE, readerId: PARTANT }, { emitterId: COLLEGUE_2, readerId: PARTANT }]));
  });
});

describe('volet émetteur : un rapport en vol pendant la sortie ne rouvre pas le registre', () => {
  it('l\'appel jugé avant la sortie et rangé après ne reste pas servi au Sang', async () => {
    const m = monde();
    const { arrivee, relacher } = m.retenir();
    const rapport = reportPhoneCall(m.phoneCall, { userId: PARTANT, sessionId: 's1', active: true });
    await arrivee;

    m.partir(PARTANT);
    const sortie = reconcilePhoneCallOfAccount(m.phoneCall, PARTANT);
    await new Promise((resolve) => setTimeout(resolve, 60));
    relacher();
    await Promise.all([rapport, sortie]);

    expect((await readPhoneCall(m.cache, PARTANT))?.servedTo ?? []).toEqual([]);
    expect(m.vers(SANG).at(-1)).toEqual(SERVER_EVENTS.PHONE_CALL_ENDED);
  });

  it('la chute jugée avant la sortie et rangée après ne reste pas servie au Sang', async () => {
    const m = monde();
    const { arrivee, relacher } = m.retenir();
    const rapport = reportFall(m.fall, { userId: PARTANT, detectedAt: new Date(T0 - 30_000).toISOString() });
    await arrivee;

    m.partir(PARTANT);
    const sortie = reconcileFallOfAccount(m.fall, PARTANT);
    await new Promise((resolve) => setTimeout(resolve, 60));
    relacher();
    await Promise.all([rapport, sortie]);

    expect((await readFall(m.cache, PARTANT))?.servedTo ?? []).toEqual([]);
  });
});
