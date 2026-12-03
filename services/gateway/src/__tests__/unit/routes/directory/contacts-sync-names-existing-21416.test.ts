/**
 * #21416 — une synchronisation du carnet qui vient de NOMMER un contact fait
 * suivre les tête-à-tête déjà ouverts avec lui ; une synchronisation qui ne
 * nomme personne n'y touche pas. Témoin de CÂBLAGE : la règle elle-même est
 * gardée par `address-book-name.test.ts`.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

const sync = jest.fn<any>();
const nommerLesTeteATete = jest.fn<any>(async () => undefined);

jest.mock('../../../../services/ContactDirectoryService', () => ({
  ContactDirectoryService: jest.fn().mockImplementation(() => ({ sync })),
}));
jest.mock('../../../../services/friendship/addressBookName', () => ({
  nommerLesTeteATete: (...args: unknown[]) => nommerLesTeteATete(...args),
}));
jest.mock('../../../../services/engagement/EngagementService', () => ({
  EngagementService: jest.fn().mockImplementation(() => ({ recordActivity: async () => undefined })),
}));
jest.mock('../../../../utils/contact-identifier-budget', () => ({
  countContactIdentifiers: () => 1,
  refuseContactIdentifierBudget: () => undefined,
  spendContactIdentifierBudget: async () => ({ allowed: true }),
}));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn(), logWarn: jest.fn() }));

import { synchroniser } from '../../../../routes/directory/contacts-sync';

const MOI = '507f1f77bcf86cd799439011';
const JEAN = '507f1f77bcf86cd799439022';

const appeler = async (named: readonly string[]) => {
  nommerLesTeteATete.mockClear();
  sync.mockResolvedValueOnce({ synced: 1, matched: 1, removed: 0, named });
  const fastify = { prisma: {}, log: { warn: jest.fn(), error: jest.fn() }, redis: undefined } as never;
  const reply = { code: jest.fn().mockReturnThis(), status: jest.fn().mockReturnThis(), send: jest.fn().mockReturnThis(), header: jest.fn().mockReturnThis() } as never;
  const request = {
    authContext: { isAuthenticated: true, userId: MOI, registeredUser: { id: MOI, role: 'USER' } },
    body: { contacts: [{ contactKey: 'k1', displayName: 'Tonton Jean', phoneNumbers: ['+33612345678'] }] },
    headers: {},
  } as never;
  await synchroniser(fastify, request, reply, 'merge');
  return fastify;
};

describe('#21416 — la synchronisation fait suivre les tête-à-tête existants', () => {
  it('nomme les tête-à-tête des contacts tout juste nommés, pour le propriétaire du carnet', async () => {
    const fastify = await appeler([JEAN]);

    expect(nommerLesTeteATete).toHaveBeenCalledTimes(1);
    expect(nommerLesTeteATete).toHaveBeenCalledWith(fastify, { ownerId: MOI, friendIds: [JEAN] });
  });

  it("ne lit aucune conversation quand la synchronisation n'a nommé personne", async () => {
    await appeler([]);

    expect(nommerLesTeteATete).not.toHaveBeenCalled();
  });
});
