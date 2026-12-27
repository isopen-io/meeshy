/**
 * #21416 — `PUT /directory/people/:userId/contact-name` : le propriétaire
 * change ou vide le nom personnel d'une personne, et ses tête-à-tête avec elle
 * suivent tant que leur nom n'a pas été choisi à part.
 *
 * Les témoins traversent la vraie route et lisent les ÉCRITURES.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import Fastify from 'fastify';

jest.mock('../../../../utils/logger-enhanced', () => ({
  enhancedLogger: { child: () => ({ error: jest.fn(), info: jest.fn(), warn: jest.fn(), debug: jest.fn() }) },
}));
jest.mock('../../../../utils/rate-limiter.js', () => ({
  createCustomRateLimiter: () => ({ middleware: () => async () => undefined }),
}));
jest.mock('../../../../utils/socket-broadcast', () => ({ broadcastToUser: jest.fn() }));

import { directoryContactNameRoutes } from '../../../../routes/directory/contact-name';
import { sharedParticipations } from '../../../helpers/direct-pair-world';

const PREFIXE = '/api/v1/directory';
const MOI = '507f1f77bcf86cd799439011';
const JEAN = '507f1f77bcf86cd799439022';
const CONV = 'cccccccccccccccccccccccc';

type Monde = {
  readonly alias?: { name: string | null } | null;
  readonly conversations?: readonly string[];
  readonly nomDeConversation?: string | null;
  readonly cibleExiste?: boolean;
};

function prismaDouble(monde: Monde) {
  const aliasUpsert = jest.fn<any>(async (args: any) => args.create);
  const prefUpsert = jest.fn<any>(async (args: any) => ({ ...args.create, tags: [], version: 2 }));
  return {
    aliasUpsert,
    prefUpsert,
    prisma: {
      user: { findUnique: jest.fn<any>(async () => (monde.cibleExiste === false ? null : { id: JEAN })) },
      contactAlias: {
        findMany: jest.fn<any>(async (args: any) =>
          monde.alias && args.where.ownerId === MOI ? [{ targetUserId: JEAN, name: monde.alias.name }] : []),
        upsert: aliasUpsert,
      },
      userContact: { findMany: jest.fn<any>(async () => []) },
      conversation: { findMany: jest.fn<any>(async () => (monde.conversations ?? []).map((id) => ({ id }))) },
      userConversationPreferences: {
        findMany: jest.fn<any>(async () =>
          monde.nomDeConversation === undefined ? [] : (monde.conversations ?? []).map((conversationId) => ({ conversationId, customName: monde.nomDeConversation }))),
        upsert: prefUpsert,
      },
      participant: { findFirst: jest.fn<any>(async () => ({ id: 'p1' })), findMany: jest.fn<any>(sharedParticipations(...(monde.conversations ?? []))) },
    },
  };
}

async function renommer(monde: Monde, corps: unknown, cible = JEAN, acteur: string | null = MOI) {
  const double = prismaDouble(monde);
  const app = Fastify({ logger: false, ajv: { customOptions: { strict: false } } });
  app.decorate('prisma', double.prisma as never);
  app.decorate('authenticate', async (req: any) => {
    if (acteur) req.user = { userId: acteur };
  });
  await app.register(directoryContactNameRoutes, { prefix: PREFIXE });
  await app.ready();
  const res = await app.inject({
    method: 'PUT',
    url: `${PREFIXE}/people/${cible}/contact-name`,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(corps),
  });
  await app.close();
  return { res, corps: res.json() as any, ...double };
}

const nomsEcrits = (prefUpsert: jest.Mock<any>) => prefUpsert.mock.calls.map(([args]: any[]) => args.create.customName);

describe('#21416 — renommer une personne pour soi', () => {
  it('écrit le nom nettoyé en source manuelle et le sert', async () => {
    const { res, corps, aliasUpsert } = await renommer({}, { name: '  Tonton   Jean ' });

    expect(res.statusCode).toBe(200);
    expect(corps.data).toEqual({ userId: JEAN, contactName: 'Tonton Jean' });
    const [args] = aliasUpsert.mock.calls[0] as any[];
    expect(args.where).toEqual({ ownerId_targetUserId: { ownerId: MOI, targetUserId: JEAN } });
    expect(args.create).toEqual({ ownerId: MOI, targetUserId: JEAN, name: 'Tonton Jean', source: 'manual' });
    expect(args.update).toEqual({ name: 'Tonton Jean', source: 'manual' });
  });

  it('vider (null ou blanc) écrit une ligne VIDE et sert null : on affichera le nom de profil', async () => {
    for (const name of [null, '   ']) {
      const { corps, aliasUpsert } = await renommer({ alias: { name: 'Tonton' } }, { name });

      expect(corps.data).toEqual({ userId: JEAN, contactName: null });
      expect((aliasUpsert.mock.calls[0] as any[])[0].update).toEqual({ name: null, source: 'manual' });
    }
  });

  it("refuse de se renommer soi-même, un identifiant invalide, un corps sans `name`, et un inconnu", async () => {
    expect((await renommer({}, { name: 'Moi' }, MOI)).res.statusCode).toBe(400);
    expect((await renommer({}, { name: 'X' }, 'pas-un-id')).res.statusCode).toBe(400);
    expect((await renommer({}, {})).res.statusCode).toBe(400);
    const inconnu = await renommer({ cibleExiste: false }, { name: 'X' });
    expect(inconnu.res.statusCode).toBe(404);
    expect(inconnu.aliasUpsert).not.toHaveBeenCalled();
  });

  it("refuse sans compte authentifié, sans rien écrire", async () => {
    const { res, aliasUpsert } = await renommer({}, { name: 'X' }, JEAN, null);

    expect(res.statusCode).toBe(401);
    expect(aliasUpsert).not.toHaveBeenCalled();
  });
});

describe('#21416 — les tête-à-tête suivent le nom personnel tant que leur nom n\'est pas choisi à part', () => {
  it('une conversation sans nom prend le nouveau nom personnel', async () => {
    const { prefUpsert } = await renommer({ conversations: [CONV] }, { name: 'Jeannot' });

    expect(nomsEcrits(prefUpsert)).toEqual(['Jeannot']);
  });

  it("une conversation restée sous l'ANCIEN nom personnel prend le nouveau", async () => {
    const { prefUpsert } = await renommer({ alias: { name: 'Tonton' }, conversations: [CONV], nomDeConversation: 'tonton' }, { name: 'Jeannot' });

    expect(nomsEcrits(prefUpsert)).toEqual(['Jeannot']);
  });

  it('une conversation renommée à la main ne bouge pas', async () => {
    const { prefUpsert } = await renommer({ alias: { name: 'Tonton' }, conversations: [CONV], nomDeConversation: 'Les travaux' }, { name: 'Jeannot' });

    expect(prefUpsert).not.toHaveBeenCalled();
  });

  it("vider le nom personnel rend le nom de profil à la conversation qui le suivait", async () => {
    const { prefUpsert } = await renommer({ alias: { name: 'Tonton' }, conversations: [CONV], nomDeConversation: 'Tonton' }, { name: null });

    expect(nomsEcrits(prefUpsert)).toEqual([null]);
  });

  it("n'écrit rien quand la conversation porte déjà ce nom, ni quand il n'y a pas de tête-à-tête", async () => {
    expect((await renommer({ alias: { name: 'Tonton' }, conversations: [CONV], nomDeConversation: 'Tonton' }, { name: 'Tonton' })).prefUpsert).not.toHaveBeenCalled();
    expect((await renommer({}, { name: 'Jeannot' })).prefUpsert).not.toHaveBeenCalled();
  });
});
