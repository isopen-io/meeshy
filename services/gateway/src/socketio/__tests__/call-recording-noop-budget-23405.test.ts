/**
 * #23405 — LA MOITIÉ « APPLICATION » : le handler REND le jeton de ce que
 * l'autorité déclare sans effet, et ne rend rien du reste.
 *
 * « Un champ de service qui DÉCLARE une restriction ne la fait pas respecter »
 * (§ Prisme, cycle 124) : les deux moitiés sont nécessaires et aucune ne
 * subsume l'autre. Le VRAI limiteur est monté — la propriété est un COMPTE.
 *
 * @jest-environment node
 */
import { describe, it, expect, beforeEach, afterEach } from '@jest/globals';
import type { CallRecordingAck } from '@meeshy/shared/types/call-recording';
import { CLIENT_EVENTS } from '@meeshy/shared/types/socketio-events';

import { registerCallRecordingEvents, type CallRecordingAuthority } from '../call-recording-events';
import type { RecordingOutcome } from '../../services/calls/callRecording';
import { SOCKET_RATE_LIMITS, SocketRateLimiter } from '../../utils/socket-rate-limiter';

const CALL = '64b7f0c2a1b2c3d4e5f60718';
const REC = '64b7f0c2a1b2c3d4e5f60719';
const ACTOR = 'alice';
const BUDGET = SOCKET_RATE_LIMITS.CALL_RECORDING;

const io = { to: () => ({ emit: () => undefined }) };
const journal = { recordingStarted: async () => undefined, recordingStopped: async () => undefined };

describe('la porte de l’enregistrement rend le jeton d’un geste sans effet (#23405)', () => {
  let limiter: SocketRateLimiter;

  const compte = async (): Promise<number> => (await limiter.getRateLimitInfo(ACTOR, BUDGET)).count;

  const porte = (outcome: RecordingOutcome) => {
    const handlers = new Map<string, (raw: unknown, ack?: (r: CallRecordingAck) => void) => Promise<void>>();
    const authority: Pick<CallRecordingAuthority, 'request' | 'consent' | 'stop'> = {
      request: async () => outcome,
      consent: async () => outcome,
      stop: async () => outcome,
    };
    registerCallRecordingEvents(
      {
        io: io as never,
        authority: authority as unknown as CallRecordingAuthority,
        rateLimiter: limiter,
        journal: journal as never,
        schedule: () => undefined,
      },
      { id: 'sock-noop', on: (event: string, handler: never) => void handlers.set(event, handler) } as never,
      () => ACTOR,
    );
    return async (event: string, raw: unknown): Promise<CallRecordingAck[]> => {
      const acks: CallRecordingAck[] = [];
      await handlers.get(event)?.(raw, (ack) => acks.push(ack));
      return acks;
    };
  };

  beforeEach(async () => {
    limiter = new SocketRateLimiter();
    await limiter.reset(ACTOR, BUDGET);
    await limiter.reset(ACTOR, SOCKET_RATE_LIMITS.CALL_RECORDING_NOOP);
  });

  afterEach(() => {
    limiter.destroy();
  });

  it('un arrêt SANS EFFET rend son jeton : le seau retombe à zéro', async () => {
    const envoie = porte({ ack: { success: true, recordingId: REC }, broadcasts: [], sansEffet: true });

    const acks = await envoie(CLIENT_EVENTS.CALL_RECORDING_STOP, { callId: CALL, recordingId: REC });

    expect(acks).toEqual([{ success: true, recordingId: REC }]);
    expect(await compte()).toBe(0);
  });

  it('un geste qui a un EFFET paie son jeton', async () => {
    const envoie = porte({
      ack: { success: true, recordingId: REC },
      broadcasts: [{ event: 'stopped', payload: { callId: CALL, recordingId: REC, reason: 'stopped', byUserId: ACTOR, wasRecording: true } }],
    });

    await envoie(CLIENT_EVENTS.CALL_RECORDING_STOP, { callId: CALL, recordingId: REC });

    expect(await compte()).toBe(1);
  });

  it('un geste REFUSÉ par l’autorité paie son jeton (#20795)', async () => {
    const envoie = porte({ ack: { success: false, code: 'RECORDING_NOT_FOUND' }, broadcasts: [] });

    const acks = await envoie(CLIENT_EVENTS.CALL_RECORDING_STOP, { callId: CALL, recordingId: REC });

    expect(acks).toEqual([{ success: false, code: 'RECORDING_NOT_FOUND' }]);
    expect(await compte()).toBe(1);
  });

  it('le seau plein refuse encore, et son refus ne rend rien', async () => {
    const envoie = porte({ ack: { success: true, recordingId: REC }, broadcasts: [], sansEffet: true });
    for (let i = 0; i < BUDGET.maxRequests; i += 1) await limiter.spend(ACTOR, BUDGET);

    const acks = await envoie(CLIENT_EVENTS.CALL_RECORDING_STOP, { callId: CALL, recordingId: REC });

    expect(acks).toEqual([{ success: false, code: 'RATE_LIMITED' }]);
    expect(await compte()).toBeGreaterThanOrEqual(BUDGET.maxRequests);
  });
});
