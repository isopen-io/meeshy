/**
 * #4166, critère 1 — famille « include sans select à la racine ».
 *
 * `GET /admin/posts/:postId` chargeait `fastify.prisma.post.findUnique` avec
 * un `include: {...}` SANS `select` de tête : « toute colonne ajoutée au
 * modèle Post part automatiquement » (texte de l'issue). Le témoin porte sur
 * l'APPEL PRISMA — capture l'argument, vérifie la présence d'un `select` et
 * d'un `take` sur les relations qui en portent un — jamais sur la forme de
 * la réponse rendue (elle est `additionalProperties: true`, donc un témoin
 * de sortie ne pourrait rien distinguer d'un `include` nu).
 *
 * Fichier séparé de `admin-routes-group3.test.ts` (déjà hors budget, 1564
 * lignes) plutôt qu'ajouté dedans — règle du dépôt : « Ajouter à un fichier
 * déjà hors budget est interdit ».
 *
 * @jest-environment node
 */

import Fastify, { FastifyInstance } from 'fastify';
import { describe, it, expect, jest } from '@jest/globals';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: {
    child: jest.fn<any>().mockReturnValue({
      info: jest.fn<any>(),
      warn: jest.fn<any>(),
      error: jest.fn<any>(),
      debug: jest.fn<any>(),
    }),
  },
}));

jest.mock('../../../../utils/logger', () => ({
  logError: jest.fn<any>(),
  logWarn: jest.fn<any>(),
  logger: { info: jest.fn<any>(), warn: jest.fn<any>(), error: jest.fn<any>(), debug: jest.fn<any>() },
}));

import { adminPostRoutes } from '../../../../routes/admin/posts';

const VALID_ID = '507f1f77bcf86cd799439011';

function makeMockPrisma() {
  return {
    post: {
      findUnique: jest.fn<any>().mockResolvedValue({ id: VALID_ID }),
      findMany: jest.fn<any>(),
      count: jest.fn<any>(),
      update: jest.fn<any>(),
    },
  };
}

function buildApp(prisma: ReturnType<typeof makeMockPrisma>, role = 'ADMIN'): FastifyInstance {
  const app = Fastify({ logger: false });
  app.decorate('prisma', prisma);
  app.decorate('authenticate', async (request: any) => {
    request.authContext = {
      isAuthenticated: true,
      registeredUser: { id: VALID_ID, role, username: 'admin' },
    };
  });
  app.register(adminPostRoutes);
  return app;
}

describe('GET /admin/posts/:postId — select explicite à la racine (#4166 critère 1)', () => {
  it('appelle post.findUnique avec select — jamais include', async () => {
    const prisma = makeMockPrisma();
    const app = buildApp(prisma);
    await app.ready();

    await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    expect(prisma.post.findUnique).toHaveBeenCalledTimes(1);
    const call = prisma.post.findUnique.mock.calls[0][0] as Record<string, unknown>;
    expect(call).not.toHaveProperty('include');
    expect(call.select).toBeDefined();

    await app.close();
  });

  it('le select couvre les colonnes scalaires ACTUELLES de Post — rien de servi ne disparaît, l’agrégat de réactions compris', async () => {
    const prisma = makeMockPrisma();
    const app = buildApp(prisma);
    await app.ready();

    await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    const call = prisma.post.findUnique.mock.calls[0][0] as { select: Record<string, unknown> };
    // Champs les plus exposés au risque de "toute colonne part
    // automatiquement" : les Json lourds et les compteurs les plus récents.
    // L’agrégat `reactionSummary`/`reactionCount` reste servi (#7423) :
    // seule la valeur gelée `reactions` quitte le select (cas ci-dessous).
    expect(call.select).toMatchObject({
      id: true,
      content: true,
      metadata: true,
      translations: true,
      storyEffects: true,
      reactionSummary: true,
      reactionCount: true,
      storyViews: true,
      postOpenCount: true,
      qualifiedViewCount: true,
      playCount: true,
      downloadCount: true,
      contentEditedAt: true,
      updatedAt: true,
    });
  });

  it('#7423 — le Json legacy `reactions` ne sort plus de la fiche, sans liste PostReaction de remplacement', async () => {
    const prisma = makeMockPrisma();
    const app = buildApp(prisma);
    await app.ready();

    const res = await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    expect(res.statusCode).toBe(200);
    const call = prisma.post.findUnique.mock.calls[0][0] as { select: Record<string, unknown> };
    // La valeur GELÉE au dernier like REST antérieur à #7406 ne doit plus
    // être sélectionnée : un réacteur parti depuis ne peut plus réapparaître.
    expect(call.select).not.toHaveProperty('reactions');
    // La modération lit l’agrégat, pas les lignes : aucune liste bornée
    // de `PostReaction` n’est ajoutée à la fiche.
    expect(call.select).not.toHaveProperty('postReactions');
    expect(call.select).toMatchObject({ reactionSummary: true, reactionCount: true });

    await app.close();
  });

  it('#7423 — 404 inchangé quand le post est introuvable', async () => {
    const prisma = makeMockPrisma();
    prisma.post.findUnique.mockResolvedValue(null);
    const app = buildApp(prisma);
    await app.ready();

    const res = await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    expect(res.statusCode).toBe(404);
    expect(prisma.post.findUnique).toHaveBeenCalledTimes(1);

    await app.close();
  });

  it('#7423 — 403 inchangé pour un rôle sans accès admin', async () => {
    const prisma = makeMockPrisma();
    const app = buildApp(prisma, 'USER');
    await app.ready();

    const res = await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    expect(res.statusCode).toBe(403);
    expect(prisma.post.findUnique).not.toHaveBeenCalled();

    await app.close();
  });

  it('les relations comments/views portent chacune leur propre take (bornées, comme avant #4166)', async () => {
    const prisma = makeMockPrisma();
    const app = buildApp(prisma);
    await app.ready();

    await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    const call = prisma.post.findUnique.mock.calls[0][0] as {
      select: { comments: { take: number }; views: { take: number } };
    };
    expect(call.select.comments.take).toBe(50);
    expect(call.select.views.take).toBe(50);
  });

  it('media/author/repostOf/community/_count restent des relations SELECTionnées, identiques à avant', async () => {
    const prisma = makeMockPrisma();
    const app = buildApp(prisma);
    await app.ready();

    await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    const call = prisma.post.findUnique.mock.calls[0][0] as {
      select: Record<string, unknown>;
    };
    expect(call.select.author).toBeDefined();
    expect(call.select.media).toBeDefined();
    expect(call.select.repostOf).toBeDefined();
    expect(call.select.community).toBeDefined();
    expect(call.select._count).toBeDefined();
  });
});

describe('GET /admin/posts/:postId — les pistes traduites sortent sans chemin disque (#19750)', () => {
  it('retire `translations.<langue>.path` du média, garde le reste de la piste', async () => {
    const prisma = makeMockPrisma();
    const track = { type: 'audio', transcription: 'bonjour', url: '/api/v1/attachments/file/translated/m1_fr.mp3' };
    prisma.post.findUnique.mockResolvedValue({
      id: VALID_ID,
      media: [{ id: 'm1', translations: { fr: { ...track, path: '/app/uploads/translated/m1_fr.mp3' } } }],
    });
    const app = buildApp(prisma);
    await app.ready();

    const res = await app.inject({ method: 'GET', url: `/posts/${VALID_ID}` });

    expect(res.statusCode).toBe(200);
    expect(res.body).not.toContain('/app/uploads/');
    expect(res.json().data.media[0].translations.fr).toEqual(track);
  });
});
