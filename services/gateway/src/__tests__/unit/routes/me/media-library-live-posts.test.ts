/**
 * `GET /api/v1/me/media-library` (#22601) — la source « Scènes » rend les
 * médias de MES posts vivants. Un post vivant n'a PAS de colonne `deletedAt`
 * dans MongoDB : `deletedAt: null` ne l'apparie pas, et la feuille Sources
 * restait vide sur le staging alors que l'auteur avait stories et posts.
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

type Row = {
  id: string;
  authorId: string;
  type: 'STORY' | 'REEL' | 'POST';
  createdAt: Date;
  deletedAt?: Date | null;
  media: { id: string; mimeType: string; fileUrl: string }[];
};

type DeletedAtClause = null | { isSet: false };

/** Le connecteur Mongo : `null` n'apparie que présent-et-nul, `isSet: false` que l'absence. */
const matchesDeletedAt = (row: Row, clause: DeletedAtClause): boolean =>
  clause === null ? row.deletedAt === null : !('deletedAt' in row);

const livePost = (overrides: Partial<Row> = {}): Row => ({
  id: '6b1644909fd87cfd63065160',
  authorId: USER_ID,
  type: 'POST',
  createdAt: new Date('2026-12-07T05:30:56.855Z'),
  media: [{ id: 'm1', mimeType: 'image/jpeg', fileUrl: '/api/v1/attachments/file/a.jpg' }],
  ...overrides,
});

async function buildApp(rows: Row[]): Promise<FastifyInstance> {
  const app = Fastify();
  const findMany = async (args: { where: { authorId: string; type: string; deletedAt: DeletedAtClause } }) =>
    rows.filter((row) =>
      row.authorId === args.where.authorId && row.type === args.where.type && matchesDeletedAt(row, args.where.deletedAt));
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

describe('GET /me/media-library — posts vivants', () => {
  it('rend le média d’un post vivant dont le document n’a pas de colonne deletedAt', async () => {
    const app = await buildApp([livePost()]);
    const response = await app.inject({ method: 'GET', url: '/media-library?kind=post' });
    expect(response.statusCode).toBe(200);
    const body = response.json() as { data: { id: string; origin: { postId: string } }[] };
    expect(body.data.map((item) => item.id)).toEqual(['m1']);
    expect(body.data[0]?.origin.postId).toBe('6b1644909fd87cfd63065160');
    await app.close();
  });

  it('ne rend pas le média d’un post supprimé', async () => {
    const app = await buildApp([livePost({ deletedAt: new Date('2026-12-07T06:00:00.000Z') })]);
    const response = await app.inject({ method: 'GET', url: '/media-library?kind=post' });
    expect((response.json() as { data: unknown[] }).data).toEqual([]);
    await app.close();
  });
});
