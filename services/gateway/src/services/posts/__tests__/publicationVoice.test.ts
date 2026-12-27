/**
 * La voix d'une publication : elle vient de la publication d'origine.
 *
 * @jest-environment node
 */
import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { promises as fs } from 'fs';
import os from 'os';
import path from 'path';
import { PostType } from '@meeshy/shared/prisma/client';
import { CreatePostSchema } from '../../../routes/posts/types';
import { configureAtRestFileAccess, type AtRestFileAccess } from '../../attachments/atRest/atRestFiles';
import { MediaService } from '../../MediaService';
import { PostService } from '../../PostService';
import type { PostReactionService } from '../../PostReactionService';

jest.mock('../PostAudioService', () => ({ PostAudioService: { shared: { processPostAudio: jest.fn(async () => undefined) }, init: jest.fn() } }));

const ROUTE = '/api/v1/attachments/file/';
const COPY = 'snapshots/snapshot_0b6f3a52-6d0c-4d35-9d4e-2b8f6f1c7a11.m4a';
const PIECE = '2026/12/u1/note_0b6f3a52-6d0c-4d35-9d4e-2b8f6f1c7a12.m4a';
const SEALED = '2026/12/u1/0123456789abcdef0123456789abcdef.m4a';

type Row = Record<string, unknown>;

let uploads: string;

function world(source: Row, rows: { readonly media?: readonly string[]; readonly attachments?: readonly string[] } = {}) {
  const created: Row[] = [];
  const holds = (keys: readonly string[] = []) => ({
    findFirst: jest.fn(async (query: { where: { filePath?: string } }) => (keys.includes(query.where.filePath ?? '') ? { id: 'ligne' } : null)),
    findMany: jest.fn(async () => []),
    updateMany: jest.fn(async () => ({ count: 0 })),
  });
  const prisma = {
    post: {
      findFirst: jest.fn(async () => ({ id: 'source', authorId: 'u1', type: PostType.STATUS, visibility: 'PUBLIC', visibilityUserIds: [], media: [], moodEmoji: '🔥', ...source })),
      create: jest.fn(async (query: { data: Row }) => {
        created.push(query.data);
        return { id: 'neuf', media: [], ...query.data };
      }),
      update: jest.fn(async () => ({})),
      findUnique: jest.fn(async () => null),
    },
    postMedia: holds(rows.media),
    messageAttachment: holds(rows.attachments),
    user: { findUnique: jest.fn(async () => null) },
  };
  const service = new PostService(prisma as never, new MediaService(uploads), undefined, { addReaction: jest.fn(), removeReaction: jest.fn() } as unknown as PostReactionService);
  return { service, created };
}

const put = async (key: string) => {
  await fs.mkdir(path.dirname(path.join(uploads, key)), { recursive: true });
  await fs.writeFile(path.join(uploads, key), key);
};
const copies = async () => (await fs.readdir(path.join(uploads, 'snapshots')).catch(() => [])).filter((name) => name !== path.basename(COPY));
const mood = (fields: Row) => ({ type: PostType.STATUS, visibility: 'PUBLIC', moodEmoji: '🔥', ...fields }) as never;

beforeEach(async () => {
  uploads = await fs.mkdtemp(path.join(os.tmpdir(), 'publication-voice-'));
  await Promise.all([COPY, PIECE, SEALED].map(put));
});

afterEach(async () => {
  configureAtRestFileAccess(null);
  await fs.rm(uploads, { recursive: true, force: true });
});

describe('publier', () => {
  it.each(['https://media.example/voix.m4a', 'snapshots/voix.m4a', '', 'voix'])('un client publié qui joint « %s » publie toujours', (audioUrl) => {
    expect(CreatePostSchema.safeParse({ type: 'STATUS', moodEmoji: '🔥', audioUrl }).success).toBe(true);
  });

  it('une publication sans origine n’a pas de voix à reprendre', async () => {
    const { service, created } = world({});
    await service.createPost(mood({ audioUrl: `https://media.example${ROUTE}${encodeURIComponent(PIECE)}` }), 'u2');
    expect(created).toHaveLength(1);
    expect(created[0]?.audioUrl).toBeUndefined();
  });

  it('une republication reprend la voix et la durée de son origine', async () => {
    const { service, created } = world({ audioUrl: COPY, audioDuration: 4200 });
    await service.createPost(mood({ repostOfId: 'source', audioUrl: 'https://media.example/autre.m4a', audioDuration: 9 }), 'u2');
    expect(created[0]).toMatchObject({ audioUrl: COPY, audioDuration: 4200, repostOfId: 'source' });
  });

  it('une republication qui ne joint pas de voix n’en gagne pas', async () => {
    const { service, created } = world({ audioUrl: COPY, audioDuration: 4200 });
    await service.createPost(mood({ repostOfId: 'source' }), 'u2');
    expect(created[0]?.audioUrl).toBeUndefined();
  });

  it('une origine sans voix reconnue laisse la republication sans voix', async () => {
    const { service, created } = world({ audioUrl: PIECE });
    await service.createPost(mood({ repostOfId: 'source', audioUrl: 'https://media.example/voix.m4a' }), 'u2');
    expect(created).toHaveLength(1);
    expect(created[0]?.audioUrl).toBeUndefined();
  });
});

describe('repartager une humeur', () => {
  const FORMS = [COPY, `${ROUTE}${encodeURIComponent(COPY)}`, `https://media.example${ROUTE}${encodeURIComponent(COPY)}`];

  it.each(FORMS)('la voix d’une copie de publication se recopie (%s)', async (audioUrl) => {
    const { service, created } = world({ audioUrl, audioDuration: 4200 });
    await service.repostPost('source', 'u2', { targetType: PostType.STATUS });
    expect(created[0]).toMatchObject({ audioDuration: 4200, audioUrl: expect.stringMatching(/^snapshots\/snapshot_/) });
    expect(await fs.readFile(path.join(uploads, created[0]?.audioUrl as string), 'utf8')).toBe(COPY);
  });

  const copyNamed = (extension: string) => COPY.replace('.m4a', extension);

  it.each([
    '.m4a', '.M4A', '.m4b', '.m4r', '.mp4', '.aac', '.mp3', '.mp2', '.mpga', '.wav', '.wave', '.ogg', '.oga', '.opus', '.webm', '.weba',
    '.caf', '.aif', '.aiff', '.aifc', '.au', '.flac', '.amr', '.3gp', '.3gpp', '.mka',
  ])('une voix enregistrée en « %s » se recopie', async (extension) => {
    await put(copyNamed(extension));
    const { service, created } = world({ audioUrl: copyNamed(extension) });
    await service.repostPost('source', 'u2', { targetType: PostType.STATUS });
    expect(created[0]?.audioUrl).toMatch(/^snapshots\/snapshot_/);
  });

  it.each(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif', '.heic', '.mov', '.pdf', '.m4a.jpg', ''])('une copie en « %s » n’est pas une voix', async (extension) => {
    await put(copyNamed(extension));
    const { service, created } = world({ audioUrl: copyNamed(extension) });
    await service.repostPost('source', 'u2', { targetType: PostType.STATUS });
    expect(created).toHaveLength(1);
    expect(created[0]?.audioUrl).toBeUndefined();
  });

  it('la voix portée par un média de la publication se recopie', async () => {
    const { service, created } = world({ audioUrl: `${ROUTE}${encodeURIComponent(PIECE)}`, media: [{ id: 'm1', fileUrl: PIECE, mimeType: 'audio/mp4' }] });
    await service.repostPost('source', 'u2', { targetType: PostType.STATUS });
    expect(await fs.readFile(path.join(uploads, created[0]?.audioUrl as string), 'utf8')).toBe(PIECE);
  });

  it.each([
    ['un fichier qui n’est pas à la publication', PIECE, {}],
    ['une copie portée par une autre publication', COPY, { media: [COPY] }],
    ['une copie portée par un message', COPY, { attachments: [COPY] }],
    ['un nom de copie inattendu', `snapshots/../${PIECE}`, {}],
    ['une adresse étrangère', 'https://media.example/voix.m4a', {}],
  ])('%s : l’humeur est repartagée sans voix', async (_name, audioUrl, rows) => {
    const { service, created } = world({ audioUrl, audioDuration: 4200 }, rows);
    await service.repostPost('source', 'u2', { targetType: PostType.STATUS });
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ moodEmoji: '🔥', repostOfId: 'source' });
    expect(created[0]?.audioUrl).toBeUndefined();
    expect(created[0]?.audioDuration).toBeUndefined();
    expect(await copies()).toEqual([]);
  });

  it.each([
    ['à sa forme', SEALED, null],
    ['à sa ligne', PIECE, { find: async (key: string) => (key === PIECE ? { storageKey: key } : null) }],
  ])('un fichier scellé, reconnu %s, reste fermé', async (_name, key, store) => {
    if (store !== null) configureAtRestFileAccess({ store, keyring: {} } as unknown as AtRestFileAccess);
    const { service, created } = world({ audioUrl: key, media: [{ id: 'm1', fileUrl: COPY, mimeType: 'audio/mp4' }, { id: 'm2', fileUrl: key, mimeType: 'audio/mp4' }] });
    jest.spyOn(MediaService.prototype, 'duplicateMedia').mockResolvedValue({ fileUrl: 'snapshots/n.m4a', filePath: 'snapshots/n.m4a', fileName: 'n.m4a', fileSize: 1, mimeType: 'audio/mp4' });
    await service.repostPost('source', 'u2', { targetType: PostType.STATUS });
    jest.restoreAllMocks();
    expect(created[0]?.audioUrl).toBeUndefined();
  });
});
