/**
 * CE QUE LE DÉPÔT D'UN PACK ADMET AUJOURD'HUI (#22860) — le dépôt de films et
 * celui de combinaisons s'ouvrent chacun par un drapeau, fermé par défaut.
 * L'outil de dépôt lit ces deux réponses AVANT de proposer de joindre un film
 * ou de déclarer une combinaison : un contrôle qui mène à un refus n'est pas
 * offert. La route répond par le juge même du dépôt, pas par une seconde
 * lecture de l'environnement.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import multipart from '@fastify/multipart';

jest.mock('../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ info: jest.fn(), debug: jest.fn(), warn: jest.fn(), error: jest.fn() }), error: jest.fn() },
}));

import { stickerPacksRoutes } from '../../../routes/sticker-packs';
import { StickerPacks } from '../../../services/stickers/StickerPacks';
import { memoryPrisma } from './sticker-packs.harness';

const ALICE = '68b0000000000000000000a1';

type Flags = { films: boolean; combinations: boolean };

async function buildApp(flags: Flags | 'environment', caller: 'user' | 'anonymous' = 'user') {
  const db = memoryPrisma();
  const app: FastifyInstance = Fastify({ logger: false });
  await app.register(multipart);
  app.decorate('prisma', db.prisma as never);
  app.decorate('authenticate', async (request: FastifyRequest) => {
    (request as unknown as Record<string, unknown>).authContext =
      caller === 'anonymous'
        ? { type: 'anonymous', isAuthenticated: true, isAnonymous: true, userId: 'p1', participantId: 'p1' }
        : { type: 'user', isAuthenticated: true, isAnonymous: false, userId: ALICE, registeredUser: { id: ALICE, role: 'USER' } };
  });
  const packs = new StickerPacks({
    prisma: db.prisma,
    files: { write: async () => undefined, remove: async () => undefined },
    ...(flags === 'environment' ? {} : { acceptsFilms: () => flags.films, acceptsCombinations: () => flags.combinations }),
  });
  await app.register(stickerPacksRoutes, { packs });
  await app.ready();
  return app;
}

const rules = (app: FastifyInstance) => app.inject({ method: 'GET', url: '/submissions/rules' });

describe('GET /sticker-packs/submissions/rules', () => {
  it('sans drapeau posé, ni film ni combinaison ne se déposent', async () => {
    const app = await buildApp('environment');
    const response = await rules(app);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ success: true, data: { films: false, combinations: false } });
    await app.close();
  });

  it('chaque dépôt suit son drapeau, lu à chaque demande', async () => {
    const flags: Flags = { films: true, combinations: false };
    const app = await buildApp(flags);
    expect((await rules(app)).json().data).toEqual({ films: true, combinations: false });
    flags.films = false;
    flags.combinations = true;
    expect((await rules(app)).json().data).toEqual({ films: false, combinations: true });
    await app.close();
  });

  it('la réponse ne se garde pas : un drapeau ouvert se voit à la prochaine demande', async () => {
    const app = await buildApp({ films: true, combinations: true });
    expect((await rules(app)).headers['cache-control']).toBe('no-store');
    await app.close();
  });

  it('un invité, qui ne peut rien proposer, ne la lit pas', async () => {
    const app = await buildApp({ films: true, combinations: true }, 'anonymous');
    expect((await rules(app)).statusCode).toBe(403);
    await app.close();
  });
});
