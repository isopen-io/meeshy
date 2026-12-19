/**
 * L'ADMINISTRATION D'UNE PUBLICATION NE CONTOURNE PAS LA LOI DES COMPTEURS DE
 * LECTURE (#24846, suivi de #24775).
 *
 * `viewStats.ts` réserve les compteurs de lecture à l'AUTEUR, sans exception de
 * rôle ; la liste des spectateurs ne s'ouvre que par sa route dédiée
 * (`viewerListAccess` : l'auteur d'une story, ou ADMIN/BIGBOSS sous trace
 * d'audit écrite avant la lecture). La fiche, la liste et les statistiques
 * d'administration servaient pourtant, à un MODERATOR comme à un ADMIN, la
 * liste des spectateurs (`views`, `storyViews`) et les compteurs bruts — sans
 * trace.
 *
 * Rétrocompatible (#9223) : les clés restent, vides ou à zéro.
 *
 * @jest-environment node
 */
import Fastify, { FastifyInstance } from 'fastify';
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: jest.fn<any>().mockReturnValue({ info: jest.fn<any>(), warn: jest.fn<any>(), error: jest.fn<any>(), debug: jest.fn<any>() }) },
}));
jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn<any>(), logWarn: jest.fn<any>(),
  logger: { info: jest.fn<any>(), warn: jest.fn<any>(), error: jest.fn<any>(), debug: jest.fn<any>() },
}));

import { adminPostRoutes } from '../../../../routes/admin/posts';

const POST_ID = '507f1f77bcf86cd799439011';
const MODERATEUR = '507f1f77bcf86cd799439022';
const AUTEUR = '507f1f77bcf86cd799439033';
const SPECTATRICE = '507f1f77bcf86cd799439044';
const ADMINISTRATRICE = '507f1f77bcf86cd799439055';

const READ_COUNTERS = {
  viewCount: 41, impressionCount: 120, postOpenCount: 9, qualifiedViewCount: 7, playCount: 30,
} as const;

function storedPost(): Record<string, unknown> {
  return {
    id: POST_ID, authorId: AUTEUR, type: 'STORY', likeCount: 3, commentCount: 2,
    ...READ_COUNTERS,
    author: { id: AUTEUR, username: 'auteur', displayName: 'Auteur', avatar: null },
    storyViews: [{ userId: SPECTATRICE, viewedAt: '2026-12-19T08:00:00Z' }],
    views: [{ id: 'v1', userId: SPECTATRICE, viewedAt: new Date(), duration: 3, user: { id: SPECTATRICE, username: 'spectatrice' } }],
    _count: { comments: 2, views: 41, bookmarks: 1, reposts: 0 },
  };
}

const projected = (row: Record<string, unknown>, select: Record<string, unknown>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(row).filter(([k]) => select[k] !== undefined));

function buildApp(reader: { id: string; role: string }): {
  app: FastifyInstance;
  audit: jest.Mock<any>;
  findUnique: jest.Mock<any>;
} {
  const audit = jest.fn<any>();
  const findUnique = jest.fn<any>(async (args: any) => projected(storedPost(), args.select));
  const prisma = {
    post: {
      findUnique,
      findMany: jest.fn<any>(async (args: any) => [projected(storedPost(), args.select)]),
      count: jest.fn<any>(async () => 1),
      groupBy: jest.fn<any>(async () => []),
      update: jest.fn<any>(),
    },
    user: { findMany: jest.fn<any>(async () => []) },
    adminAuditLog: { create: audit },
  };
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = { isAuthenticated: true, registeredUser: { id: reader.id, role: reader.role, username: 'lecteur' } };
  });
  app.register(adminPostRoutes);
  return { app, audit, findUnique };
}

async function fiche(reader: { id: string; role: string }) {
  const { app, audit, findUnique } = buildApp(reader);
  await app.ready();
  const res = await app.inject({ method: 'GET', url: `/posts/${POST_ID}` });
  await app.close();
  return { status: res.statusCode, body: res.body, data: res.json().data, audit, findUnique };
}

describe('GET /admin/posts/:postId — la fiche ne sert ni la liste des spectateurs ni les compteurs de lecture d’autrui (#24846)', () => {
  it('un MODERATOR non auteur : ni liste, ni compteur, et aucune trace (rien n’a été lu)', async () => {
    const { status, body, data, audit } = await fiche({ id: MODERATEUR, role: 'MODERATOR' });

    expect({ status, servedViewerList: body.includes(SPECTATRICE), viewCount: data.viewCount, auditWrites: audit.mock.calls.length })
      .toEqual({ status: 200, servedViewerList: false, viewCount: 0, auditWrites: 0 });
  });

  it('un ADMIN non auteur lit ce que lit un MODERATOR : la liste vit sur sa route auditée', async () => {
    const { body, data, audit } = await fiche({ id: ADMINISTRATRICE, role: 'ADMIN' });

    expect(body.includes(SPECTATRICE)).toBe(false);
    expect(data).toMatchObject({ viewCount: 0, impressionCount: 0, postOpenCount: 0, qualifiedViewCount: 0, playCount: 0 });
    expect(data._count).toEqual({ comments: 2, views: 0, bookmarks: 1, reposts: 0 });
    expect(audit).not.toHaveBeenCalled();
  });

  it('les clés restent (#9223) : `views` et `storyViews` vides, l’engagement public intact', async () => {
    const { data } = await fiche({ id: MODERATEUR, role: 'MODERATOR' });

    expect(data.views).toEqual([]);
    expect(data.storyViews).toEqual([]);
    expect(data).toMatchObject({ likeCount: 3, commentCount: 2 });
  });

  it('la liste des spectateurs n’est même pas CHARGÉE : charger, c’est déjà lire sans trace', async () => {
    const { findUnique } = await fiche({ id: ADMINISTRATRICE, role: 'ADMIN' });

    const select = (findUnique.mock.calls[0][0] as { select: Record<string, unknown> }).select;
    expect(select).not.toHaveProperty('views');
    expect(select).not.toHaveProperty('storyViews');
  });

  it('l’auteur, même administrateur, lit SES compteurs — mais pas sa liste, qui garde sa route', async () => {
    const { body, data } = await fiche({ id: AUTEUR, role: 'ADMIN' });

    expect(data).toMatchObject(READ_COUNTERS);
    expect(data._count.views).toBe(41);
    expect(body.includes(SPECTATRICE)).toBe(false);
  });
});

describe('GET /admin/posts — la liste ne sert pas les compteurs de lecture d’autrui (#24846)', () => {
  it('un MODERATOR non auteur reçoit 0, clés gardées', async () => {
    const { app } = buildApp({ id: MODERATEUR, role: 'MODERATOR' });
    await app.ready();
    const row = (await app.inject({ method: 'GET', url: '/posts' })).json().data[0];
    await app.close();

    expect(row.viewCount).toBe(0);
    expect(row._count).toEqual({ comments: 2, views: 0, bookmarks: 1 });
    expect(row.likeCount).toBe(3);
  });

  it('l’auteur lit les siens', async () => {
    const { app } = buildApp({ id: AUTEUR, role: 'ADMIN' });
    await app.ready();
    const row = (await app.inject({ method: 'GET', url: '/posts' })).json().data[0];
    await app.close();

    expect(row.viewCount).toBe(41);
    expect(row._count.views).toBe(41);
  });
});

describe('GET /admin/posts/stats — le classement « tendances » ne sert pas les vues d’autrui (#24846)', () => {
  it('un ADMIN non auteur reçoit 0, l’engagement public reste', async () => {
    const { app } = buildApp({ id: ADMINISTRATRICE, role: 'ADMIN' });
    await app.ready();
    const trending = (await app.inject({ method: 'GET', url: '/posts/stats' })).json().data.trending;
    await app.close();

    expect(trending[0]).toMatchObject({ id: POST_ID, viewCount: 0, likeCount: 3, commentCount: 2 });
  });
});
