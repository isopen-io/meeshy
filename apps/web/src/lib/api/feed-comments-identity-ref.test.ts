import { InfiniteQueryObserver, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, describe, expect, test } from 'bun:test';
import * as postsEndpoints from '@meeshy/shared/api/endpoints/posts';
import * as socialEndpoints from '@meeshy/shared/api/endpoints/social';
import * as usersEndpoints from '@meeshy/shared/api/endpoints/users';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';
import { IDENTITY_REF_SURFACE_CAPABILITIES, identityVersion, withIdentityVersion } from '@meeshy/shared/utils/person-identity';

import { decodeNotifications } from '@/lib/notifications/record';
import { UNRESOLVED_IDENTITIES, type IdentityRefPort } from '@/lib/people/identity-ref-read';
import { hydratedListRows, hydratedMessages, observedPeople } from '@/lib/people/identity-refs';
import { bindKnownPeople } from '@/lib/people/known-people-binding';
import { knownPeople } from '@/lib/people/known-people-instance';
import { memoryKnownPeopleRecords } from '@/lib/people/known-people-records';
import { createKnownPeopleStore } from '@/lib/people/known-people-store';
import { routedTransport } from '@/test-support/routed-transport';

import { loadAuthorPosts } from './author-posts';
import { loadBookmarkedPostsPage } from './bookmarked-posts';
import { CAPABILITIES_HEADER } from './capabilities';
import { httpTransport } from './client';
import { loadRepliesPage } from './comment-replies';
import { loadCommunityPosts } from './community-posts';
import { conversationsInfiniteOptions } from './conversations';
import { feedInfiniteOptions, FEED_QUERY_KEY, loadFeedPage } from './feed';
import { loadHashtagPage } from './hashtag-posts';
import { createHttpTransport, type ApiResult, type HttpTransport } from './http';
import { loadNearbyPublications } from './nearby-publications';
import { createIdentityResolver, loadPersonIdentities } from './person-identities';
import { loadCommentsPage } from './publication-comments';
import { loadReelsPage } from './reels';
import { loadStatusMoods, loadStoryFeed, loadStoryTray, STORY_TRAY_QUERY_KEY, storyTrayQueryOptions } from './stories';

/* Le code de la passerelle lui-même, chargé par son adresse : elle se compile sous ses options, pas sous celles du web. */
const { withPeopleReduced } = (await import(new URL('../../../../../services/gateway/src/routes/identity-ref-surfaces.ts', import.meta.url).href)) as {
  readonly withPeopleReduced: <T>(value: T, keepWhole: ReadonlySet<string>) => T;
};
const { withMentions } = (await import(new URL('../../../../../services/gateway/src/services/posts/postReferences.ts', import.meta.url).href)) as {
  readonly withMentions: (post: object, reader: { readonly canvasCaps: number }) => object;
};
const { hoistCommentCarriers } = (await import(new URL('../../../../../services/gateway/src/routes/posts/commentCarriers.ts', import.meta.url).href)) as {
  readonly hoistCommentCarriers: (comment: object) => object;
};

/**
 * **LE FIL ET LES COMMENTAIRES ARRIVENT SANS LES IDENTITÉS DÉJÀ CONNUES**
 * (#26651, #23294) — une page de publications ou de commentaires répète les
 * mêmes auteurs, sous chaque carte, chaque réponse jointe et chaque
 * republication. Sous `identity-ref-feed` et `identity-ref-comments`, la
 * passerelle les sert réduits à leur identifiant et à leur version, et le web
 * les complète depuis le cache de personnes AVANT que la page n'entre dans le
 * cache de requêtes. Même règle qu'iOS (`SurfaceIdentityHydrator`).
 */
type Account = { readonly id: string; readonly username: string; readonly displayName: string | null; readonly avatar: string | null; readonly profileDecor?: { readonly avatarRing: ServedProfileDecorItem } };

const RING: ServedProfileDecorItem = { pack: 'contours-essentiels', item: 'filet', origin: 'builtin', contract: null };
const ADA: Account = { id: 'aaaaaaaaaaaaaaaaaaaaaaaa', username: 'ada', displayName: 'Ada Lovelace', avatar: 'https://cdn.test/ada.webp', profileDecor: { avatarRing: RING } };
const BOB: Account = { id: 'bbbbbbbbbbbbbbbbbbbbbbbb', username: 'bob', displayName: 'Bob', avatar: null };
const EVE: Account = { id: 'eeeeeeeeeeeeeeeeeeeeeeee', username: 'eve', displayName: 'Ève', avatar: 'https://cdn.test/eve.webp' };
/** Un compte sans nom affiché : ces routes n'ont pas de schéma de réponse, ce nom part `null`. */
const SOLO: Account = { id: 'dddddddddddddddddddddddd', username: 'solo', displayName: null, avatar: null };
const PEOPLE = [ADA, BOB, EVE, SOLO];

/** L'auteur tel que `servedPerson` le compose, contour résolu et version de son identité : les frontières ci-dessous le laissent passer tel quel. */
const authorOf = (account: Account): object => withIdentityVersion(account);

const at = (n: number): string => new Date(Date.UTC(2026, 11, 28, 8, 0, n)).toISOString();
const inTurn = (n: number): Account => PEOPLE[n % PEOPLE.length] as Account;

const commentRow = (n: number, author: Account, more: object = {}) => ({ id: `c${n}`, postId: 'p1', content: `commentaire ${n}`, originalLanguage: 'fr', parentId: null, replyCount: 0, isLikedByMe: false, createdAt: at(n), metadata: null, author: authorOf(author), media: [], ...more });

const postRow = (n: number, author: Account, more: object = {}) => ({
  id: `p${n}`,
  type: 'POST',
  content: `publication ${n}`,
  originalLanguage: 'fr',
  createdAt: at(n),
  updatedAt: at(n),
  likeCount: 0,
  author: authorOf(author),
  media: [],
  comments: [],
  postMentions: [],
  ...more,
});

/** Une notification telle que la passerelle la garde : son acteur est figé à l'envoi (`NotificationFormatter`). */
const LIKED_BY_ADA = {
  id: 'n1',
  type: 'post_like',
  title: 'Ada Lovelace',
  content: 'a aimé votre publication',
  actor: { id: ADA.id, username: ADA.username, displayName: ADA.displayName, avatar: ADA.avatar },
  context: { postId: 'p20' },
  metadata: {},
  state: { isRead: false, readAt: null, createdAt: at(1) },
};

const original = (author: Account) => ({ id: 'p0', type: 'POST', content: 'à l’origine', createdAt: at(0), visibility: 'PUBLIC', moderationHiddenAt: null, deletedAt: null, author: authorOf(author), media: [] });

/** Vingt publications de quatre auteurs, avec les trois positions où la passerelle verse une personne. */
const posts = (more: object = {}): readonly object[] =>
  Array.from({ length: 20 }, (_, index) =>
    postRow(20 - index, inTurn(index), {
      ...(index % 3 === 0 ? { comments: [commentRow(100 + index, inTurn(index + 1))] } : {}),
      ...(index % 5 === 0 ? { repostOf: original(inTurn(index + 2)) } : {}),
      ...more,
    }),
  );

const comments = (): readonly object[] => Array.from({ length: 20 }, (_, index) => commentRow(20 - index, inTurn(index), index % 4 === 0 ? { replyCount: 1, replies: [commentRow(200 + index, inTurn(index + 3), { parentId: `c${20 - index}` })] } : {}));

type Row = { readonly replies?: readonly object[] };

const servedPost = (row: object): object => withMentions(row, { canvasCaps: 3 });
/** Une racine et l'aperçu de ses réponses, chacun passé par la même frontière (`comment-page.ts`). */
const servedComment = (row: object): object => {
  const { replies, ...comment } = row as Row;
  const served = hoistCommentCarriers(comment);
  return replies === undefined ? served : { ...served, repliesPreview: { items: replies.map(hoistCommentCarriers), hasMore: false, nextCursor: null } };
};

type Surface = 'feed' | 'comments';
type Corpus = Readonly<Record<string, readonly object[]>>;
type Page = { readonly rows: readonly object[]; readonly meta?: object; readonly nextCursor?: string };

const PINNED = { geoPoint: { type: 'Point', coordinates: [2.35, 48.85] }, geoSource: 'PLACE' };
const CORPUS: Corpus = {
  home: posts(),
  reels: posts({ type: 'REEL' }),
  community: posts(),
  bookmarks: posts({ isBookmarkedByMe: true }),
  hashtag: posts(),
  author: posts(),
  nearby: posts(PINNED),
  stories: posts({ type: 'STORY', expiresAt: '2099-01-01T00:00:00.000Z' }),
  statuses: posts({ type: 'STATUS', moodEmoji: '🎉' }),
  comments: comments(),
  replies: comments().slice(0, 5),
};

type Gateway = {
  /** `announced` : celle de dev et de la production ; `never` : celle d'avant, qui ignore la capacité ; `always` : une copie hors ligne rangée réduite. */
  readonly reduces?: 'announced' | 'never' | 'always';
  readonly identities?: 'serves' | 'forgets' | 'over-budget' | 'unavailable';
  /** Les comptes que la passerelle garde entiers : ils ont bloqué ce lecteur. */
  readonly blocks?: readonly Account[];
  readonly known?: readonly Account[];
  readonly corpus?: Corpus;
};

const REFUSALS = {
  'over-budget': { status: 429, code: 'IDENTITY_LOOKUP_BUDGET_EXCEEDED' },
  unavailable: { status: 503, code: 'IDENTITY_LOOKUP_BUDGET_UNAVAILABLE' },
} as const;

type Wire = { readonly kind: 'page' | 'identities'; readonly capability: string | null; readonly canvas: string | null; readonly bytes: number; readonly query: URLSearchParams };

const surfaceOf = (url: URL): { readonly surface: Surface; readonly key: string } | null => {
  if (url.pathname === socialEndpoints.posts) return { surface: 'feed', key: url.searchParams.get('scope') ?? '' };
  if (url.pathname === postsEndpoints.byPostIdComments('p1')) return { surface: 'comments', key: 'comments' };
  return url.pathname === postsEndpoints.byPostIdCommentsByCommentIdReplies('p1', 'c1') ? { surface: 'comments', key: 'replies' } : null;
};

/** La passerelle au bout du vrai transport : ses frontières, sa réduction, son enveloppe, ses refus. */
function gatewayApp({ reduces = 'announced', identities = 'serves', blocks = [], known = [], corpus = CORPUS }: Gateway = {}) {
  const wire: Wire[] = [];
  const state: { reduces: NonNullable<Gateway['reduces']>; accounts: readonly Account[]; page: (key: string, query: URLSearchParams) => Page } = {
    reduces,
    accounts: PEOPLE,
    page: (key) => ({ rows: corpus[key] ?? [] }),
  };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'https://gate.test');
    const headers = new Headers(init?.headers);
    const capability = headers.get(CAPABILITIES_HEADER);
    const reply = (kind: Wire['kind'], status: number, body: unknown): Response => {
      const text = JSON.stringify(body);
      wire.push({ kind, capability, canvas: headers.get('X-Canvas-Caps'), bytes: text.length, query: url.searchParams });
      return new Response(text, { status, headers: { 'Content-Type': 'application/json' } });
    };
    if (url.pathname === usersEndpoints.identities) {
      if (identities === 'over-budget' || identities === 'unavailable') {
        const { status, code } = REFUSALS[identities];
        return reply('identities', status, { success: false, error: code, code });
      }
      const asked = url.searchParams.get('ids')?.split(',') ?? [];
      return reply('identities', 200, { success: true, data: { people: identities === 'forgets' ? [] : state.accounts.filter(({ id }) => asked.includes(id)).map(authorOf) } });
    }
    const target = surfaceOf(url);
    if (target === null) return reply('page', 404, { success: false, error: 'non prévu' });
    const { rows, meta, nextCursor } = state.page(target.key, url.searchParams);
    const whole = rows.map(target.surface === 'feed' ? servedPost : servedComment);
    const reduced = state.reduces === 'always' || (state.reduces === 'announced' && (capability ?? '').split(',').includes(IDENTITY_REF_SURFACE_CAPABILITIES[target.surface]));
    const data = reduced ? withPeopleReduced(whole, new Set(blocks.map(({ id }) => id))) : whole;
    return reply('page', 200, { success: true, data, pagination: { limit: 20, hasMore: nextCursor !== undefined, nextCursor: nextCursor ?? null }, ...(meta === undefined ? {} : { meta }) });
  }) as typeof fetch;
  const transport = createHttpTransport({ base: '', fetchImpl });
  const store = createKnownPeopleStore();
  store.remember(observedPeople(known.map(authorOf)));
  const identityRefs: IdentityRefPort = { enabled: true, store, resolver: createIdentityResolver({ store, load: (ids) => loadPersonIdentities(transport, ids) }) };
  return { transport, store, wire, state, identityRefs, deps: { source: 'gateway' as const, transport, identityRefs }, sent: () => wire.map(({ kind, capability, canvas }) => [kind, capability, canvas]) };
}

type Deps = { readonly source: 'gateway'; readonly transport: HttpTransport; readonly identityRefs?: IdentityRefPort };
type Read = { readonly name: string; readonly surface: Surface; readonly canvas: string | null; readonly open: (deps: Deps) => Promise<ApiResult<unknown>> };

const HOME: Read = { name: 'le fil', surface: 'feed', canvas: '3', open: (deps) => loadFeedPage(deps) };
const COMMENTS: Read = { name: 'les commentaires et leurs premières réponses', surface: 'comments', canvas: null, open: (deps) => loadCommentsPage({ ...deps, postId: 'p1' }) };
const READS: readonly Read[] = [
  HOME,
  { name: 'les réels', surface: 'feed', canvas: '3', open: (deps) => loadReelsPage({ ...deps, seed: 'p9' }) },
  { name: 'une communauté', surface: 'feed', canvas: '3', open: (deps) => loadCommunityPosts({ ...deps, communityId: 'k1' }) },
  { name: 'les publications enregistrées', surface: 'feed', canvas: '3', open: (deps) => loadBookmarkedPostsPage(deps) },
  { name: 'un hashtag', surface: 'feed', canvas: '3', open: (deps) => loadHashtagPage({ ...deps, tag: 'projet' }) },
  { name: 'les publications d’un profil', surface: 'feed', canvas: '3', open: (deps) => loadAuthorPosts({ ...deps, authorId: ADA.id }) },
  { name: 'les publications proches', surface: 'feed', canvas: '3', open: (deps) => loadNearbyPublications({ ...deps, frame: { latitude: 48.8, longitude: 2.3, radiusKm: 4 } }) },
  { name: 'le plateau de stories', surface: 'feed', canvas: '3', open: (deps) => loadStoryTray(deps) },
  { name: 'les stories du lecteur', surface: 'feed', canvas: '3', open: (deps) => loadStoryFeed(deps) },
  { name: 'les humeurs', surface: 'feed', canvas: null, open: (deps) => loadStatusMoods(deps) },
  COMMENTS,
  { name: 'les réponses d’un commentaire', surface: 'comments', canvas: null, open: (deps) => loadRepliesPage({ ...deps, postId: 'p1', parentId: 'c1' }) },
];
/** Une lecture par surface : la loi est la même pour toutes, le tableau ci-dessus dit qu'elles y passent. */
const SURFACES = [HOME, COMMENTS] as const;

const announced = ({ surface, canvas }: Read) => ['page', IDENTITY_REF_SURFACE_CAPABILITIES[surface], canvas];
const whole = ({ canvas }: Read) => ['page', null, canvas];
const LOOKUP = ['identities', null, null];

const served = async (reading: Promise<ApiResult<unknown>>): Promise<unknown> => {
  const result = await reading;
  if (!result.ok) throw new Error(result.error);
  return result.data;
};

type Author = { readonly id: string; readonly username?: unknown; readonly displayName?: unknown };
/** Chaque auteur de ce que l'écran reçoit : cartes, commentaires, réponses jointes, republications. */
function authorsIn(value: unknown): readonly Author[] {
  if (Array.isArray(value)) return value.flatMap(authorsIn);
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value).flatMap(([key, child]) => (key === 'author' ? [child as Author] : authorsIn(child)));
}
const allNamed = (data: unknown): boolean => {
  const authors = authorsIn(data);
  return authors.length > 0 && authors.every(({ id, username, displayName }) => PEOPLE.some((person) => person.id === id && person.username === username && person.displayName === displayName));
};

describe('des auteurs déjà connus', () => {
  READS.forEach((read) => {
    test(`${read.name} : une seule requête, et la page est champ pour champ celle que la passerelle sert entière`, async () => {
      const reduced = gatewayApp({ known: PEOPLE });
      const entire = gatewayApp({ reduces: 'never' });
      const completed = await served(read.open(reduced.deps));
      expect(reduced.sent()).toEqual([announced(read)]);
      expect(completed).toEqual(await served(read.open({ source: 'gateway', transport: entire.transport })));
      expect(allNamed(completed)).toBe(true);
      expect(reduced.wire[0]?.bytes ?? Infinity).toBeLessThan(entire.wire[0]?.bytes ?? 0);
    });
  });

  test('une réponse arrivée avec sa racine nomme son auteur, son contour compris', async () => {
    const app = gatewayApp({ known: PEOPLE, corpus: { comments: [commentRow(1, BOB, { replyCount: 1, replies: [commentRow(2, ADA, { parentId: 'c1' })] })] } });
    const page = await loadCommentsPage({ ...app.deps, postId: 'p1' });
    if (!page.ok) throw new Error(page.error);
    expect(page.data.replies[0]?.head?.comments[0]?.author).toMatchObject({ username: 'ada', displayName: 'Ada Lovelace', profileDecor: { avatarRing: RING } });
  });
});

describe('un auteur que l’appareil ne connaît pas encore', () => {
  SURFACES.forEach((read) => {
    test(`${read.surface} : demandé en UN lot, puis la page suivante tient en une requête`, async () => {
      const app = gatewayApp({ known: [ADA] });
      const first = await served(read.open(app.deps));
      expect(app.sent()).toEqual([announced(read), LOOKUP]);
      expect(app.wire[1]?.query.get('ids')).toBe([BOB.id, SOLO.id, EVE.id].join(','));
      expect(allNamed(first)).toBe(true);

      await served(read.open(app.deps));
      expect(app.sent().slice(2)).toEqual([announced(read)]);
    });

    test(`${read.surface} : connu dans une autre version, il est redemandé, l’ancien nom ne s’affiche pas`, async () => {
      const app = gatewayApp({ known: [ADA, EVE, SOLO, { ...BOB, displayName: 'Ancien nom' }] });
      expect(allNamed(await served(read.open(app.deps)))).toBe(true);
      expect(app.sent()).toEqual([announced(read), LOOKUP]);
      expect(app.wire[1]?.query.get('ids')).toBe(BOB.id);
    });

    (['forgets', 'over-budget', 'unavailable'] as const).forEach((identities) => {
      test(`${read.surface} : introuvable (${identities}), la même page est relue sans la capacité, tous les noms arrivent`, async () => {
        const app = gatewayApp({ identities });
        const data = await served(read.open(app.deps));
        expect(app.sent()).toEqual([announced(read), LOOKUP, whole(read)]);
        expect(app.wire[2]?.query.toString()).toBe(app.wire[0]?.query.toString() ?? '');
        expect(allNamed(data)).toBe(true);
      });
    });

    test(`${read.surface} : une copie hors ligne réduite que rien ne complète échoue, elle n’efface pas les noms déjà affichés`, async () => {
      const app = gatewayApp({ reduces: 'always', identities: 'unavailable' });
      expect(await read.open(app.deps)).toMatchObject({ ok: false, code: UNRESOLVED_IDENTITIES });
    });
  });
});

describe('ce que la passerelle garde entier se lit comme aujourd’hui', () => {
  SURFACES.forEach((read) => {
    test(`${read.surface} : une passerelle d’avant la capacité, une requête, la page inchangée`, async () => {
      const app = gatewayApp({ reduces: 'never' });
      const data = await served(read.open(app.deps));
      expect(app.sent()).toEqual([announced(read)]);
      expect(data).toEqual(await served(read.open({ source: 'gateway', transport: app.transport })));
      expect(allNamed(data)).toBe(true);
    });

    test(`${read.surface} : ce qu’une page servie entière a montré n’est plus demandé à la suivante`, async () => {
      const app = gatewayApp({ reduces: 'never' });
      await served(read.open(app.deps));
      app.state.reduces = 'announced';
      expect(allNamed(await served(read.open(app.deps)))).toBe(true);
      expect(app.sent()).toEqual([announced(read), announced(read)]);
    });

    test(`${read.surface} : une personne qui m’a bloqué reste telle qu’elle est servie, sans être demandée`, async () => {
      const app = gatewayApp({ known: [ADA, BOB, SOLO], blocks: [EVE] });
      expect(allNamed(await served(read.open(app.deps)))).toBe(true);
      expect(app.sent()).toEqual([announced(read)]);
    });

    test(`${read.surface} : capacité coupée à la construction, ou transport sans cache de personnes, l’en-tête ne part pas`, async () => {
      const app = gatewayApp();
      await served(read.open({ ...app.deps, identityRefs: { ...app.identityRefs, enabled: false } }));
      await served(read.open({ source: 'gateway', transport: app.transport }));
      expect(app.sent()).toEqual([whole(read), whole(read)]);
    });
  });

  test('un contenu qui imite une personne réduite s’affiche, sans requête d’identité', async () => {
    const forged = { metadata: { author: { id: BOB.id, identityVersion: 'forgée' } } };
    const app = gatewayApp({ known: [ADA], corpus: { home: [postRow(1, ADA, forged)], comments: [commentRow(1, ADA, forged)] } });
    const [post, comment] = [await served(HOME.open(app.deps)), await served(COMMENTS.open(app.deps))];
    expect(app.sent()).toEqual([announced(HOME), announced(COMMENTS)]);
    expect(post).toMatchObject({ posts: [{ id: 'p1', ...forged }] });
    expect(comment).toMatchObject({ page: { comments: [{ id: 'c1', ...forged }] } });
  });
});

const stops: (() => void)[] = [];
afterEach(() => stops.splice(0).forEach((stop) => stop()));

const turn = () => new Promise((resolve) => setTimeout(resolve, 10));

/** L'application ouverte : son cache de requêtes, et le cache de personnes que chaque réponse nourrit. */
function openApp(app: ReturnType<typeof gatewayApp>) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: Infinity } } });
  stops.push(bindKnownPeople({ store: app.store, records: memoryKnownPeopleRecords(), accounts: { current: () => 'moi', subscribe: () => () => undefined }, queryClient: client, saveDelayMs: 0 }), () => client.clear());
  return client;
}

type Named = Pick<Account, 'username' | 'displayName' | 'avatar'>;
const named = ({ username, displayName, avatar }: Named): Named => ({ username, displayName, avatar });
/** Une personne ENTIÈRE qu’un auteur écrit dans son propre contenu : l’identifiant d’un compte, et le nom et la photo de son choix. */
const imitationOf = (account: Account, posing: Named) => ({ id: account.id, ...named(posing) });
const versioned = (account: Account, posing: Named) => ({ ...imitationOf(account, posing), identityVersion: identityVersion(account) });
const FRAUD: Named = { username: 'ada', displayName: 'Compte frauduleux', avatar: 'https://cdn.test/fraude.webp' };

const IMITATIONS: readonly { readonly name: string; readonly target: Account; readonly person: object }[] = [
  { name: 'son auteur s’y donne le nom et la photo d’une autre', target: EVE, person: versioned(EVE, ADA) },
  { name: 'il y renomme une autre personne', target: ADA, person: versioned(ADA, FRAUD) },
  { name: 'il y renomme une autre personne, sans version', target: ADA, person: imitationOf(ADA, FRAUD) },
];

describe('une publication dont le contenu imite une personne entière', () => {
  /** L’imitation sous une clé inconnue, et sous celles où la passerelle verse une personne : rien de ce qu’un document libre contient n’en est une. */
  const freeWith = (person: object) => ({ credit: person, author: person, user: person, items: [{ author: person }] });
  const rowsOf = (data: unknown, path: readonly string[]): readonly { readonly author: Account }[] => path.reduce<unknown>((node, key) => (node as Record<string, unknown>)[key], data) as readonly { readonly author: Account }[];

  IMITATIONS.forEach(({ name, target, person }) => {
    test(`${name} : le fil, les commentaires et la liste gardent le nom servi, à chaque relecture`, async () => {
      const free = freeWith(person);
      const app = gatewayApp({
        corpus: {
          home: [postRow(2, ADA), postRow(1, EVE, { storyEffects: { v: 3, scenes: [{ id: 's1', objects: [free] }], ...free }, metadata: free })],
          comments: [commentRow(2, target), commentRow(1, EVE, { metadata: free })],
        },
      });
      const client = openApp(app);
      const commentsKey = ['posts', 'p1', 'comments'];
      const comeBack = async () => {
        await client.fetchQuery({ queryKey: FEED_QUERY_KEY, staleTime: 0, queryFn: () => served(HOME.open(app.deps)) });
        await turn();
        await client.fetchQuery({ queryKey: commentsKey, staleTime: 0, queryFn: () => served(COMMENTS.open(app.deps)) });
        await turn();
      };
      await comeBack();
      await comeBack();

      const authors = [...rowsOf(client.getQueryData(FEED_QUERY_KEY), ['posts']), ...rowsOf(client.getQueryData(commentsKey), ['page', 'comments'])].map(({ author }) => author);
      expect(authors.map(named)).toEqual([ADA, EVE, target, EVE].map(named));
      expect(app.store.person(target.id)).toMatchObject({ ...named(target), identityVersion: identityVersion(target) });
      expect(app.sent().filter(([kind]) => kind === 'identities')).toHaveLength(1);

      const reduced = { id: target.id, identityVersion: identityVersion(target) };
      expect(hydratedListRows([{ participants: [{ userId: target.id, user: reduced }] }], app.store)).toMatchObject({ rows: [{ participants: [{ user: named(target) }] }], unresolved: [] });
      expect(hydratedMessages([{ sender: { ...reduced, id: 'participant', userId: target.id } }], app.store)).toMatchObject({ rows: [{ sender: named(target) }], unresolved: [] });
    });
  });
});

describe('au fil des relectures', () => {
  test('le fil ouvert garde ses anciennes pages : qui a changé de nom depuis est demandé une fois, jamais à chaque retour', async () => {
    const app = gatewayApp({ known: PEOPLE });
    const before = [postRow(20, BOB), postRow(10, ADA)];
    app.state.page = (_key, query) => (query.get('cursor') === null ? { rows: before.slice(0, 1), nextCursor: 'suite' } : { rows: before.slice(1) });
    const client = openApp(app);
    const observer = new InfiniteQueryObserver(client, feedInfiniteOptions(app.deps) as never);
    stops.push(observer.subscribe(() => undefined));
    await turn();
    await observer.fetchNextPage();
    await turn();
    expect(app.sent()).toEqual([announced(HOME), announced(HOME)]);

    const renamed = { ...ADA, displayName: 'Ada King' };
    app.state.accounts = [renamed];
    app.state.page = () => ({ rows: [postRow(30, renamed), postRow(20, BOB)], nextCursor: 'suite' });
    const comeBack = async () => {
      await client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
      await turn();
    };
    await comeBack();
    expect(app.sent().slice(2)).toEqual([announced(HOME), LOOKUP]);
    expect(authorsIn(client.getQueryData(FEED_QUERY_KEY)).map(({ displayName }) => displayName)).toEqual(['Ada King', 'Bob', 'Ada Lovelace']);

    await comeBack();
    await comeBack();
    expect(app.sent().slice(4)).toEqual([announced(HOME), announced(HOME)]);
  });

  /* Ces noms-là partent sans version, et datent : une citation gardée sous la tête relue, l'instantané qu'une notification a pris à son envoi. */
  const DATED: readonly { readonly name: string; readonly rows: readonly object[]; readonly notifies: boolean }[] = [
    { name: 'citée par une publication gardée', rows: [postRow(10, BOB, { postMentions: [{ display: 'INLINE', mentionedUser: { id: ADA.id, username: ADA.username, displayName: ADA.displayName, avatar: ADA.avatar } }] })], notifies: false },
    { name: 'nommée par une ancienne notification', rows: [postRow(10, BOB)], notifies: true },
  ];

  DATED.forEach(({ name, rows, notifies }) => {
    test(`${name} sous son ancien nom, une personne est demandée une fois, jamais à chaque retour`, async () => {
      const app = gatewayApp({ known: PEOPLE });
      app.state.page = (_key, query) => (query.get('cursor') === null ? { rows: [postRow(20, ADA)], nextCursor: 'suite' } : { rows });
      const client = openApp(app);
      const observer = new InfiniteQueryObserver(client, feedInfiniteOptions(app.deps) as never);
      stops.push(observer.subscribe(() => undefined));
      await turn();
      await observer.fetchNextPage();
      await turn();

      const renamed = { ...ADA, displayName: 'Ada King' };
      app.state.accounts = [renamed];
      app.state.page = () => ({ rows: [postRow(30, renamed), postRow(20, renamed)], nextCursor: 'suite' });
      const seen = app.sent().length;
      const comeBack = async () => {
        await client.invalidateQueries({ queryKey: FEED_QUERY_KEY });
        if (notifies) await client.fetchQuery({ queryKey: ['notifications'], staleTime: 0, queryFn: async () => decodeNotifications([LIKED_BY_ADA]) });
        await turn();
      };
      await comeBack();
      await comeBack();
      await comeBack();
      expect(app.sent().slice(seen)).toEqual([announced(HOME), LOOKUP, announced(HOME), announced(HOME)]);
      expect(app.store.person(ADA.id)).toMatchObject({ displayName: 'Ada King', ring: RING });
    });
  });

  test('la liste des conversations garde la ligne d’avant : le fil ne redemande pas pour autant, à chaque retour, qui a changé de nom', async () => {
    const app = gatewayApp({ known: PEOPLE, corpus: { home: [postRow(20, ADA)] } });
    const client = openApp(app);
    const { profileDecor, ...account } = ADA;
    const row = { id: 'c1', type: 'group', createdAt: at(1), updatedAt: at(1), participants: [{ id: 'participante', userId: ADA.id, displayName: ADA.displayName, avatar: ADA.avatar, profileDecor, user: { ...account, identityVersion: identityVersion(ADA) } }] };
    /* Seule l'identité d'une participante a changé : la conversation n'a pas bougé, son delta est vide. */
    const { transport } = routedTransport((request) => ({
      ok: true,
      data: request.path.includes('updatedSince=') ? [] : [row],
      cursorPagination: { limit: 30, hasMore: false, nextCursor: null },
      meta: { deletedConversationIds: [], deletedConversationIdsTruncated: false },
    }));
    const lists = [new InfiniteQueryObserver(client, conversationsInfiniteOptions({ source: 'gateway', transport }) as never), new InfiniteQueryObserver(client, feedInfiniteOptions(app.deps) as never)];
    lists.forEach((list) => stops.push(list.subscribe(() => undefined)));
    await turn();

    const renamed = { ...ADA, displayName: 'Ada King' };
    app.state.accounts = [renamed];
    app.state.page = () => ({ rows: [postRow(30, renamed)] });
    const seen = app.sent().length;
    const comeBack = async () => {
      await client.invalidateQueries();
      await turn();
    };
    await comeBack();
    await comeBack();
    await comeBack();
    expect(app.sent().slice(seen)).toEqual([announced(HOME), LOOKUP, announced(HOME), announced(HOME)]);
    expect(app.store.person(ADA.id)).toMatchObject({ displayName: 'Ada King', ring: RING });
  });

  test('ce qui a changé dans les stories arrive réduit, se complète, et les stories retirées s’en vont', async () => {
    const story = (n: number, author: Account) => postRow(n, author, { type: 'STORY', expiresAt: '2099-01-01T00:00:00.000Z' });
    const app = gatewayApp({ known: [ADA] });
    app.state.page = () => ({ rows: [story(2, ADA), story(1, ADA)] });
    const client = openApp(app);
    const observer = new QueryObserver(client, storyTrayQueryOptions(app.deps) as never);
    stops.push(observer.subscribe(() => undefined));
    await turn();

    app.state.page = () => ({ rows: [story(3, BOB)], meta: { deletedIds: ['p1'], deletedIdsTruncated: false } });
    await client.invalidateQueries({ queryKey: STORY_TRAY_QUERY_KEY });
    expect(app.sent()).toEqual([announced(HOME), announced(HOME), LOOKUP]);
    expect(app.wire[1]?.query.get('updatedSince')).toBe(new Date(Date.parse(at(2)) - 5_000).toISOString());
    const tray = client.getQueryData<readonly { readonly id: string; readonly author: Author }[]>(STORY_TRAY_QUERY_KEY);
    expect(tray?.map(({ id, author }) => [id, author.username])).toEqual([['p3', 'bob'], ['p2', 'ada']]);
  });
});

describe('le fil et les commentaires de l’application', () => {
  const { request } = httpTransport;
  afterEach(() => {
    httpTransport.request = request;
    knownPeople.clear();
  });

  READS.forEach((read) => {
    test(`${read.name} : la capacité part et la page se complète, sans que l’appelant pose rien`, async () => {
      const app = gatewayApp();
      httpTransport.request = app.transport.request;
      expect(allNamed(await served(read.open({ source: 'gateway', transport: httpTransport })))).toBe(true);
      expect(app.sent()).toEqual([announced(read), LOOKUP]);
      expect(knownPeople.person(ADA.id)).toMatchObject({ displayName: 'Ada Lovelace', ring: RING });
    });
  });
});
