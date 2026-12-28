/**
 * La galerie d'une conversation et la recherche de pièces ne parcourent pas les pièces des autres (#26474).
 *
 * @jest-environment node
 */
import Fastify from 'fastify';
import { describeWithMongod, examinedBy, realPrisma, startReplicaSet, type ReplicaSet } from '../../../helpers/mongod-suite';

// Le harnais remplace le client par un bouchon : la recherche se joue ici avec celui de la passerelle.
jest.mock('@meeshy/shared/prisma/client', () => jest.requireActual('../../../../../../../packages/shared/prisma/client'));

import { AttachmentService } from '../../../../services/attachments';
import { carrierMessageStillServesWhere } from '../../../../services/attachments/carrierMessageLifecycle';
import { togetherPlayableAttachmentWhere } from '../../../../services/together/togetherGate';
import { registerAttachmentSearchRoutes } from '../../../../routes/attachments/search';
import { createGatewayPrisma } from '../../../../utils/gateway-prisma';

jest.setTimeout(180_000);

const id = (family: string, n: number): string => `${family}${n.toString(16).padStart(24 - family.length, '0')}`;
const READER = id('a', 1);
const [HERE, NEXT, ELSEWHERE] = [id('c', 1), id('c', 2), id('c', 3)] as const;
const NOW = new Date('2026-12-20T00:00:00.000Z');
const FLOOR = new Date('2026-10-20T00:00:00.000Z');
const range = (count: number) => Array.from({ length: count }, (_, n) => n);
/** Trois mois de messages. Deux pièces voisines naissent à la même milliseconde. */
const at = (n: number) => new Date(Date.parse('2026-09-15T00:00:00.000Z') + Math.floor(n / 2) * 60_000 * 60 * 24);
const MIMES = ['image/jpeg', 'video/mp4', 'audio/mp4', 'application/pdf'] as const;

/** Chaque règle du porteur ou de la pièce a ses cas ; les autres messages sont ordinaires. */
const carrierOf = (n: number) => ({
  expiresAt: null,
  ...(n % 11 === 3 ? { expiresAt: new Date('2026-12-01T00:00:00.000Z') } : {}),
  ...(n % 11 === 5 ? { viewOnceBurnAt: new Date('2026-12-01T00:00:00.000Z') } : {}),
  ...(n % 11 === 6 ? { expiresAt: new Date('2027-12-01T00:00:00.000Z') } : {}),
  ...(n % 11 === 7 ? { deletedAt: NOW } : { deletedAt: null }),
  ...(n % 11 === 8 ? { isViewOnce: true } : {}),
});

describeWithMongod('les pièces d’une conversation', () => {
  const configuredUrl = process.env.DATABASE_URL;
  let mongo: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  /** Le client de la passerelle : c'est lui qui rend littéral le texte cherché. */
  let gateway: ReturnType<typeof createGatewayPrisma>;

  const thread = async (conversationId: string, family: string, messages: number, member: boolean) => {
    const seat = id(`b${family}`, 0);
    await prisma.conversation.create({ data: { id: conversationId, identifier: `fil-${family}`, type: 'group' } });
    await prisma.participant.create({ data: { id: seat, conversationId, type: 'user', displayName: 'Siège', role: 'member', permissions: {}, isActive: true, ...(member ? { userId: READER } : {}) } as never });
    await prisma.message.createMany({ data: range(messages).map((n) => ({ id: id(`d${family}`, n), conversationId, senderId: seat, content: 'mot', originalLanguage: 'fr', createdAt: at(n), ...carrierOf(n) })) as never });
    await prisma.messageAttachment.createMany({ data: range(messages).map((n) => ({
      id: id(`e${family}`, n), messageId: id(`d${family}`, n), fileName: `p${n}`, originalName: n % 3 === 0 ? `Vacances (${n}).jpg` : `autre ${n}`, mimeType: MIMES[n % 4], fileSize: 1, filePath: `p${n}`, fileUrl: `/p${n}`,
      uploadedBy: READER, createdAt: at(n), ...(n % 13 === 4 ? { encryptionMode: 'e2ee' } : {}), ...(n % 13 === 6 ? { isViewOnce: true } : {}),
    })) as never });
  };

  beforeAll(async () => {
    mongo = await startReplicaSet();
    process.env.DATABASE_URL = mongo.url('pieces');
    prisma = realPrisma(process.env.DATABASE_URL);
    gateway = createGatewayPrisma();
    for (const [collection, key] of [['Message', { conversationId: 1, deletedAt: 1, createdAt: -1, _id: -1 }], ['MessageAttachment', { messageId: 1 }], ['Participant', { userId: 1 }]] as const) {
      await prisma.$runCommandRaw({ createIndexes: collection, indexes: [{ key, name: Object.keys(key).join('_') }] });
    }
    await prisma.user.create({ data: { id: READER, username: 'lea', displayName: 'Léa', firstName: 'L', lastName: 'A', email: 'lea@exemple.test', password: 'x', systemLanguage: 'fr', regionalLanguage: 'fr' } as never });
    await thread(HERE, '1', 200, true);
    await thread(NEXT, '2', 60, true);
    await thread(ELSEWHERE, '3', 700, false);
    await prisma.$runCommandRaw({ update: 'Message', updates: [{ q: { _id: { $oid: id('d1', 190) } }, u: { $unset: { deletedAt: 1 } } }] });
  });
  afterAll(async () => {
    await gateway?.$disconnect();
    await prisma?.$disconnect();
    await mongo?.stop();
    if (configuredUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = configuredUrl;
  });

  type GalleryOptions = NonNullable<Parameters<AttachmentService['getConversationAttachments']>[1]>;
  const gallery = async (options: GalleryOptions) =>
    (await new AttachmentService(prisma as never).getConversationAttachments(HERE, { now: NOW, ...options })).map((piece) => piece.id);
  /** Toutes les pièces que la loi de la galerie laisse voir, demandées par la relation, sans page. */
  const allowed = async (options: GalleryOptions, mimes?: readonly string[]) =>
    (await prisma.messageAttachment.findMany({
      where: {
        ...options.attachmentFilter,
        message: { ...options.messageFilter, conversationId: HERE, ...carrierMessageStillServesWhere(NOW) },
        OR: [{ encryptionMode: { not: 'e2ee' } }, { encryptionMode: { isSet: false } }],
        ...(mimes ? { mimeType: { in: [...mimes] } } : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })).map((piece) => piece.id);

  it.each<[string, GalleryOptions, readonly string[] | undefined]>([
    ['toute la galerie', {}, undefined],
    ['un genre', { type: 'video' }, ['video/mp4']],
    ['un plancher et des messages masqués', { messageFilter: { createdAt: { gte: FLOOR }, id: { notIn: [id('d1', 199), id('d1', 198)] } } }, undefined],
    ['ce qui se lit ensemble', { type: 'audio', attachmentFilter: togetherPlayableAttachmentWhere() }, ['audio/mp4']],
  ])('%s : les mêmes pièces, dans le même ordre, page par page', async (_, options, mimes) => {
    const expected = await allowed(options, mimes);

    expect(expected.length).toBeGreaterThan(10);
    expect(await gallery({ ...options, limit: 300 })).toEqual(expected);
    expect(await gallery({ ...options, limit: 7 })).toEqual(expected.slice(0, 7));
    expect(await gallery({ ...options, limit: 7, offset: 6 })).toEqual(expected.slice(6, 13));
    expect(await gallery({ ...options, limit: 7, offset: expected.length - 2 })).toEqual(expected.slice(-2));
  });

  it('descend plus bas quand les pièces récentes sont toutes écartées', async () => {
    const until = at(20);
    const expected = await allowed({ messageFilter: { createdAt: { lt: until } } });

    expect(await gallery({ messageFilter: { createdAt: { lt: until } }, limit: 5 })).toEqual(expected.slice(0, 5));
  });

  it('un lecteur arrivé tard ne fait pas relire tout ce qui précède son arrivée', async () => {
    const options = { messageFilter: { createdAt: { gte: at(190) } } };
    const expected = await allowed(options);
    const served: string[][] = [];

    const examined = await examinedBy(prisma, async () => served.push(await gallery(options)));

    expect(served).toEqual([expected]);
    expect(examined.Message).toBeLessThanOrEqual(10 * 6);
  });

  it('la galerie n’examine pas les pièces des autres conversations', async () => {
    const examined = await examinedBy(prisma, () => gallery({ limit: 20 }));

    expect(examined.MessageAttachment).toBeLessThanOrEqual(200 + 100);
  });

  type SearchPage = { readonly data: { readonly attachments: ReadonlyArray<{ readonly id: string }> }; readonly pagination: { readonly hasMore: boolean; readonly nextCursor: string | null } };
  const search = async (query: string): Promise<SearchPage> => {
    const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
    registerAttachmentSearchRoutes(app, async (request: { authContext?: unknown }) => {
      request.authContext = { type: 'user', isAuthenticated: true, isAnonymous: false, userId: READER, registeredUser: { id: READER, role: 'USER' } };
    }, gateway);
    const response = await app.inject({ method: 'GET', url: `/attachments/search?${query}` });
    await app.close();
    expect(response.statusCode).toBe(200);
    return response.json() as SearchPage;
  };
  const everyPage = async (query: string, cursor: string | null = null): Promise<string[]> => {
    const { data, pagination } = await search(`${query}&limit=5${cursor ? `&cursor=${cursor}` : ''}`);
    const ids = data.attachments.map((piece) => piece.id);
    return pagination.hasMore && pagination.nextCursor ? [...ids, ...(await everyPage(query, pagination.nextCursor))] : ids;
  };
  const findable = async (where: object) =>
    (await prisma.messageAttachment.findMany({
      where: {
        ...where, isViewOnce: false, isBlurred: false,
        message: { conversationId: { in: [HERE, NEXT] }, deletedAt: null, isEncrypted: false, isViewOnce: false, isBlurred: false, OR: [{ expiresAt: null }, { expiresAt: { isSet: false } }] },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { id: true },
    })).map((piece) => piece.id);

  it.each<[string, string, object]>([
    ['un nom, sans égard à la casse', 'q=vacances', { originalName: { contains: 'vacances', mode: 'insensitive' } }],
    ['un nom qui porte des signes', 'q=%281', { originalName: { contains: '\\(1', mode: 'insensitive' } }],
    ['les images et vidéos', 'family=media', { OR: [{ mimeType: { startsWith: 'image/' } }, { mimeType: { startsWith: 'video/' } }] }],
    ['les documents', 'family=document', { mimeType: 'application/pdf' }],
  ])('la recherche, %s : page après page, aucune pièce perdue ni servie deux fois', async (_, query, where) => {
    const expected = await findable(where);

    expect(expected.length).toBeGreaterThan(5);
    expect(await everyPage(query)).toEqual(expected);
  });

  it('la recherche n’examine pas les pièces des autres conversations', async () => {
    const examined = await examinedBy(prisma, () => search('q=vacances&limit=20'));

    expect(examined.MessageAttachment).toBeLessThanOrEqual(260 + 100);
  });
});
