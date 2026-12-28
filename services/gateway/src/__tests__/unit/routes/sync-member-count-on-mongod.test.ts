/**
 * L'EFFECTIF SERVI PAR `GET /sync`, SUR UN MONGODB RÉEL (#26457).
 *
 * La colonne `Conversation.memberCount` n'est écrite par personne : elle vaut 0.
 * iOS et Android recopient ce que `/sync` sert, donc chaque rattrapage ramenait
 * un groupe déjà connu à « 0 membre ».
 *
 * @jest-environment node
 */
import { it, expect, beforeAll, afterAll, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../helpers/mongod-suite';
import { syncConversations } from '../../../routes/sync/conversations';
import type { SyncIdentity } from '../../../routes/sync/identity';
import type { FieldSet } from '../../../utils/sparse-fieldset';

jest.setTimeout(120_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const [READER, MODERATOR, FOUNDER] = [id(1, 1), id(1, 2), id(1, 3)];
const [SMALL, LARGE, EXACTLY_199, GUESTED] = [id(2, 1), id(2, 2), id(2, 3), id(2, 4)];
const GUEST = id(8, 1);
const MANY = Array.from({ length: 120 }, (_, n) => id(3, n));
const CAP = 500;

type Served = { readonly id: string; readonly memberCount?: number; readonly memberCountCapped?: boolean };

describeWithMongod('l’effectif servi par la synchronisation', () => {
  let mongo: ReplicaSet;
  let prisma: PrismaClient;

  const conversation = (conversationId: string, n: number) => ({
    id: conversationId, identifier: `fil-${conversationId}`, type: 'group', title: `Fil ${n}`, isActive: true,
    createdAt: new Date('2026-12-01T00:00:00.000Z'), lastMessageAt: new Date('2026-12-01T00:00:00.000Z'),
  });
  const member = (conversationId: string, userId: string, more: Record<string, unknown> = {}) => ({
    conversationId, userId, type: 'user', displayName: 'Membre', role: 'member', permissions: {}, isActive: true, ...more,
  });
  const strangers = (conversationId: string, count: number, more: Record<string, unknown> = {}, from = 0) =>
    Array.from({ length: count }, (_, n) => member(conversationId, id(9, from + n), more));

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('effectifs')) as unknown as PrismaClient;
    await prisma.user.createMany({ data: [[READER, 'USER'], [MODERATOR, 'MODERATOR'], [FOUNDER, 'USER']].map(([userId, role]) => ({
      id: userId, username: `u${userId}`, displayName: 'P', firstName: 'A', lastName: 'B', email: `${userId}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr', role,
    })) as never });
    await prisma.conversation.createMany({ data: [SMALL, LARGE, EXACTLY_199, GUESTED, ...MANY].map(conversation) as never });
    await prisma.participant.createMany({ data: [
      member(SMALL, READER), ...strangers(SMALL, 11), ...strangers(SMALL, 3, { isActive: false, leftAt: new Date() }, 100),
      member(LARGE, READER), member(LARGE, MODERATOR), member(LARGE, FOUNDER, { role: 'creator' }), ...strangers(LARGE, 247),
      member(EXACTLY_199, READER), ...strangers(EXACTLY_199, 198),
      { ...member(GUESTED, READER), id: GUEST, userId: null, type: 'anonymous' }, ...strangers(GUESTED, 4),
      ...MANY.flatMap((conversationId) => [member(conversationId, READER), ...strangers(conversationId, 2)]),
    ] as never });
  });

  afterAll(async () => {
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const served = async (identity: SyncIdentity, fields: FieldSet = null): Promise<ReadonlyMap<string, Served>> => {
    const page = await syncConversations({ prisma: prisma as never, identity, sinceDate: new Date('2026-01-01T00:00:00.000Z'), cap: CAP, fields });
    return new Map(([...page.added, ...page.modified] as unknown as Served[]).map((row) => [row.id, row]));
  };
  const as = (userId: string): SyncIdentity => ({ kind: 'user', userId });

  it('compte les membres présents, jamais la colonne, et jamais les partis', async () => {
    const rows = await served(as(READER));

    expect(rows.get(SMALL)).toMatchObject({ memberCount: 12 });
    expect(rows.get(EXACTLY_199)).toMatchObject({ memberCount: 199 });
    expect([rows.get(SMALL), rows.get(EXACTLY_199)].some((row) => row !== undefined && 'memberCountCapped' in row)).toBe(false);
  });

  it('au-delà de cent conversations, chacune garde le sien', async () => {
    const rows = await served(as(READER));

    expect(MANY.map((conversationId) => rows.get(conversationId)?.memberCount)).toEqual(MANY.map(() => 3));
  });

  it('plafonne un simple membre, et dit l’effectif entier à qui la liste le dit', async () => {
    expect((await served(as(READER))).get(LARGE)).toMatchObject({ memberCount: 199, memberCountCapped: true });

    for (const allowed of [MODERATOR, FOUNDER]) {
      const row = (await served(as(allowed))).get(LARGE);
      expect(row?.memberCount).toBe(250);
      expect(row).not.toHaveProperty('memberCountCapped');
    }
  });

  it('un effectif non demandé ne se compte pas ; demandé seul, il garde son plafond', async () => {
    const count = jest.spyOn(prisma.participant, 'groupBy');

    expect((await served(as(READER), new Set(['title']))).get(LARGE)).toEqual({ id: LARGE, title: 'Fil 1' });
    expect(count).not.toHaveBeenCalled();
    expect((await served(as(READER), new Set(['memberCount']))).get(LARGE)).toEqual({ id: LARGE, memberCount: 199, memberCountCapped: true });

    count.mockRestore();
  });

  it('un invité ne reçoit aucun effectif', async () => {
    const row = (await served({ kind: 'anonymous', participantId: GUEST })).get(GUESTED);

    expect(row).toMatchObject({ id: GUESTED });
    expect(row).not.toHaveProperty('memberCount');
    expect(row).not.toHaveProperty('memberCountCapped');
  });
});
