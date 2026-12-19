/**
 * GET /social/posts?scope={hashtag,sound,nearby} — #4346.
 *
 * Les trois dernières listes de posts (hashtag, proximité, son) rejoignent
 * l'union discriminée de #4149. Contrairement aux huit scopes couverts par
 * `social-posts-scope.test.ts` (qui mocke `PostFeedService` en entier),
 * `hashtag`/`nearby`/`sound` parlent DIRECTEMENT à Prisma (`hashtag.ts` /
 * `nearby.ts` / `sounds.ts`) — d'où un double de CLIENT Prisma plutôt qu'un
 * mock de service.
 *
 * L'app de test monte les QUATRE registrars (feed + hashtag + nearby +
 * sounds) sur la MÊME instance Fastify, exactement comme `routes/posts/
 * index.ts` en production — condition nécessaire pour que le témoin de
 * PARITÉ appelle réellement les DEUX adresses (historique et `scope=…`)
 * contre le MÊME état, et traverse le VRAI sérialiseur (`app.inject()`,
 * jamais un double du handler).
 *
 * @jest-environment node
 */

import { describe, it, expect, jest, beforeEach } from '@jest/globals';
import Fastify, { FastifyInstance, FastifyRequest } from 'fastify';

// ─── Double CacheStore — sert `PostFeedService` (construit par
//     `registerFeedRoutes`, jamais exercé ici) ET `verifierPlafondDecouverteScope`
//     (nearby.ts), qui lit `getCacheStore().getNativeClient()`. ───────────────

const mockGetNativeClient = jest.fn<any>();
jest.mock('../../../../services/CacheStore', () => ({
  getCacheStore: () => ({ getNativeClient: () => mockGetNativeClient() }),
}));

/** Même double que `social-write-rate-limit.test.ts` (#4147) — un contrat,
 * pas une implémentation : INCR/PEXPIRE/PTTL en mémoire, suffisant pour
 * exercer `checkSharedRateLimit` sans Redis réel. */
function makeFakeRedis() {
  const rows = new Map<string, { count: number; expiresAt: number | null }>();
  return {
    async incr(key: string) {
      const now = Date.now();
      const row = rows.get(key);
      if (!row || (row.expiresAt !== null && row.expiresAt <= now)) {
        rows.set(key, { count: 1, expiresAt: null });
        return 1;
      }
      row.count += 1;
      return row.count;
    },
    async pexpire(key: string, ms: number) {
      const row = rows.get(key);
      if (!row) return 0;
      row.expiresAt = Date.now() + ms;
      return 1;
    },
    async pttl(key: string) {
      const row = rows.get(key);
      if (!row) return -2;
      if (row.expiresAt === null) return -1;
      return Math.max(0, row.expiresAt - Date.now());
    },
  };
}

// ─── Import after mocks ───────────────────────────────────────────────────────

import { registerFeedRoutes } from '../../../../routes/posts/feed';
import { registerHashtagRoutes } from '../../../../routes/posts/hashtag';
import { registerNearbyRoutes } from '../../../../routes/posts/nearby';
import { registerSoundRoutes } from '../../../../routes/posts/sounds';

// ─── Double Prisma minimal — interprète les `where` réellement composés par
//     hashtag.ts / nearby.ts / sounds.ts contre un jeu de posts en mémoire.
//     Ce n'est PAS une réimplémentation du handler (interdit, CLAUDE.md § Tests) :
//     c'est un filtre GÉNÉRIQUE sur des clés Prisma connues (id/authorId/type/
//     visibility/deletedAt in/OR), suffisant pour que le gate d'audience des
//     TROIS loaders (partagé avec leur route historique) soit réellement
//     EXERCÉ par ce témoin plutôt que court-circuité par un mock qui rend
//     toujours la même chose. ───────────────────────────────────────────────

type FakePost = {
  id: string;
  authorId: string;
  visibility: string;
  type: string;
  deletedAt: Date | null;
  content?: string;
  createdAt: Date;
  likeCount?: number;
  viewCount?: number;
};

function matchesWhere(post: FakePost, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, val]) => {
    if (key === 'OR') {
      return (val as Array<Record<string, unknown>>).some((sub) => matchesWhere(post, sub));
    }
    if (key === 'id' || key === 'authorId' || key === 'type') {
      const field = key === 'id' ? post.id : key === 'authorId' ? post.authorId : post.type;
      const v = val as { in?: string[] } | string;
      return typeof v === 'object' && v !== null && 'in' in v ? (v.in ?? []).includes(field) : field === v;
    }
    if (key === 'visibility') return post.visibility === val;
    if (key === 'deletedAt') return post.deletedAt === null;
    // `expiresAt` et le reste : non exercés par ces témoins (aucune fixture
    // n'y est expirée) — traités comme toujours satisfaits plutôt que
    // devinés, pour ne pas prétendre couvrir ce qu'on ne teste pas.
    return true;
  });
}

function makePrismaDouble(opts: {
  posts?: FakePost[];
  hashtagByTag?: Map<string, { id: string }>;
  linksByHashtagId?: Map<string, Array<{ postId: string }>>;
  usagesBySoundId?: Map<string, Array<{ postId: string; createdAt: Date }>>;
  runCommandRawResult?: { cursor: { firstBatch: Array<{ _id: string; distanceMeters: number }> } };
} = {}) {
  const posts = opts.posts ?? [];
  return {
    hashtag: {
      findUnique: jest.fn(async ({ where }: any) => opts.hashtagByTag?.get(where.tag) ?? null),
    },
    postHashtag: {
      // `skip` et `take` sont HONORÉS : un double qui les ignore rend la
      // collection entière à chaque appel, et aucun témoin de pagination ne
      // peut alors tomber — il mesure le double, pas la requête (#4339).
      findMany: jest.fn(async ({ where, skip, take }: any) => {
        const tous = opts.linksByHashtagId?.get(where.hashtagId) ?? [];
        const depuis = typeof skip === 'number' ? skip : 0;
        return typeof take === 'number' ? tous.slice(depuis, depuis + take) : tous.slice(depuis);
      }),
    },
    // #16894 — les deux lectures du blocage (`getBlockRelatedUserIds`) : personne ici.
    user: { findMany: jest.fn(async () => []), findUnique: jest.fn(async () => ({ blockedUserIds: [] })) },
    communityMember: {
      // Aucun scénario de ce fichier n'exige de co-membre de communauté —
      // l'audience PUBLIC + auteur suffit à prouver le gate.
      findMany: jest.fn(async () => []),
    },
    post: {
      findMany: jest.fn(async ({ where }: any) => posts.filter((p) => matchesWhere(p, where))),
    },
    // L'état du lecteur (#7396) : aucun scénario de ce fichier n'aime ni
    // n'enregistre — `hashtag-viewer-state.test.ts` porte ces témoins.
    postReaction: { findMany: jest.fn(async () => []) },
    postBookmark: { findMany: jest.fn(async () => []) },
    soundUsage: {
      // `take` et le curseur `createdAt.lt` sont HONORÉS, pour la raison
      // donnée sur `postHashtag` ci-dessus. La collection de test est déjà
      // triée par `createdAt` décroissant, comme la requête réelle.
      findMany: jest.fn(async ({ where, take }: any) => {
        const tous = opts.usagesBySoundId?.get(where.soundId) ?? [];
        const borne = where?.createdAt?.lt as Date | undefined;
        const apresCurseur = borne
          ? tous.filter((u: any) => new Date(u.createdAt).getTime() < new Date(borne).getTime())
          : tous;
        return typeof take === 'number' ? apresCurseur.slice(0, take) : apresCurseur;
      }),
    },
    $runCommandRaw: jest.fn(async () => opts.runCommandRawResult ?? { cursor: { firstBatch: [] } }),
  };
}

// ─── Fixtures partagées ────────────────────────────────────────────────────

const VIEWER_ID = '507f1f77bcf86cd799439011';
const OTHER_USER_ID = '507f1f77bcf86cd799439022';
const NOW = new Date('2026-08-30T00:00:00.000Z');

const PUBLIC_POST_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const FRIENDS_POST_ID = 'bbbbbbbbbbbbbbbbbbbbbbbb'; // hors audience du viewer
const OWN_POST_ID = 'cccccccccccccccccccccccc'; // FRIENDS mais auteur = viewer

function makeFixturePosts(): FakePost[] {
  return [
    { id: PUBLIC_POST_ID, authorId: OTHER_USER_ID, visibility: 'PUBLIC', type: 'POST', deletedAt: null, content: 'public', createdAt: NOW, likeCount: 0, viewCount: 0 },
    { id: FRIENDS_POST_ID, authorId: OTHER_USER_ID, visibility: 'FRIENDS', type: 'POST', deletedAt: null, content: 'friends-only', createdAt: NOW, likeCount: 0, viewCount: 0 },
    { id: OWN_POST_ID, authorId: VIEWER_ID, visibility: 'FRIENDS', type: 'POST', deletedAt: null, content: 'mine', createdAt: NOW, likeCount: 0, viewCount: 0 },
  ];
}

// ─── Harnais HTTP — monte les QUATRE registrars, comme routes/posts/index.ts ──

function makePreValidationAuth(opts: { authenticated: boolean; defaultUserId: string }) {
  return async (req: FastifyRequest) => {
    if (!opts.authenticated) {
      (req as any).authContext = null;
      return;
    }
    const userId = (req.headers['x-test-user-id'] as string) || opts.defaultUserId;
    (req as any).authContext = {
      type: 'user',
      isAuthenticated: true,
      userId,
      registeredUser: { id: userId, role: 'USER' },
    };
  };
}

async function buildApp(
  prismaOpts: Parameters<typeof makePrismaDouble>[0] = {},
  authOpts: { authenticated?: boolean; defaultUserId?: string } = {},
): Promise<{ app: FastifyInstance; prisma: ReturnType<typeof makePrismaDouble> }> {
  const { authenticated = true, defaultUserId = VIEWER_ID } = authOpts;
  const app = Fastify({ logger: false });
  const prisma = makePrismaDouble(prismaOpts);
  const auth = makePreValidationAuth({ authenticated, defaultUserId });

  registerFeedRoutes(app, prisma as any, auth, auth);
  registerHashtagRoutes(app, prisma as any, auth);
  registerNearbyRoutes(app, prisma as any, auth);
  registerSoundRoutes(app, prisma as any, auth);
  await app.ready();
  return { app, prisma };
}

/**
 * `meta.feedRequestId` (#10501) est tiré au hasard à CHAQUE requête : deux
 * réponses ne le partagent jamais. Les témoins de parité et d'absence
 * d'oracle comparent tout le reste, clé à clé.
 */
function sansIdentifiantDePage(body: Record<string, unknown>): Record<string, unknown> {
  const { meta, ...reste } = body;
  const { feedRequestId: _identifiant, ...autreMeta } = (meta ?? {}) as Record<string, unknown>;
  return { ...reste, autreMeta };
}

beforeEach(() => {
  mockGetNativeClient.mockReset();
  mockGetNativeClient.mockReturnValue(makeFakeRedis());
});

// ─── Auth requise sur les trois — comme les six autres (#4346) ───────────────

describe('scope=hashtag/sound/nearby — auth requise, comme les six alias qui ne sont pas author/community', () => {
  it('401 sans authentification, sur les trois adresses', async () => {
    const { app } = await buildApp(
      { posts: makeFixturePosts(), hashtagByTag: new Map([['music', { id: 'h1' }]]) },
      { authenticated: false },
    );
    for (const url of [
      '/social/posts?scope=hashtag&tag=music',
      `/social/posts?scope=sound&soundId=${PUBLIC_POST_ID}`,
      '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5',
    ]) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(401);
    }
    await app.close();
  });
});

// ─── scope=hashtag ────────────────────────────────────────────────────────

describe('scope=hashtag — #4346', () => {
  it("l'identifiant tag absent ou vide rend 400 (comme authorId/communityId)", async () => {
    const { app } = await buildApp();
    const sansTag = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag' });
    expect(sansTag.statusCode).toBe(400);
    const tagVide = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag&tag=' });
    expect(tagVide.statusCode).toBe(400);
    await app.close();
  });

  it('rend une réponse IDENTIQUE, clé à clé, à GET /posts/hashtag/:tag — y compris le gate d\'audience (le post FRIENDS d\'un tiers est exclu, le PUBLIC et le sien propre entrent)', async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      hashtagByTag: new Map([['music', { id: 'h1' }]]),
      linksByHashtagId: new Map([
        ['h1', [{ postId: PUBLIC_POST_ID }, { postId: FRIENDS_POST_ID }, { postId: OWN_POST_ID }]],
      ]),
    });

    const historique = await app.inject({ method: 'GET', url: '/posts/hashtag/music' });
    const scope = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag&tag=music' });

    expect(historique.statusCode).toBe(200);
    expect(scope.statusCode).toBe(200);
    expect(sansIdentifiantDePage(scope.json())).toEqual(sansIdentifiantDePage(historique.json()));

    // Le gate d'audience a bien opéré : deux posts sur trois, le FRIENDS
    // d'autrui absent — sinon la comparaison ci-dessus ne prouverait rien.
    const ids = historique.json().data.map((p: any) => p.id);
    expect(ids.sort()).toEqual([OWN_POST_ID, PUBLIC_POST_ID].sort());
    expect(ids).not.toContain(FRIENDS_POST_ID);

    await app.close();
  });

  it('un tag INCONNU et un tag existant dont l\'unique post est HORS AUDIENCE rendent exactement la même page vide — aucun oracle d\'existence (#4146)', async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      hashtagByTag: new Map([['friends-only-tag', { id: 'h2' }]]),
      linksByHashtagId: new Map([['h2', [{ postId: FRIENDS_POST_ID }]]]),
    });

    const inconnu = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag&tag=does-not-exist' });
    const horsAudience = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag&tag=friends-only-tag' });

    expect(inconnu.statusCode).toBe(200);
    expect(horsAudience.statusCode).toBe(200);
    expect(sansIdentifiantDePage(inconnu.json())).toEqual(sansIdentifiantDePage(horsAudience.json()));
    expect(inconnu.json().data).toEqual([]);
    expect(inconnu.json().pagination).toEqual({ limit: 20, hasMore: false, nextCursor: null });

    await app.close();
  });
});

/**
 * #4339, critère 3 de #4149 : `hasMore` se calcule APRÈS le filtrage
 * d'audience.
 *
 * Ces deux témoins sont écrits sur un cas où **filtré ≠ non filtré** —
 * c'est-à-dire là où la version fautive et la version juste rendent des
 * verdicts DIFFÉRENTS. Sur un tag dont tous les posts sont visibles, les deux
 * s'accordent, et un témoin écrit là ne peut pas tomber.
 */
describe('scope=hashtag — `hasMore` compte les posts SERVIS, jamais les liens lus (#4339)', () => {
  const AUTRES_LIENS = Array.from({ length: 20 }, (_, i) => ({ postId: `zz${String(i).padStart(22, '0')}` }));

  it("vingt-trois liens dont trois posts visibles rendent trois posts et hasMore FAUX — pas une fin de fil annoncée à tort", async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      hashtagByTag: new Map([['music', { id: 'h1' }]]),
      linksByHashtagId: new Map([
        ['h1', [
          ...AUTRES_LIENS,
          { postId: PUBLIC_POST_ID },
          { postId: FRIENDS_POST_ID },
          { postId: OWN_POST_ID },
        ]],
      ]),
    });

    const res = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag&tag=music&limit=20' });
    expect(res.statusCode).toBe(200);
    const { data, pagination } = res.json();

    // Les vingt premiers liens pointent des posts inexistants pour ce lecteur :
    // l'ancienne forme lisait `limit + 1` LIENS, n'en voyait aucun de visible,
    // et rendait une page VIDE avec `hasMore: true`.
    expect(data.map((p: any) => p.id).sort()).toEqual([OWN_POST_ID, PUBLIC_POST_ID].sort());
    expect(pagination.hasMore).toBe(false);
    expect(pagination.nextCursor).toBeNull();

    await app.close();
  });

  it('une page de deux se remplit à travers vingt liens filtrés, et son curseur pointe le lien SUIVANT le dernier post servi', async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      hashtagByTag: new Map([['music', { id: 'h1' }]]),
      linksByHashtagId: new Map([
        ['h1', [
          ...AUTRES_LIENS,
          { postId: PUBLIC_POST_ID },
          { postId: OWN_POST_ID },
        ]],
      ]),
    });

    const res = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtag&tag=music&limit=1' });
    expect(res.statusCode).toBe(200);
    const { data, pagination } = res.json();

    expect(data).toHaveLength(1);
    expect(data[0].id).toBe(PUBLIC_POST_ID);
    expect(pagination.hasMore).toBe(true);
    // 20 liens filtrés + le lien servi ⇒ le suivant est le 21e (index 21).
    // Un curseur posé à `cursor + limit` (l'ancienne forme) vaudrait 1 et
    // rejouerait vingt liens déjà balayés à chaque page.
    expect(pagination.nextCursor).toBe('21');

    const suite = await app.inject({
      method: 'GET',
      url: `/social/posts?scope=hashtag&tag=music&limit=1&cursor=${pagination.nextCursor}`,
    });
    expect(suite.json().data.map((p: any) => p.id)).toEqual([OWN_POST_ID]);

    await app.close();
  });
});

// ─── scope=sound ──────────────────────────────────────────────────────────

describe('scope=sound — #4346', () => {
  const SOUND_ID = 'dddddddddddddddddddddddd';
  const UNUSED_SOUND_ID = 'eeeeeeeeeeeeeeeeeeeeeeee';

  it("l'identifiant soundId absent ou vide rend 400", async () => {
    const { app } = await buildApp();
    const sansId = await app.inject({ method: 'GET', url: '/social/posts?scope=sound' });
    expect(sansId.statusCode).toBe(400);
    const idVide = await app.inject({ method: 'GET', url: '/social/posts?scope=sound&soundId=' });
    expect(idVide.statusCode).toBe(400);
    await app.close();
  });

  it("un soundId MALFORMÉ (pas un ObjectId) rend 400 sur les DEUX adresses — même garde partagée, jamais recopiée", async () => {
    const { app } = await buildApp();
    const historique = await app.inject({ method: 'GET', url: '/sounds/not-an-object-id/posts' });
    const scope = await app.inject({ method: 'GET', url: '/social/posts?scope=sound&soundId=not-an-object-id' });
    expect(historique.statusCode).toBe(400);
    expect(scope.statusCode).toBe(400);
    await app.close();
  });

  it('rend une réponse IDENTIQUE, clé à clé, à GET /sounds/:id/posts — le post FRIENDS d\'un tiers est exclu, le PUBLIC entre (le sien propre AUSSI, faute de visibilité PUBLIC — sans exception auteur sur cette route)', async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      usagesBySoundId: new Map([
        [SOUND_ID, [
          { postId: PUBLIC_POST_ID, createdAt: NOW },
          { postId: FRIENDS_POST_ID, createdAt: NOW },
          { postId: OWN_POST_ID, createdAt: NOW },
        ]],
      ]),
    });

    const historique = await app.inject({ method: 'GET', url: `/sounds/${SOUND_ID}/posts` });
    const scope = await app.inject({ method: 'GET', url: `/social/posts?scope=sound&soundId=${SOUND_ID}` });

    expect(historique.statusCode).toBe(200);
    expect(scope.statusCode).toBe(200);
    expect(sansIdentifiantDePage(scope.json())).toEqual(sansIdentifiantDePage(historique.json()));

    const ids = historique.json().data.map((p: any) => p.id);
    expect(ids).toEqual([PUBLIC_POST_ID]);

    await app.close();
  });

  it('un soundId INCONNU et un soundId existant sans usage PUBLIC rendent exactement la même page vide — aucun oracle d\'existence (#4146)', async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      usagesBySoundId: new Map([[UNUSED_SOUND_ID, [{ postId: FRIENDS_POST_ID, createdAt: NOW }]]]),
    });

    const totalementInconnu = 'ffffffffffffffffffffffff';
    const inconnu = await app.inject({ method: 'GET', url: `/social/posts?scope=sound&soundId=${totalementInconnu}` });
    const horsAudience = await app.inject({ method: 'GET', url: `/social/posts?scope=sound&soundId=${UNUSED_SOUND_ID}` });

    expect(inconnu.statusCode).toBe(200);
    expect(horsAudience.statusCode).toBe(200);
    expect(sansIdentifiantDePage(inconnu.json())).toEqual(sansIdentifiantDePage(horsAudience.json()));
    expect(inconnu.json().data).toEqual([]);
    expect(inconnu.json().pagination).toEqual({ limit: 20, hasMore: false, nextCursor: null });

    await app.close();
  });
});

/**
 * #4339 : `hasMore` et le curseur portent sur la MÊME collection.
 *
 * Le défaut d'origine n'était pas cosmétique — c'était une PERTE. `hasMore`
 * venait des POSTS (filtrés `PUBLIC`) et le curseur du dernier USAGE du lot
 * lu : le saut passait par-dessus tous les usages compris entre le dernier
 * post servi et la fin du lot, et ces posts-là n'étaient servis sur aucune
 * page. Le témoin ci-dessous demande les pages l'une après l'autre et exige
 * que leur UNION soit complète — la seule formulation qui attrape une perte,
 * puisque chaque page prise isolément a l'air correcte.
 */
describe('scope=sound — le curseur ne saute aucun usage (#4339)', () => {
  // Déclarés ICI : `SOUND_ID` du bloc précédent est local à son `describe`,
  // et sa VALEUR est celle qu'on aurait spontanément prise pour un second
  // post public — deux constantes homonymes de valeur identique auraient fait
  // passer ce témoin pour la mauvaise raison.
  const SOUND_ID = 'dddddddddddddddddddddddd';
  const AUTRE_PUBLIC_ID = 'ffffffffffffffffffffffff';
  const T = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000);

  function fixture() {
    return {
      posts: [
        ...makeFixturePosts(),
        {
          id: AUTRE_PUBLIC_ID, authorId: OTHER_USER_ID, visibility: 'PUBLIC', type: 'POST',
          deletedAt: null, content: 'public-2', createdAt: NOW, likeCount: 0, viewCount: 0,
        },
      ],
      usagesBySoundId: new Map([
        [SOUND_ID, [
          { postId: PUBLIC_POST_ID, createdAt: T(0) },
          // Six usages de posts hors audience s'intercalent : c'est EUX que
          // l'ancien curseur enjambait, en emportant le post qui suit.
          ...Array.from({ length: 6 }, (_, i) => ({ postId: FRIENDS_POST_ID, createdAt: T(i + 1) })),
          { postId: AUTRE_PUBLIC_ID, createdAt: T(10) },
        ]],
      ]),
    };
  }

  it('deux pages de un servent les DEUX posts publics — aucun n\'est perdu entre les deux', async () => {
    const { app } = await buildApp(fixture() as any);

    const page1 = await app.inject({ method: 'GET', url: `/social/posts?scope=sound&soundId=${SOUND_ID}&limit=1` });
    expect(page1.statusCode).toBe(200);
    expect(page1.json().data.map((p: any) => p.id)).toEqual([PUBLIC_POST_ID]);
    expect(page1.json().pagination.hasMore).toBe(true);

    const curseur = page1.json().pagination.nextCursor;
    expect(curseur).toBe(T(0).toISOString());

    const page2 = await app.inject({
      method: 'GET',
      url: `/social/posts?scope=sound&soundId=${SOUND_ID}&limit=1&cursor=${encodeURIComponent(curseur)}`,
    });
    expect(page2.statusCode).toBe(200);
    expect(page2.json().data.map((p: any) => p.id)).toEqual([AUTRE_PUBLIC_ID]);

    await app.close();
  });

  it('une page assez large les sert tous les deux, et annonce la fin', async () => {
    const { app } = await buildApp(fixture() as any);
    const res = await app.inject({ method: 'GET', url: `/social/posts?scope=sound&soundId=${SOUND_ID}&limit=20` });
    expect(res.json().data.map((p: any) => p.id)).toEqual([PUBLIC_POST_ID, AUTRE_PUBLIC_ID]);
    expect(res.json().pagination).toEqual({ limit: 20, hasMore: false, nextCursor: null });
    await app.close();
  });
});

// ─── scope=nearby ─────────────────────────────────────────────────────────

describe('scope=nearby — #4346', () => {
  it('lat/lng/radiusKm absents rendent 400 (paramètres requis, pas d\'identifiant)', async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/social/posts?scope=nearby' });
    expect(res.statusCode).toBe(400);
    await app.close();
  });

  it('rend une réponse IDENTIQUE, clé à clé, à GET /posts/nearby — y compris le gate d\'audience en DÉFENSE EN PROFONDEUR (un id FRIENDS remonté par $geoNear est filtré à la relecture Prisma)', async () => {
    const { app } = await buildApp({
      posts: makeFixturePosts(),
      runCommandRawResult: {
        cursor: {
          firstBatch: [
            { _id: PUBLIC_POST_ID, distanceMeters: 120 },
            { _id: FRIENDS_POST_ID, distanceMeters: 480 },
          ],
        },
      },
    });

    const historique = await app.inject({ method: 'GET', url: '/posts/nearby?lat=48.85&lng=2.35&radiusKm=5' });
    const scope = await app.inject({ method: 'GET', url: '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5' });

    expect(historique.statusCode).toBe(200);
    expect(scope.statusCode).toBe(200);
    expect(sansIdentifiantDePage(scope.json())).toEqual(sansIdentifiantDePage(historique.json()));

    const ids = historique.json().data.map((p: any) => p.id);
    expect(ids).toEqual([PUBLIC_POST_ID]);
    expect(historique.json().data[0].distanceMeters).toBe(120);

    await app.close();
  });
});

describe('scope=nearby — la recherche `q` est celle de GET /posts/nearby (#24047)', () => {
  const geoNearQueries = (prisma: { $runCommandRaw: { mock: { calls: unknown[][] } } }) =>
    prisma.$runCommandRaw.mock.calls
      .map(([command]) => (command as { pipeline: Array<Record<string, unknown>> }).pipeline[0])
      .filter((stage) => '$geoNear' in stage)
      .map((stage) => (stage.$geoNear as { query: Record<string, unknown> }).query);

  it('les DEUX adresses envoient la même restriction, et gardent PUBLIC à côté', async () => {
    const { app, prisma } = await buildApp();

    await app.inject({ method: 'GET', url: '/posts/nearby?lat=48.85&lng=2.35&radiusKm=5&q=march%C3%A9' });
    await app.inject({ method: 'GET', url: '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5&q=march%C3%A9' });

    const [historique, scope] = geoNearQueries(prisma as never);
    expect(historique.$and).toEqual([{ $or: [
      { content: { $regex: 'marché', $options: 'i' } },
      { 'metadata.location.name': { $regex: 'marché', $options: 'i' } },
      { originCity: { $regex: 'marché', $options: 'i' } },
    ] }]);
    expect(scope.$and).toEqual(historique.$and);
    expect(scope.visibility).toBe('PUBLIC');
    await app.close();
  });

  it('un `q` trop long est refusé sur `scope=nearby` comme sur l\'alias', async () => {
    const { app, prisma } = await buildApp();
    const res = await app.inject({ method: 'GET', url: `/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5&q=${'a'.repeat(81)}` });

    expect(res.statusCode).toBe(400);
    expect(prisma.$runCommandRaw).not.toHaveBeenCalled();
    await app.close();
  });
});

describe('scope=nearby — #4346 plafond de débit indépendant (piège 1, #4147)', () => {
  it('accepte les 30 premiers appels, refuse le 31e en 429 avec Retry-After, et ne touche JAMAIS Mongo au 31e', async () => {
    const { app, prisma } = await buildApp({ runCommandRawResult: { cursor: { firstBatch: [] } } });
    const call = () =>
      app.inject({ method: 'GET', url: '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5' });

    for (let i = 0; i < 30; i += 1) {
      const res = await call();
      expect(res.statusCode).not.toBe(429);
    }
    // Chaque appel lit la découverte ET les publications du lecteur (#21576).
    const servedReads = prisma.$runCommandRaw.mock.calls.length;
    expect(servedReads).toBeGreaterThanOrEqual(30);

    const blocked = await call();
    expect(blocked.statusCode).toBe(429);
    expect(blocked.headers['retry-after']).toBeDefined();
    // Bloqué AVANT toute lecture Mongo — pas un 31e appel qui échoue après coup.
    expect(prisma.$runCommandRaw).toHaveBeenCalledTimes(servedReads);

    await app.close();
  });

  it('deux comptes distincts ont chacun leur propre budget — le seau ne les mélange pas', async () => {
    const { app } = await buildApp({ runCommandRawResult: { cursor: { firstBatch: [] } } });
    const call = (userId: string) =>
      app.inject({
        method: 'GET',
        url: '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5',
        headers: { 'x-test-user-id': userId },
      });

    for (let i = 0; i < 30; i += 1) {
      expect((await call(VIEWER_ID)).statusCode).not.toBe(429);
    }
    expect((await call(VIEWER_ID)).statusCode).toBe(429);

    // Le compte B, frais, n'est pas affecté par le budget épuisé de A.
    expect((await call(OTHER_USER_ID)).statusCode).not.toBe(429);

    await app.close();
  });

  it("épuiser le budget de scope=nearby ne bloque PAS GET /posts/nearby (deux adresses, deux compteurs indépendants — décision assumée, cf. commentaire de nearby.ts)", async () => {
    const { app } = await buildApp({ runCommandRawResult: { cursor: { firstBatch: [] } } });
    const callScope = () =>
      app.inject({ method: 'GET', url: '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5' });

    for (let i = 0; i < 31; i += 1) await callScope();
    expect((await callScope()).statusCode).toBe(429);

    const historique = await app.inject({ method: 'GET', url: '/posts/nearby?lat=48.85&lng=2.35&radiusKm=5' });
    expect(historique.statusCode).not.toBe(429);

    await app.close();
  });
});

// ─── Régression : agrandir l'union ne l'a pas rendue permissive ─────────────

describe('`updatedSince` — refusé partout où il n\'est pas implémenté (#4339)', () => {
  it("rend 400 sur un scope qui ne le porte pas, et NOMME le seul qui le porte", async () => {
    const { app } = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/social/posts?scope=home&updatedSince=2026-08-30T00:00:00.000Z',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error).toContain('scope=stories');
    await app.close();
  });

  it("le même appel SANS `updatedSince` passe — la garde vise le paramètre, pas le scope", async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/social/posts?scope=home' });
    expect(res.statusCode).not.toBe(400);
    await app.close();
  });

  it('`scope=stories` continue de l\'accepter — sinon la garde aurait retiré la seule implémentation', async () => {
    const { app } = await buildApp();
    const res = await app.inject({
      method: 'GET',
      url: '/social/posts?scope=stories&updatedSince=2026-08-30T00:00:00.000Z',
    });
    expect(res.statusCode).not.toBe(400);
    await app.close();
  });
});

describe('scope inconnu — #4346 ne relâche pas la garde de #4149', () => {
  it('une valeur proche mais différente des onze scopes connus rend toujours 400', async () => {
    const { app } = await buildApp();
    const res = await app.inject({ method: 'GET', url: '/social/posts?scope=hashtags' });
    expect(res.statusCode).toBe(400);
    expect(res.json().code).toBe('VALIDATION_ERROR');
    await app.close();
  });
});

// ─── Contexte de listing — #10501 ───────────────────────────────────────────

/**
 * Chaque LISTING compte : une carte affichée dans la page d'un hashtag, d'un
 * son ou d'un lieu est une impression, avec sa place dans CE listing. Les
 * trois scopes et leurs trois routes historiques servent donc, comme les huit
 * scopes keyset, `meta.feedRequestId` et `rankingSource` par élément —
 * additifs : la pagination offset et toutes les autres clés restent.
 */
describe('contexte de listing des scopes hashtag/sound/nearby et de leurs routes historiques — #10501', () => {
  const SON_ID = 'dddddddddddddddddddddddd';
  const etatDeDecouverte = () => ({
    posts: makeFixturePosts(),
    hashtagByTag: new Map([['music', { id: 'h1' }]]),
    linksByHashtagId: new Map([['h1', [{ postId: PUBLIC_POST_ID }, { postId: OWN_POST_ID }]]]),
    usagesBySoundId: new Map([[SON_ID, [{ postId: PUBLIC_POST_ID, createdAt: NOW }]]]),
    runCommandRawResult: { cursor: { firstBatch: [{ _id: PUBLIC_POST_ID, distanceMeters: 120 }] } },
  });

  it.each([
    ['hashtag', '/social/posts?scope=hashtag&tag=music', '/posts/hashtag/music'],
    ['sound', `/social/posts?scope=sound&soundId=${SON_ID}`, `/sounds/${SON_ID}/posts`],
    ['nearby', '/social/posts?scope=nearby&lat=48.85&lng=2.35&radiusKm=5', '/posts/nearby?lat=48.85&lng=2.35&radiusKm=5'],
  ])('%s : le scope ET sa route historique servent un feedRequestId neuf par page et la source de chaque élément', async (source, urlScope, urlHistorique) => {
    const { app } = await buildApp(etatDeDecouverte());

    for (const url of [urlScope, urlHistorique]) {
      const a = (await app.inject({ method: 'GET', url })).json();
      const b = (await app.inject({ method: 'GET', url })).json();

      expect(a.meta.feedRequestId).toMatch(/^fr_[A-Za-z0-9_-]+$/);
      expect(b.meta.feedRequestId).toMatch(/^fr_[A-Za-z0-9_-]+$/);
      expect(a.meta.feedRequestId).not.toBe(b.meta.feedRequestId);
      expect(a.data.length).toBeGreaterThan(0);
      expect(a.data.map((item: { rankingSource: string }) => item.rankingSource)).toEqual(a.data.map(() => source));
      expect(a.data.every((item: { id: string }) => typeof item.id === 'string')).toBe(true);
      expect(a.pagination).toEqual(expect.objectContaining({ limit: 20, hasMore: false }));
      expect(a.success).toBe(true);
    }

    const scope = (await app.inject({ method: 'GET', url: urlScope })).json();
    const historique = (await app.inject({ method: 'GET', url: urlHistorique })).json();
    expect(sansIdentifiantDePage(scope)).toEqual(sansIdentifiantDePage(historique));

    await app.close();
  });
});

// ─── #24775 — la page d'un son ne sert les vues qu'à leur auteur ─────────────

describe('scope=sound — les compteurs de lecture ne partent qu’à l’auteur (#24775)', () => {
  const SOUND_ID = 'dddddddddddddddddddddddd';
  const MIEN_PUBLIC_ID = 'ffffffffffffffffffffffff';

  // La projection réelle de la page d'un son ne lit PAS `authorId` : l'auteur
  // s'y trouve par `author.id`. Les fixtures portent les deux, comme le double
  // (qui ignore le `select`) les rendrait.
  const posts = (): FakePost[] => [
    { id: PUBLIC_POST_ID, authorId: OTHER_USER_ID, visibility: 'PUBLIC', type: 'REEL', deletedAt: null, content: 'à autrui', createdAt: NOW, likeCount: 3, viewCount: 41, author: { id: OTHER_USER_ID } } as FakePost,
    { id: MIEN_PUBLIC_ID, authorId: VIEWER_ID, visibility: 'PUBLIC', type: 'REEL', deletedAt: null, content: 'à moi', createdAt: NOW, likeCount: 2, viewCount: 17, author: { id: VIEWER_ID } } as FakePost,
  ];

  it.each([
    ['l’adresse du scope', `/social/posts?scope=sound&soundId=${SOUND_ID}`],
    ['l’adresse historique', `/sounds/${SOUND_ID}/posts`],
  ])('%s : le réel d’autrui part avec ses vues à zéro et ses j’aime intacts ; le sien, avec ses vues', async (_adresse, url) => {
    const { app } = await buildApp({
      posts: posts(),
      usagesBySoundId: new Map([[SOUND_ID, [
        { postId: PUBLIC_POST_ID, createdAt: NOW },
        { postId: MIEN_PUBLIC_ID, createdAt: NOW },
      ]]]),
    });

    const res = await app.inject({ method: 'GET', url });

    expect(res.statusCode).toBe(200);
    const parId = new Map(res.json().data.map((p: any) => [p.id, p]));
    expect(parId.get(PUBLIC_POST_ID)).toMatchObject({ viewCount: 0, likeCount: 3 });
    expect(parId.get(MIEN_PUBLIC_ID)).toMatchObject({ viewCount: 17, likeCount: 2 });
    await app.close();
  });
});
