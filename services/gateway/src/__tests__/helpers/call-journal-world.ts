/**
 * LE MONDE DU JOURNAL DES APPELS (#26465) — un seul double pour toutes ses
 * suites. Un appel s'écrit en UN document : sa session, sa `conversation` avec
 * ses membres, et `participants`, ses lignes. Le monde en DÉRIVE les tables que
 * la production lit, et ÉVALUE chaque `where` par `mongo-where.ts`.
 *
 * - membre `{ id?, userId, isActive?, user? }` : actif sauf mention contraire ;
 * - ligne `{ role?, answeredAt?, joinedAt?, participant: { userId, … } }` : une
 *   clé absente reste absente, sauf `joinedAt`, née avec l'appel. La ligne est
 *   tenue par le siège du compte dans la conversation, sinon par un siège
 *   INACTIF — celui d'une personne invitée dans l'appel.
 *
 * `queries` garde chaque requête et les lignes qu'elle a rendues ou touchées.
 * Une forme que le monde ne sait pas évaluer jette.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { findManyIn, matchesMongoWhere, MongoDoubleP2025Error, type MongoDocument } from './mongo-where';

type Table = 'callSession' | 'participant' | 'callParticipant' | 'conversation';
type ReadArgs = {
  readonly where?: MongoDocument;
  readonly select?: MongoDocument;
  readonly orderBy?: MongoDocument | readonly MongoDocument[];
  readonly cursor?: { readonly id: string };
  readonly take?: number;
  readonly skip?: number;
};
type RawArgs = {
  readonly filter: { readonly invitedUserIds?: { readonly $oid: string }; readonly startedAt?: { readonly $gte: { readonly $date: string } } };
  readonly options: { readonly projection: MongoDocument };
};
type WriteArgs = { readonly where: MongoDocument; readonly data: Record<string, { readonly push?: unknown }> };
export type JournalQuery = {
  readonly table: Table;
  readonly method: string;
  readonly args: ReadArgs & Partial<WriteArgs>;
  readonly rows: readonly MongoDocument[];
};

const documents = (value: unknown): readonly MongoDocument[] => (Array.isArray(value) ? value : []);

const samePerson = (seat: MongoDocument, person: MongoDocument): boolean =>
  typeof person.userId === 'string' ? seat.userId === person.userId : seat.id === person.id;

const seated = (person: MongoDocument, isActive: boolean): MongoDocument => ({ id: `p-${person.userId}`, isActive, ...person });

const sessionOf = (call: MongoDocument): MongoDocument => {
  const conversation = call.conversation as MongoDocument;
  const members = documents(conversation.participants).map((member) => seated(member, true));
  return { ...call, conversation: { ...conversation, participants: members } };
};

const seatsOf = (session: MongoDocument): readonly MongoDocument[] => {
  const conversation = session.conversation as MongoDocument;
  const members = documents(conversation.participants);
  const guests = documents(session.participants)
    .map((line) => line.participant as MongoDocument)
    .filter((person) => !members.some((member) => samePerson(member, person)))
    .map((person) => seated(person, false));
  return [...members, ...guests].map((seat) => ({ ...seat, conversationId: session.conversationId, conversation }));
};

const linesOf = (session: MongoDocument): readonly MongoDocument[] =>
  documents(session.participants).map((line) => {
    const person = line.participant as MongoDocument;
    const seat = seatsOf(session).find((candidate) => samePerson(candidate, person)) as MongoDocument;
    return { joinedAt: session.startedAt, ...line, callSessionId: session.id, participantId: seat.id, participant: { ...person, id: seat.id } };
  });

/** Prisma rend `[]` pour une liste scalaire absente du document ; la projection du double rend `null`. */
const SCALAR_LISTS = ['invitedUserIds', 'hiddenForUserIds'];
const served = (row: MongoDocument): MongoDocument =>
  Object.fromEntries(Object.entries(row).map(([field, value]) => [field, SCALAR_LISTS.includes(field) && value === null ? [] : value]));

const readPage = async (rows: readonly MongoDocument[], { where, orderBy, cursor, ...page }: ReadArgs): Promise<MongoDocument[]> => {
  const ordered = await findManyIn(rows).findMany({ where, orderBy });
  const from = cursor === undefined ? 0 : ordered.findIndex((row) => row.id === cursor.id);
  if (from < 0) return [];
  return (await findManyIn(ordered.slice(from)).findMany(page)).map(served);
};

/** Le seul geste d'écriture du journal : ajouter à une liste, clé absente comprise. */
const push = (row: MongoDocument, data: WriteArgs['data']): void =>
  Object.entries(data).forEach(([field, write]) => {
    if (Object.keys(write).join() !== 'push') throw new Error(`monde du journal : écriture non supportée « ${field} »`);
    row[field] = [...documents(row[field]), write.push];
  });

/** La seule question brute du journal, « où ai-je été invité ? », redite en clause Prisma : le monde garde UNE table des appels. */
const invitedWhere = ({ filter: { invitedUserIds, startedAt, ...rest }, options }: RawArgs): MongoDocument => {
  if (!invitedUserIds || !startedAt || Object.keys(rest).length > 0 || JSON.stringify(options) !== '{"projection":{"_id":1}}') {
    throw new Error('monde du journal : lecture brute non supportée');
  }
  return { invitedUserIds: { has: invitedUserIds.$oid }, startedAt: { gte: new Date(startedAt.$gte.$date) } };
};

export function callJournalWorld(calls: readonly MongoDocument[]) {
  const sessions = calls.map(sessionOf);
  const seats = [...new Map(sessions.flatMap(seatsOf).map((seat) => [`${seat.conversationId}:${seat.id}`, seat])).values()];
  const conversations = [...new Map(sessions.map((session) => [session.conversationId, { ...(session.conversation as MongoDocument), id: session.conversationId }])).values()];
  const queries: JournalQuery[] = [];

  const reads = (table: Table, rows: readonly MongoDocument[]) => {
    const ask = async (method: string, args: ReadArgs = {}) => {
      const page = await readPage(rows, args);
      queries.push({ table, method, args, rows: page });
      return page;
    };
    const first = (method: string) => async (args?: ReadArgs) => (await ask(method, args))[0] ?? null;
    return { findMany: (args?: ReadArgs) => ask('findMany', args), findFirst: first('findFirst'), findUnique: first('findUnique') };
  };
  const written = (method: string, args: WriteArgs): readonly MongoDocument[] => {
    const hit = sessions.filter((row) => matchesMongoWhere(row, args.where));
    queries.push({ table: 'callSession', method, args, rows: hit });
    hit.forEach((row) => push(row, args.data));
    return hit;
  };
  const update = async (args: WriteArgs) => {
    const [row] = written('update', args);
    if (row === undefined) throw new MongoDoubleP2025Error();
    return row;
  };
  const updateMany = async (args: WriteArgs) => ({ count: written('updateMany', args).length });

  const sessionReads = reads('callSession', sessions);
  const findRaw = async (args: RawArgs) =>
    (await sessionReads.findMany({ where: invitedWhere(args) })).map((row) => ({ _id: { $oid: row.id } }));
  const prisma = {
    callSession: { ...sessionReads, findRaw, update, updateMany },
    participant: reads('participant', seats),
    callParticipant: reads('callParticipant', sessions.flatMap(linesOf)),
    conversation: reads('conversation', conversations),
  } as unknown as PrismaClient;

  const asked = (table: Table): readonly JournalQuery[] => queries.filter((query) => query.table === table);
  return { prisma, sessions, queries, asked };
}

export type CallJournalWorld = ReturnType<typeof callJournalWorld>;
