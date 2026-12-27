/**
 * LE JOURNAL DES APPELS SUR UN MONGODB RÉEL (#26465).
 *
 * L'onglet « Manqués » répondait en erreur (P2010) : Prisma rend deux filtres
 * sur une même relation par deux `$lookup` de même alias, le second écrase le
 * premier. Aucun double en mémoire ne reproduit cette traduction : seule une
 * vraie lecture dit que l'onglet s'ouvre.
 *
 * Les mêmes documents passent par le monde partagé `call-journal-world.ts` :
 * les suites unitaires s'y fient, il doit donc rendre ce que rend MongoDB.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it, jest } from '@jest/globals';
import type { PrismaClient } from '@meeshy/shared/prisma/client';

jest.mock('../../PresenceVisibilityService', () => ({
  ...(jest.requireActual('../../PresenceVisibilityService') as object),
  getPresenceVisibilityService: () => ({ resolveForTargets: async () => new Map() }),
}));

import { callJournalWorld } from '../../../__tests__/helpers/call-journal-world';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import type { MongoDocument } from '../../../__tests__/helpers/mongo-where';
import { CALL_HISTORY_WINDOW_MS, clearCallHistory, hideCallFromHistory, listCallHistory } from '../callHistoryList';

jest.setTimeout(120_000);

const hex = (prefix: string, n: number): string => `${prefix}${String(n).padStart(24 - prefix.length, '0')}`;
const [HOST, READER, THIRD, GUEST, INVITED, GONE, STRANGER] = [1, 2, 3, 4, 5, 6, 7].map((n) => hex('a', n)) as string[];
const [TEAM, DUO, ELSEWHERE, QUIET] = [1, 2, 3, 4].map((n) => hex('c', n)) as string[];
/** Membre d'une conversation, jamais invité ni entré dans un appel. */
const NEWCOMER = hex('a', 8);
const READERS = { HOST, READER, THIRD, GUEST, INVITED, GONE, STRANGER };

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

const person = (conversationId: string, userId: string, isActive: boolean): MongoDocument => ({
  id: hex(`b${conversationId.slice(-1)}`, Number(userId.slice(-1))),
  userId,
  isActive,
  displayName: `Membre ${userId.slice(-1)}`,
  avatar: null,
  user: { id: userId, username: `u${userId.slice(-1)}`, displayName: null, firstName: 'Compte', lastName: userId.slice(-1), avatar: null, phoneNumber: null, isOnline: false },
});
/** Le siège d'un membre vient de sa conversation ; celui de toute autre personne est inactif. */
const line = (conversationId: string, userId: string, joinedAt: Date, extra: MongoDocument): MongoDocument => ({
  role: 'participant',
  joinedAt,
  ...extra,
  participant: person(conversationId, userId, false),
});
const member = (conversationId: string) => (userId: string) => person(conversationId, userId, true);

const CONVERSATIONS: Readonly<Record<string, MongoDocument>> = {
  [TEAM]: { type: 'group', title: 'Équipe', avatar: null, participants: [...[HOST, READER, THIRD].map(member(TEAM)), person(TEAM, GONE, false)] },
  [DUO]: { type: 'direct', title: null, avatar: null, participants: [HOST, READER].map(member(DUO)) },
  [ELSEWHERE]: { type: 'group', title: 'Ailleurs', avatar: null, participants: [HOST, THIRD].map(member(ELSEWHERE)) },
  [QUIET]: { type: 'group', title: 'Calme', avatar: null, participants: [HOST, NEWCOMER].map(member(QUIET)) },
};

type Lines = Readonly<Record<string, MongoDocument>>;
/** Un appel par heure, du plus récent au plus ancien ; `withoutLists` : une session d'avant les deux listes. */
const call = (n: number, conversationId: string, lines: Lines, { withoutLists = false, ...extra }: MongoDocument & { withoutLists?: boolean } = {}): MongoDocument => ({
  id: hex('d', n),
  conversationId,
  mode: 'sfu',
  status: 'ended',
  initiatorId: HOST,
  startedAt: ago(n),
  answeredAt: ago(n),
  metadata: { type: 'audio' },
  ...(withoutLists ? {} : { invitedUserIds: [], hiddenForUserIds: [] }),
  conversation: CONVERSATIONS[conversationId],
  participants: Object.entries(lines).map(([userId, extraLine], order) => line(conversationId, userId, new Date(ago(n).getTime() + order * 1_000), extraLine)),
  ...extra,
});
const answered = (n: number): MongoDocument => ({ answeredAt: ago(n) });
const rang: MongoDocument = { answeredAt: null };
const launched = (n: number): MongoDocument => ({ role: 'initiator', ...answered(n) });

const journal = (): readonly MongoDocument[] => [
  call(1, TEAM, { [HOST]: launched(1), [THIRD]: answered(1), [READER]: rang }),
  call(2, TEAM, { [HOST]: launched(2), [THIRD]: answered(2), [READER]: {} }),
  call(3, TEAM, { [HOST]: launched(3), [READER]: answered(3), [GONE]: rang }),
  call(4, TEAM, { [HOST]: { role: 'initiator' }, [READER]: {} }),
  call(5, TEAM, { [HOST]: launched(5), [THIRD]: answered(5) }),
  call(6, TEAM, { [READER]: launched(6), [HOST]: answered(6) }, { initiatorId: READER }),
  call(7, DUO, { [HOST]: launched(7), [READER]: rang }),
  call(8, DUO, { [HOST]: launched(8) }, { status: 'missed', answeredAt: null, withoutLists: true }),
  call(9, DUO, { [HOST]: launched(9), [READER]: rang, [GUEST]: answered(9) }, { invitedUserIds: [GUEST, INVITED] }),
  call(10, ELSEWHERE, { [HOST]: launched(10), [GUEST]: answered(10) }, { withoutLists: true }),
  call(11, TEAM, { [HOST]: launched(11), [THIRD]: answered(11) }, { hiddenForUserIds: [READER] }),
  call(12, TEAM, { [HOST]: launched(12) }, { status: 'active' }),
  call(13, TEAM, { [HOST]: launched(13), [THIRD]: answered(13) }, { startedAt: ago(13 + CALL_HISTORY_WINDOW_MS / HOUR) }),
];

const RELATIONS = new Set(['conversation', 'participants', 'participant', 'user', 'id']);
const extended = (value: unknown): unknown => {
  if (value instanceof Date) return { $date: value.toISOString() };
  if (Array.isArray(value)) return value.map(extended);
  return typeof value === 'string' && /^[0-9a-f]{24}$/.test(value) ? { $oid: value } : value;
};
const stored = (id: unknown, fields: MongoDocument) => ({
  _id: extended(id),
  ...Object.fromEntries(Object.entries(fields).filter(([field]) => !RELATIONS.has(field)).map(([field, value]) => [field, extended(value)])),
});

const seed = async (prisma: PrismaClient, calls: readonly MongoDocument[]): Promise<void> => {
  const world = callJournalWorld(calls).prisma as unknown as Record<string, { findMany(): Promise<MongoDocument[]> }>;
  const [seats, lines] = await Promise.all([world.participant!.findMany(), world.callParticipant!.findMany()]);
  const people = new Map(seats.map((seat) => [seat.userId, seat.user as MongoDocument]));
  const collections: Record<string, readonly unknown[]> = {
    User: [...people].map(([id, user]) => stored(id, user)),
    Conversation: Object.entries(CONVERSATIONS).map(([id, conversation]) => stored(id, conversation)),
    Participant: seats.map((seat) => stored(seat.id, seat)),
    CallSession: calls.map((session) => stored(session.id, session)),
    CallParticipant: lines.map((row, n) => stored(hex('e', n + 1), row)),
  };
  for (const [insert, documents] of Object.entries(collections)) {
    await prisma.$runCommandRaw({ insert, documents: documents as never });
  }
};

const read = async (prisma: PrismaClient, userId: string, filter: 'all' | 'missed') =>
  (await listCallHistory(prisma, userId, { limit: 30, filter, viewer: { userId, role: 'USER' } })).items;
const numbers = (items: ReadonlyArray<{ readonly callId: string }>) => items.map((item) => Number(item.callId.slice(1)));

/** Trois index du schéma, que la base jetable n'a pas. */
const indexed = (prisma: PrismaClient) => {
  const keys = [{ conversationId: 1 }, { startedAt: 1 }, { invitedUserIds: 1 }];
  return prisma.$runCommandRaw({ createIndexes: 'CallSession', indexes: keys.map((key) => ({ key, name: Object.keys(key).join() })) });
};
/** Soixante appels où aucun lecteur nommé n'a de place, sauf HOST et THIRD, membres d'« Ailleurs ». */
const strangers = (): readonly MongoDocument[] =>
  Array.from({ length: 60 }, (_, n) => call(20 + n, ELSEWHERE, { [HOST]: launched(20 + n) }, { withoutLists: n % 2 === 0 }));

describeWithMongod('le journal des appels, sur un MongoDB réel', () => {
  let mongo: ReplicaSet;
  const clients: PrismaClient[] = [];

  beforeAll(async () => {
    mongo = await startReplicaSet();
  });
  afterAll(async () => {
    await Promise.all(clients.map((client) => client.$disconnect()));
    await mongo?.stop();
  });

  /** Une base neuve par témoin. */
  const base = async (calls: readonly MongoDocument[]): Promise<PrismaClient> => {
    const prisma = realPrisma(mongo.url(`journal_${clients.length + 1}`));
    clients.push(prisma);
    await seed(prisma, calls);
    return prisma;
  };

  it('l’onglet « Manqués » s’ouvre, et rend les appels où le lecteur n’a pas pris part', async () => {
    const items = await read(await base(journal()), READER, 'missed');
    expect(numbers(items)).toEqual([1, 2, 5, 8, 9]);
    expect(items.map((item) => item.direction)).toEqual(items.map(() => 'missed'));
  });

  it('chaque lecteur retrouve les appels qu’il peut lire, et eux seuls', async () => {
    const prisma = await base(journal());
    const lists = await Promise.all(Object.values(READERS).map(async (userId) => numbers(await read(prisma, userId, 'all'))));
    expect(Object.fromEntries(Object.keys(READERS).map((name, index) => [name, lists[index]]))).toEqual({
      HOST: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      READER: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      THIRD: [1, 2, 3, 4, 5, 6, 10, 11],
      GUEST: [9, 10],
      INVITED: [9],
      GONE: [3],
      STRANGER: [],
    });
  });

  it.each(['all', 'missed'] as const)('« %s » : le monde en mémoire des suites unitaires rend ce que rend MongoDB', async (filter) => {
    const calls = journal();
    const prisma = await base(calls);
    for (const userId of Object.values(READERS)) {
      expect(await read(callJournalWorld(calls).prisma, userId, filter)).toEqual(await read(prisma, userId, filter));
    }
  });

  it('les invitations d’une personne se cherchent par leur index, et la réponse ne dépend pas de lui', async () => {
    const beyondWindow = call(90, ELSEWHERE, { [HOST]: launched(90) }, { startedAt: ago(90 + CALL_HISTORY_WINDOW_MS / HOUR), invitedUserIds: [INVITED] });
    const prisma = await base([...journal(), ...strangers(), beyondWindow]);
    const everyone = () => Promise.all(Object.values(READERS).map((userId) => read(prisma, userId, 'all')));
    const without = await everyone();
    expect(numbers(await read(prisma, INVITED, 'all'))).toEqual([9]);

    await indexed(prisma);

    expect(await everyone()).toEqual(without);
    expect((await examinedBy(prisma, () => read(prisma, READER, 'all'))).CallSession).toBeLessThan(strangers().length);
  });

  it.each([
    ['qui n’a jamais pris part à un appel', NEWCOMER, [100]],
    ['sans conversation, invitée une fois', INVITED, [9]],
    ['sans conversation ni appel', STRANGER, []],
  ] as const)('ouvrir et vider le journal d’une personne %s ne relit pas les appels des autres', async (_who, userId, expected) => {
    const prisma = await base([...journal(), ...strangers(), call(100, QUIET, { [HOST]: launched(100) })]);
    await indexed(prisma);
    for (const filter of ['all', 'missed'] as const) {
      const examined = await examinedBy(prisma, async () => expect(numbers(await read(prisma, userId, filter))).toEqual(expected));
      expect(examined.CallSession ?? 0).toBeLessThan(strangers().length);
    }
    const examined = await examinedBy(prisma, async () => expect(await clearCallHistory(prisma, userId)).toBe(expected.length));
    expect(examined.CallSession ?? 0).toBeLessThan(strangers().length);
    expect(await read(prisma, userId, 'all')).toEqual([]);
  });

  it('un appel d’avant les deux listes s’efface, puis « tout effacer » vide le reste, pour soi seul', async () => {
    const prisma = await base(journal());
    expect(await hideCallFromHistory(prisma, READER, hex('d', 8))).toBe('hidden');
    expect(numbers(await read(prisma, READER, 'all'))).toEqual([1, 2, 3, 4, 5, 6, 7, 9]);
    expect(await hideCallFromHistory(prisma, GONE, hex('d', 1))).toBe('not-found');
    expect(await clearCallHistory(prisma, READER)).toBe(8);
    expect(await read(prisma, READER, 'all')).toEqual([]);
    expect(numbers(await read(prisma, HOST, 'all'))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  });
});
