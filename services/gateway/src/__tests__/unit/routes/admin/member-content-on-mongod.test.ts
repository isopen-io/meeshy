/**
 * La fiche d'un membre se lit depuis ce que CE membre a produit, pas depuis la plateforme (#26474).
 *
 * Sur un vrai MongoDB, avec son profileur : on lit, d'autres écrivent, on relit. La réponse ne bouge pas, et ce que la
 * base examine non plus.
 *
 * @jest-environment node
 */
import Fastify, { type FastifyInstance } from 'fastify';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';
import { userAdminRoutes } from '../../../../routes/admin/users';

jest.setTimeout(180_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const ADMIN = id('a', 1);
const MEMBER = id('a', 2);
const OTHER = id('a', 3);
const at = (minutes: number) => new Date(Date.parse('2026-12-01T00:00:00.000Z') + minutes * 60_000);

const INDEXES: Readonly<Record<string, readonly Record<string, 1>[]>> = {
  Participant: [{ userId: 1 }],
  Message: [{ senderId: 1 }],
  Reaction: [{ participantId: 1 }],
  Post: [{ authorId: 1, type: 1, createdAt: 1 }],
  PostMedia: [{ postId: 1, order: 1 }],
  MessageAttachment: [{ uploadedBy: 1 }],
};

describeWithMongod('la fiche d’un membre', () => {
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let app: FastifyInstance;

  /** Une place, un message, une réaction, une publication et sa photo, de la même personne. */
  const produce = async (userId: string, numbers: readonly number[], post: Record<string, unknown> = {}) => {
    await prisma.participant.createMany({ data: numbers.map((n) => ({ id: id('b', n), conversationId: id('c', n), userId, type: 'user', displayName: `m${n}`, role: 'member', isActive: true, permissions: {} })) as never });
    await prisma.message.createMany({ data: numbers.map((n) => ({ id: id('d', n), conversationId: id('c', n), senderId: id('b', n), content: `Ligne ${n}`, originalLanguage: 'fr', createdAt: at(n), deletedAt: null })) as never });
    await prisma.reaction.createMany({ data: numbers.map((n) => ({ messageId: id('d', n), participantId: id('b', n), emoji: '👍' })) as never });
    await prisma.post.createMany({ data: numbers.map((n) => ({ id: id('e', n), authorId: userId, type: 'POST', visibility: 'PUBLIC', content: `Publication ${n}`, createdAt: at(n), ...post })) as never });
    await prisma.postMedia.createMany({ data: numbers.map((n) => ({ id: id('f', n), postId: id('e', n), fileName: `${n}.jpg`, originalName: `${n}.jpg`, mimeType: 'image/jpeg', fileSize: 10, filePath: `/${n}.jpg`, fileUrl: `https://fichiers.exemple.test/${n}.jpg`, uploaderId: userId, order: 0, createdAt: at(n) })) as never });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    prisma = realPrisma(mongo.url('fiche'));
    for (const [collection, keys] of Object.entries(INDEXES)) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: keys.map((key) => ({ key, name: Object.keys(key).join('_') })) });
    }
    await prisma.user.createMany({ data: ([[ADMIN, 'ADMIN'], [MEMBER, 'USER'], [OTHER, 'USER']] as const).map(([userId, role], n) => ({ id: userId, username: `personne${n}`, displayName: `Personne ${n}`, firstName: 'P', lastName: String(n), email: `p${n}@exemple.test`, password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr', role })) as never });
    await produce(MEMBER, [1, 2, 3]);
    await produce(MEMBER, [4], { visibility: 'FRIENDS' });

    app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    app.decorate('prisma', prisma as never);
    app.decorate('authenticate', async (request) => {
      Object.assign(request, { authContext: { type: 'user', isAuthenticated: true, isAnonymous: false, userId: ADMIN, registeredUser: { id: ADMIN, role: 'ADMIN' } } });
    });
    await app.register(userAdminRoutes);
    await app.ready();
  });
  afterAll(async () => {
    await app?.close();
    await prisma?.$disconnect();
    await mongo?.stop();
  });

  const get = async (path: string) => {
    const reply = await app.inject({ method: 'GET', url: `/admin/users/${MEMBER}/${path}` });
    expect({ path, status: reply.statusCode }).toEqual({ path, status: 200 });
    return reply.json();
  };

  it('compte ce qu’il a produit', async () => {
    const { data } = await get('stats');
    expect(data).toMatchObject({ messagesSent: 4, reactionsGiven: 4, mediaUploaded: 4, posts: 4, conversations: 4 });
  });

  it('montre ses médias, les plus récents d’abord, une page après l’autre', async () => {
    const [first, second] = [await get('media?limit=3'), await get('media?limit=3&offset=3')];
    expect(first.data.map((row: { id: string }) => row.id)).toEqual([4, 3, 2].map((n) => id('f', n)));
    expect(second.data.map((row: { id: string }) => row.id)).toEqual([id('f', 1)]);
    expect(first.pagination).toMatchObject({ total: 4, hasMore: true });
  });

  it('n’offre pour photo de profil que ce qu’il a rendu public', async () => {
    const { data, pagination } = await get('profile-image-candidates?limit=2&offset=1');
    expect(data.map((row: { id: string }) => row.id)).toEqual([2, 1].map((n) => id('f', n)));
    expect(pagination).toMatchObject({ total: 3, hasMore: false });
  });

  it.each([['stats', 1], ['media', 2], ['profile-image-candidates', 3]])('%s : ce que les autres produisent n’y ajoute rien', async (path, round) => {
    const [answer, before] = [await get(path), await examinedBy(prisma, () => get(path))];
    await produce(OTHER, Array.from({ length: 300 }, (_, n) => 1_000 * round + n));
    const [after, examined] = [await get(path), await examinedBy(prisma, () => get(path))];

    expect(after).toEqual(answer);
    for (const collection of ['Participant', 'Message', 'Reaction', 'Post', 'PostMedia']) {
      expect({ collection, more: Math.max(0, (examined[collection] ?? 0) - (before[collection] ?? 0) - 20) }).toEqual({ collection, more: 0 });
    }
  });
});
