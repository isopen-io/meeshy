/**
 * CE QU'UNE LIGNE REÇOIT DE SES RELATIONS (#26456) — l'aperçu, les premiers
 * membres et l'effectif, lus conversation par conversation. Jugé sur des
 * documents en mémoire : les mêmes que rendait la sélection imbriquée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';

const mockRepair = jest.fn(async (_prisma: unknown, _scope: { readonly conversationIds: readonly string[] }) => ({ repaired: 1 }));
jest.mock('../../../../services/messaging/repairOrphanedMessageSenders', () => ({
  ...jest.requireActual<object>('../../../../services/messaging/repairOrphanedMessageSenders'),
  repairOrphanedMessageSenders: (prisma: unknown, scope: { readonly conversationIds: readonly string[] }) => mockRepair(prisma, scope),
}));

import { completeListRows, loadRowRelations } from '../../../../routes/conversations/utils/list-rows';
import { findManyIn, type MongoDocument } from '../../../helpers/mongo-where';

const at = (minutes: number): Date => new Date(Date.parse('2026-12-01T00:00:00Z') + minutes * 60_000);

const message = (id: string, conversationId: string, minutes: number, more: MongoDocument = {}): MongoDocument =>
  ({ id, conversationId, createdAt: at(minutes), deletedAt: null, content: id, ...more });

const members = (conversationId: string, count: number): MongoDocument[] =>
  Array.from({ length: count }, (_, n) => ({ id: `${conversationId}-m${n}`, conversationId, isActive: true }));

type World = { readonly messages: MongoDocument[]; readonly participants: MongoDocument[]; readonly betweenReads?: () => void };

const loaded = async ({ messages, participants, betweenReads }: World, seesExactCount: (id: string) => boolean = () => false) => {
  const reads: string[] = [];
  const noted = <Args, Result>(name: string, read: (args: Args) => Promise<Result>) => (args: Args) => { reads.push(name); return read(args); };
  const prisma = {
    message: {
      findFirst: noted('dernier message', async (args: { where: MongoDocument; orderBy: MongoDocument }) => (await findManyIn(messages).findMany({ ...args, take: 1 }))[0] ?? null),
      findMany: noted('aperçus', async (args: never) => { betweenReads?.(); return findManyIn(messages).findMany(args); }),
    },
    participant: {
      findMany: noted('membres', findManyIn(participants).findMany),
      count: noted('décompte', async (args: { where: MongoDocument }) => (await findManyIn(participants).findMany({ where: args.where })).length),
    },
  };
  const relations = await loadRowRelations({
    prisma: prisma as never,
    conversationIds: ['c1', 'c2'],
    seesExactCount,
    preview: {
      where: { deletedAt: null },
      orderBy: { createdAt: 'desc' },
      read: (ids) => prisma.message.findMany({ where: { id: { in: ids }, AND: [{ deletedAt: null }] }, take: ids.length } as never) as Promise<Array<{ id: string }>>,
    },
    members: {
      where: { isActive: true },
      take: 5,
      read: (ids) => prisma.participant.findMany({ where: { id: { in: ids }, AND: [{ isActive: true }] }, take: ids.length } as never) as Promise<Array<{ id: string }>>,
    },
  });
  return { relations, reads };
};

const idsOf = (rows: ReadonlyArray<{ readonly id: string }>): string[] => rows.map(({ id }) => id);

describe('les relations d’une ligne de liste', () => {
  it('rend à chaque conversation SON dernier message vivant, ses cinq premiers membres et son effectif', async () => {
    const { relations } = await loaded({
      messages: [message('c1-ancien', 'c1', 1), message('c1-dernier', 'c1', 3), message('c1-effacé', 'c1', 9, { deletedAt: at(10) }), message('c2-seul', 'c2', 2)],
      participants: [...members('c1', 7), { id: 'parti', conversationId: 'c2', isActive: false }, ...members('c2', 2)],
    });

    expect(idsOf(relations('c1').messages)).toEqual(['c1-dernier']);
    expect(idsOf(relations('c1').participants)).toEqual(['c1-m0', 'c1-m1', 'c1-m2', 'c1-m3', 'c1-m4']);
    expect(relations('c1')._count).toEqual({ participants: 7 });
    expect(idsOf(relations('c2').messages)).toEqual(['c2-seul']);
    expect(idsOf(relations('c2').participants)).toEqual(['c2-m0', 'c2-m1']);
    expect(relations('c2')._count).toEqual({ participants: 2 });
  });

  it('une conversation sans message ni membre rend des relations vides', async () => {
    const { relations } = await loaded({ messages: [], participants: [] });
    expect(relations('c1')).toEqual({ messages: [], participants: [], _count: { participants: 0 } });
  });

  it('un message effacé ENTRE les deux lectures n’est pas servi', async () => {
    const last = message('c1-dernier', 'c1', 3);
    const { relations } = await loaded({ messages: [last], participants: members('c1', 2), betweenReads: () => { last.deletedAt = at(4); } });
    expect(relations('c1').messages).toEqual([]);
  });

  // #6501, #6516 — la relation `sender` est requise : une seule ligne orpheline ferait tomber toute la page.
  it('un expéditeur disparu se répare, et la page se relit une fois', async () => {
    const failures = [new Error('Inconsistent query result: Field sender is required to return data, got `null` instead.')];
    const { relations } = await loaded({
      messages: [message('c1-dernier', 'c1', 3)],
      participants: members('c1', 2),
      betweenReads: () => { const failure = failures.pop(); if (failure) throw failure; },
    });
    expect(idsOf(relations('c1').messages)).toEqual(['c1-dernier']);
    expect(mockRepair.mock.calls.map(([, scope]) => scope)).toEqual([{ conversationIds: ['c1', 'c2'] }]);
  });

  it('la liste elle-même ne sert ni le message effacé, ni le membre parti, entre le choix et la lecture', async () => {
    const [last, before] = [message('c1-dernier', 'c1', 3), message('c1-ancien', 'c1', 1)];
    const participants = members('c1', 3);
    const [leaver] = participants;
    const chosen = <Args extends { readonly where: MongoDocument }>(args: Args): Args => {
      if (JSON.stringify(args.where).includes('"id":{"in"')) { last.deletedAt = at(4); leaver.isActive = false; }
      return args;
    };
    const prisma = {
      message: {
        findFirst: async (args: { where: MongoDocument; orderBy: MongoDocument }) => (await findManyIn([last, before]).findMany({ ...args, take: 1 }))[0] ?? null,
        findMany: async (args: { where: MongoDocument }) => findManyIn([last, before]).findMany({ where: chosen(args).where }),
      },
      participant: { findMany: async (args: { where: MongoDocument; take?: number }) => findManyIn(participants).findMany({ where: chosen(args).where, take: args.take }) },
    };

    const [row] = await completeListRows(prisma as never, { rows: [{ id: 'c1' }] as never, viewerId: 'lecteur', seesExactCount: () => false });

    expect({ messages: idsOf(row.messages), participants: idsOf(row.participants) }).toEqual({ messages: [], participants: ['c1-m1', 'c1-m2'] });
  });

  it('ne compte au-delà du plafond que pour qui lit l’effectif entier', async () => {
    const world = { messages: [], participants: [...members('c1', 260), ...members('c2', 230)] };
    const ordinary = await loaded(world);
    const administrator = await loaded(world, (id) => id === 'c1');

    expect(ordinary.relations('c1')._count).toEqual({ participants: 200 });
    expect(ordinary.reads).not.toContain('décompte');
    expect(administrator.relations('c1')._count).toEqual({ participants: 260 });
    expect(administrator.relations('c2')._count).toEqual({ participants: 200 });
    expect(administrator.reads.filter((name) => name === 'décompte')).toHaveLength(1);
  });
});
