/**
 * `GET /me/media-library` — ce que la route SERT à ses bornes (#21607) : le
 * cliquet de source voit qu'elle décode par `validatePagination`, pas avec quel
 * plafond ni si la page rendue s'y tient.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyRequest } from 'fastify';
import mediaLibraryMeRoutes from '../../../../routes/me/media-library';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn() }) },
}));

const USER_ID = '68a000000000000000000001';

async function page(count: number, query = '') {
  const rows = Array.from({ length: count }, (_, n) => ({
    id: (count - n).toString(16).padStart(24, '0'), type: 'POST', createdAt: new Date('2026-12-07T05:30:56Z'), content: null, snapshotAuthorId: null,
    media: [{ id: `m${count - n}`, mimeType: 'image/jpeg', fileUrl: '/f/a.jpg' }],
  }));
  const app = Fastify();
  app.decorate('prisma', { post: { findMany: async ({ take }: { take: number }) => rows.slice(0, take) } } as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    Object.assign(request, { authContext: { isAuthenticated: true, registeredUser: { id: USER_ID } } });
  });
  await app.register(mediaLibraryMeRoutes);
  const { data, pagination } = (await app.inject({ method: 'GET', url: `/media-library?kind=post${query}` })).json();
  await app.close();
  return { served: data.length, last: data[data.length - 1]?.origin.postId, ...pagination };
}

describe('GET /me/media-library — les bornes de la page', () => {
  it('sans limite : 30, et la suite s’annonce après la dernière servie', async () => {
    const served = await page(31);
    expect(served).toMatchObject({ served: 30, limit: 30, hasMore: true, nextCursor: served.last });
  });

  it('zéro rend une publication, pas une page pleine', async () => {
    expect(await page(61, '&limit=0')).toMatchObject({ served: 1, limit: 1, hasMore: true });
  });

  it('une limite démesurée est ramenée à 60', async () => {
    expect(await page(61, '&limit=999999')).toMatchObject({ served: 60, limit: 60, hasMore: true });
  });

  it('à la frontière exacte, rien ne reste', async () => {
    expect(await page(30)).toMatchObject({ served: 30, hasMore: false, nextCursor: null });
  });
});
