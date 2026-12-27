/**
 * LES MEMBRES D'UNE CONVERSATION ET LEUR COMPTE SE LISENT SANS JOINTURE (#26586).
 *
 * La référence est Prisma NU sur le même vrai MongoDB : la règle posée au client
 * doit rendre exactement la même chose, quelle que soit la sélection.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../__tests__/helpers/mongod-suite';
import { accountsReadByParts, JOINED_MEMBERS, shortReads } from '../prisma-member-accounts';
import { skipEmptyLists } from '../prisma-empty-lists';

jest.setTimeout(120_000);

type Client = ReturnType<typeof realPrisma>;
type Fields = Record<string, unknown>;

const MEMBERS = 350;
const GUESTS = 7;
const idOf = (n: number, kind: string) => `${kind.repeat(12)}${String(n).padStart(12, '0')}`;
const BIG = idOf(1, 'c');
const SMALL = idOf(2, 'c');
const EMPTY = idOf(3, 'c');
/** Un compte supprimé de la base, dont la ligne de participation est restée. */
const GONE = idOf(9_999, 'a');

/** Une suite de nombres rejouable (mulberry32) : le même tirage à chaque passage. */
const drawsFrom = (seed: number) => {
  let state = seed;
  return (limit: number) => {
    state = (state + 0x6d2b79f5) | 0;
    const mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    const drawn = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return Math.floor((((drawn ^ (drawn >>> 14)) >>> 0) / 4_294_967_296) * limit);
  };
};

/** Ce qui est servi, sans l'enveloppe interne que Prisma pose autour d'une colonne calculée. */
const plain = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== 'object' || value === null || value instanceof Date) return value;
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, plain(inner)]));
};

describe('la mémoire des lectures courtes (#26586)', () => {
  it('retient les plus récentes, et oublie une lecture devenue longue', () => {
    const short = shortReads(2);
    ['a', 'b', 'a', 'c'].forEach((read) => short.learn(read, 5));
    expect(['a', 'b', 'c'].map(short.has)).toEqual([true, false, true]);

    short.learn('a', JOINED_MEMBERS + 1);
    expect(short.has('a')).toBe(false);
  });

  it('ne garde pas une lecture trop longue à nommer', () => {
    const short = shortReads();
    const read = 'x'.repeat(10_000);
    short.learn(read, 1);
    expect(short.has(read)).toBe(false);
  });
});

describeWithMongod('les comptes des membres se lisent par parts (#26586)', () => {
  let replicaSet: ReplicaSet;
  let bare: Client;
  /** Un client neuf : il n'a encore retenu la taille d'aucune lecture, donc il lit par parts. */
  let fresh: () => Client;
  let prisma: Client;
  let accountParts: number[];
  let joined: number;

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    const raw = realPrisma(replicaSet.url('comptes'));
    /** Le client de production porte une colonne CALCULÉE sur le compte : elle doit survivre à la règle. */
    bare = raw.$extends({
      result: { user: { avatar: { needs: { avatar: true }, compute: (user: { avatar: string | null }) => (user.avatar?.startsWith('data:') ? null : user.avatar) } } },
    } as never) as unknown as Client;
    /** Prisma joue les extensions dans l'ordre où elles s'ajoutent : le témoin des membres vient donc APRÈS la règle. */
    const watchingAccounts = bare.$extends({
      query: {
        user: {
          findMany: ({ args, query }: { args: { where?: { id?: { in?: string[] } } }; query: (args: unknown) => unknown }) => {
            accountParts.push(args.where?.id?.in?.length ?? -1);
            return query(args);
          },
        },
      },
    } as never) as unknown as Client;
    fresh = () => accountsReadByParts(watchingAccounts).$extends({
      query: {
        participant: {
          findMany: ({ args, query }: { args: { select?: Fields; include?: Fields }; query: (args: unknown) => unknown }) => {
            if (args.select?.user !== undefined || args.include?.user !== undefined) joined += 1;
            return query(args);
          },
        },
      },
    } as never) as unknown as Client;

    await raw.user.createMany({
      data: Array.from({ length: MEMBERS }, (_, n) => ({
        id: idOf(n, 'a'), username: `compte${n}`, email: `compte${n}@example.test`, password: 'x', firstName: `P${n}`, lastName: 'N',
        systemLanguage: n % 3 === 0 ? 'fr' : 'en', regionalLanguage: n % 4 === 0 ? 'es' : 'fr', role: n % 50 === 0 ? 'ADMIN' : 'USER',
        avatar: n % 5 === 0 ? 'data:image/png;base64,AAAA' : `https://exemple.test/${n}.jpg`,
        ...(n % 7 === 0 ? { deviceLocale: 'pt-BR' } : {}),
      })),
    });
    await raw.conversation.createMany({
      data: [BIG, SMALL, EMPTY].map((id, n) => ({ id, identifier: `conversation-${n}`, type: 'group', title: `Groupe ${n}` })),
    });
    const row = (n: number, conversationId: string, userId: string | null) => ({
      id: idOf(n, 'b'), conversationId, type: userId === null ? 'anonymous' : 'user', displayName: `m${n}`, role: n % 60 === 0 ? 'admin' : 'member',
      language: 'fr', permissions: { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true },
      joinedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, n)), isActive: n % 11 !== 0, ...(userId === null ? {} : { userId }),
    });
    await raw.participant.createMany({
      data: [
        ...Array.from({ length: MEMBERS }, (_, n) => row(n, BIG, idOf(n, 'a'))),
        ...Array.from({ length: GUESTS }, (_, n) => row(1_000 + n, BIG, null)),
        row(2_000, BIG, GONE),
        ...Array.from({ length: 12 }, (_, n) => row(3_000 + n, SMALL, idOf(n * 3, 'a'))),
      ] as never,
    });
  });

  beforeEach(() => {
    prisma = fresh();
    accountParts = [];
    joined = 0;
  });

  afterAll(async () => {
    await bare?.$disconnect();
    await replicaSet?.stop();
  });

  const LANGUAGES = { systemLanguage: true, regionalLanguage: true, customDestinationLanguage: true, deviceLocale: true };
  /** Lu deux fois : la seconde sait déjà si la lecture est courte. */
  const same = async (read: (client: Client) => Promise<unknown>) => {
    const [client, expected] = [fresh(), plain(await read(bare))];
    const served = plain(await read(client));
    expect(served).toEqual(expected);
    expect(plain(await read(client))).toEqual(expected);
    return served;
  };

  it('une grande conversation : les mêmes lignes, et jamais plus de cent comptes par requête', async () => {
    const rows = await same((client) => client.participant.findMany({
      where: { conversationId: BIG }, orderBy: { id: 'asc' }, select: { id: true, userId: true, user: { select: LANGUAGES } },
    })) as Array<{ userId: string | null; user: unknown }>;

    expect(rows).toHaveLength(MEMBERS + GUESTS + 1);
    expect(rows.filter(({ user }) => user === null)).toHaveLength(GUESTS + 1);
    expect(joined).toBe(0);
    expect(accountParts).toEqual([100, 100, 100, 51, 100, 100, 100, 51]);
  });

  const readMembers = (client: Client, conversationId: string, where: Fields = {}) =>
    client.participant.findMany({ where: { conversationId, ...where }, select: { id: true, user: { select: { role: true } } } });
  const costOf = async (run: () => Promise<unknown>) => {
    [accountParts, joined] = [[], 0];
    await run();
    return { accountParts, joined };
  };

  it('une petite conversation garde la jointure de Prisma dès que sa taille est connue', async () => {
    expect(await costOf(() => readMembers(prisma, SMALL))).toEqual({ accountParts: [12], joined: 0 });
    expect(await costOf(() => readMembers(prisma, SMALL))).toEqual({ accountParts: [], joined: 1 });
    expect(await costOf(() => readMembers(prisma, SMALL, { isActive: true }))).toEqual({ accountParts: [11], joined: 0 });
  });

  it("une lecture étroite d'une grande conversation ne la fait pas passer pour petite", async () => {
    await readMembers(prisma, BIG, { role: 'admin' });
    expect(await costOf(() => readMembers(prisma, BIG, { role: 'admin' }))).toEqual({ accountParts: [], joined: 1 });
    expect((await costOf(() => readMembers(prisma, BIG))).joined).toBe(0);
  });

  it('une conversation qui grandit ne garde la jointure que le temps de le voir', async () => {
    const GROWING = idOf(4, 'c');
    const permissions = { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true };
    const enter = (from: number, to: number) => bare.participant.createMany({
      data: Array.from({ length: to - from }, (_, n) => ({ id: idOf(5_000 + from + n, 'b'), conversationId: GROWING, userId: idOf(from + n, 'a'), type: 'user', displayName: 'm', language: 'fr', permissions })) as never,
    });
    await bare.conversation.create({ data: { id: GROWING, identifier: 'qui-grandit', type: 'group' } as never });
    await enter(0, 5);
    await readMembers(prisma, GROWING);
    await enter(5, JOINED_MEMBERS + 1);

    expect((await costOf(() => readMembers(prisma, GROWING))).joined).toBe(1);
    expect(await costOf(() => readMembers(prisma, GROWING))).toEqual({ accountParts: [100, 100, 100, 1], joined: 0 });
    await bare.participant.deleteMany({ where: { conversationId: GROWING } });
    await bare.conversation.delete({ where: { id: GROWING } });
  });

  it('une page courte part telle quelle à Prisma', async () => {
    expect(await costOf(() => prisma.participant.findMany({ where: { conversationId: BIG }, take: 20, select: { user: { select: { role: true } } } }))).toEqual({ accountParts: [], joined: 1 });
    expect((await costOf(() => prisma.participant.findMany({ where: { conversationId: BIG }, take: JOINED_MEMBERS + 1, select: { user: { select: { role: true } } } }))).joined).toBe(0);
    expect((await costOf(() => prisma.participant.findMany({ where: { conversationId: BIG }, orderBy: { id: 'asc' }, take: -JOINED_MEMBERS - 1, select: { user: { select: { role: true } } } }))).joined).toBe(0);
    expect((await costOf(() => prisma.conversation.findUnique({ where: { id: BIG }, select: { participants: { take: 20, select: { user: { select: { role: true } } } } } }))).accountParts).toEqual([]);
  });

  it('une lecture filtrée par un grand entier passe', async () => {
    await same((client) => client.participant.findMany({ where: { conversationId: SMALL, user: { gameRevision: 5n } }, select: { id: true, user: { select: { role: true } } } }));
  });

  it("ce que l'appelant n'a pas demandé ne paraît pas : ni la clé du compte, ni son identifiant", async () => {
    const [row] = await prisma.participant.findMany({ where: { conversationId: SMALL }, select: { displayName: true, user: { select: { username: true } } } });

    expect(Object.keys(row!).sort()).toEqual(['displayName', 'user']);
    expect(Object.keys(row!.user!)).toEqual(['username']);
  });

  it.each<readonly [string, Fields]>([
    ['le compte seul', { select: { user: { select: { role: true } } } }],
    ['le compte entier, par `select`', { select: { id: true, user: true } }],
    ['le compte entier, par `include`', { include: { user: true } }],
    ['un compte étroit, par `include`', { include: { user: { select: { avatar: true, username: true } } } }],
    ['un compte et ses propres relations', { select: { user: { include: { userPreferences: true } } } }],
    ['un compte filtré', { where: { conversationId: BIG, user: { role: 'ADMIN' } }, select: { id: true, user: { select: { role: true } } } }],
    ['une page', { select: { id: true, user: { select: { username: true } } }, skip: 30, take: 25 }],
    ['une page par curseur', { select: { id: true, user: { select: { username: true } } }, cursor: { id: idOf(40, 'b') }, skip: 1, take: 5 }],
    ['sans doublon', { select: { role: true, user: { select: { role: true } } }, distinct: ['role'] }],
    ['le compte refusé', { select: { id: true, user: false } }],
    ['sans compte', { select: { id: true, conversation: { select: { title: true } } } }],
    ['la ligne entière', {}],
    ['une colonne retirée', { omit: { permissions: true }, include: { user: { select: { username: true } } } }],
    ['la clé du compte retirée', { omit: { userId: true }, include: { user: { select: { username: true } } } }],
    ['une colonne retirée du compte, relations comprises', { select: { id: true, user: { omit: { password: true }, include: { userPreferences: true } } } }],
    ['une colonne retirée du compte', { select: { id: true, user: { omit: { password: true } } } }],
    ['un compte lu sous condition', { select: { id: true, user: { where: { role: 'ADMIN' }, select: { username: true } } } }],
    ['des invités seulement', { where: { conversationId: BIG, userId: null }, select: { id: true, user: { select: { role: true } } } }],
    ['personne', { where: { conversationId: EMPTY }, select: { id: true, user: { select: { role: true } } } }],
  ])('%s : comme Prisma', async (_label, query) => {
    await same((client) => client.participant.findMany({ where: { conversationId: BIG }, orderBy: { id: 'asc' }, ...query } as never));
  });

  it("la colonne calculée du compte est servie comme sans la règle", async () => {
    const rows = await same((client) => client.participant.findMany({
      where: { conversationId: BIG, userId: { in: [idOf(5, 'a'), idOf(6, 'a')] } }, orderBy: { id: 'asc' }, select: { user: { select: { avatar: true } } },
    }));

    expect(rows).toEqual([{ user: { avatar: null } }, { user: { avatar: 'https://exemple.test/6.jpg' } }]);
  });

  it.each<readonly [string, (client: Client, query: Fields) => Promise<unknown>]>([
    ['findUnique', (client, query) => client.conversation.findUnique({ where: { id: BIG }, ...query } as never)],
    ['findUniqueOrThrow', (client, query) => client.conversation.findUniqueOrThrow({ where: { id: BIG }, ...query } as never)],
    ['findFirst', (client, query) => client.conversation.findFirst({ where: { title: 'Groupe 0' }, ...query } as never)],
    ['findMany', (client, query) => client.conversation.findMany({ orderBy: { id: 'asc' }, ...query } as never)],
    ['findUnique sans résultat', (client, query) => client.conversation.findUnique({ where: { id: idOf(77, 'c') }, ...query } as never)],
  ])("les membres lus par leur conversation, %s", async (_label, read) => {
    const participants = { where: { isActive: true }, orderBy: { id: 'asc' }, select: { userId: true, user: { select: { isActive: true, deletedAt: true } } } };
    await same((client) => read(client, { select: { id: true, title: true, participants } }));
    expect(Math.max(0, ...accountParts)).toBeLessThanOrEqual(100);
    await same((client) => read(client, { include: { participants: { ...participants, select: undefined, include: { user: true } } } }));
    await same((client) => read(client, { select: { title: true, participants: true } }));
    await same((client) => read(client, { select: { participants: { ...participants, select: { user: { where: { role: 'ADMIN' }, select: { username: true } } } } } }));
    await same((client) => read(client, { select: { participants: { orderBy: { id: 'asc' }, take: 3, select: { user: { select: { username: true } } } }, _count: { select: { participants: true } } } }));
  });

  it('la lecture par la conversation ne joint plus : les comptes de tous ses membres partent ensemble', async () => {
    const read = () => prisma.conversation.findMany({ select: { participants: { select: { user: { select: { role: true } } } } } });

    expect((await costOf(read)).accountParts).toEqual([100, 100, 100, 51]);
    expect((await costOf(read)).accountParts).toEqual([100, 100, 100, 51]);
  });

  it('une page de membres compte autant de fois que de conversations lues', async () => {
    const page = (take: number, members: number) => () => prisma.conversation.findMany({
      take, orderBy: { id: 'asc' }, select: { participants: { take: members, orderBy: { id: 'asc' }, select: { user: { select: { role: true } } } } },
    });

    expect((await costOf(page(3, 100))).accountParts).toEqual([]);
    expect((await costOf(page(4, 100))).accountParts).toEqual([100]);
    await same((client) => client.conversation.findMany({ take: -2, orderBy: { id: 'asc' }, select: { participants: { take: 200, orderBy: { id: 'asc' }, select: { user: { select: { role: true } } } } } }));
  });

  it("une modification qui rend les membres suit la même règle, et ne s'écrit qu'une fois", async () => {
    const include = { participants: { orderBy: { id: 'asc' as const }, include: { user: { select: { username: true, avatar: true } } } } };
    const rename = (client: Client, id: string, description = 'la même') => client.conversation.update({ where: { id }, data: { description, memberCount: { increment: 1 }, updatedAt: new Date(0) }, include });
    const expected = plain(await rename(bare, BIG)) as { memberCount: number };

    const cost = await costOf(async () => expect(plain(await rename(prisma, BIG))).toEqual({ ...expected, memberCount: expected.memberCount + 1 }));
    expect(cost.accountParts).toEqual([100, 100, 100, 51]);
    expect((await costOf(() => rename(prisma, SMALL))).accountParts).toEqual([12]);
    // Sa taille est connue par la conversation, jamais par ce qui s'y écrit.
    expect((await costOf(() => rename(prisma, SMALL, 'une autre'))).accountParts).toEqual([]);
    expect(await bare.conversation.findUnique({ where: { id: SMALL }, select: { memberCount: true } })).toEqual({ memberCount: 2 });
    await expect(rename(prisma, idOf(77, 'c'))).rejects.toMatchObject({ code: 'P2025' });
  });

  it.each([BIG, SMALL])('les membres demandés à la suite de leur conversation : comme Prisma', async (id) => {
    await same((client) => client.conversation.findUnique({ where: { id } }).participants({ orderBy: { id: 'asc' }, select: { id: true, user: { select: { username: true } } } }));
  });

  it("deux lignes d'un même compte n'en partagent pas l'objet : retoucher une colonne de l'une laisse l'autre intacte", async () => {
    const [first, second] = await prisma.participant.findMany({ where: { userId: idOf(3, 'a') }, orderBy: { id: 'asc' }, select: { user: { select: { username: true } } } });
    first!.user!.username = 'retouché';

    expect(second!.user!.username).toBe('compte3');
  });

  it('une petite conversation lue avec ses membres garde aussi la jointure, sans la donner à une grande', async () => {
    const read = (id: string) => () => prisma.conversation.findUnique({ where: { id }, select: { participants: { select: { user: { select: { role: true } } } } } });

    expect((await costOf(read(SMALL))).accountParts).toEqual([12]);
    expect((await costOf(read(SMALL))).accountParts).toEqual([]);
    expect((await costOf(read(BIG))).accountParts).toEqual([100, 100, 100, 51]);
  });

  it('cent cinquante sélections tirées au hasard rendent toutes la même chose', async () => {
    const draw = drawsFrom(26_586);
    const some = (names: readonly string[]) => Object.fromEntries(names.filter(() => draw(2) === 1).map((name) => [name, true]));
    const accountOf = (): unknown => {
      const fields = { username: true, ...some(['id', 'role', 'avatar', 'systemLanguage', 'deviceLocale', 'isActive']) };
      return [true, { select: fields }, { select: fields }, { include: { userPreferences: true } }, false][draw(5)];
    };
    const membersOf = (): Fields => {
      const page = draw(3) === 0 ? { take: [1, 120, JOINED_MEMBERS + 1 + draw(60)][draw(3)], skip: draw(40) } : {};
      const where = [{}, { isActive: true }, { userId: null }, { role: 'admin' }, { user: { role: 'ADMIN' } }][draw(5)];
      const shape = draw(3) === 0
        ? { include: { user: accountOf() } }
        : { select: { displayName: true, ...some(['id', 'userId', 'role', 'joinedAt', 'shareLinkId']), user: accountOf() } };
      return { where, orderBy: { id: draw(2) === 0 ? 'asc' : 'desc' }, ...page, ...shape };
    };
    for (let round = 0; round < 150; round += 1) {
      const members = membersOf();
      if (draw(2) === 0) await same((client) => client.participant.findMany(members as never));
      else await same((client) => client.conversation.findMany({ orderBy: { id: 'asc' }, select: { title: true, participants: members } } as never));
    }
  });

  it("dans une transaction, un compte écrit par elle est lu par elle", async () => {
    const [id, member] = [idOf(8_000, 'a'), idOf(8_000, 'b')];
    const read = async (client: Client) => client.participant.findMany({ where: { id: member }, select: { id: true, user: { select: { username: true } } } });
    const undone = new Error('annulée exprès');
    let inside: unknown;

    await expect(prisma.$transaction(async (tx) => {
      await tx.user.create({ data: { id, username: 'neuf', email: 'neuf@example.test', password: 'x', firstName: 'N', lastName: 'F' } as never });
      await tx.participant.create({ data: { id: member, conversationId: SMALL, userId: id, type: 'user', displayName: 'neuf', language: 'fr', permissions: { canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true } } as never });
      inside = await read(tx as unknown as Client);
      throw undone;
    })).rejects.toBe(undone);

    expect(inside).toEqual([{ id: member, user: { username: 'neuf' } }]);
  });

  it('dans un lot `$transaction([...])`, comme Prisma', async () => {
    const lot = (client: Client) => client.$transaction([
      client.participant.findMany({ where: { conversationId: SMALL }, orderBy: { id: 'asc' }, select: { id: true, user: { select: { username: true } } } }),
      client.participant.count({ where: { conversationId: SMALL } }),
    ]);
    await same(lot);
  });

  it('une sélection fausse est refusée comme par Prisma', async () => {
    const wrong = (client: Client) => client.participant.findMany({ select: { id: true, user: { select: { inconnue: true } } } } as never);

    await expect(wrong(prisma)).rejects.toThrow('Unknown field `inconnue`');

    const nothing = (client: Client) => client.participant.findMany({ where: { conversationId: SMALL }, select: { user: { select: { username: false } } } });
    await expect(nothing(prisma)).rejects.toThrow('at least one truthy value');

    const both = (client: Client) => client.participant.findMany({ select: { user: { select: { username: true }, include: { userPreferences: true } } } } as never);
    await expect(both(prisma)).rejects.toThrow('Please either use `include` or `select`');
  });

  it('elle se compose avec la règle des listes vides', async () => {
    const both = accountsReadByParts(skipEmptyLists(bare));
    const read = (client: Client) => client.participant.findMany({ where: { conversationId: BIG, id: { in: [] } }, select: { id: true, user: { select: { role: true } } } });

    expect(await read(both)).toEqual([]);
  });
});
