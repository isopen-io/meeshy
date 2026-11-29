/**
 * UNE SORTIE DE COMPTE SE SOLDE CHEZ CHAQUE ÉMETTEUR LIÉ, AU-DELÀ DE 500 LIENS (#20923) — suivi de #20866.
 *
 * Le volet lecteur des `reconcile*OfAccount` part de `formerEmittersOf`. Sa moitié « liens » lisait
 * `comptesAuMoins(…, 'CLOSE', { limit: 500 })`, rangée du lien le plus récent au plus ancien : au-delà de 500 Proches
 * ou Sangs, l'émetteur le plus ancien n'était pas énuméré, et il gardait le compte parti dans son registre « servie
 * à ». La moitié « liens » se lit désormais en entier, page après page, dans l'ordre des identifiants de ligne.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { formerEmittersOf } from '../../../../services/battery/batteryAccess';
import { liensStockesAuMoins } from '../../../../services/friendship';
import { reconcileInactivityOfAccount, type InactivityRelayDeps } from '../../../../services/inactivityCheck/inactivityRelay';
import { readInactivity, storeInactivity } from '../../../../services/inactivityCheck/inactivityStore';
import { ADULT_BIRTH, messagingWorld, table, type CircleLink, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from './batteryWorld';

const PARTANT = '6600000000000000000000b2';
const ANCIEN = '6600000000000000000000b1';
const AMI = '6600000000000000000000b3';
const T0 = Date.parse('2026-11-29T11:00:00.000Z');

const proche = (i: number): string => `77${i.toString(16).padStart(22, '0')}`;

/** `ANCIEN` est le premier lien rangé, donc le plus ancien (`updatedAt` croît avec le rang) : la fenêtre d'avant le perdait. */
function monde(proches: number) {
  const links: CircleLink[] = [
    [ANCIEN, PARTANT, 'CLOSE'],
    ...Array.from({ length: proches }, (_, i): CircleLink => [proche(i), PARTANT, i % 2 === 0 ? 'CLOSE' : 'BLOOD']),
    [AMI, PARTANT, 'FRIEND'],
  ];
  const users: Row[] = [
    { id: PARTANT, birthDate: ADULT_BIRTH, role: 'USER' },
    { id: ANCIEN, birthDate: ADULT_BIRTH, role: 'USER' },
    { id: AMI, birthDate: ADULT_BIRTH, role: 'USER' },
    ...Array.from({ length: proches }, (_, i) => ({ id: proche(i), birthDate: ADULT_BIRTH, role: 'USER' })),
  ];
  const world = messagingWorld({ links, users });
  const prisma = { ...world.prisma, relationFeatureSetting: table([]) } as unknown as PrismaClient;
  const emissions: { readonly room: string; readonly event: string }[] = [];
  const io = { to: (room: string) => ({ emit: (event: string) => emissions.push({ room, event }) }) };
  const cache = batteryCacheInMemory();
  const retraits: unknown[] = [];
  const inactivity = {
    prisma,
    cache,
    io,
    now: () => T0,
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
  const partir = () => Object.assign(world.users.rows.find((r) => r.id === PARTANT) ?? {}, { isActive: false, deletedAt: new Date(T0 - 60_000) });
  const vers = (userId: string) => emissions.filter((e) => e.room === ROOMS.user(userId)).map((e) => e.event);
  return { prisma, world, inactivity, cache, retraits, partir, vers };
}

describe('formerEmittersOf lit tous les liens Proche et Sang', () => {
  it('rend chaque Proche et chaque Sang au-delà de 500, et aucun Ami', async () => {
    const m = monde(1_100);
    const ids = await formerEmittersOf(m.prisma as never, PARTANT);
    expect(ids).toHaveLength(1_101);
    expect(ids).toContain(ANCIEN);
    expect(ids).not.toContain(AMI);
    expect(ids).not.toContain(PARTANT);
  });

  it('lit les liens par pages bornées, jamais tout d\'un coup', async () => {
    const m = monde(1_100);
    const pages: (number | undefined)[] = [];
    const relations = m.prisma.userRelation;
    const lecture = relations.findMany.bind(relations);
    const espion = { ...m.prisma, userRelation: { ...relations, findMany: (args: { take?: number }) => (pages.push(args.take), lecture(args as never)) } } as unknown as PrismaClient;
    await liensStockesAuMoins(espion, PARTANT, 'CLOSE');
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(pages.every((take) => typeof take === 'number' && take <= 500)).toBe(true);
  });
});

describe('au-delà de la borne, l\'émetteur le plus ancien est soldé', () => {
  it('l\'alerte d\'inactivité du 601e Proche se retire chez le compte parti', async () => {
    const m = monde(600);
    await storeInactivity(m.cache as never, ANCIEN, {
      delayHours: 12,
      lastActiveAt: new Date(T0 - 13 * 3_600_000).toISOString(),
      phase: 'alerted',
      alertedAt: new Date(T0).toISOString(),
      alertedTo: [PARTANT],
    } as never);

    m.partir();
    await reconcileInactivityOfAccount(m.inactivity, PARTANT);

    expect((await readInactivity(m.cache as never, ANCIEN))?.alertedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.INACTIVITY_CLEARED]);
    expect(m.retraits).toContainEqual({ emitterId: ANCIEN, readerId: PARTANT });
  });
});

describe('une lecture de liens qui n\'avance pas s\'arrête', () => {
  it('une base qui ignore le curseur et rend toujours la même page pleine ne fait pas boucler', async () => {
    const page = Array.from({ length: 500 }, (_, i) => ({ id: `ab${String(i).padStart(22, '0')}`, userLowId: PARTANT, userHighId: proche(i) }));
    let lectures = 0;
    const figee = { userRelation: { findMany: async () => (lectures++, page) } } as unknown as PrismaClient;
    const ids = await liensStockesAuMoins(figee, PARTANT, 'CLOSE');
    expect(lectures).toBe(2);
    expect(ids).toHaveLength(500);
  });

  it('une page qui échoue lève : l\'appelant sait que tout n\'est pas soldé', async () => {
    const cassee = { userRelation: { findMany: async () => { throw new Error('mongo'); } } } as unknown as PrismaClient;
    await expect(liensStockesAuMoins(cassee, PARTANT, 'CLOSE')).rejects.toThrow('mongo');
  });
});
