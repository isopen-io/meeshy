/**
 * Le non-lu compté par lot rend, sur une base réelle, ce que le calcul unitaire rend conversation par conversation
 * (#26453) : même nombre, même verdict.
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { measureUnreadCountsAcross, type ConversationFloor } from '../../../services/unreadCountsAcross';
import { measureUnreadCounts } from '../../../services/unreadCountsCore';

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const conversation = (n: number) => id(2, n);
const reader = (n: number) => id(3, n);
const PEER = id(3, 0xffff);
const START = Date.parse('2026-12-20T10:00:00.000Z');
const at = (n: number): Date => new Date(START + n * 1000);
const LATER = new Date('2027-01-01T00:00:00.000Z');

describeWithMongod('le non-lu de plusieurs conversations, par lot', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;
  let next = 0;

  const line = (c: number, n: number, senderId: string, more: Record<string, unknown> = {}) => ({
    id: id(4, (next += 1)), conversationId: conversation(c), senderId, content: 'mot', originalLanguage: 'fr', messageType: 'text',
    messageSource: 'user', createdAt: at(n), deletedAt: null, ...more });
  const floor = (c: number, floorMs: number | null, hidden: readonly string[] = []): ConversationFloor => ({
    conversationId: conversation(c), floor: { id: reader(c), floorMs, hiddenMessageIds: hidden.length > 0 ? new Set(hidden) : null } });
  const alone = async ({ conversationId, floor: one }: ConversationFloor) => {
    const { counts, complete } = await measureUnreadCounts(prisma, conversationId, [one]);
    return { conversationId, count: counts.get(one.id) ?? 0, complete };
  };
  const sorted = <T extends { readonly conversationId: string }>(rows: readonly T[]): readonly T[] =>
    [...rows].sort((a, b) => a.conversationId.localeCompare(b.conversationId));

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('lot')) as unknown as PrismaClient;
    await prisma.$runCommandRaw({ createIndexes: 'Message', indexes: [
      { key: { conversationId: 1, deletedAt: 1, createdAt: -1, _id: -1 }, name: 'thread' }] });
    const captured = line(5, 3, reader(5));
    const foreign = line(5, 4, PEER);
    await prisma.message.createMany({ data: [
      // 1 : les siens ne comptent pas, un message au plancher non plus, un supprimé non plus.
      line(1, 1, PEER), line(1, 5, PEER), line(1, 6, PEER), line(1, 7, reader(1)), line(1, 8, PEER, { deletedAt: at(9) }), line(1, 9, PEER),
      // 2 : tout est lu.
      line(2, 1, PEER),
      // 3 : jamais lue, sans date d'arrivée.
      line(3, 1, PEER), line(3, 2, reader(3)), line(3, 3, PEER),
      // 4 : deux messages, dont un masqué pour soi.
      { ...line(4, 6, PEER), id: id(6, 1) }, line(4, 7, PEER),
      // 5 : deux avis de capture — l'un nomme un message du lecteur, l'autre non.
      captured, foreign,
      line(5, 6, PEER, { messageType: 'system', messageSource: 'system', expiresAt: LATER, metadata: { kind: 'content-capture', capturedMessageId: captured.id } }),
      line(5, 7, PEER, { messageType: 'system', messageSource: 'system', expiresAt: LATER, metadata: { kind: 'content-capture', capturedMessageId: foreign.id } }),
      // 6 : ce qui ressemble à un avis sans en être un.
      line(6, 6, PEER, { messageType: 'system', messageSource: 'system' }), line(6, 7, PEER, { expiresAt: LATER }),
      line(6, 8, PEER, { messageType: 'system', messageSource: 'system', expiresAt: null }),
      // 7 : une fenêtre longue.
      ...Array.from({ length: 260 }, (_, n) => line(7, 10 + n, PEER)),
    ] as never });
    // 8 : une ligne sans `deletedAt`, une autre qui n'a aucun des champs récents.
    const raw = (n: number, more: Record<string, unknown>) => ({ _id: { $oid: id(7, n) }, conversationId: { $oid: conversation(8) },
      senderId: { $oid: PEER }, content: 'ancien', originalLanguage: 'fr', createdAt: { $date: at(n).toISOString() }, ...more });
    await prisma.$runCommandRaw({ insert: 'Message', documents: [raw(6, {}), raw(7, { deletedAt: null })] } as never);
  });
  afterAll(async () => {
    await (prisma as unknown as { $disconnect: () => Promise<void> } | undefined)?.$disconnect();
    await mongo?.stop();
  });

  const cases = (): readonly ConversationFloor[] => [
    floor(1, at(5).getTime()), floor(2, at(1).getTime()), floor(3, null), floor(4, at(5).getTime(), [id(6, 1)]),
    floor(5, at(5).getTime()), floor(6, at(5).getTime()), floor(7, at(5).getTime()), floor(8, at(5).getTime()), floor(9, at(5).getTime()),
  ];

  it('rend le nombre et le verdict du calcul unitaire, cas par cas', async () => {
    const grouped = await measureUnreadCountsAcross(prisma, cases());

    expect(sorted(grouped)).toEqual(await Promise.all(cases().map(alone)));
    expect(sorted(grouped).map((row) => row.count)).toEqual([2, 0, 2, 1, 1, 3, 260, 1, 0]);
  });

  it('ne lit que les messages au-dessus de chaque plancher', async () => {
    const read = await examinedBy(prisma as never, () => measureUnreadCountsAcross(prisma, [floor(2, at(1).getTime()), floor(6, at(6).getTime())]));

    expect(read.Message ?? 0).toBeLessThanOrEqual(3);
  });

  it('une lecture tombée ne certifie aucun zéro', async () => {
    const broken = { ...prisma, message: { ...prisma.message, aggregateRaw: async () => { throw new Error('élection'); } } } as never;

    expect(await measureUnreadCountsAcross(broken, [floor(1, at(5).getTime())])).toEqual([{ conversationId: conversation(1), count: 0, complete: false }]);
  });

  it('au-delà d’un lot, aucune conversation ne manque', async () => {
    const many = Array.from({ length: 450 }, (_, n) => floor(1000 + n, at(5).getTime()));
    const rows = await measureUnreadCountsAcross(prisma, [...many, floor(1, at(5).getTime())]);

    expect(rows).toHaveLength(451);
    expect(rows.find((row) => row.conversationId === conversation(1))).toMatchObject({ count: 2, complete: true });
  });
});
