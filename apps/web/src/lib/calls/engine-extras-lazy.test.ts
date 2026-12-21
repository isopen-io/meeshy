import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { createCallNoticeStore, createCallReactionStore } from './call-control-state';
import { lazyExtras } from './engine-defaults';
import { createEngineExtras, type EngineExtrasDeps } from './engine-extras';

const started = (recordingId: string) => ({ callId: 'c1', recordingId, recorderId: 'u-peer' });

const context = (options: { readonly callId?: string | null } = {}) => {
  const noted: string[] = [];
  const callId = options.callId === undefined ? 'c1' : options.callId;
  const ctx = {
    read: () => (callId === null ? null : { callId }),
    update: (fn: (call: unknown) => unknown) => {
      const next = fn({ captions: [], journalNotes: [], members: {} }) as { journalNotes: readonly { id: string }[] };
      noted.push(...next.journalNotes.map((note) => note.id));
    },
    now: () => 1,
    cancel: () => undefined,
    reactions: createCallReactionStore(),
    notices: createCallNoticeStore(),
  } as unknown as EngineExtrasDeps;
  return { ctx, noted };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

/** Un chargement tenu à la main : le témoin décide quand le chunk arrive, ou s'il manque. */
const heldLoad = () => {
  const pending: Array<{ readonly resolve: () => void; readonly reject: () => void }> = [];
  const load = () =>
    new Promise<{ readonly createEngineExtras: typeof createEngineExtras }>((resolve, reject) =>
      pending.push({ resolve: () => resolve({ createEngineExtras }), reject: () => reject(new Error('chunk absent')) }),
    );
  return { load, pending };
};

describe('lazyExtras — les gestes d\'un appel établi, chargés à la demande (#24454)', () => {
  test('un événement arrivé avant le chargement attend, puis passe dans l\'ordre', async () => {
    const { ctx, noted } = context();
    const extras = lazyExtras(ctx);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r1'));
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r2'));
    expect(noted).toEqual([]);
    await settle();
    expect(noted).toEqual(['rec-start:r1', 'rec-start:r2']);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r3'));
    expect(noted).toEqual(['rec-start:r1', 'rec-start:r2', 'rec-start:r3']);
  });

  test('remettre à zéro avant le chargement prend son RANG : ce qui attendait passe avant elle, comme sans chunk', async () => {
    const { ctx, noted } = context();
    const { load, pending } = heldLoad();
    const extras = lazyExtras(ctx, load);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r1'));
    extras.reset();
    pending[0]?.resolve();
    await settle();
    expect(noted).toEqual(['rec-start:r1']);
  });

  test('un geste demandé avant une remise à zéro se résout quand le chunk arrive — il ne reste jamais pendu', async () => {
    const { ctx } = context({ callId: null });
    const { load, pending } = heldLoad();
    const extras = lazyExtras(ctx, load);
    let done = false;
    void extras.toggleCamera().then(() => (done = true));
    extras.reset();
    pending[0]?.resolve();
    await settle();
    expect(done).toBe(true);
  });

  test('un chunk qui ne charge pas ne fige aucun geste, et le geste suivant retente le chargement', async () => {
    const { ctx, noted } = context();
    const { load, pending } = heldLoad();
    const extras = lazyExtras(ctx, load);
    let done = false;
    void extras.toggleScreen().then(() => (done = true));
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r1'));
    pending[0]?.reject();
    await settle();
    expect(done).toBe(true);
    expect(noted).toEqual([]);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r2'));
    expect(pending).toHaveLength(2);
    pending[1]?.resolve();
    await settle();
    expect(noted).toEqual(['rec-start:r2']);
  });

  test('une entrée choisie quand le chunk manque est RENDUE : sa piste s\'arrête, le micro ne reste pas ouvert (#18657)', async () => {
    const { ctx } = context();
    const { load, pending } = heldLoad();
    const extras = lazyExtras(ctx, load);
    const track = { stopped: false, stop() { this.stopped = true; } };
    let done = false;
    void extras.replaceInput('microphone', track as unknown as MediaStreamTrack).then(() => (done = true));
    pending[0]?.reject();
    await settle();
    expect(done).toBe(true);
    expect(track.stopped).toBe(true);
  });

  test('une entrée choisie avant le chunk passe à son arrivée : la piste n\'est arrêtée que par le geste lui-même', async () => {
    const { ctx } = context({ callId: null });
    const { load, pending } = heldLoad();
    const extras = lazyExtras({ ...ctx, stream: () => null }, load);
    const stops: string[] = [];
    const track = { stop: () => stops.push('stop') };
    void extras.replaceInput('microphone', track as unknown as MediaStreamTrack);
    pending[0]?.resolve();
    await settle();
    expect(stops).toEqual(['stop']);
  });

  test('une réaction rend false tant que le chunk manque', () => {
    const { ctx } = context();
    expect(lazyExtras(ctx).react('👍')).toBe(false);
  });
});
