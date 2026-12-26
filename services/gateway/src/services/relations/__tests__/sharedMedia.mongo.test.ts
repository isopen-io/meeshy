/**
 * #26473 — les médias partagés sur un MongoDB RÉEL : la portée, les protections, les genres, l'ordre et le curseur sont
 * écrits en langage Mongo, ce qu'aucun double ne prouve.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { describeWithMongod, realPrisma, returnedBy, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { sharedMediaPart } from '../sharedLinks';
import { sharedMedia, sharedMediaKindOf, type SharedAttachmentKind, type SharedScope } from '../sharedMedia';

const minute = (n: number) => new Date(Date.UTC(2026, 5, 1, 0, n));

describeWithMongod('sharedMedia', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let scope: SharedScope;
  let viewerId: string;

  const user = async (username: string) =>
    (await prisma.user.create({
      data: { username, firstName: 'A', lastName: 'B', email: `${username}@example.test`, password: 'x', referralCode: username },
    })).id;
  const conversation = async (identifier: string) => (await prisma.conversation.create({ data: { identifier, type: 'group' } })).id;

  type Protection = { readonly isViewOnce?: boolean; readonly isBlurred?: boolean; readonly isEncrypted?: boolean };
  type Carrier = Protection & { readonly expiresAt?: Date | null; readonly deletedAt?: Date; readonly content?: string };
  type Piece = Protection & { readonly mimeType: string; readonly at: Date };

  const send = async (conversationId: string, at: Date, pieces: readonly Piece[], carrier: Carrier = {}) => {
    const participant = await prisma.participant.create({ data: { conversationId, type: 'user', userId: viewerId, displayName: 'V', permissions: {}, sessionTokenHash: `${at.getTime()}-${conversationId}-${Math.random()}` } });
    const { id: messageId } = await prisma.message.create({
      data: { conversationId, senderId: participant.id, content: 'x', originalLanguage: 'fr', createdAt: at, deletedAt: null, ...carrier },
    });
    for (const { at: createdAt, mimeType, ...protection } of pieces) {
      await prisma.messageAttachment.create({
        data: { messageId, fileName: 'f', originalName: `${mimeType}@${createdAt.getUTCMinutes()}`, mimeType, fileSize: 1, filePath: 'p', fileUrl: '/f', uploadedBy: viewerId, createdAt, ...protection },
      });
    }
  };

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('shared_media'));
    viewerId = await user('lectrice');
    const [duo, group, elsewhere] = [await conversation('duo'), await conversation('groupe'), await conversation('ailleurs')];

    await send(duo, minute(10), [{ mimeType: 'image/png', at: minute(9) }, { mimeType: 'application/pdf', at: minute(9) }]);
    await send(duo, minute(20), [{ mimeType: 'video/mp4', at: minute(40) }], { expiresAt: null });
    await send(group, minute(30), [{ mimeType: 'audio/ogg', at: minute(5) }, { mimeType: 'image/jpeg', at: minute(31) }]);
    // Hors de la portée : ailleurs, avant le plancher, supprimé, protégé par le message ou par la pièce.
    await send(elsewhere, minute(30), [{ mimeType: 'image/png', at: minute(30) }]);
    await send(group, minute(1), [{ mimeType: 'image/png', at: minute(50) }]);
    await send(duo, minute(30), [{ mimeType: 'image/png', at: minute(30) }], { deletedAt: minute(31) });
    await send(duo, minute(30), [{ mimeType: 'image/png', at: minute(30) }], { expiresAt: minute(90) });
    await send(duo, minute(30), [{ mimeType: 'image/png', at: minute(30) }], { isViewOnce: true });
    await send(duo, minute(30), [{ mimeType: 'image/png', at: minute(30) }], { isBlurred: true });
    await send(duo, minute(30), [{ mimeType: 'image/png', at: minute(30) }], { isEncrypted: true });
    await send(duo, minute(30), [{ mimeType: 'image/png', at: minute(30), isViewOnce: true }, { mimeType: 'image/png', at: minute(30), isBlurred: true }]);

    scope = {
      conversationIds: [duo, group],
      historyFloor: { AND: [{ OR: [{ conversationId: duo }, { conversationId: group, createdAt: { gte: minute(2) } }] }] },
      floors: new Map([[group, minute(2)]]),
      readerParticipantIds: new Map(),
    };
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  const walk = async (kind: SharedAttachmentKind | undefined, limit: number, cursor?: string): Promise<readonly string[]> => {
    const page = await sharedMedia(prisma, { scope, viewerId, targetId: viewerId, kind, cursor, limit });
    expect(page.counts).toEqual({ image: 2, video: 1, audio: 1, file: 1, link: 0 });
    const names = page.items.map((item) => item.originalName);
    return page.pagination.nextCursor ? [...names, ...(await walk(kind, limit, page.pagination.nextCursor))] : names;
  };

  it('sert les pièces de la portée, de la plus récente à la plus ancienne, sans en perdre d’une page à l’autre', async () => {
    const everything = await walk(undefined, 100);
    expect(everything.map((name) => name.split('@')[1])).toEqual(['40', '31', '9', '9', '5']);
    expect(await walk(undefined, 1)).toEqual(everything);
    expect(await walk(undefined, 2)).toEqual(everything);
  });

  it.each(['image', 'video', 'audio', 'file'] as const)('le genre « %s » rend exactement les pièces que la mémoire y classe', async (kind) => {
    const everything = await walk(undefined, 100);
    expect(await walk(kind, 1)).toEqual(everything.filter((name) => sharedMediaKindOf(name) === kind));
  });

  it('une pièce protégée n’occupe aucune place : la page porte autant de pièces qu’on en demande', async () => {
    const page = await sharedMedia(prisma, { scope, viewerId, targetId: viewerId, limit: 5 });

    expect(page.items.map((item) => item.originalName.split('@')[1])).toEqual(['40', '31', '9', '9', '5']);
  });

  it('le plancher d’historique du lecteur, lu sur sa participation, borne les pièces comme les liens', async () => {
    const [reader, friend] = [await user('arrivante'), await user('ami')];
    const [open, bounded] = [await conversation('ouverte'), await conversation('bornee')];
    const join = (conversationId: string, userId: string, canViewHistory: boolean) =>
      prisma.participant.create({ data: { conversationId, type: 'user', userId, displayName: 'P', joinedAt: minute(15), permissions: { canViewHistory }, sessionTokenHash: `${conversationId}-${userId}` } });
    await Promise.all([join(open, reader, true), join(bounded, reader, false), join(open, friend, true), join(bounded, friend, true)]);
    for (const [conversationId, first] of [[open, 1], [bounded, 2]] as const) {
      await send(conversationId, minute(first), [{ mimeType: 'image/png', at: minute(first) }], { content: `https://example.test/${first}` });
      await send(conversationId, minute(first + 20), [{ mimeType: 'image/png', at: minute(first + 20) }], { content: `https://example.test/${first + 20}` });
    }
    const pair = { viewerId: reader, targetId: friend, limit: 10 };

    const pieces = await sharedMediaPart(prisma, pair);
    const links = await sharedMediaPart(prisma, { ...pair, kind: 'link' });

    expect(pieces.items.map((item) => item.originalName)).toEqual(['image/png@22', 'image/png@21', 'image/png@1']);
    expect(pieces.counts).toMatchObject({ image: 3, link: 3 });
    expect(links.links?.map((link) => link.url)).toEqual(['https://example.test/22', 'https://example.test/21', 'https://example.test/1']);
  });

  it('deux cents messages sans pièce de plus ne font rien rendre de plus à la base', async () => {
    const silent = await conversation('sans-piece');
    const { id: senderId } = await prisma.participant.create({ data: { conversationId: silent, type: 'user', userId: viewerId, displayName: 'V', permissions: {}, sessionTokenHash: 'sans-piece' } });
    await prisma.message.createMany({
      data: Array.from({ length: 200 }, (_, n) => ({ conversationId: silent, senderId, content: 'x', originalLanguage: 'fr', createdAt: minute(n), deletedAt: null })),
    });
    const wider: SharedScope = { ...scope, conversationIds: [...scope.conversationIds, silent], historyFloor: {} };
    const open: SharedScope = { ...scope, historyFloor: {} };
    const returned = (within: SharedScope) => returnedBy(prisma, () => sharedMedia(prisma, { scope: within, viewerId, targetId: viewerId, kind: 'image', limit: 30 }));

    expect(await returned(wider)).toEqual(await returned(open));
  });
});
