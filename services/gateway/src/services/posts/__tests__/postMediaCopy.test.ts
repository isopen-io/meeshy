import { jest } from '@jest/globals';
import { copyPostMedia, POST_MEDIA_COPY_SELECT, type PostMediaCopySource } from '../postMediaCopy';

/**
 * #21810 — la nature d'un son suit la copie : un réel compagnon ou une
 * publication sœur d'un talkie ou d'un fichier son garde sa forme, comme
 * dans la publication source.
 */
describe('postMediaCopy — la nature d’un son suit la copie (#21810)', () => {
  const makeSource = (overrides: Partial<PostMediaCopySource> = {}): PostMediaCopySource => ({
    id: 'source-1',
    fileName: 'son.mp3',
    originalName: 'son.mp3',
    mimeType: 'audio/mpeg',
    fileSize: 4242,
    filePath: '2026/08/u1/son.mp3',
    fileUrl: 'https://gate.meeshy.me/api/v1/attachments/file/2026/08/u1/son.mp3',
    width: null,
    height: null,
    thumbnailUrl: null,
    thumbHash: null,
    duration: 4200,
    codec: null,
    lensSlug: null,
    ...overrides,
  });

  const buildPrisma = () => ({
    postMedia: {
      create: jest.fn<any>().mockResolvedValue({ id: 'copy-1' }),
      deleteMany: jest.fn<any>().mockResolvedValue(undefined),
    },
  });

  const buildStorage = () => ({
    duplicate: jest.fn<any>().mockResolvedValue({
      fileUrl: 'https://gate.meeshy.me/api/v1/attachments/file/2026/08/u2/copie.mp3',
      filePath: '2026/08/u2/copie.mp3',
      fileName: 'copie.mp3',
      fileSize: 4242,
      mimeType: 'audio/mpeg',
    }),
    delete: jest.fn<any>().mockResolvedValue(undefined),
  });

  const createdData = (prisma: ReturnType<typeof buildPrisma>): any =>
    (prisma.postMedia.create as jest.Mock<any>).mock.calls[0][0].data;

  it('le select de copie lit la nature de la source', () => {
    expect(POST_MEDIA_COPY_SELECT).toHaveProperty('audioKind', true);
  });

  it('une copie d’un talkie garde audioKind talkie', async () => {
    const source = makeSource({ audioKind: 'talkie' });
    const prisma = buildPrisma();

    await copyPostMedia({ prisma: prisma as any, storage: buildStorage() as any, authorId: 'user-2', sources: [source] });

    expect(createdData(prisma)).toMatchObject({ audioKind: 'talkie' });
  });

  it('une copie d’un fichier son garde audioKind file', async () => {
    const source = makeSource({ audioKind: 'file' });
    const prisma = buildPrisma();

    await copyPostMedia({ prisma: prisma as any, storage: buildStorage() as any, authorId: 'user-2', sources: [source] });

    expect(createdData(prisma)).toMatchObject({ audioKind: 'file' });
  });

  it('sans nature, aucune colonne de nature n’est posée sur la copie', async () => {
    const prisma = buildPrisma();

    await copyPostMedia({ prisma: prisma as any, storage: buildStorage() as any, authorId: 'user-2', sources: [makeSource()] });

    expect(createdData(prisma)).not.toHaveProperty('audioKind');
  });
});
