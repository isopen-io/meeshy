/**
 * LE NON-LU D'UN LECTEUR SEUL, SUR UN MONGODB RÉEL (#26457).
 *
 * Une fenêtre longue se compte dans la base ; un éventail de plusieurs lecteurs
 * se compte toujours sur les lignes chargées. Les deux chemins doivent rendre le
 * même nombre et le même verdict : chaque cas ci-dessous est donc mesuré deux
 * fois, le lecteur seul, puis le même lecteur accompagné d'un second.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { measureUnreadCounts, type UnreadFloor } from '../../../services/unreadCountsCore';

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const CONVERSATION = id(2, 1);
const [READER, PEER, THIRD] = [id(3, 1), id(3, 2), id(3, 3)];
const START = Date.parse('2026-12-20T10:00:00.000Z');
const at = (n: number): number => START + n * 1000;
const LONG = 450;
/** Assez de messages après le dernier avis pour une fenêtre longue qui n'en contient aucun. */
const TAIL = 220;
const LAST = LONG + 8 + TAIL;

/** Ce que le calcul demande à la base, compté. */
const watched = (prisma: PrismaClient, readable: (select: Record<string, unknown>) => boolean = () => true) => {
  let rows = 0;
  let largest = 0;
  const message = {
    findMany: async (args: { readonly select: Record<string, unknown> }) => {
      if (!readable(args.select)) throw new Error('lecture tombée');
      const page = await prisma.message.findMany(args as never);
      rows += page.length;
      largest = Math.max(largest, page.length);
      return page;
    },
    count: (args: never) => prisma.message.count(args),
  };
  return { prisma: { ...prisma, message } as unknown as PrismaClient, brought: () => ({ rows, largest }) };
};

describeWithMongod('le non-lu d’un lecteur seul', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  const line = (n: number, senderId: string, more: Record<string, unknown> = {}) => ({
    id: id(4, n), conversationId: CONVERSATION, senderId, content: 'mot', originalLanguage: 'fr', messageType: 'text', messageSource: 'user',
    createdAt: new Date(at(n)), deletedAt: null, ...more,
  });
  const notice = (n: number, capturer: string, capturedMessageId: string | null) => line(n, capturer, {
    messageType: 'system', messageSource: 'system', expiresAt: new Date('2027-01-01T00:00:00.000Z'),
    metadata: { kind: 'content-capture', capturedMessageId },
  });

  /** Un tiers du fil est du lecteur, un message sur dix est supprimé, et la fin porte tout ce qui se compte à part. */
  const seeded = async (): Promise<void> => {
    await prisma.message.createMany({ data: [
      ...Array.from({ length: LONG }, (_, n) => line(n, [READER, PEER, THIRD][n % 3], n % 10 === 0 ? { deletedAt: new Date(at(n)) } : {})),
      notice(LONG, PEER, id(4, 3)),
      notice(LONG + 1, PEER, id(4, 5)),
      notice(LONG + 2, READER, id(4, 1)),
      notice(LONG + 3, THIRD, null),
      line(LONG + 4, PEER, { messageType: 'system', messageSource: 'system' }),
      line(LONG + 5, PEER, { expiresAt: new Date('2027-01-01T00:00:00.000Z') }),
      line(LONG + 6, PEER, { messageType: 'system', messageSource: 'system', expiresAt: null }),
      ...Array.from({ length: TAIL }, (_, n) => line(LONG + 9 + n, PEER)),
    ] as never });
    await prisma.$runCommandRaw({ insert: 'Message', documents: [{
      _id: { $oid: id(5, 1) }, conversationId: { $oid: CONVERSATION }, senderId: { $oid: PEER }, content: 'ancien', originalLanguage: 'fr',
      createdAt: { $date: new Date(at(LONG + 7)).toISOString() }, deletedAt: null,
    }] });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('nonlus')) as unknown as PrismaClient;
    await prisma.conversation.create({ data: { id: CONVERSATION, identifier: 'fil', type: 'group', title: 'Fil' } as never });
    await seeded();
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const floorAt = (n: number | null, reader = READER, hidden: ReadonlySet<string> | null = null): UnreadFloor => ({
    id: reader, floorMs: n === null ? null : at(n), hiddenMessageIds: hidden,
  });
  /** Le même lecteur, accompagné : le compte sur lignes chargées, inchangé. */
  const accompanied = async (client: PrismaClient, floor: UnreadFloor) => {
    const { counts, unproven } = await measureUnreadCounts(client, CONVERSATION, [floor, { ...floor, id: id(3, 9) }]);
    return { count: counts.get(floor.id), proven: !unproven.has(floor.id) };
  };
  const alone = async (client: PrismaClient, floor: UnreadFloor) => {
    const { counts, unproven, complete } = await measureUnreadCounts(client, CONVERSATION, [floor]);
    expect(complete).toBe(unproven.size === 0);
    return { count: counts.get(floor.id), proven: !unproven.has(floor.id) };
  };

  it('ne ramène jamais plus de deux cents lignes, là où l’éventail ramène la fenêtre', async () => {
    const lone = watched(prisma);
    const pair = watched(prisma);

    expect(await alone(lone.prisma, floorAt(null))).toEqual(await accompanied(pair.prisma, floorAt(null)));

    expect(pair.brought().largest).toBeGreaterThan(400);
    expect(lone.brought().rows).toBeLessThanOrEqual(210);
  });

  it.each([
    ['sans plancher', null, READER],
    ['au premier message, exclu', 0, READER],
    ['au milieu', 140, READER],
    ['une page tout juste pleine', LAST - 200, READER],
    ['une page tout juste incomplète', LAST - 199, READER],
    ['fenêtre courte', LAST - 20, READER],
    ['rien de neuf', LAST, READER],
    ['l’auteur des captures', null, PEER],
    ['le troisième', 7, THIRD],
    ['un lecteur qui n’a rien écrit', 7, id(3, 4)],
  ] as const)('%s : même nombre et même verdict que l’éventail', async (_label, floor, reader) => {
    const expected = await accompanied(prisma, floorAt(floor, reader));

    expect(await alone(prisma, floorAt(floor, reader))).toEqual(expected);
    expect(expected.proven).toBe(true);
  });

  it('compte les avis qui nomment son message, et eux seuls', async () => {
    const own = Array.from({ length: LONG }, (_, n) => n).filter((n) => n % 3 === 0 && n % 10 !== 0).length;
    const others = LONG - Math.ceil(LONG / 10) - own;

    expect(await alone(prisma, floorAt(null))).toEqual({ count: others + 1 + 4 + TAIL, proven: true });
  });

  it('un message masqué pour lui seul ne compte pas', async () => {
    const hidden = new Set([id(4, 1), id(4, 2), id(4, 3)]);

    expect(await alone(prisma, floorAt(null, READER, hidden))).toEqual(await accompanied(prisma, floorAt(null, READER, hidden)));
  });

  it.each([
    ['au-dessous d’eux, un compte sans eux et non prouvé', null, false],
    ['au-dessus d’eux, un compte prouvé', LONG + 8, true],
  ] as const)('des avis illisibles : %s', async (_label, floor, proven) => {
    const { prisma: partial } = watched(prisma, (select) => !('metadata' in select));

    const expected = await accompanied(partial, floorAt(floor));
    expect(expected.proven).toBe(proven);
    expect(await alone(partial, floorAt(floor))).toEqual(expected);
  });

  it('une base muette rend zéro, non prouvé', async () => {
    const silent = { message: { findMany: watched(prisma).prisma.message.findMany, count: async () => { throw new Error('base muette'); } } } as unknown as PrismaClient;

    expect(await alone(silent, floorAt(null))).toEqual({ count: 0, proven: false });
  });
});
