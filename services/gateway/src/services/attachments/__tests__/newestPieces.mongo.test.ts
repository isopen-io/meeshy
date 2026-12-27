/**
 * #26558 — la descente des pièces, fenêtre après fenêtre, sur un MongoDB RÉEL : l'ordre, les pièces nées au même
 * instant et la reprise sont écrits en langage Mongo, ce qu'aucun double ne prouve.
 *
 * @jest-environment node
 */
import { afterAll, beforeAll, expect, it } from '@jest/globals';
import { describeWithMongod, realPrisma, startReplicaSet, type ReplicaSet } from '../../../__tests__/helpers/mongod-suite';
import { newestPieces } from '../newestPieces';

const PIECES = 400;
const WANTED = 30;
/** La première fenêtre de `newestPieces` : la page et ses 50 pièces d'avance. */
const FIRST_WINDOW = WANTED + 50;

type Piece = { readonly id: string; readonly createdAt: Date };

const newestFirst = (a: Piece, b: Piece) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1);

describeWithMongod('newestPieces', () => {
  let replicaSet: ReplicaSet;
  let prisma: ReturnType<typeof realPrisma>;
  let conversations: ReadonlyArray<{ readonly conversationId: string; readonly since: null }>;
  let ranked: readonly string[];
  let carrierId: string;

  const pieceOf = (messageId: string, createdAt: Date) => ({
    messageId, fileName: 'f', originalName: 'f', mimeType: 'image/png', fileSize: 1, filePath: 'p', fileUrl: '/f', uploadedBy: messageId, createdAt,
  });
  /** Trois mois de pièces, quatre par instant : `_id` seul départage celles d'un même instant. */
  const instant = (index: number) => new Date(Date.UTC(2026, 3 + (index % 3), 1, 0, Math.floor(index / 12)));

  beforeAll(async () => {
    replicaSet = await startReplicaSet();
    prisma = realPrisma(replicaSet.url('newest_pieces'));
    const { id: viewerId } = await prisma.user.create({ data: { username: 'l', firstName: 'A', lastName: 'B', email: 'l@example.test', password: 'x', referralCode: 'l' } });
    const conversationIds = [
      (await prisma.conversation.create({ data: { identifier: 'duo', type: 'group' } })).id,
      (await prisma.conversation.create({ data: { identifier: 'groupe', type: 'group' } })).id,
    ];
    conversations = conversationIds.map((conversationId) => ({ conversationId, since: null }));
    const sender = await prisma.participant.create({ data: { conversationId: conversationIds[0]!, type: 'user', userId: viewerId, displayName: 'V', permissions: {}, sessionTokenHash: 's' } });
    await prisma.message.createMany({
      data: Array.from({ length: PIECES }, (_, index) => ({ conversationId: conversationIds[index % 2]!, senderId: sender.id, content: 'x', originalLanguage: 'fr', createdAt: instant(index), deletedAt: null })),
    });
    const messages = await prisma.message.findMany({ select: { id: true, createdAt: true } });
    carrierId = messages[0]!.id;
    await prisma.messageAttachment.createMany({ data: messages.map(({ id, createdAt }) => pieceOf(id, createdAt)) });
    ranked = (await prisma.messageAttachment.findMany({ select: { id: true, createdAt: true } })).sort(newestFirst).map(({ id }) => id);
  }, 60_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await replicaSet?.stop();
  });

  /** Ne garde qu'une pièce sur `step`, à partir du rang `first` : la page demande plusieurs fenêtres. */
  const keeping = (step: number, first: number) => {
    const kept = new Set(ranked.filter((_, rank) => rank % step === first));
    return { expected: ranked.filter((id) => kept.has(id)), read: async (ids: readonly string[]) => ids.filter((id) => kept.has(id)).map((id) => ({ id })) };
  };

  it.each([1, 3, 7, 50])('une pièce gardée sur %i : la page est celle que la mémoire compose, dans le même ordre', async (step) => {
    const { expected, read } = keeping(step, step - 1);

    const page = await newestPieces(prisma, { conversations, piece: {}, wanted: WANTED, read });

    expect(page.map(({ id }) => id)).toEqual(expected.slice(0, WANTED));
  });

  it('la page suivante reprend juste après la dernière pièce servie, même née au même instant', async () => {
    const { expected, read } = keeping(1, 0);
    const createdAt = (await prisma.messageAttachment.findUniqueOrThrow({ where: { id: expected[WANTED - 1]! }, select: { createdAt: true } })).createdAt;

    const page = await newestPieces(prisma, { conversations, piece: {}, before: { id: expected[WANTED - 1]!, createdAt }, wanted: WANTED, read });

    expect(page.map(({ id }) => id)).toEqual(expected.slice(WANTED, 2 * WANTED));
  });

  it('une pièce qui arrive pendant la descente ne fait pas servir deux fois la dernière de la fenêtre', async () => {
    const { expected, read } = keeping(7, (FIRST_WINDOW - 1) % 7);
    const arrivals: string[] = [];
    const readWhileOneArrives = async (ids: readonly string[]) => {
      if (arrivals.length === 0) arrivals.push((await prisma.messageAttachment.create({ data: pieceOf(carrierId, new Date(Date.UTC(2026, 11, 1))) })).id);
      return read(ids);
    };

    const page = await newestPieces(prisma, { conversations, piece: {}, wanted: WANTED, read: readWhileOneArrives });
    await prisma.messageAttachment.deleteMany({ where: { id: { in: arrivals } } });

    expect(page.map(({ id }) => id)).toEqual(expected.slice(0, WANTED));
  });
});
