/**
 * LA RECHERCHE SUR LA CARTE DES PUBLICATIONS (#24047) — `q` sur `GET /posts/nearby`
 * (et sur `GET /social/posts?scope=nearby`, témoin de parité dans
 * `social-posts-discovery-scopes.test.ts`).
 *
 * La loi : `q` RESTREINT l'ensemble que la carte sert déjà, il ne l'élargit jamais.
 * Les témoins de ce fichier portent donc sur la REQUÊTE envoyée à Mongo — le double
 * de `$runCommandRaw` ne juge rien — et, pour la loi elle-même, sur un petit monde
 * qui ÉVALUE le `query` de `$geoNear` contre des documents (`matchesRaw`).
 *
 * Ce que ce fichier ne prouve pas : que MongoDB évalue `$regex` comme `matchesRaw`
 * (insensibilité à la casse hors ASCII comprise). Il n'y a pas de MongoDB ici.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../__tests__/helpers/block-raw-read';
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

const mockUndiscoverableAmong = jest.fn<(prisma: unknown, viewerId: string, ids: readonly string[]) => Promise<ReadonlySet<string>>>();
jest.mock('../../../services/profile-discoverability', () => ({
  ...(jest.requireActual('../../../services/profile-discoverability') as object),
  undiscoverableAmong: (prisma: unknown, viewerId: string, ids: readonly string[]) => mockUndiscoverableAmong(prisma, viewerId, ids),
}));

import { registerNearbyRoutes } from '../nearby';

const VIEWER = '68f33afa8ae497b2054c84d7';
const AUTRE = '507f1f77bcf86cd799439022';
const BLOQUE = 'aaaaaaaaaaaaaaaaaaaaaa01';
const CACHE = 'aaaaaaaaaaaaaaaaaaaaaa02';
const PARIS = { lat: 48.8566, lng: 2.3522 };
const BASE_URL = `/posts/nearby?lat=${PARIS.lat}&lng=${PARIS.lng}&radiusKm=50`;

type Command = { pipeline: Array<Record<string, unknown>> };
type RawDoc = Record<string, unknown>;

function auth(userId: string) {
  return async (request: unknown) => {
    (request as Record<string, unknown>)['authContext'] = {
      type: 'registered', registeredUser: { id: userId, username: 'tester' },
      userId, hasFullAccess: true,
    };
  };
}

const valueAt = (doc: RawDoc, path: string): unknown =>
  path.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as RawDoc)[key] : undefined), doc);

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** Évalue le sous-ensemble de requête Mongo que `nearby.ts` compose. Un opérateur inconnu JETTE : il ne devine pas. */
function matchesRaw(doc: RawDoc, query: Record<string, unknown>): boolean {
  return Object.entries(query).every(([key, condition]) => {
    if (key === '$or') return (condition as Array<Record<string, unknown>>).some((sub) => matchesRaw(doc, sub));
    if (key === '$and') return (condition as Array<Record<string, unknown>>).every((sub) => matchesRaw(doc, sub));
    if (key.startsWith('$')) throw new Error(`opérateur de requête non évalué : ${key}`);
    const value = valueAt(doc, key);
    if (condition === null || typeof condition !== 'object') return condition === null ? value === null || value === undefined : value === condition;
    const operators = condition as Record<string, unknown>;
    if ('$oid' in operators) return sameValue(value, operators);
    return Object.entries(operators).every(([operator, operand]) => {
      if (operator === '$exists') return (value !== undefined) === operand;
      if (operator === '$gt') return typeof value === 'string' && value > (operand as { $date: string }).$date;
      if (operator === '$in') return (operand as unknown[]).some((candidate) => sameValue(candidate, value));
      if (operator === '$nin') return !(operand as unknown[]).some((candidate) => sameValue(candidate, value));
      if (operator === '$regex') return typeof value === 'string' && new RegExp(operand as string, (operators.$options as string | undefined) ?? '').test(value);
      if (operator === '$options') return true;
      throw new Error(`opérateur de champ non évalué : ${operator}`);
    });
  });
}

function world(options: {
  docs?: RawDoc[];
  ownRows?: unknown[];
  ownPosts?: Array<Record<string, unknown>>;
  blockedUserIds?: string[];
  authorsMatching?: Array<{ id: string }>;
} = {}) {
  const runCommandRaw = jest.fn(async (command: unknown) => {
    const first = (command as Command).pipeline[0];
    if ('$match' in first) return { cursor: { firstBatch: options.ownRows ?? [] } };
    const query = (first.$geoNear as { query: Record<string, unknown> }).query;
    const elected = (options.docs ?? [])
      .filter((doc) => matchesRaw(doc, query))
      .map((doc, index) => ({ _id: doc._id, distanceMeters: (index + 1) * 100 }));
    // Comme Mongo : `$skip` puis `$limit` s'appliquent AUX ÉLUS de `$geoNear`,
    // dans l'ordre du pipeline — jamais avant l'évaluation du `query`.
    const windowed = (command as Command).pipeline.slice(1).reduce((current, stage) => {
      if ('$skip' in stage) return current.slice(stage.$skip as number);
      if ('$limit' in stage) return current.slice(0, stage.$limit as number);
      return current;
    }, elected);
    return { cursor: { firstBatch: windowed } };
  });
  const postFindMany = jest.fn(async (args: unknown) => {
    const where = (args as { where: { id: { in: string[] }; authorId?: unknown } }).where;
    if (where.authorId === VIEWER) return (options.ownPosts ?? []).filter((post) => where.id.in.includes(post.id as string));
    return where.id.in.map((id) => ({ id, type: 'POST', content: `post ${id}`, authorId: AUTRE }));
  });
  const userFindMany = jest.fn(async (args: unknown) => {
    const where = (args as { where?: Record<string, unknown> }).where ?? {};
    return 'OR' in where ? options.authorsMatching ?? [] : [];
  });
  const user = withBlockRawRead({ findMany: userFindMany, findUnique: jest.fn(async () => ({ blockedUserIds: options.blockedUserIds ?? [] })) });
  return { runCommandRaw, postFindMany, userFindMany, user };
}

async function buildApp(monde: ReturnType<typeof world>) {
  const app = Fastify();
  registerNearbyRoutes(
    app,
    { user: monde.user, $runCommandRaw: monde.runCommandRaw, post: { findMany: monde.postFindMany, aggregateRaw: jest.fn(async () => []) } } as unknown as import('@meeshy/shared/prisma/client').PrismaClient,
    auth(VIEWER),
  );
  await app.ready();
  return app;
}

const geoNearQuery = (monde: ReturnType<typeof world>): Record<string, unknown> => {
  const command = monde.runCommandRaw.mock.calls.map(([sent]) => sent as Command).find((sent) => '$geoNear' in sent.pipeline[0]);
  return (command!.pipeline[0].$geoNear as { query: Record<string, unknown> }).query;
};

const searchLegs = (query: Record<string, unknown>): Array<Record<string, unknown>> =>
  ((query.$and as Array<{ $or: Array<Record<string, unknown>> }>)[0]).$or;

const chercher = async (monde: ReturnType<typeof world>, q: string) =>
  (await buildApp(monde)).inject({ method: 'GET', url: `${BASE_URL}&q=${encodeURIComponent(q)}` });

/** La carte sans `q` : `params` porte `&limit=`/`&cursor=` quand la page compte. */
const carte = async (monde: ReturnType<typeof world>, params = '') =>
  (await buildApp(monde)).inject({ method: 'GET', url: `${BASE_URL}${params}` });

const idsOf = (res: { json: () => { data: Array<{ id: string }> } }) => res.json().data.map((post) => post.id);

const DEMAIN = '2999-01-01T00:00:00.000Z';
const HIER = '2000-01-01T00:00:00.000Z';
const doc = (id: string, over: RawDoc = {}): RawDoc => ({
  _id: { $oid: id }, visibility: 'PUBLIC', authorId: { $oid: AUTRE }, content: 'un café au marché', ...over,
});

mockUndiscoverableAmong.mockImplementation(async () => new Set<string>());

describe('`q` est borné avant toute lecture', () => {
  it('refuse plus de 80 caractères, sans rien demander à la base', async () => {
    const monde = world();
    const res = await chercher(monde, 'a'.repeat(81));

    expect(res.statusCode).toBe(400);
    expect(monde.runCommandRaw).not.toHaveBeenCalled();
    expect(monde.userFindMany).not.toHaveBeenCalled();
  });

  it('refuse un `q` répété (tableau), sans rien demander à la base', async () => {
    const monde = world();
    const res = await (await buildApp(monde)).inject({ method: 'GET', url: `${BASE_URL}&q=a&q=b` });

    expect(res.statusCode).toBe(400);
    expect(monde.runCommandRaw).not.toHaveBeenCalled();
  });

  it('admet 80 caractères', async () => {
    expect((await chercher(world(), 'a'.repeat(80))).statusCode).toBe(200);
  });

  it('un `q` vide ou blanc vaut « pas de recherche » : la requête est celle d\'avant', async () => {
    const sans = world();
    await (await buildApp(sans)).inject({ method: 'GET', url: BASE_URL });
    const blanc = world();
    const res = await chercher(blanc, '   ');

    expect(res.statusCode).toBe(200);
    expect(Object.keys(geoNearQuery(blanc))).toEqual(Object.keys(geoNearQuery(sans)));
    expect(geoNearQuery(blanc)).not.toHaveProperty('$and');
    expect(blanc.userFindMany.mock.calls.every(([args]) => !('OR' in ((args as { where?: object }).where ?? {})))).toBe(true);
  });
});

describe('`q` restreint, il n\'élargit jamais', () => {
  it('garde les gardes d\'avant À CÔTÉ de la recherche : PUBLIC, non supprimé, non expiré', async () => {
    const monde = world();
    await chercher(monde, 'café');
    const query = geoNearQuery(monde);

    expect(query.visibility).toBe('PUBLIC');
    expect(query.deletedAt).toEqual({ $exists: false });
    expect(JSON.stringify(query.$or)).toContain('expiresAt');
    expect(query.$and).toHaveLength(1);
  });

  it('cherche dans le texte, le nom du lieu et la ville d\'origine, sans tenir compte de la casse', async () => {
    const monde = world();
    await chercher(monde, 'Café');

    expect(searchLegs(geoNearQuery(monde))).toEqual([
      { content: { $regex: 'Café', $options: 'i' } },
      { 'metadata.location.name': { $regex: 'Café', $options: 'i' } },
      { originCity: { $regex: 'Café', $options: 'i' } },
    ]);
  });

  it('l\'entrée est un LITTÉRAL : tout métacaractère est échappé avant d\'atteindre `$regex`', async () => {
    const monde = world({ docs: [doc('aaaaaaaaaaaaaaaaaaaaaaaa'), doc('bbbbbbbbbbbbbbbbbbbbbbbb', { content: 'prix .* (soldes) [1] ^$ a|b \\ {2}' })] });
    const tout = await chercher(monde, '.*');

    expect(searchLegs(geoNearQuery(monde))[0]).toEqual({ content: { $regex: '\\.\\*', $options: 'i' } });
    expect(idsOf(tout)).toEqual(['bbbbbbbbbbbbbbbbbbbbbbbb']);

    const hostile = world();
    await chercher(hostile, '(a+)+$ [x] {1} a|b \\ ^ ?');
    expect((searchLegs(geoNearQuery(hostile))[0].content as { $regex: string }).$regex).toBe('\\(a\\+\\)\\+\\$ \\[x\\] \\{1\\} a\\|b \\\\ \\^ \\?');
  });

  it('ne révèle ni un post non PUBLIC d\'autrui, ni un post expiré, ni un supprimé, ni celui d\'un auteur bloqué — même quand leur texte contient `q`', async () => {
    const monde = world({
      blockedUserIds: [BLOQUE],
      docs: [
        doc('aaaaaaaaaaaaaaaaaaaaaaaa', { content: 'Secret de polichinelle' }),
        doc('bbbbbbbbbbbbbbbbbbbbbbbb', { content: 'secret entre amis', visibility: 'FRIENDS' }),
        doc('cccccccccccccccccccccccc', { content: 'secret privé', visibility: 'PRIVATE' }),
        doc('dddddddddddddddddddddddd', { content: 'secret échu', expiresAt: HIER }),
        doc('eeeeeeeeeeeeeeeeeeeeeeee', { content: 'secret retiré', deletedAt: HIER }),
        doc('ffffffffffffffffffffffff', { content: 'secret du bloqué', authorId: { $oid: BLOQUE } }),
        doc('999999999999999999999999', { content: 'secret repartagé', snapshotAuthorId: { $oid: BLOQUE } }),
        doc('111111111111111111111111', { content: 'rien à voir' }),
        doc('222222222222222222222222', { content: 'story au secret', expiresAt: DEMAIN }),
      ],
    });
    const res = await chercher(monde, 'secret');

    expect(idsOf(res)).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa', '222222222222222222222222']);
    expect(res.json().pagination).toEqual({ limit: 20, hasMore: false, nextCursor: null });
  });

  it('l\'auteur bloqué est écarté DANS `$geoNear` quand on cherche : ni la page ni `hasMore` ne disent qu\'il a publié ce texte', async () => {
    const monde = world({ blockedUserIds: [BLOQUE] });
    await chercher(monde, 'secret');
    const query = geoNearQuery(monde) as { authorId: { $nin: unknown[] }; snapshotAuthorId: { $nin: unknown[] } };

    expect(query.authorId.$nin).toEqual([{ $oid: BLOQUE }]);
    expect(query.snapshotAuthorId.$nin).toEqual([{ $oid: BLOQUE }]);
  });

  it('toute réponse de la recherche est un sous-ensemble de la carte sans recherche', async () => {
    const docs = [
      doc('aaaaaaaaaaaaaaaaaaaaaaaa'),
      doc('bbbbbbbbbbbbbbbbbbbbbbbb', { visibility: 'FRIENDS' }),
      doc('cccccccccccccccccccccccc', { content: 'autre chose', originCity: 'Douala' }),
      doc('dddddddddddddddddddddddd', { content: null, metadata: { location: { name: 'Café de Flore' } } }),
    ];
    const carte = idsOf(await (await buildApp(world({ docs }))).inject({ method: 'GET', url: BASE_URL }));

    for (const q of ['café', 'douala', 'a', 'flore', 'FRIENDS', 'PUBLIC']) {
      const trouves = idsOf(await chercher(world({ docs }), q));
      expect(trouves.every((id) => carte.includes(id))).toBe(true);
    }
    expect(idsOf(await chercher(world({ docs }), 'café'))).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa', 'dddddddddddddddddddddddd']);
    expect(idsOf(await chercher(world({ docs }), 'DOUALA'))).toEqual(['cccccccccccccccccccccccc']);
  });
});

describe('sans `q`, l\'auteur séparé est écarté dans `$geoNear`', () => {
  it('la requête `$geoNear` porte `authorId.$nin` et `snapshotAuthorId.$nin` des auteurs séparés', async () => {
    const monde = world({ blockedUserIds: [BLOQUE] });
    const res = await carte(monde);

    expect(res.statusCode).toBe(200);
    const query = geoNearQuery(monde);
    expect(query.authorId).toEqual({ $nin: [{ $oid: BLOQUE }] });
    expect(query.snapshotAuthorId).toEqual({ $nin: [{ $oid: BLOQUE }] });
  });

  it('les séparés en tête ne raccourcissent pas la page : page pleine, `hasMore` juste, page suivante non vide', async () => {
    const monde = world({
      blockedUserIds: [BLOQUE],
      docs: [
        doc('aaaaaaaaaaaaaaaaaaaaaaaa', { authorId: { $oid: BLOQUE } }),
        doc('bbbbbbbbbbbbbbbbbbbbbbbb', { snapshotAuthorId: { $oid: BLOQUE } }),
        doc('cccccccccccccccccccccccc'),
        doc('dddddddddddddddddddddddd'),
        doc('eeeeeeeeeeeeeeeeeeeeeeee'),
      ],
    });

    const premiere = await carte(monde, '&limit=2');
    expect(idsOf(premiere)).toEqual(['cccccccccccccccccccccccc', 'dddddddddddddddddddddddd']);
    expect(premiere.json().pagination).toEqual({ limit: 2, hasMore: true, nextCursor: '2' });

    const suivante = await carte(monde, '&limit=2&cursor=2');
    expect(idsOf(suivante)).toEqual(['eeeeeeeeeeeeeeeeeeeeeeee']);
    expect(suivante.json().pagination).toEqual({ limit: 2, hasMore: false, nextCursor: null });
  });

  it('la copie d\'un auteur séparé est écartée dans `$geoNear` ; copie absente, nulle ou non séparée, elle reste', async () => {
    const monde = world({
      blockedUserIds: [BLOQUE],
      docs: [
        doc('aaaaaaaaaaaaaaaaaaaaaaaa', { snapshotAuthorId: { $oid: BLOQUE } }),
        doc('bbbbbbbbbbbbbbbbbbbbbbbb'),
        doc('cccccccccccccccccccccccc', { snapshotAuthorId: null }),
        doc('dddddddddddddddddddddddd', { snapshotAuthorId: { $oid: AUTRE } }),
      ],
    });
    const res = await carte(monde);

    expect(idsOf(res)).toEqual(['bbbbbbbbbbbbbbbbbbbbbbbb', 'cccccccccccccccccccccccc', 'dddddddddddddddddddddddd']);
    expect(geoNearQuery(monde).snapshotAuthorId).toEqual({ $nin: [{ $oid: BLOQUE }] });
  });

  it('sans auteur séparé, aucune clé `authorId`/`snapshotAuthorId` n\'est ajoutée à la requête', async () => {
    const monde = world({ docs: [doc('aaaaaaaaaaaaaaaaaaaaaaaa')] });
    const res = await carte(monde);

    expect(res.statusCode).toBe(200);
    expect(idsOf(res)).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa']);
    expect(geoNearQuery(monde)).not.toHaveProperty('authorId');
    expect(geoNearQuery(monde)).not.toHaveProperty('snapshotAuthorId');
  });
});

describe('`q` trouve aussi par l\'auteur, sous la loi de découvrabilité', () => {
  it('résout les comptes par pseudo ou nom affiché, bornés, puis les passe en `$in`', async () => {
    const monde = world({ authorsMatching: [{ id: AUTRE }], docs: [doc('aaaaaaaaaaaaaaaaaaaaaaaa', { content: 'sans rapport' })] });
    const res = await chercher(monde, 'Awa');

    const lecture = monde.userFindMany.mock.calls.map(([args]) => args as { where: { OR?: unknown }; select: unknown; take: number }).find((args) => args.where.OR);
    expect(lecture).toEqual({
      where: { OR: [{ username: { contains: 'Awa', mode: 'insensitive' } }, { displayName: { contains: 'Awa', mode: 'insensitive' } }] },
      select: { id: true },
      take: 200,
    });
    expect(searchLegs(geoNearQuery(monde))[3]).toEqual({ authorId: { $in: [{ $oid: AUTRE }] } });
    expect(idsOf(res)).toEqual(['aaaaaaaaaaaaaaaaaaaaaaaa']);
  });

  it('un compte qui ne veut pas être trouvé ne l\'est pas par son nom : ses publications ne sortent que par leur texte', async () => {
    mockUndiscoverableAmong.mockImplementationOnce(async () => new Set([CACHE]));
    const monde = world({
      authorsMatching: [{ id: CACHE }, { id: AUTRE }],
      docs: [doc('aaaaaaaaaaaaaaaaaaaaaaaa', { content: 'sans rapport', authorId: { $oid: CACHE } })],
    });
    const res = await chercher(monde, 'Awa');

    expect(mockUndiscoverableAmong).toHaveBeenLastCalledWith(expect.anything(), VIEWER, [CACHE, AUTRE]);
    expect(searchLegs(geoNearQuery(monde))[3]).toEqual({ authorId: { $in: [{ $oid: AUTRE }] } });
    expect(idsOf(res)).toEqual([]);
  });

  it('aucun compte ne répond au nom : la recherche n\'a pas de branche auteur', async () => {
    const monde = world();
    await chercher(monde, 'Awa');

    expect(searchLegs(geoNearQuery(monde))).toHaveLength(3);
  });
});

describe('`q` s\'applique aussi aux publications posées du lecteur', () => {
  const ownRow = (id: string) => ({ _id: { $oid: id }, type: 'STATUS', metadata: { location: { latitude: 48.858, longitude: 2.2945 } } });
  const MIENNE = 'cccccccccccccccccccccc01';
  const AUTRE_MIENNE = 'cccccccccccccccccccccc02';
  const ownPosts = [
    { id: MIENNE, type: 'STATUS', content: 'au calme', authorId: VIEWER, metadata: { location: { name: 'Jardin du Luxembourg', latitude: 48.858, longitude: 2.2945 } } },
    { id: AUTRE_MIENNE, type: 'POST', content: 'en réunion', authorId: VIEWER, metadata: { location: { name: 'Bureau', latitude: 48.858, longitude: 2.2945 } } },
  ];

  it('ne sert que celles qui contiennent `q` (texte, lieu, ville, auteur)', async () => {
    const monde = () => world({ ownRows: [ownRow(MIENNE), ownRow(AUTRE_MIENNE)], ownPosts });

    expect(idsOf(await chercher(monde(), 'luxembourg'))).toEqual([MIENNE]);
    expect(idsOf(await chercher(monde(), 'RÉUNION'))).toEqual([AUTRE_MIENNE]);
    expect(idsOf(await chercher(monde(), 'introuvable'))).toEqual([]);
    expect(idsOf(await (await buildApp(monde())).inject({ method: 'GET', url: BASE_URL })).sort()).toEqual([MIENNE, AUTRE_MIENNE]);
  });

  it('ne lit toujours que les publications du LECTEUR', async () => {
    const monde = world({ ownRows: [ownRow(MIENNE)], ownPosts });
    await chercher(monde, 'calme');

    const own = monde.postFindMany.mock.calls.map(([args]) => args as { where: { authorId?: unknown } }).find((args) => args.where.authorId !== undefined);
    expect(own?.where.authorId).toBe(VIEWER);
  });
});
