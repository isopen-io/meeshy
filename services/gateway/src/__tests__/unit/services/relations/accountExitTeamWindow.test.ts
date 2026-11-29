/**
 * LA RÉCONCILIATION D'UN COMPTE NE DÉPEND PLUS D'UNE FENÊTRE DE 500 COMPTES DE L'ÉQUIPE (#20866) — suivi de #20840.
 *
 * Le volet lecteur des `reconcile*OfAccount` part de `formerEmittersOf`, qui joint tout compte portant un rôle de
 * l'équipe (`teamAccountIds`). Cette lecture prenait `take: 500` sans ordre : au-delà, un collègue non énuméré
 * gardait le compte parti dans son registre « servie à », et continuait de le lui servir. Elle se lit désormais en
 * entier, page après page, dans l'ordre des identifiants.
 *
 * @jest-environment node
 */
import { describe, it, expect } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { SERVER_EVENTS, ROOMS } from '@meeshy/shared/types/socketio-events';
import { TEAM_PEERS_LIMIT, teamAccountIds, teamPeerCandidates } from '../../../../services/relations/teamPeers';
import { reconcileInactivityOfAccount, type InactivityRelayDeps } from '../../../../services/inactivityCheck/inactivityRelay';
import { readInactivity, storeInactivity } from '../../../../services/inactivityCheck/inactivityStore';
import { ADULT_BIRTH, messagingWorld, table, type Row } from '../../../helpers/messaging-circle-world';
import { batteryCacheInMemory } from '../battery/batteryWorld';

const COLLEGUE = '6600000000000000000000a1';
const PARTANT = '6600000000000000000000a2';
const T0 = Date.parse('2026-11-29T05:00:00.000Z');

/** Des comptes de l'équipe dont l'identifiant précède celui du collègue : la fenêtre d'avant s'y arrêtait. */
const remplissage = (n: number): readonly Row[] =>
  Array.from({ length: n }, (_, i) => ({ id: `55${i.toString(16).padStart(22, '0')}`, birthDate: ADULT_BIRTH, role: 'MODERATOR' }));

function monde(avant: number) {
  const world = messagingWorld({
    users: [
      ...remplissage(avant),
      { id: COLLEGUE, birthDate: ADULT_BIRTH, role: 'ADMIN' },
      { id: PARTANT, birthDate: ADULT_BIRTH, role: 'ANALYST' },
      { id: '7700000000000000000000c1', birthDate: ADULT_BIRTH, role: 'USER' },
    ],
  });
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

describe('teamAccountIds lit toute l\'équipe', () => {
  it('rend chaque compte de l\'équipe au-delà de 500, et aucun compte ordinaire', async () => {
    const m = monde(1_100);
    const ids = await teamAccountIds(m.prisma);
    expect(ids).toHaveLength(1_102);
    expect(new Set(ids).size).toBe(1_102);
    expect(ids).toContain(COLLEGUE);
    expect(ids).not.toContain('7700000000000000000000c1');
  });

  it('lit par pages bornées, jamais tout d\'un coup', async () => {
    const m = monde(1_100);
    const pages: (number | undefined)[] = [];
    const users = m.world.users;
    const lecture = users.findMany;
    const espion = { ...m.prisma, user: { ...users, findMany: (args: { take?: number }) => (pages.push(args.take), lecture(args as never)) } } as unknown as PrismaClient;
    await teamAccountIds(espion);
    expect(pages.length).toBeGreaterThanOrEqual(3);
    expect(pages.every((take) => typeof take === 'number' && take <= 500)).toBe(true);
  });
});

describe('au-delà de la borne, un collègue est soldé', () => {
  it('l\'alerte d\'inactivité du 601e collègue se retire chez le compte parti', async () => {
    const m = monde(600);
    await storeInactivity(m.cache as never, COLLEGUE, {
      delayHours: 12,
      lastActiveAt: new Date(T0 - 13 * 3_600_000).toISOString(),
      phase: 'alerted',
      alertedAt: new Date(T0).toISOString(),
      alertedTo: [PARTANT],
    } as never);

    m.partir();
    await reconcileInactivityOfAccount(m.inactivity, PARTANT);

    expect((await readInactivity(m.cache as never, COLLEGUE))?.alertedTo).toEqual([]);
    expect(m.vers(PARTANT)).toEqual([SERVER_EVENTS.INACTIVITY_CLEARED]);
    expect(m.retraits).toContainEqual({ emitterId: COLLEGUE, readerId: PARTANT });
  });
});

describe('une lecture qui n\'avance pas s\'arrête', () => {
  it('une base qui ignore le curseur et rend toujours la même page pleine ne fait pas boucler', async () => {
    const page = remplissage(500).map((row) => ({ id: row.id }));
    let lectures = 0;
    const figee = { user: { findMany: async () => (lectures++, page) } } as unknown as PrismaClient;
    const ids = await teamAccountIds(figee);
    expect(lectures).toBe(2);
    expect(ids).toHaveLength(500);
  });
});

describe('l\'audience d\'un compte de l\'équipe garde sa borne, sur une fenêtre STABLE (#20923)', () => {
  it('au-delà de la borne, ce sont les plus petits identifiants qui restent, quel que soit l\'ordre de la base', async () => {
    const equipe = [...remplissage(700)].reverse();
    const world = messagingWorld({ users: [{ id: COLLEGUE, birthDate: ADULT_BIRTH, role: 'ADMIN' }, ...equipe] });
    const candidats = await teamPeerCandidates(world.prisma as unknown as PrismaClient, COLLEGUE);
    const attendus = equipe.map((row) => String(row.id)).sort().slice(0, TEAM_PEERS_LIMIT);
    expect(candidats).toEqual(attendus);
  });

  it('un compte de l\'équipe désactivé n\'entre pas, et ne prend pas la place d\'un collègue utilisable', async () => {
    const equipe = remplissage(TEAM_PEERS_LIMIT + 1).map((row, i) => (i === 0 ? { ...row, deactivatedAt: new Date(T0) } : row));
    const world = messagingWorld({ users: [{ id: COLLEGUE, birthDate: ADULT_BIRTH, role: 'ADMIN' }, ...equipe] });
    const candidats = await teamPeerCandidates(world.prisma as unknown as PrismaClient, COLLEGUE);
    expect(candidats).toHaveLength(TEAM_PEERS_LIMIT);
    expect(candidats).not.toContain(equipe[0].id);
    expect(candidats).toContain(equipe[TEAM_PEERS_LIMIT].id);
  });
});
