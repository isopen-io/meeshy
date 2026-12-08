/**
 * `GET /api/v1/me/media-library` — la COPIE d'une story d'un autre (republiée
 * sous moi : `PostService.repostPost` recopie ses octets et note l'auteur
 * d'origine dans `snapshotAuthorId`) se range parmi MES scènes. Son origine le
 * dit par `copiesEphemeralSource`, sans jamais nommer l'auteur d'origine :
 * l'onglet Meeshy ne l'offre pas au Kernel, qui n'ouvre les fichiers bruts
 * d'une scène qu'à son auteur.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import mediaLibraryMeRoutes from '../../../../routes/me/media-library';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }) },
}));

const USER_ID = '68a000000000000000000001';
const ORIGIN_AUTHOR = '68a0000000000000000000ff';

type Row = {
  id: string;
  type: 'STORY';
  createdAt: Date;
  snapshotAuthorId: string | null;
  media: { id: string; mimeType: string; fileUrl: string }[];
};

const story = (id: string, snapshotAuthorId: string | null): Row => ({
  id,
  type: 'STORY',
  createdAt: new Date('2026-12-07T05:30:56.855Z'),
  snapshotAuthorId,
  media: [{ id: `m-${id}`, mimeType: 'image/jpeg', fileUrl: `/api/v1/attachments/file/${id}.jpg` }],
});

/** Le faux Prisma ne rend que les colonnes que la route DEMANDE. */
async function buildApp(rows: Row[]): Promise<FastifyInstance> {
  const app = Fastify();
  const findMany = async (args: { select: Record<string, unknown> }) =>
    rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => args.select[key] !== undefined)));
  app.decorate('prisma', { post: { findMany } } as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as { authContext: unknown }).authContext = {
      isAuthenticated: true,
      registeredUser: { id: USER_ID },
    };
  });
  await app.register(mediaLibraryMeRoutes);
  await app.ready();
  return app;
}

type Served = { id: string; origin: Record<string, unknown> };

async function served(rows: Row[]): Promise<Served[]> {
  const app = await buildApp(rows);
  const response = await app.inject({ method: 'GET', url: '/media-library?kind=story' });
  await app.close();
  return (response.json() as { data: Served[] }).data;
}

describe('GET /me/media-library — la copie d’une source éphémère se dit', () => {
  it('test_mediaLibrary_copyOfAnotherStory_flagsItsOrigin', async () => {
    const [copy] = await served([story('6b1644909fd87cfd63065161', ORIGIN_AUTHOR)]);
    expect(copy?.origin.copiesEphemeralSource).toBe(true);
  });

  it('test_mediaLibrary_ownStory_omitsTheFlag', async () => {
    const [own] = await served([story('6b1644909fd87cfd63065162', null)]);
    expect(own?.origin).not.toHaveProperty('copiesEphemeralSource');
  });

  it('test_mediaLibrary_copy_neverServesTheOriginAuthor', async () => {
    const body = JSON.stringify(await served([story('6b1644909fd87cfd63065163', ORIGIN_AUTHOR)]));
    expect(body).not.toContain(ORIGIN_AUTHOR);
    expect(body).not.toContain('snapshotAuthorId');
  });

  it('test_mediaLibrary_myOwnStoryRepostedByMe_isNotACopy', async () => {
    const [mine] = await served([story('6b1644909fd87cfd63065164', USER_ID)]);
    expect(mine?.origin).not.toHaveProperty('copiesEphemeralSource');
  });
});
