import { describe, it, expect, jest } from '@jest/globals';
import { CALL_EVENTS } from '@meeshy/shared/types/video-call';
import { registerCallClientReportEvents, type CallClientReportDeps } from '../call-client-reports';
import { createScreenshotEndRelay } from '../call-screenshot-end';
import { limiterInstanceDouble } from '../../__tests__/helpers/socket-rate-limiter-double';

/**
 * #16665 — `call:screen-capture-detected` porte un `kind` optionnel que la
 * passerelle relaie, et chaque DÉBUT de capture s'écrit au journal de l'appel.
 */

const CALL = '64b7f0c2a1b2c3d4e5f60718';

const harness = () => {
  const handlers = new Map<string, (data: unknown) => Promise<void>>();
  const relayed: Array<{ room: string; event: string; payload: unknown }> = [];
  const screenCaptureStarted = jest.fn(async (_input: unknown) => true);
  const mediaChanged = jest.fn(async (_input: unknown) => true);
  const socket = {
    id: 'sock-1',
    rooms: new Set([`call:${CALL}`]),
    data: {},
    on: (event: string, handler: (data: unknown) => Promise<void>) => {
      handlers.set(event, handler);
    },
    emit: jest.fn(),
    to: (room: string) => ({
      emit: (event: string, payload: unknown) => {
        relayed.push({ room, event, payload });
        return true;
      },
    }),
  };
  const deps = {
    prisma: {},
    callService: {},
    // Le double ne RÉÉNUMÈRE pas la surface du limiteur (#21946) : il énumérait
    // `checkLimit` et `getRateLimitInfo`, et il est tombé le jour où
    // `checkSocketRateLimit` est passé à `spend`. C'est l'angle mort ÉCRIT du
    // cliquet de #22029 — un double INJECTÉ n'a pas de fabrique à reconnaître.
    rateLimiter: limiterInstanceDouble({ allowed: async () => true, resetIn: () => ({ resetIn: 0 }) }),
    resolveActiveCallParticipant: async () => ({ participantId: 'p-karim', userId: 'u-karim' }),
    resolveActiveCallParticipantId: async () => 'p-karim',
    resolveEverCallParticipantId: async () => 'p-karim',
    captureJournal: { screenCaptureStarted, mediaChanged },
    screenshotEnd: createScreenshotEndRelay(5_000),
  } as unknown as CallClientReportDeps;
  registerCallClientReportEvents(deps, socket as never, { getUserId: () => 'u-karim', rememberAuth: () => undefined });
  const send = (data: unknown) => handlers.get(CALL_EVENTS.SCREEN_CAPTURE_DETECTED)?.(data);
  return { send, relayed, screenCaptureStarted, mediaChanged };
};

describe('call:screen-capture-detected — la sorte de capture voyage et se garde (#16665)', () => {
  it('relaie une capture ponctuelle avec son kind et l’écrit au journal', async () => {
    const h = harness();

    await h.send({ callId: CALL, participantId: 'spoofed', isCapturing: true, kind: 'screenshot' });

    expect(h.relayed).toEqual([
      { room: `call:${CALL}`, event: CALL_EVENTS.SCREEN_CAPTURE_ALERT, payload: { callId: CALL, participantId: 'p-karim', userId: 'u-karim', isCapturing: true, kind: 'screenshot' } },
    ]);
    expect(h.screenCaptureStarted).toHaveBeenCalledWith({ callId: CALL, participantId: 'p-karim', userId: 'u-karim', kind: 'screenshot' });
  });

  it('lit un kind absent comme un enregistrement d’écran, ce qu’envoient les clients d’avant', async () => {
    const h = harness();

    await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: true });

    expect(h.relayed[0]?.payload).toEqual(expect.objectContaining({ kind: 'recording' }));
    expect(h.screenCaptureStarted).toHaveBeenCalledWith(expect.objectContaining({ kind: 'recording' }));
  });

  it('#24124 — relaie la fin d’un enregistrement et l’écrit au journal comme un arrêt', async () => {
    const h = harness();

    await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: false, kind: 'recording' });

    expect(h.relayed[0]?.payload).toEqual(expect.objectContaining({ isCapturing: false, kind: 'recording' }));
    expect(h.screenCaptureStarted).not.toHaveBeenCalled();
    expect(h.mediaChanged).toHaveBeenCalledWith({ callId: CALL, participantId: 'p-karim', userId: 'u-karim', kind: 'recording-stopped' });
  });

  it('la fin d’une capture ponctuelle n’a rien à écrire : elle n’a pas de durée', async () => {
    const h = harness();

    await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: false, kind: 'screenshot' });

    expect(h.mediaChanged).not.toHaveBeenCalled();
  });

  it('relaie quand même si l’écriture de l’arrêt échoue', async () => {
    const h = harness();
    h.mediaChanged.mockRejectedValueOnce(new Error('db down'));

    await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: false, kind: 'recording' });

    expect(h.relayed).toHaveLength(1);
  });

  it('relaie quand même si l’écriture au journal échoue', async () => {
    const h = harness();
    h.screenCaptureStarted.mockRejectedValueOnce(new Error('db down'));

    await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: true, kind: 'screenshot' });

    expect(h.relayed).toHaveLength(1);
  });

  it('relaie et journalise une sorte inconnue comme un enregistrement d’écran', async () => {
    const h = harness();

    await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: true, kind: 'selfie' });

    expect(h.relayed[0]?.payload).toEqual(expect.objectContaining({ isCapturing: true, kind: 'recording' }));
    expect(h.screenCaptureStarted).toHaveBeenCalledWith(expect.objectContaining({ kind: 'recording' }));
  });
});

describe('call:screen-capture-detected — une capture ponctuelle s’éteint chez les clients d’avant (#16665)', () => {
  it('relaie une fin synthétique après la durée de vie de la capture ponctuelle', async () => {
    jest.useFakeTimers();
    try {
      const h = harness();

      await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: true, kind: 'screenshot' });
      jest.advanceTimersByTime(4_999);
      expect(h.relayed).toHaveLength(1);
      jest.advanceTimersByTime(1);

      expect(h.relayed[1]).toEqual({
        room: `call:${CALL}`,
        event: CALL_EVENTS.SCREEN_CAPTURE_ALERT,
        payload: { callId: CALL, participantId: 'p-karim', userId: 'u-karim', isCapturing: false, kind: 'screenshot' },
      });
    } finally {
      jest.useRealTimers();
    }
  });

  it('ne relaie aucune fin pendant qu’un enregistrement d’écran du même participant est ouvert', async () => {
    jest.useFakeTimers();
    try {
      const h = harness();

      await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: true, kind: 'recording' });
      await h.send({ callId: CALL, participantId: 'p-karim', isCapturing: true, kind: 'screenshot' });
      jest.advanceTimersByTime(10_000);

      expect(h.relayed.map((entry) => (entry.payload as { isCapturing: boolean }).isCapturing)).toEqual([true, true]);
    } finally {
      jest.useRealTimers();
    }
  });
});
