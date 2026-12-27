import { beforeEach, describe, expect, it, jest } from '@jest/globals';

let announcing: 'ok' | 'fails' = 'ok';
jest.mock('../../conversations/creationRegime', () => ({
  ...(jest.requireActual('../../conversations/creationRegime') as object),
  implicitConversationRegime: async () => ({ encryptionMode: 'server' }),
}));

import { openAgentConversation, type OpenAgentConversationDeps } from '../openConversation';

function world({ live = true }: { live?: boolean } = {}) {
  const emitted: { room: string; event: string; data: Record<string, unknown> }[] = [];
  const joined: string[] = [];
  const reported: string[] = [];
  const deps = {
    prisma: {
      user: { findUnique: async ({ where }: { where: { id: string } }) => ({ id: where.id, username: where.id }), findMany: async () => [] },
      participant: {
        findMany: async () => {
          if (announcing === 'fails') throw new Error('mongo down');
          return [];
        },
      },
      conversation: { create: async ({ data }: { data: { type: string; identifier: string } }) => ({ id: 'dm1', identifier: data.identifier, type: data.type }) },
    },
    manager: { joinUserToConversationRoom: async (userId: string) => { joined.push(userId); } },
    io: live ? { to: (room: string) => ({ emit: (event: string, data: Record<string, unknown>) => { emitted.push({ room, event, data }); return true; } }) } : null,
    report: (message: string) => { reported.push(message); },
  } as unknown as OpenAgentConversationDeps;
  return { deps, emitted, joined, reported };
}

const settled = () => new Promise((resolve) => setImmediate(resolve));

describe('Le tête-à-tête avec l’agent naît (#24284)', () => {
  beforeEach(() => { announcing = 'ok'; });

  it('paraît sur les autres appareils de la personne, et d’elle seule', async () => {
    const w = world();
    await expect(openAgentConversation(w.deps, { userId: 'awa', peerId: 'agent' })).resolves.toMatchObject({ id: 'dm1' });
    await settled();
    expect(w.emitted).toEqual([{
      room: 'user:awa', event: 'conversation:new',
      data: expect.objectContaining({ conversationId: 'dm1', conversationType: 'direct', creatorId: 'awa', participantIds: ['awa', 'agent'] }),
    }]);
    expect(w.joined).toEqual(['awa', 'agent']);
  });

  it('naît aussi quand l’annonce échoue ou que rien n’est branché', async () => {
    announcing = 'fails';
    const w = world();
    await expect(openAgentConversation(w.deps, { userId: 'awa', peerId: 'agent' })).resolves.toMatchObject({ id: 'dm1' });
    await settled();
    await expect(openAgentConversation(world({ live: false }).deps, { userId: 'awa', peerId: 'agent' })).resolves.toMatchObject({ id: 'dm1' });
  });
});
