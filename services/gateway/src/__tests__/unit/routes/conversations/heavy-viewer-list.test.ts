/**
 * QUI PARTICIPE À DES CENTAINES DE CONVERSATIONS OUVRE LA MÊME LISTE (#26456).
 *
 * Prisma traduit `in` en une suite d'égalités dans `$expr` : MongoDB planifie et
 * évalue la liste entière pour chaque document lu, et le coût croît comme le
 * CARRÉ du nombre d'identifiants (mesuré : deux mille identifiants, trois
 * secondes de processeur par requête). Les lectures se font donc par parts, et
 * les parts se fondent.
 *
 * Sur un MongoDB réel, par la route : on relève ce que chaque requête compare,
 * et on vérifie que la liste entière se parcourt sans trou, sans doublon et dans
 * l'ordre, exactement comme un tri de toutes les lignes le dirait.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { moteurDeRang } from '../../../helpers/list-rank-engine';
import { registerConversationListRoute } from '../../../../routes/conversations/core-list';
import { registerSearchRoutes } from '../../../../routes/conversations/search';
import { loadRankedConversationPageAcross } from '../../../../routes/conversations/utils/list-rank';

jest.setTimeout(180_000);

const id = (family: number, n: number): string => `${family.toString(16).padStart(4, '0')}${n.toString(16).padStart(20, '0')}`;
const VIEWER = id(1, 1);
const PEER = id(1, 2);
const STRANGER = id(1, 3);
const START = Date.parse('2026-12-01T00:00:00.000Z');
const at = (minutes: number): Date => new Date(START + minutes * 60_000);

const MINE = 250;
/** Le plus long `in` qu'une requête de la liste ait le droit de poser. */
const LONGEST_LIST = 100;

/** Les dates se croisent d'une part à l'autre, une conversation sur trois remonte par son activité, et chaque date sert deux fois. */
const conversations = Array.from({ length: MINE }, (_, n) => {
  const minute = Math.floor(((n * 97) % MINE) / 2);
  return {
    id: id(2, n + 1), identifier: `fil-${n}`, type: n % 4 === 0 ? 'direct' : 'group', title: `Fil ${n}`,
    lastMessageAt: at(minute), updatedAt: at(minute + (n % 5)), firstMessageSentAt: n % 10 === 0 ? null : at(0),
    ...(n % 3 === 0 ? { lastActivityAt: at(minute + 40) } : {}),
  };
});
type Row = typeof conversations[number];
const rankOf = (row: Row): number => Math.max(row.lastMessageAt.getTime(), row.lastActivityAt?.getTime() ?? 0);
const descending = (a: string, b: string): number => (a < b ? 1 : -1);

const membership = (n: number, conversationId: string, userId: string, role = 'member') => ({
  id: id(3, n), conversationId, userId, type: 'user', displayName: `m${n}`, role, permissions: {
    canSendMessages: true, canSendFiles: true, canSendImages: true, canSendVideos: true, canSendAudios: true, canSendLocations: true, canSendLinks: true,
  },
});

/** Le silence d'un fil ne se montre qu'à qui l'a créé : un fil silencieux sur deux est au lecteur. */
const viewerCreated = (n: number): boolean => n % 20 === 0;
/** Dans un fil silencieux créé par l'autre, le lecteur a écrit une ligne que l'autre ne voit pas : elle le lui montre, à cette date. */
const OWN_LINE = { n: 10, at: at(700) };
const visible = conversations
  .map((row, n): Row => (n === OWN_LINE.n ? { ...row, lastMessageAt: OWN_LINE.at, updatedAt: OWN_LINE.at } : row))
  .filter((row, n) => row.firstMessageSentAt !== null || viewerCreated(n) || n === OWN_LINE.n);

/** La plus longue liste d'identifiants qu'une requête compare. */
const longestList = (value: unknown): number => {
  if (Array.isArray(value)) return Math.max(0, ...value.map(longestList));
  if (value === null || typeof value !== 'object' || value instanceof Date) return 0;
  return Math.max(0, ...Object.entries(value).map(([key, inner]) => ((key === 'in' || key === 'notIn') && Array.isArray(inner) ? inner.length : longestList(inner))));
};

describeWithMongod('la liste d’un lecteur de deux cent cinquante conversations', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;
  const asked: Array<{ readonly query: string; readonly longest: number }> = [];

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('grande-liste'));
    await prisma.user.createMany({ data: [VIEWER, PEER, STRANGER].map((userId, n) => ({
      id: userId, username: `personne${n}`, displayName: `Personne ${n}`, firstName: 'P', lastName: String(n),
      email: `p${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr',
    })) as never });
    await prisma.conversation.createMany({ data: [
      ...conversations,
      { id: id(2, 9_001), identifier: 'autrui', type: 'group', title: 'Fil d’autrui', lastMessageAt: at(9_000), updatedAt: at(9_000) },
      { id: id(2, 9_002), identifier: 'salon', type: 'public', title: 'Fil ouvert à tous', lastMessageAt: at(8_000), updatedAt: at(8_000) },
    ] as never });
    await prisma.participant.createMany({ data: [
      ...conversations.flatMap((row, n) => [
        membership(2 * n, row.id, VIEWER, viewerCreated(n) ? 'creator' : 'member'),
        membership(2 * n + 1, row.id, PEER, viewerCreated(n) ? 'member' : 'creator'),
      ]),
      membership(90_001, id(2, 9_001), STRANGER, 'creator'),
      membership(90_002, id(2, 9_002), STRANGER, 'creator'),
    ] as never });

    const ownThread = conversations[OWN_LINE.n].id;
    await prisma.ownConversationClock.create({ data: { id: `${VIEWER}:${ownThread}`, userId: VIEWER, conversationId: ownThread, lineAt: OWN_LINE.at, updatedAt: OWN_LINE.at } });

    const watched = prisma.$extends({ query: { $allModels: { $allOperations: ({ model, operation, args, query }) => {
      asked.push({ query: `${model}.${operation}`, longest: longestList((args as { readonly where?: unknown }).where) });
      return query(args);
    } } } });
    const auth = async (request: { authContext?: unknown }) => {
      request.authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: VIEWER, registeredUser: { id: VIEWER, role: 'USER', systemLanguage: 'fr' } };
    };
    app = Fastify({ logger: false, ajv: { customOptions: { strict: 'log' as const, keywords: ['example'] } } });
    registerConversationListRoute(app as never, watched as never, auth);
    registerSearchRoutes(app as never, watched as never, auth);
    await app.ready();
  });

  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const get = async (url: string) => {
    const reply = await app.inject({ method: 'GET', url });
    expect(reply.statusCode).toBe(200);
    return reply.json() as { readonly data: ReadonlyArray<{ readonly id: string }>; readonly pagination?: { readonly total: number } };
  };

  /** Toutes les pages, bout à bout. */
  const walk = async (next: (seen: readonly string[]) => string, seen: readonly string[] = []): Promise<readonly string[]> => {
    const { data } = await get(next(seen));
    return data.length === 0 ? seen : walk(next, [...seen, ...data.map((row) => row.id)]);
  };

  /** Le fil au message masqué vient en tête : sa place dit que son horloge a compté. */
  const byRank = [...visible].sort((a, b) => rankOf(b) - rankOf(a) || descending(a.id, b.id)).map((row) => row.id);

  it.each([
    ['par décalage', (seen: readonly string[]) => `/conversations?limit=60&offset=${seen.length}`],
    ['par curseur', (seen: readonly string[]) => `/conversations?limit=60${seen.length === 0 ? '' : `&before=${seen[seen.length - 1]}`}`],
  ])('se parcourt entière et dans l’ordre du rang, %s', async (_label, next) => {
    expect(await walk(next)).toEqual(byRank);
  });

  it('se compte entière, et un delta la rend par date de changement', async () => {
    const first = await get('/conversations?limit=60&offset=0');
    expect(first.pagination?.total).toBe(visible.length);

    const since = at(60);
    const changed = visible.filter((row) => row.updatedAt > since)
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime() || -descending(a.id, b.id)).map((row) => row.id);
    expect(changed.length).toBeGreaterThan(100);
    expect(await walk((seen) => `/conversations?limit=60&offset=${seen.length}&updatedSince=${since.toISOString()}`)).toEqual(changed);
  });

  it.each([['un titre', 'Fil'], ['une personne', 'Personne 1']])('se cherche par %s : les cinquante plus récentes', async (label, q) => {
    const byMessage = [...visible].sort((a, b) => b.lastMessageAt.getTime() - a.lastMessageAt.getTime() || -descending(a.id, b.id)).map((row) => row.id);
    const expected = label === 'un titre' ? [id(2, 9_002), ...byMessage] : byMessage;
    expect((await get(`/conversations/search?q=${encodeURIComponent(q)}`)).data.map((row) => row.id)).toEqual(expected.slice(0, 50));
  });

  it('aucune de ces lectures n’a posé une liste de plus de cent identifiants', () => {
    expect(asked.length).toBeGreaterThan(0);
    expect(asked.filter(({ longest }) => longest > LONGEST_LIST)).toEqual([]);
  });
});

/**
 * Le client reprend son prochain delta à la plus tardive des dates REÇUES. Une
 * ligne qui change pendant qu'on lit la page part donc avec la date à laquelle
 * elle a été choisie : servie avec la nouvelle, elle ferait sauter au client un
 * fil d'une autre part, changé entre-temps et absent de cette page.
 */
describe('une ligne qui change entre le choix de la page et sa lecture', () => {
  it('garde la date de son choix, et rend son contenu neuf', async () => {
    const rows = [1, 2].map((n) => ({ id: id(2, n), isActive: true, title: 'ancien', lastMessageAt: at(n), lastActivityAt: null, updatedAt: at(n) }));
    const engine = moteurDeRang(rows);
    const served = await loadRankedConversationPageAcross({
      prisma: engine.prisma as never,
      readRows: async (query) => engine.lire(query).map((row) => ({ ...row, title: 'neuf', updatedAt: at(50) })),
      parts: rows.map((row) => ({ id: { in: [row.id] } })),
      curseur: { genre: 'absent' }, deltaOrder: true, limit: 10, offset: 0,
    });
    expect(served.map(({ title, updatedAt }) => ({ title, updatedAt }))).toEqual([{ title: 'neuf', updatedAt: at(1) }, { title: 'neuf', updatedAt: at(2) }]);
  });
});
