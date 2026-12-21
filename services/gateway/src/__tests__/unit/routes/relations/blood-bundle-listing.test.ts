/**
 * LA PASSERELLE SERT LA LISTE DU SANG (#25220, #20362) : `GET /relations/blood-bundle` rend
 * `bloodBundleListing` dans la langue du lecteur, et aucun client ne recopie le texte.
 *
 * Les témoins passent par la VRAIE route et son VRAI schéma de réponse : un champ non déclaré serait
 * retiré par le sérialiseur sans bruit. La comparaison se fait donc sur la réponse sérialisée, champ à
 * champ, contre la projection partagée.
 *
 * @jest-environment node
 */
import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

import { bloodBundleListing } from '@meeshy/shared/utils/blood-bundle-listing';
import { relationsRoutes } from '../../../../routes/relations';
import { relationsLevelRoutes } from '../../../../routes/relations/level';

const PREFIXE = '/api/v1/relations';
const MOI = '507f1f77bcf86cd799439011';
const NOW = new Date();
const ANS = (years: number) => new Date(Date.UTC(NOW.getUTCFullYear() - years, 0, 1));

type Lecteur = {
  readonly systemLanguage?: string | null;
  readonly regionalLanguage?: string | null;
  readonly customDestinationLanguage?: string | null;
  readonly deviceLocale?: string | null;
  readonly birthDate?: Date | null;
};

const monter = async ({ lecteur = {}, authentifie = true }: { lecteur?: Lecteur | null; authentifie?: boolean } = {}) => {
  const findUnique = jest.fn(async (args: { where: { id: string }; select: Record<string, boolean> }) =>
    lecteur === null || args.where.id !== MOI
      ? null
      : Object.fromEntries(Object.keys(args.select).map((colonne) => [colonne, (lecteur as Record<string, unknown>)[colonne] ?? null])));
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', { user: { findUnique } } as never);
  app.decorate('redis', null as never);
  app.decorate('authenticate', async (req: object, reply: { code: (n: number) => { send: (b: unknown) => unknown } }) => {
    if (!authentifie) return reply.code(401).send({ success: false, error: 'Authentication required' });
    Object.assign(req, {
      user: { userId: MOI },
      authContext: { isAuthenticated: true, type: 'user', userId: MOI, registeredUser: { id: MOI, role: 'USER' } },
    });
  });
  await app.register(relationsRoutes, { prefix: PREFIXE });
  await app.register(relationsLevelRoutes, { prefix: PREFIXE });
  await app.ready();
  const lire = async (query = '') => {
    const res = await app.inject({ method: 'GET', url: `${PREFIXE}/blood-bundle${query}` });
    return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : null };
  };
  return { app, lire, findUnique };
};

const servi = (listing: unknown) => JSON.parse(JSON.stringify(listing));

describe('#25220 — GET /relations/blood-bundle sert la liste entière', () => {
  it.each([
    ['fr', {}],
    ['ar', { systemLanguage: 'ar' }],
    ['de', { systemLanguage: 'de' }],
  ] as const)('%s : la réponse sérialisée porte TOUS les champs de la projection, à l\'identique', async (langue, lecteur) => {
    const { app, lire } = await monter({ lecteur });
    const res = await lire();
    await app.close();

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).toEqual(servi(bloodBundleListing({ language: langue, readerIsMinor: false })));
  });

  it('un lecteur mineur reçoit aussi la phrase du mineur, et rien ne manque', async () => {
    const { app, lire } = await monter({ lecteur: { systemLanguage: 'ar', birthDate: ANS(15) } });
    const res = await lire();
    await app.close();

    expect(res.body.data).toEqual(servi(bloodBundleListing({ language: 'ar', readerIsMinor: true })));
    expect(res.body.data.minor).toEqual(expect.any(String));
  });

  it('un majeur, ou un âge inconnu, ne reçoit pas la phrase du mineur', async () => {
    const majeur = await monter({ lecteur: { birthDate: ANS(30) } });
    const adulte = await majeur.lire();
    await majeur.app.close();
    const inconnu = await monter({ lecteur: { birthDate: null } });
    const sansDate = await inconnu.lire();
    await inconnu.app.close();

    expect([adulte.body.data.minor, sansDate.body.data.minor]).toEqual([null, null]);
  });
});

describe('#25220 — la langue servie', () => {
  it('?language= servi l\'emporte sur la langue du lecteur', async () => {
    const { app, lire } = await monter({ lecteur: { systemLanguage: 'de' } });
    const res = await lire('?language=pt-BR');
    await app.close();

    expect(res.body.data.language).toBe('pt');
    expect(res.body.data.versionLine).toBe(bloodBundleListing({ language: 'pt', readerIsMinor: false }).versionLine);
  });

  it('sans ?language=, la langue dans laquelle on adresse le lecteur, rangs inférieurs compris', async () => {
    const { app, lire, findUnique } = await monter({ lecteur: { systemLanguage: null, regionalLanguage: 'es' } });
    const res = await lire();
    await app.close();

    expect(res.body.data.language).toBe('es');
    expect(findUnique.mock.calls[0]?.[0].select).toEqual({
      systemLanguage: true, regionalLanguage: true, customDestinationLanguage: true, deviceLocale: true, birthDate: true,
    });
  });

  it('une langue inconnue retombe sur le français, sans erreur', async () => {
    const inconnue = await monter({ lecteur: { systemLanguage: 'fr' } });
    const parametre = await inconnue.lire('?language=xx');
    await inconnue.app.close();
    const japonais = await monter({ lecteur: { systemLanguage: 'ja' } });
    const lecteur = await japonais.lire();
    await japonais.app.close();
    const absent = await monter({ lecteur: null });
    const personne = await absent.lire();
    await absent.app.close();

    expect([parametre.status, lecteur.status, personne.status]).toEqual([200, 200, 200]);
    expect([parametre.body.data.language, lecteur.body.data.language, personne.body.data.language]).toEqual(['fr', 'fr', 'fr']);
  });

  it('?language= inconnu laisse la place à la langue du lecteur', async () => {
    const { app, lire } = await monter({ lecteur: { systemLanguage: 'it' } });
    const res = await lire('?language=xx');
    await app.close();

    expect(res.body.data.language).toBe('it');
  });
});

describe('#25220 — la route elle-même', () => {
  it('n\'est pas avalée par GET /relations/:userId, monté au même préfixe', async () => {
    const { app } = await monter();
    const routes = app.printRoutes({ commonPrefix: false });
    const res = await app.inject({ method: 'GET', url: `${PREFIXE}/blood-bundle` });
    await app.close();

    expect(routes).toContain('blood-bundle (GET, HEAD)');
    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).data.version).toBe(bloodBundleListing({ language: 'fr', readerIsMinor: false }).version);
  });

  it('refuse un appelant non authentifié, sans lire la base', async () => {
    const { app, lire, findUnique } = await monter({ authentifie: false });
    const res = await lire();
    await app.close();

    expect(res.status).toBe(401);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('ne lit que le lecteur lui-même : aucun identifiant n\'est accepté', async () => {
    const { app, lire, findUnique } = await monter();
    await lire('?userId=507f1f77bcf86cd799439022');
    await app.close();

    expect(findUnique.mock.calls.map(([args]) => args.where.id)).toEqual([MOI]);
  });
});
