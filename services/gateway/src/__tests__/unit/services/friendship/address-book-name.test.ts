/**
 * #21414 — un nouvel ami présent dans mon carnet d'adresses porte, dans notre
 * conversation, le nom que je lui ai donné dans mon carnet.
 *
 * Les témoins lisent l'ÉCRITURE (`userConversationPreferences.upsert`) et la
 * DIFFUSION sur la room personnelle, jamais un statut : le nom est une
 * préférence par utilisateur, donc il doit être persisté, versionné et poussé
 * aux autres appareils de son propriétaire, et de lui seul.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';

const broadcastToUser = jest.fn();
jest.mock('../../../../utils/socket-broadcast', () => ({ broadcastToUser: (...args: unknown[]) => broadcastToUser(...args) }));
jest.mock('../../../../utils/logger', () => ({ logError: jest.fn() }));

import { nommerDepuisLeCarnet, ADDRESS_BOOK_NAME_MAX } from '../../../../services/friendship/addressBookName';
import { logError } from '../../../../utils/logger';

const MOI = '507f1f77bcf86cd799439011';
const AMI = '507f1f77bcf86cd799439022';
const CONV = 'cccccccccccccccccccccccc';

type Carnets = Record<string, ReadonlyArray<{ matchedUserId: string; displayName: string | null }>>;

type Monde = {
  readonly carnets?: Carnets;
  readonly nomsDejaChoisis?: Record<string, string | null>;
  readonly profils?: Record<string, { displayName: string | null; username: string }>;
  readonly upsertEchoue?: boolean;
};

function fastifyDouble(monde: Monde) {
  const upsert = jest.fn<any>(async (args: any) => {
    if (monde.upsertEchoue) throw new Error('mongo down');
    return {
      ...args.create, isPinned: false, isMuted: false, mentionsOnly: false, isArchived: false, tags: [],
      categoryId: null, orderInCategory: null, reaction: null, readingMode: 'auto', clearHistoryBefore: null, version: 1,
    };
  });
  const prisma = {
    userContact: {
      findMany: jest.fn<any>(async (args: any) =>
        (monde.carnets?.[args.where.ownerId] ?? [])
          .filter((c) => c.matchedUserId === args.where.matchedUserId)
          .map((c) => ({ displayName: c.displayName }))
      ),
    },
    userConversationPreferences: {
      findUnique: jest.fn<any>(async (args: any) => {
        const cle = args.where.userId_conversationId.userId as string;
        return cle in (monde.nomsDejaChoisis ?? {}) ? { customName: monde.nomsDejaChoisis?.[cle] } : null;
      }),
      upsert,
    },
    user: {
      findUnique: jest.fn<any>(async (args: any) => monde.profils?.[args.where.id] ?? { displayName: 'Profil', username: 'profil' }),
    },
    participant: { findFirst: jest.fn<any>(async () => ({ id: 'p1' })) },
    userConversationCategory: { findFirst: jest.fn<any>(async () => null) },
  };
  return { fastify: { prisma, log: { error: jest.fn() } } as never, prisma, upsert };
}

const nommer = (fastify: never) => nommerDepuisLeCarnet(fastify, { conversationId: CONV, userA: MOI, userB: AMI });

const ecrituresDe = (upsert: jest.Mock<any>) =>
  upsert.mock.calls.map(([args]: any[]) => ({
    userId: args.where.userId_conversationId.userId,
    conversationId: args.where.userId_conversationId.conversationId,
    customName: args.create.customName,
  }));

describe("#21414 — le nom du carnet d'adresses nomme la conversation d'un nouvel ami", () => {
  it("pose le nom du carnet pour celui qui a l'autre dans son carnet, et pour lui seul", async () => {
    broadcastToUser.mockClear();
    const { fastify, upsert } = fastifyDouble({ carnets: { [MOI]: [{ matchedUserId: AMI, displayName: 'Tonton Jean' }] } });

    await nommer(fastify);

    expect(ecrituresDe(upsert)).toEqual([{ userId: MOI, conversationId: CONV, customName: 'Tonton Jean' }]);
    expect(broadcastToUser).toHaveBeenCalledTimes(1);
    const [, destinataire, , charge] = broadcastToUser.mock.calls[0] as any[];
    expect(destinataire).toBe(MOI);
    expect(charge).toMatchObject({ userId: MOI, conversationId: CONV, preferences: { customName: 'Tonton Jean' } });
  });

  it("nomme chacun d'après SON carnet quand les deux ont l'autre", async () => {
    const { fastify, upsert } = fastifyDouble({
      carnets: {
        [MOI]: [{ matchedUserId: AMI, displayName: 'Jean Bureau' }],
        [AMI]: [{ matchedUserId: MOI, displayName: 'Marie Voisine' }],
      },
    });

    await nommer(fastify);

    expect(ecrituresDe(upsert)).toEqual(expect.arrayContaining([
      { userId: MOI, conversationId: CONV, customName: 'Jean Bureau' },
      { userId: AMI, conversationId: CONV, customName: 'Marie Voisine' },
    ]));
    expect(upsert).toHaveBeenCalledTimes(2);
  });

  it("n'écrit rien quand personne n'a l'autre dans son carnet", async () => {
    const { fastify, upsert } = fastifyDouble({ carnets: { [MOI]: [{ matchedUserId: 'ffffffffffffffffffffffff', displayName: 'Autre' }] } });

    await nommer(fastify);

    expect(upsert).not.toHaveBeenCalled();
  });

  it("n'écrase jamais un nom que j'ai déjà choisi pour cette conversation", async () => {
    const { fastify, upsert } = fastifyDouble({
      carnets: { [MOI]: [{ matchedUserId: AMI, displayName: 'Tonton Jean' }] },
      nomsDejaChoisis: { [MOI]: 'Mon Jeannot' },
    });

    await nommer(fastify);

    expect(upsert).not.toHaveBeenCalled();
  });

  it('pose le nom quand la préférence existe sans nom choisi', async () => {
    const { fastify, upsert } = fastifyDouble({
      carnets: { [MOI]: [{ matchedUserId: AMI, displayName: 'Tonton Jean' }] },
      nomsDejaChoisis: { [MOI]: null },
    });

    await nommer(fastify);

    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('saute une fiche sans nom et prend la première qui en porte un, nettoyé et borné', async () => {
    const long = `  Jean   ${'x'.repeat(200)}`;
    const { fastify, upsert } = fastifyDouble({
      carnets: { [MOI]: [{ matchedUserId: AMI, displayName: '   ' }, { matchedUserId: AMI, displayName: null }, { matchedUserId: AMI, displayName: long }] },
    });

    await nommer(fastify);

    const [ecrit] = ecrituresDe(upsert);
    expect(ecrit.customName.startsWith('Jean x')).toBe(true);
    expect(ecrit.customName).toHaveLength(ADDRESS_BOOK_NAME_MAX);
  });

  it("n'écrit rien quand le nom du carnet est déjà le nom de profil de l'ami : la conversation suit alors son profil", async () => {
    const { fastify, upsert } = fastifyDouble({
      carnets: { [MOI]: [{ matchedUserId: AMI, displayName: ' jean DUPONT ' }] },
      profils: { [AMI]: { displayName: 'Jean Dupont', username: 'jd' } },
    });

    await nommer(fastify);

    expect(upsert).not.toHaveBeenCalled();
  });

  it("un échec d'écriture est journalisé, ne lève pas, et n'empêche pas l'autre partie d'être servie", async () => {
    (logError as jest.Mock).mockClear();
    const { fastify, upsert } = fastifyDouble({
      carnets: {
        [MOI]: [{ matchedUserId: AMI, displayName: 'Jean Bureau' }],
        [AMI]: [{ matchedUserId: MOI, displayName: 'Marie Voisine' }],
      },
      upsertEchoue: true,
    });

    await expect(nommer(fastify)).resolves.toBeUndefined();

    expect(upsert).toHaveBeenCalledTimes(2);
    expect(logError).toHaveBeenCalledTimes(2);
  });
});
