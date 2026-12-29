/**
 * #16894 — LA RÉPONSE D'UNE REPUBLICATION TAIT CE QUI VOYAGE AVEC LA STORY.
 *
 * `POST /posts/:postId/republish` sert la story relue (`postInclude`) : son
 * aperçu de commentaires et la source `repostOf` d'un auteur séparé du
 * lecteur par un blocage — dans les deux sens — ne doivent pas partir dans
 * le corps servi. Les autres portes passent déjà par `servePublishedPost` ;
 * celle-ci composait son lecteur par `wireReaderFromRequest` seul.
 *
 * Le témoin passe par `app.inject()`, donc par la SÉRIALISATION : c'est la
 * seule place d'où l'on voit ce qui sort. La lecture des blocages est celle
 * de `servedWireReader` (`findUnique` + `findRaw` dérivé de `findMany` via
 * `withBlockRawRead`), comme dans `post-detail-separated-companions-20204`.
 *
 * @jest-environment node
 */

import { withBlockRawRead } from '../../../helpers/block-raw-read';
import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockRepublishStory = jest.fn<any>();
const mockGetPostById = jest.fn<any>();

// Le harnais ne porte pas `republishStory` dans son `postServiceModule` :
// la fabrique reste ici, limitée à ce que la route lit. Les autres doubles
// viennent du harnais, comme dans les suites d'interactions.
jest.mock('../../../../services/PostService', () => ({
  PostService: jest.fn().mockImplementation(() => ({
    republishStory: (...args: any[]) => mockRepublishStory(...args),
    getPostById: (...args: any[]) => mockGetPostById(...args),
  })),
}));
jest.mock('../../../../services/MediaService', () => require('./interactions.harness').mediaServiceModule());
jest.mock('../../../../services/MentionService', () => require('./interactions.harness').mentionServiceModule());
jest.mock('../../../../services/TrackingLinkService', () => require('./interactions.harness').trackingLinkServiceModule());
jest.mock('../../../../middleware/rate-limiter', () => require('./interactions.harness').rateLimiterModule());
jest.mock('../../../../utils/withMutationLog', () =>
  require('./interactions.harness').withMutationLogModule(
    jest.requireActual('../../../../utils/withMutationLog') as object,
  ),
);
jest.mock('../../../../services/CacheStore', () => require('./interactions.harness').cacheStoreModule());
jest.mock('../../../../services/posts/moderationHold', () => ({
  ...(jest.requireActual('../../../../services/posts/moderationHold') as object),
  mayRepostSource: async () => true,
  audienceChangeVerdict: async () => ({ refusal: null, clearsPriorVisibility: false }),
}));

// L'import de la route vient avant celui du harnais (cycle, cf. harnais).
import '../../../../routes/posts/interactions';
import { buildApp, USER_ID, POST_ID } from './interactions.harness';

/** Celui que le lecteur (l'auteur de la story) a bloqué. */
const BLOCKED = '507f1f77bcf86cd799439003';
/** Celui qui a bloqué le lecteur — l'autre sens. */
const BLOCKER = '507f1f77bcf86cd799439004';
/** Ni bloqué ni bloqueur. */
const OTHER = '507f1f77bcf86cd799439005';

const person = (id: string) => ({ id, username: `u${id.slice(-2)}`, displayName: null, avatar: null });

type Blocks = { readonly blockedByViewer: readonly string[]; readonly blockers: readonly string[] };

function republishedWith(overrides: Record<string, unknown> = {}) {
  return {
    id: POST_ID,
    type: 'STORY',
    visibility: 'PUBLIC',
    authorId: USER_ID,
    author: person(USER_ID),
    visibilityUserIds: [],
    postMentions: [],
    ...overrides,
  };
}

async function buildAppWithBlocks(blocks: Blocks) {
  const findUnique = jest.fn<any>(async () => ({ blockedUserIds: [...blocks.blockedByViewer] }));
  const findMany = jest.fn<any>(async () => blocks.blockers.map((id) => ({ id })));
  const prisma = { user: withBlockRawRead({ findUnique, findMany }) } as any;
  const app = await buildApp({ prisma });
  return { app, findUnique, findMany };
}

const republish = (app: Awaited<ReturnType<typeof buildApp>>) =>
  app.inject({ method: 'POST', url: `/posts/${POST_ID}/republish` });

beforeEach(() => {
  mockRepublishStory.mockReset();
  mockGetPostById.mockReset();
  mockGetPostById.mockResolvedValue(null);
});

describe('#16894 — POST /posts/:postId/republish et ce qui voyage avec la story', () => {
  it('retire du corps servi le commentaire d’un auteur bloqué par le lecteur', async () => {
    mockRepublishStory.mockResolvedValue(republishedWith({
      comments: [{ id: 'c-blocked', content: 'COMMENTAIRE-BLOQUE', author: person(BLOCKED) }],
      repostOf: null,
    }));
    const { app } = await buildAppWithBlocks({ blockedByViewer: [BLOCKED], blockers: [] });

    const res = await republish(app);

    expect(res.statusCode).toBe(200);
    const served = res.json().data as { comments: ReadonlyArray<{ id: string }> };
    expect(served.comments).toEqual([]);
    expect(res.body).not.toContain('COMMENTAIRE-BLOQUE');
    await app.close();
  });

  it('retire du corps servi le commentaire d’un auteur qui a bloqué le lecteur', async () => {
    mockRepublishStory.mockResolvedValue(republishedWith({
      comments: [{ id: 'c-blocker', content: 'COMMENTAIRE-BLOQUEUR', author: person(BLOCKER) }],
      repostOf: null,
    }));
    const { app } = await buildAppWithBlocks({ blockedByViewer: [], blockers: [BLOCKER] });

    const res = await republish(app);

    expect(res.statusCode).toBe(200);
    const served = res.json().data as { comments: ReadonlyArray<{ id: string }> };
    expect(served.comments).toEqual([]);
    expect(res.body).not.toContain('COMMENTAIRE-BLOQUEUR');
    await app.close();
  });

  it('sert repostOf en null quand la source est d’un auteur bloqué par le lecteur', async () => {
    mockRepublishStory.mockResolvedValue(republishedWith({
      comments: [],
      repostOf: { id: 'src-blocked', content: 'SOURCE-BLOQUEE', author: person(BLOCKED), postMentions: [] },
    }));
    const { app } = await buildAppWithBlocks({ blockedByViewer: [BLOCKED], blockers: [] });

    const res = await republish(app);

    expect(res.statusCode).toBe(200);
    expect((res.json().data as { repostOf: unknown }).repostOf).toBeNull();
    expect(res.body).not.toContain('SOURCE-BLOQUEE');
    await app.close();
  });

  it('sert repostOf en null quand la source est d’un auteur qui a bloqué le lecteur', async () => {
    mockRepublishStory.mockResolvedValue(republishedWith({
      comments: [],
      repostOf: { id: 'src-blocker', content: 'SOURCE-BLOQUEUR', author: person(BLOCKER), postMentions: [] },
    }));
    const { app } = await buildAppWithBlocks({ blockedByViewer: [], blockers: [BLOCKER] });

    const res = await republish(app);

    expect(res.statusCode).toBe(200);
    expect((res.json().data as { repostOf: unknown }).repostOf).toBeNull();
    expect(res.body).not.toContain('SOURCE-BLOQUEUR');
    await app.close();
  });

  it('garde le commentaire et la source d’un auteur non séparé — la garde ne vide pas l’aperçu', async () => {
    mockRepublishStory.mockResolvedValue(republishedWith({
      comments: [{ id: 'c-other', content: 'COMMENTAIRE-AUTRE', author: person(OTHER) }],
      repostOf: { id: 'src-other', content: 'SOURCE-AUTRE', author: person(OTHER), postMentions: [] },
    }));
    const { app } = await buildAppWithBlocks({ blockedByViewer: [BLOCKED], blockers: [BLOCKER] });

    const res = await republish(app);

    expect(res.statusCode).toBe(200);
    const served = res.json().data as {
      comments: ReadonlyArray<{ id: string }>;
      repostOf: { id: string } | null;
    };
    expect(served.comments.map((c) => c.id)).toEqual(['c-other']);
    expect(served.repostOf?.id).toBe('src-other');
    expect(res.body).toContain('COMMENTAIRE-AUTRE');
    expect(res.body).toContain('SOURCE-AUTRE');
    await app.close();
  });

  it('sans compagnon, la réponse est inchangée et les blocages ne sont pas lus', async () => {
    mockRepublishStory.mockResolvedValue(republishedWith());
    const { app, findUnique, findMany } = await buildAppWithBlocks({ blockedByViewer: [BLOCKED], blockers: [BLOCKER] });

    const res = await republish(app);

    expect(res.statusCode).toBe(200);
    expect((res.json().data as { id: string }).id).toBe(POST_ID);
    expect(findUnique).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
    await app.close();
  });
});
