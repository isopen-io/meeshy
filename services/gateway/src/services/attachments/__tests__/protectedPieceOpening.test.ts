/**
 * Qui a ouvert cette pièce protégée ? (#21818)
 *
 * @jest-environment node
 */
import { describe, expect, it } from '@jest/globals';

import { matchesMongoWhere } from '../../../__tests__/helpers/mongo-where';
import { openedPieceReaders, sideContentProducibleForReader } from '../protectedPieceOpening';

const NOW = new Date('2026-12-24T18:00:00Z');
const minutes = (count: number) => new Date(NOW.getTime() + count * 60_000);
const PLAIN = { isViewOnce: false, isBlurred: false, effectFlags: 0, isEncrypted: false, encryptionMode: null };

type Row = Record<string, unknown>;
type World = {
  readonly piece?: Row;
  readonly message?: Row | null;
  readonly listened?: readonly string[];
  readonly consumed?: Readonly<Record<string, Date>>;
  readonly members?: readonly Row[];
  readonly failing?: boolean;
};

const AUTHOR = { id: 'p-author', userId: 'u-author', conversationId: 'c', isActive: true };
const READER = { id: 'p-reader', userId: 'u-reader', conversationId: 'c', isActive: true };
const OTHER = { id: 'p-other', userId: 'u-other', conversationId: 'c', isActive: true };

const prismaOf = (world: World) => {
  const members = world.members ?? [AUTHOR, READER, OTHER];
  const message = world.message === null ? null : {
    ...PLAIN, id: 'm', conversationId: 'c', senderId: AUTHOR.id, createdAt: minutes(-60), expiresAt: null, deletedAt: null, ephemeralDuration: null, ...world.message,
  };
  const statuses = Object.entries(world.consumed ?? {}).map(([participantId, viewedOnceAt]) => ({ messageId: 'm', participantId, viewedOnceAt, ephemeralExpiresAt: null }));
  const listens = (world.listened ?? []).map((participantId) => ({ attachmentId: 'a', participantId, listenedAt: minutes(-1) }));
  const table = (rows: readonly Row[]) => ({
    findMany: async ({ where }: { where: Row }) => rows.filter((row) => matchesMongoWhere(row, where)),
    findFirst: async ({ where }: { where: Row }) => rows.find((row) => matchesMongoWhere(row, where)) ?? null,
  });
  return {
    messageAttachment: {
      findUnique: async () => {
        if (world.failing) throw new Error('injoignable');
        return { ...PLAIN, ...world.piece, message };
      },
    },
    participant: table(members),
    messageStatusEntry: table(statuses),
    attachmentStatusEntry: table(listens),
    conversationShareLink: table([]),
  } as never;
};

const asks = (world: World, reader: Parameters<typeof sideContentProducibleForReader>[1]['reader'] = { userId: READER.userId }) =>
  sideContentProducibleForReader(prismaOf(world), { attachmentId: 'a', reader, now: NOW });

const readersOf = async (world: World) => (await openedPieceReaders(prismaOf(world), 'a', NOW)).map((reader) => reader.id);

describe('sideContentProducibleForReader', () => {
  it('une pièce ordinaire se traite sans question', async () => {
    await expect(asks({})).resolves.toBe(true);
  });

  it.each<[string, World]>([
    ['en vue unique', { piece: { isViewOnce: true } }],
    ['d’un message en vue unique', { message: { isViewOnce: true } }],
    ['floutée', { message: { isBlurred: true } }],
    ['éphémère', { message: { expiresAt: minutes(5) } }],
    ['en vue unique ouverte par un autre', { message: { isViewOnce: true }, consumed: { [OTHER.id]: NOW } }],
    ['floutée écoutée par un autre', { message: { isBlurred: true }, listened: [OTHER.id] }],
    ['en vue unique écoutée sans être consommée', { message: { isViewOnce: true }, listened: [READER.id] }],
    ['en vue unique refermée', { message: { isViewOnce: true }, consumed: { [READER.id]: minutes(-10) } }],
    ['éphémère échue', { message: { expiresAt: minutes(-1) }, listened: [READER.id] }],
    ['écoutée puis quittée', { message: { isBlurred: true }, listened: [READER.id], members: [AUTHOR, { ...READER, isActive: false }] }],
  ])('une pièce %s reste fermée à ce lecteur', async (_name, world) => {
    await expect(asks(world)).resolves.toBe(false);
  });

  it.each<[string, World]>([
    ['floutée et écoutée', { message: { isBlurred: true }, listened: [READER.id] }],
    ['éphémère et écoutée', { message: { expiresAt: minutes(5) }, listened: [READER.id] }],
    ['en vue unique consommée à l’instant', { message: { isViewOnce: true }, consumed: { [READER.id]: minutes(-1) } }],
  ])('une pièce %s s’ouvre à ce lecteur', async (_name, world) => {
    await expect(asks(world)).resolves.toBe(true);
  });

  it('son auteur l’a ouverte par nature', async () => {
    await expect(asks({ message: { isBlurred: true } }, { userId: AUTHOR.userId })).resolves.toBe(true);
  });

  it('un invité est jugé sur sa participation', async () => {
    const guest = { ...READER, userId: null };
    const world: World = { message: { isBlurred: true }, listened: [guest.id], members: [AUTHOR, guest] };
    await expect(asks(world, { participantId: guest.id })).resolves.toBe(true);
    await expect(asks({ ...world, listened: [] }, { participantId: guest.id })).resolves.toBe(false);
  });

  it.each<[string, World]>([
    ['chiffrée sur l’appareil', { piece: { encryptionMode: 'e2ee', isEncrypted: true } }],
    ['d’un message de bout en bout', { message: { encryptionMode: 'e2ee', isEncrypted: true } }],
    ['d’un message supprimé', { message: { deletedAt: NOW } }],
  ])('une pièce %s reste fermée même à qui l’a ouverte', async (_name, world) => {
    const blurred = { ...world, piece: { isBlurred: true, ...world.piece }, listened: [READER.id] };
    await expect(asks(blurred)).resolves.toBe(false);
    await expect(asks(blurred, { userId: AUTHOR.userId })).resolves.toBe(false);
  });

  it('une lecture en échec ne vaut pas ouverture', async () => {
    await expect(asks({ failing: true })).resolves.toBe(false);
  });
});

describe('openedPieceReaders', () => {
  it('rend l’auteur et les seuls lecteurs qui ont ouvert la pièce', async () => {
    await expect(readersOf({ message: { isBlurred: true }, listened: [READER.id] })).resolves.toEqual([AUTHOR.id, READER.id]);
    await expect(readersOf({ message: { isViewOnce: true }, listened: [OTHER.id], consumed: { [READER.id]: NOW } })).resolves.toEqual([AUTHOR.id, READER.id]);
  });

  it('ne rend personne pour une pièce que la passerelle ne lit pas', async () => {
    await expect(readersOf({ piece: { isBlurred: true }, message: { encryptionMode: 'e2ee', isEncrypted: true }, listened: [READER.id] })).resolves.toEqual([]);
  });

  it('une lecture en échec se propage', async () => {
    await expect(readersOf({ failing: true })).rejects.toThrow();
  });
});
