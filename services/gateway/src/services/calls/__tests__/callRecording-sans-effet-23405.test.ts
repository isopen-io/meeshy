import { describe, it, expect } from '@jest/globals';
import {
  CallRecordingService,
  type CallRecordingRepository,
  type CallRecordingRow,
  type CallRoster,
} from '../callRecording';
import type { CallRegime } from '../callRegime';

/**
 * #23405 — LA MOITIÉ « DISCRIMINANT » du lot : ce que l'autorité DÉCLARE inerte.
 *
 * Le débit rendable vit dans `socketio/utils/call-recording-budget.ts` et a ses
 * propres témoins. Ici on mesure la seule question que le handler ne peut pas
 * trancher lui-même : **ce geste admis a-t-il écrit ou diffusé quelque chose ?**
 *
 * Et la raison pour laquelle il ne peut pas la trancher est mesurée par le
 * dernier témoin : un éventail VIDE est l'issue nominale d'un PREMIER
 * consentement — qui a bien écrit — autant que celle d'un consentement répété
 * qui n'a rien fait. Un handler qui aurait déduit l'inertie de
 * `broadcasts.length === 0` aurait rendu le jeton de chaque premier
 * consentement, sur la branche la plus fréquente.
 */

const T0 = new Date('2026-12-12T10:00:00.000Z');

type World = { rows: CallRecordingRow[]; roster: CallRoster | null; clock: Date; regime?: CallRegime };

const fakeRepository = (world: World): CallRecordingRepository => {
  const replace = (id: string, patch: Partial<CallRecordingRow>) => {
    world.rows = world.rows.map((row) => (row.id === id ? { ...row, ...patch } : row));
  };
  const find = (id: string) => world.rows.find((row) => row.id === id) ?? null;
  return {
    create: async (input) => {
      const row: CallRecordingRow = {
        id: `rec-${world.rows.length + 1}`,
        callSessionId: input.callSessionId,
        requesterId: input.requesterId,
        requiredUserIds: [...input.requiredUserIds],
        consentedUserIds: [],
        requestedAt: input.requestedAt,
        kind: input.kind,
        startedAt: null,
        stoppedAt: null,
        stopReason: null,
        attachmentId: null,
      };
      world.rows = [...world.rows, row];
      return row;
    },
    findById: async (id) => find(id),
    findOpen: async (callSessionId) =>
      world.rows.find((row) => row.callSessionId === callSessionId && row.stoppedAt === null) ?? null,
    addConsent: async (id, userId) => {
      const row = find(id);
      if (!row || row.startedAt || row.stoppedAt || row.consentedUserIds.includes(userId)) return;
      replace(id, { consentedUserIds: [...row.consentedUserIds, userId] });
    },
    markStarted: async (id, at) => {
      const row = find(id);
      if (!row || row.startedAt || row.stoppedAt) return false;
      replace(id, { startedAt: at });
      return true;
    },
    markStopped: async (id, stop) => {
      const row = find(id);
      if (!row || row.stoppedAt) return false;
      replace(id, { stoppedAt: stop.at, stopReason: stop.reason });
      return true;
    },
  };
};

const makeWorld = (): World => ({
  rows: [],
  roster: { status: 'active', conversationId: 'conv', activeUserIds: ['alice', 'bob', 'carol'] },
  clock: T0,
});

const serviceFor = (world: World) =>
  new CallRecordingService({ repository: fakeRepository(world), roster: async () => world.roster, regime: async () => world.regime ?? 'server-readable', now: () => world.clock });

const demande = async (world: World): Promise<string> => {
  const outcome = await serviceFor(world).request('alice', { callId: 'call' });
  if (!outcome.ack.success) throw new Error(`demande refusée : ${outcome.ack.code}`);
  return outcome.ack.recordingId;
};

describe('un geste d’enregistrement SANS EFFET se déclare comme tel (#23405)', () => {
  it('ARRÊTER un enregistrement déjà arrêté : rien d’écrit, rien de diffusé, et c’est DIT', async () => {
    const world = makeWorld();
    const recordingId = await demande(world);
    const premier = await serviceFor(world).stop('alice', { callId: 'call', recordingId });
    expect(premier.ack.success).toBe(true);
    expect(premier.broadcasts.map((b) => b.event)).toEqual(['stopped']);
    expect(premier.sansEffet).toBeUndefined();

    const second = await serviceFor(world).stop('alice', { callId: 'call', recordingId });

    expect(second.ack).toEqual({ success: true, recordingId });
    expect(second.broadcasts).toEqual([]);
    expect(second.sansEffet).toBe(true);
  });

  it('CONSENTIR deux fois, le fil encore en attente : le second geste est sans effet', async () => {
    const world = makeWorld();
    const recordingId = await demande(world);
    const premier = await serviceFor(world).consent('bob', { callId: 'call', recordingId, accepted: true });
    expect(premier.ack.success).toBe(true);
    expect(premier.broadcasts).toEqual([]);
    /* LE POINT DU LOT : le premier consentement a ÉCRIT, et son éventail est
       vide — carol n'a pas encore consenti. Il ne se rend donc pas. */
    expect(premier.sansEffet).toBeUndefined();

    const second = await serviceFor(world).consent('bob', { callId: 'call', recordingId, accepted: true });

    expect(second.ack).toEqual({ success: true, recordingId });
    expect(second.broadcasts).toEqual([]);
    expect(second.sansEffet).toBe(true);
  });

  it('le DERNIER consentement démarre l’enregistrement : il a un effet, il paie', async () => {
    const world = makeWorld();
    const recordingId = await demande(world);
    await serviceFor(world).consent('bob', { callId: 'call', recordingId, accepted: true });

    const dernier = await serviceFor(world).consent('carol', { callId: 'call', recordingId, accepted: true });

    expect(dernier.broadcasts.map((b) => b.event)).toEqual(['started']);
    expect(dernier.sansEffet).toBeUndefined();
  });

  it('REFUSER puis refuser encore : le premier refus arrête, le second est sans effet', async () => {
    const world = makeWorld();
    const recordingId = await demande(world);
    const premier = await serviceFor(world).consent('bob', { callId: 'call', recordingId, accepted: false });
    expect(premier.broadcasts.map((b) => b.event)).toEqual(['stopped']);
    expect(premier.sansEffet).toBeUndefined();

    const second = await serviceFor(world).consent('bob', { callId: 'call', recordingId, accepted: false });

    /* `evaluateConsent` juge le fil ARRÊTÉ : c'est un refus, pas un geste admis
       — rien à rendre, et la structure l'interdit (#20795). */
    expect(second.ack.success).toBe(false);
    expect(second.sansEffet).toBeUndefined();
  });

  it('un geste REFUSÉ ne se déclare jamais sans effet — sonder une porte fermée resterait gratuit', async () => {
    const world = makeWorld();
    const recordingId = await demande(world);

    const etranger = await serviceFor(world).consent('mallory', { callId: 'call', recordingId, accepted: true });

    expect(etranger.ack).toEqual({ success: false, code: 'NOT_A_PARTICIPANT' });
    expect(etranger.sansEffet).toBeUndefined();
  });
});
