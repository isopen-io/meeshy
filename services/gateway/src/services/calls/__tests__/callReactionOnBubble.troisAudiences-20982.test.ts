import { describe, it, expect, jest } from '@jest/globals';
import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events';
import { enqueueOfflineReactionEvent } from '../../../socketio/reactionOfflineQueue';
import { reflectCallReactionOnBubble } from '../callReactionOnBubble';

/**
 * #20982 — LE CINQUIÈME TRANSPORT DES RÉACTIONS, et il ne traversait aucune
 * des deux unités partagées.
 *
 * `reflectCallReactionOnBubble` écrit une vraie ligne `Reaction` (et déplace
 * `Conversation.lastReactionId` / `lastReactionAt` / `lastActivityAt` avec
 * elle), puis faisait UNE seule chose : l'émission à la room de la
 * conversation. Ni file hors ligne, ni `conversation:updated` — ses
 * dépendances ne portaient même pas de file.
 *
 * Les deux conséquences sont distinctes, d'où deux témoins :
 *
 *  1. **la file** — un participant hors ligne à cet instant ne reçoit AUCUNE
 *     entrée, donc rien ne rejoue l'emoji à sa reconnexion : il est perdu pour
 *     toujours, pas différé. `offlineParticipantQueue` fait `continue` sur une
 *     clé exclue, donc l'absence d'entrée n'est pas un report, c'est un néant ;
 *  2. **la liste** — le rang en base a bougé et rien ne le pousse : la
 *     conversation ne remonte chez personne et `lastReaction` n'est servi qu'au
 *     prochain `GET /conversations`.
 *
 * Et aucun cliquet ne pouvait le voir : `unqueued-family-verdict-sweep`
 * raisonne par FAMILLE d'événement, et `reaction:added` EST une famille
 * enfilée. La garde est au niveau de la famille, le défaut au niveau du SITE.
 *
 * @jest-environment node
 */

const CALL = '64b7f0c2a1b2c3d4e5f60718';
const GROUP = '64b7f0c2a1b2c3d4e5f6071a';
const REACTED_AT = new Date('2026-11-29T11:00:00Z');

type Emitted = { room: string | string[]; event: string; payload: Record<string, unknown> };
type Queued = { userId: string; entry: Record<string, unknown> };

const PAYLOAD = { messageId: 'm-live', conversationId: GROUP, emoji: '👍', action: 'add' };

const harness = (options: { unchanged?: boolean; online?: readonly string[] } = {}) => {
  const emitted: Emitted[] = [];
  const queued: Queued[] = [];
  const participants = [
    { id: 'p-bob', userId: 'u-bob', user: { systemLanguage: 'fr', role: 'USER' } },
    { id: 'p-alice', userId: 'u-alice', user: { systemLanguage: 'fr', role: 'USER' } },
  ];
  const prisma = {
    callSession: { findUnique: jest.fn(async () => ({ conversationId: GROUP, conversation: { encryptionMode: 'server' } })) },
    message: {
      findFirst: jest.fn(async () => ({ id: 'm-live' })),
      findUnique: jest.fn(async () => ({ id: 'm-live', senderId: 'p-alice', sender: { userId: 'u-alice' }, createdAt: REACTED_AT, deletedAt: null })),
      findMany: jest.fn(async () => []),
    },
    participant: {
      findFirst: jest.fn(async () => ({ id: 'p-bob' })),
      findMany: jest.fn(async () => participants),
    },
    conversation: {
      findUnique: jest.fn(async () => ({
        lastReactionId: 'r1',
        activeCallId: null,
        lastMessageAt: new Date('2026-11-29T10:00:00Z'),
        lastActivityAt: REACTED_AT,
      })),
    },
    reaction: {
      findUnique: jest.fn(async () => ({
        id: 'r1',
        emoji: '👍',
        createdAt: REACTED_AT,
        participantId: 'p-bob',
        participant: { id: 'p-bob', userId: 'u-bob', displayName: 'Bob', user: null },
        message: {
          id: 'm-live',
          senderId: 'p-alice',
          createdAt: new Date('2026-11-29T10:00:00Z'),
          deletedAt: null,
          content: 'Appel en cours',
          originalLanguage: 'fr',
          translations: null,
          sender: { userId: 'u-alice' },
        },
      })),
    },
    conversationShareLink: { findMany: jest.fn(async () => []) },
    // #20986 — les deux tables du masquage personnel du message réagi, vides :
    // la remontée de liste sert son extrait. Sans elles, la sonde rend
    // `unknown` et l'extrait se tait (fail-closed).
    userMessageDeletion: { findMany: jest.fn(async () => [] as Array<{ userId: string }>) },
    userConversationPreferences: { findMany: jest.fn(async () => [] as Array<{ userId: string }>) },
  };
  const reactions = {
    addReaction: jest.fn(async () => ({ reaction: { id: 'r1' }, unchanged: options.unchanged ?? false })),
    createUpdateEvent: jest.fn(async () => PAYLOAD),
  };
  const io = {
    // #20989 — `to` prend `string | string[]` : une audience part en UNE
    // émission, dédoublonnée par Socket.IO, et le double doit pouvoir le dire.
    to: (room: string | string[]) => ({
      emit: (event: string, payload: Record<string, unknown>) => void emitted.push({ room, event, payload }),
    }),
  };
  // Le câblage de PRODUCTION du manager, à l'identique : la file passe par
  // l'unité partagée, qui est la seule à savoir composer le `dedupKey`.
  const reactionMutations = {
    getIO: () => io,
    enqueueOfflineReactionMutation: jest.fn(async (params: Parameters<typeof enqueueOfflineReactionEvent>[1]) =>
      enqueueOfflineReactionEvent(
        {
          deliveryQueue: { enqueue: async (userId: string, entry: Record<string, unknown>) => void queued.push({ userId, entry }) },
          prisma: prisma as never,
          connectedUsers: new Map((options.online ?? []).map((u) => [u, {}])) as never,
        },
        params
      )
    ),
  };
  const reflect = () =>
    reflectCallReactionOnBubble(
      { prisma: prisma as never, reactions: reactions as never, reactionMutations: reactionMutations as never },
      { callId: CALL, userId: 'bob', emoji: '👍' }
    );
  return { prisma, reactions, reactionMutations, emitted, queued, reflect };
};

const settle = () => new Promise((resolve) => setImmediate(resolve));

describe('reflectCallReactionOnBubble — les TROIS audiences d’une réaction, pas une (#20982)', () => {
  it('enfile l’emoji pour le participant HORS LIGNE, au dedupKey (message, acteur, emoji)', async () => {
    const h = harness();
    expect(await h.reflect()).toBe(true);
    await settle();

    // L'acteur (`p-bob`) est exclu par identité, jamais par contenu (leçon 78) :
    // reste `u-alice`, hors ligne à cet instant.
    expect(h.queued.map((q) => q.userId)).toEqual(['u-alice']);
    expect(h.queued[0]?.entry).toMatchObject({
      messageId: 'm-live',
      conversationId: GROUP,
      eventType: 'reaction-added',
      dedupKey: 'm-live:p-bob:👍',
      payload: PAYLOAD,
    });
  });

  it('ne rend rien au participant EN LIGNE — il a déjà eu l’émission de room', async () => {
    const h = harness({ online: ['u-alice'] });
    expect(await h.reflect()).toBe(true);
    await settle();
    expect(h.queued).toEqual([]);
  });

  it('fait remonter la conversation : `conversation:updated` porte `listRankAt` et `lastReaction`', async () => {
    const h = harness();
    expect(await h.reflect()).toBe(true);
    await settle();

    const listUpdate = h.emitted.find((e) => e.room === 'user:u-alice' && e.event === SERVER_EVENTS.CONVERSATION_UPDATED);
    expect(listUpdate?.payload.listRankAt).toBe(REACTED_AT.toISOString());
    expect(listUpdate?.payload.lastReaction).toMatchObject({ emoji: '👍', reactorName: 'Bob' });
  });

  it('diffuse toujours `reaction:added` à la room de la conversation — ET aux rooms personnelles (#20989)', async () => {
    const h = harness();
    expect(await h.reflect()).toBe(true);
    await settle();

    // #20989 — ce témoin ÉPINGLAIT la room de conversation seule, et c'est la
    // forme la plus coûteuse du témoin inutile : il aurait fait obstacle à
    // l'élargissement au lieu de le prouver. Corrigé, pas dupliqué.
    //
    // Ce qui se garde est la propriété, pas la liste : la room de conversation
    // est TOUJOURS adressée (l'audience d'avant le lot ne se perd pas), et les
    // rooms personnelles des participants vivants s'y AJOUTENT — c'est par
    // elles qu'un pair ayant fermé le fil est atteint.
    const added = h.emitted.find((e) => e.event === SERVER_EVENTS.REACTION_ADDED);
    expect(added?.payload).toEqual(PAYLOAD);
    const rooms = Array.isArray(added?.room) ? added?.room : [added?.room];
    expect(rooms).toContain(`conversation:${GROUP}`);
    expect(rooms).toContain('user:u-bob');
    expect(rooms).toContain('user:u-alice');
  });

  it('un emoji déjà posé (idempotence) n’enfile rien et ne remonte rien', async () => {
    const h = harness({ unchanged: true });
    expect(await h.reflect()).toBe(false);
    await settle();
    expect(h.queued).toEqual([]);
    expect(h.emitted).toEqual([]);
  });
});
