/**
 * LES MEMBRES D'UNE CONVERSATION ET LEUR COMPTE SE LISENT SANS JOINTURE (#26586).
 *
 * Prisma joint `user` par une égalité par compte. MongoDB planifie puis évalue
 * cette suite pour chaque document : le temps croît comme le CARRÉ du nombre de
 * membres (2,1 s à 5 000). Au-delà de quelques centaines, les comptes se lisent
 * donc à part, par parts de cent (`read-by-ids.ts`), et rejoignent leur ligne
 * ici. La règle se pose une fois, au client : chaque site écrit sa lecture comme
 * avant et reçoit la même chose. `QUERY_BATCH_SIZE`, le découpage du moteur de
 * Prisma, est sans effet sur MongoDB (mesuré).
 *
 * Une petite conversation garde la jointure, plus rapide qu'une seconde requête.
 * Sa taille ne se sait qu'après l'avoir lue : la première lecture se fait par
 * parts, et une lecture qui s'est révélée courte est retenue. L'oubli coûte deux
 * millisecondes, jamais deux secondes, et ne change pas ce qui est rendu.
 *
 * Ce que la règle ne sait pas rendre à l'identique part tel quel à Prisma : un
 * compte demandé autrement que par `select` ou `include` (`omit`, `where`), les
 * membres demandés à la suite de leur conversation (`findUnique().participants()`),
 * et tout ce qui est dans une transaction, que le client d'origine ne verrait pas.
 * L'ordre des clés d'une ligne n'est pas garanti : `user` peut venir en dernier.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { readByIds } from './read-by-ids';

type Fields = Readonly<Record<string, unknown>>;
type Shape = 'select' | 'include';
type AccountRequest = { readonly asked: Fields; readonly showsMemberKey: boolean; readonly showsAccountId: boolean };
type Split = { readonly query: Fields; readonly account: AccountRequest; readonly filter: Fields };
type Call = {
  readonly operation: string;
  readonly args: Fields | undefined;
  readonly query: (args: unknown) => Promise<unknown>;
  readonly __internalParams?: { readonly transaction?: unknown; readonly dataPath?: readonly string[] };
};

/** Jusqu'à ce nombre de membres, la jointure de Prisma coûte autant ou moins que deux requêtes. */
export const JOINED_MEMBERS = 300;
const REMEMBERED_READS = 5_000;
const LONGEST_READ = 500;

/** Les lectures qui se sont révélées courtes, les plus récentes seulement. */
export function shortReads(limit = REMEMBERED_READS) {
  const short = new Set<string>();
  return {
    has: (read: string): boolean => short.has(read),
    learn: (read: string, members: number): void => {
      short.delete(read);
      if (members > JOINED_MEMBERS || read.length > LONGEST_READ) return;
      short.add(read);
      if (short.size > limit) short.delete(short.values().next().value!);
    },
  };
}
type ShortReads = ReturnType<typeof shortReads>;
const nameOf = (read: unknown): string => JSON.stringify(read, (_key, value: unknown) => (typeof value === 'bigint' ? `${value}` : value));

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);

const without = (row: Fields, key: string): Fields => {
  const { [key]: _left, ...rest } = row;
  return rest;
};

/** `select` ou `include`, quand la demande porte l'un des deux et rien qui retire une colonne. */
const shapeOf = (query: Fields): Shape | null => {
  if (query.omit !== undefined) return null;
  const shapes = (['select', 'include'] as const).filter((shape) => isFields(query[shape]));
  return shapes.length === 1 ? shapes[0]! : null;
};

function accountRequest(user: unknown): Pick<AccountRequest, 'asked' | 'showsAccountId'> | null {
  if (user === true) return { asked: {}, showsAccountId: true };
  const shape = isFields(user) ? shapeOf(user) : null;
  if (!isFields(user) || shape === null || Object.keys(user).some((key) => key !== shape && user[key] !== undefined)) return null;
  const fields = user[shape] as Fields;
  if (!Object.values(fields).some(Boolean)) return null;
  if (shape === 'include') return { asked: { include: fields }, showsAccountId: true };
  return { asked: { select: { ...fields, id: true } }, showsAccountId: fields.id === true };
}

const pageOf = ({ take }: Fields): number => (typeof take === 'number' ? Math.abs(take) : Infinity);

/** La lecture des membres de tant de conversations sans leur compte, et ce qu'il faudra en relire. `null` : à laisser à Prisma. */
function withoutAccounts(members: unknown, conversations = 1): Split | null {
  const shape = isFields(members) ? shapeOf(members) : null;
  if (!isFields(members) || shape === null || pageOf(members) * conversations <= JOINED_MEMBERS) return null;
  const { user, ...own } = members[shape] as Fields;
  const request = accountRequest(user);
  if (request === null) return null;
  const filter = without(members, shape);
  if (shape === 'include') return { query: { ...filter, include: own }, account: { ...request, showsMemberKey: true }, filter };
  return { query: { ...filter, select: { ...own, userId: true } }, account: { ...request, showsMemberKey: own.userId === true }, filter };
}

/** Rend à chaque ligne son compte ; `null` pour un invité, ou un compte qui n'existe plus. */
async function accountsFor(client: PrismaClient, members: readonly Fields[], request: AccountRequest): Promise<(member: Fields) => Fields> {
  const ids = [...new Set(members.flatMap(({ userId }) => (typeof userId === 'string' ? [userId] : [])))];
  const read = (part: string[]) => client.user.findMany({ ...request.asked, where: { id: { in: part } } }) as Promise<readonly Fields[]>;
  const accounts = new Map((await readByIds(ids, read)).map((account) => [account.id, request.showsAccountId ? account : without(account, 'id')]));
  return (member) => {
    const account = accounts.get(member.userId);
    return { ...(request.showsMemberKey ? member : without(member, 'userId')), user: account === undefined ? null : { ...account } };
  };
}

const leftToPrisma = ({ __internalParams }: Call): boolean => __internalParams?.transaction !== undefined || (__internalParams?.dataPath ?? []).length > 0;

const readingMembers = (client: PrismaClient, short: ShortReads) => async (call: Call): Promise<unknown> => {
  const split = leftToPrisma(call) ? null : withoutAccounts(call.args);
  if (split === null) return call.query(call.args);
  const read = nameOf(split.filter);
  const joined = short.has(read);
  const members = (await call.query(joined ? call.args : split.query)) as readonly Fields[];
  short.learn(read, members.length);
  return joined ? members : members.map(await accountsFor(client, members, split.account));
};

type Conversation = Fields & { readonly participants: readonly Fields[] };
const listed = (found: unknown) => (Array.isArray(found) ? found : found === null ? [] : [found]) as readonly Conversation[];

/** Les membres lus PAR leur conversation, une ou plusieurs, ou rendus après l'avoir modifiée. */
const readingConversations = (client: PrismaClient, short: ShortReads) => async (call: Call): Promise<unknown> => {
  const { args, operation } = call;
  const shape = args === undefined || leftToPrisma(call) ? null : shapeOf(args);
  const asked = shape === null ? undefined : (args![shape] as Fields);
  const split = withoutAccounts(asked?.participants, operation === 'findMany' ? pageOf(args!) : 1);
  if (shape === null || split === null) return call.query(args);
  const read = nameOf([without(without(args!, shape), 'data'), split.filter]);
  const joined = short.has(read);
  const found = await call.query(joined ? args : { ...args, [shape]: { ...asked, participants: split.query } });
  const conversations = listed(found);
  const members = conversations.flatMap(({ participants }) => participants);
  short.learn(read, members.length);
  if (joined || conversations.length === 0) return found;
  const withAccount = await accountsFor(client, members, split.account);
  const served = conversations.map((conversation) => ({ ...conversation, participants: conversation.participants.map(withAccount) }));
  return Array.isArray(found) ? served : served[0];
};

/** Le même client, dont les lectures de membres passent par la règle ci-dessus. */
export function accountsReadByParts(client: PrismaClient): PrismaClient {
  const short = shortReads();
  const byConversation = readingConversations(client, short);
  const operations = ['findUnique', 'findUniqueOrThrow', 'findFirst', 'findFirstOrThrow', 'findMany', 'update'];
  return client.$extends({
    name: 'member-accounts-by-parts',
    query: {
      participant: { findMany: readingMembers(client, short) },
      conversation: Object.fromEntries(operations.map((operation) => [operation, byConversation])),
    },
  } as never) as unknown as PrismaClient;
}
