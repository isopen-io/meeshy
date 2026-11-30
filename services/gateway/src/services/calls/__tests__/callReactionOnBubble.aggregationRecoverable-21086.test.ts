/**
 * #21086 — l'emoji posé pendant un APPEL survit à une agrégation illisible.
 *
 * #20982 a donné à ce transport ses TROIS audiences (room, file hors ligne,
 * remontée de liste). Une ligne plus haut vivait la lecture qui pouvait toutes
 * les emporter : `createUpdateEvent`, appelée à nu, dans le `try` de l'appelant.
 * Ce site est donc exactement celui que #20982 venait de réparer, menacé par
 * une autre cause — et la perte aurait eu la même forme : un participant HORS
 * LIGNE n'a que la file, et rien ne la rejoue.
 *
 * Ce témoin assert les deux sorties ET l'absence du champ. Un témoin qui ne
 * regarderait que la diffusion passerait au vert sur la moitié du correctif,
 * et c'est la moitié qui n'est pas réconciliable.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { reflectCallReactionOnBubble } from '../callReactionOnBubble';

const CALL = '64b7f0c2a1b2c3d4e5f60718';
const CONV = '64b7f0c2a1b2c3d4e5f6071a';

type Emitted = { room: string | string[]; event: string; payload: Record<string, unknown> };

const harness = (options: { readonly aggregationFails?: boolean } = {}) => {
  const emitted: Emitted[] = [];
  const prisma = {
    callSession: { findUnique: jest.fn(async () => ({ conversationId: CONV, conversation: { encryptionMode: 'server' } })) },
    message: { findFirst: jest.fn(async () => ({ id: 'm-live' })), findUnique: jest.fn(async () => null), findMany: jest.fn(async () => []) },
    participant: { findFirst: jest.fn(async () => ({ id: 'p-bob' })), findMany: jest.fn(async () => []) },
    conversation: { findUnique: jest.fn(async () => null) },
    reaction: { findUnique: jest.fn(async () => null) },
    conversationShareLink: { findMany: jest.fn(async () => []) },
    userMessageDeletion: { findMany: jest.fn(async () => []) },
    userConversationPreferences: { findMany: jest.fn(async () => []) },
  };
  const reactions = {
    addReaction: jest.fn(async () => ({ reaction: { id: 'r1' }, unchanged: false })),
    createUpdateEvent: jest.fn(async () => {
      if (options.aggregationFails) throw new Error('aggregation read down');
      return { messageId: 'm-live', conversationId: CONV, participantId: 'p-bob', userId: 'u-bob', emoji: '👍', action: 'add' as const, aggregation: { emoji: '👍', count: 1, participantIds: ['p-bob'] }, timestamp: new Date() };
    }),
  };
  // Le type d'ARGUMENT est déclaré : sans lui, `mock.calls` est le tuple VIDE
  // et `calls[0]?.[0]` rend `TS2493` — une erreur que seul le cliquet
  // `tsc-never-loaded-tests-ratchet` voit (ts-jest ne typeche plus les tests
  // depuis #10203), et qui a fait rougir la CI de ce lot.
  const enqueueOfflineReactionMutation = jest.fn<(params: { readonly payload?: Record<string, unknown> }) => Promise<void>>(async () => undefined);
  const reactionMutations = {
    getIO: () => ({
      to: (room: string | string[]) => ({
        emit: (event: string, payload: Record<string, unknown>) => void emitted.push({ room, event, payload }),
      }),
    }),
    enqueueOfflineReactionMutation,
  };
  const reflect = () =>
    reflectCallReactionOnBubble(
      { prisma: prisma as never, reactions: reactions as never, reactionMutations: reactionMutations as never },
      { callId: CALL, userId: 'u-bob', emoji: '👍' },
    );
  return { reflect, emitted, enqueueOfflineReactionMutation };
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('#21086 — une agrégation illisible n’emporte plus l’emoji d’appel', () => {
  it('la diffusion de room ET l’entrée de file partent quand même, sans le champ `aggregation`', async () => {
    const h = harness({ aggregationFails: true });

    expect(await h.reflect()).toBe(true);
    await settle();

    const added = h.emitted.find((e) => e.event === SERVER_EVENTS.REACTION_ADDED);
    expect(added?.payload).toMatchObject({ messageId: 'm-live', conversationId: CONV, emoji: '👍', action: 'add' });
    expect('aggregation' in (added?.payload ?? {})).toBe(false);
    expect(h.enqueueOfflineReactionMutation).toHaveBeenCalled();
    const queued = h.enqueueOfflineReactionMutation.mock.calls[0]?.[0];
    expect('aggregation' in (queued?.payload ?? {})).toBe(false);
  });

  it('une agrégation LISIBLE voyage toujours — le repli ne remplace pas le cas nominal', async () => {
    const h = harness();

    expect(await h.reflect()).toBe(true);
    await settle();

    const added = h.emitted.find((e) => e.event === SERVER_EVENTS.REACTION_ADDED);
    expect(added?.payload).toMatchObject({ aggregation: { emoji: '👍', count: 1, participantIds: ['p-bob'] } });
  });
});
