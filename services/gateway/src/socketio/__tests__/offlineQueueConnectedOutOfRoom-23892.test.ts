/**
 * #23892 — un pair CONNECTÉ mais hors du salon du fil.
 *
 * `reachableHere` répondait « ce compte a-t-il une socket ? » là où son nom
 * promet « l'émission vivante de CET événement l'a-t-elle atteint ? ». Les deux
 * ne coïncident que si l'émission adresse les rooms PERSONNELLES des
 * participants vivants. Quand elle n'adresse que `ROOMS.conversation(<id>)`, un
 * pair qui a fermé le fil (`conversation:leave`, émis par les deux clients
 * mobiles à la fermeture du dernier écran) est manqué par les DEUX canaux — et
 * rien n'est écrit, donc rien à rejouer.
 *
 * Les deux témoins de ce fichier sont les deux SENS de la même loi, et aucun ne
 * subsume l'autre : l'un prouve que la file arme quand l'émission ne porte pas,
 * l'autre qu'elle se tait quand l'émission porte — sans quoi les cinq familles
 * qui ont élargi leur adresse paieraient une entrée Redis par événement et par
 * pair, toutes vouées au doublon.
 *
 * @jest-environment node
 */

import { describe, it, expect, jest } from '@jest/globals';
import { enqueueForOfflineParticipants } from '../offlineParticipantQueue';

type Enqueued = { userId: string; entry: any };

function makeDeps(online: Array<[string, Record<string, unknown>]>) {
  const sink: Enqueued[] = [];
  const enqueue = jest.fn(async (userId: string, entry: any) => {
    sink.push({ userId, entry });
  });
  const findMany = jest.fn(async () => PARTICIPANTS);
  return {
    sink,
    deps: {
      deliveryQueue: { enqueue } as any,
      prisma: { participant: { findMany } } as any,
      connectedUsers: new Map(online) as any,
    },
  };
}

const PARTICIPANTS = [
  { id: 'participant-A', userId: 'user-A' },
  { id: 'participant-B', userId: 'user-B' },
];

const base = {
  conversationId: 'conv-1',
  eventType: 'new' as const,
  messageId: 'msg-1',
  payload: { id: 'msg-1' },
  actorParticipantId: 'participant-A',
  actorUserId: 'user-A',
};

describe("#23892 — la file arme pour qui l'émission n'a pas atteint", () => {
  it("enfile pour un pair CONNECTÉ qui a quitté le salon du fil, quand l'émission n'adresse que ce salon", async () => {
    const { sink, deps } = makeDeps([['user-B', { leftConversations: new Set(['conv-1']) }]]);

    await enqueueForOfflineParticipants(deps, { ...base, liveAudience: 'conversation-room' });

    expect(sink.map(e => e.userId)).toEqual(['user-B']);
  });

  it("l'adresse du salon seul est le DÉFAUT : un appelant qui ne déclare rien arme la file", async () => {
    const { sink, deps } = makeDeps([['user-B', { leftConversations: new Set(['conv-1']) }]]);

    await enqueueForOfflineParticipants(deps, base);

    expect(sink.map(e => e.userId)).toEqual(['user-B']);
  });

  it("n'enfile PAS pour ce même pair quand l'émission adresse les rooms personnelles", async () => {
    const { sink, deps } = makeDeps([['user-B', { leftConversations: new Set(['conv-1']) }]]);

    await enqueueForOfflineParticipants(deps, { ...base, liveAudience: 'participant-rooms' });

    expect(sink).toEqual([]);
  });

  it("un départ d'une AUTRE conversation ne désarme rien", async () => {
    const { sink, deps } = makeDeps([['user-B', { leftConversations: new Set(['conv-2']) }]]);

    await enqueueForOfflineParticipants(deps, { ...base, liveAudience: 'conversation-room' });

    expect(sink).toEqual([]);
  });

  it("l'ÉCHEC de jonction reste injoignable même pour une émission à rooms personnelles", async () => {
    const { sink, deps } = makeDeps([['user-B', { unreachableConversations: new Set(['conv-1']) }]]);

    await enqueueForOfflineParticipants(deps, { ...base, liveAudience: 'participant-rooms' });

    expect(sink.map(e => e.userId)).toEqual(['user-B']);
  });
});
