import { describe, expect, test } from 'bun:test';

import { SERVER_EVENTS } from '@meeshy/shared/types/socketio-events/event-names';

import { lazyExtras } from './engine-defaults';
import type { EngineExtrasDeps } from './engine-extras';

const started = (recordingId: string) => ({ callId: 'c1', recordingId, recorderId: 'u-peer' });

const context = () => {
  const noted: string[] = [];
  const ctx = {
    read: () => ({ callId: 'c1' }),
    update: (fn: (call: unknown) => unknown) => {
      const next = fn({ captions: [], journalNotes: [], members: {} }) as { journalNotes: readonly { id: string }[] };
      noted.push(...next.journalNotes.map((note) => note.id));
    },
    now: () => 1,
  } as unknown as EngineExtrasDeps;
  return { ctx, noted };
};

describe('lazyExtras — les gestes d\'un appel établi, chargés à la demande (#24454)', () => {
  test('un événement arrivé avant le chargement attend, puis passe dans l\'ordre', async () => {
    const { ctx, noted } = context();
    const extras = lazyExtras(ctx);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r1'));
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r2'));
    expect(noted).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(noted).toEqual(['rec-start:r1', 'rec-start:r2']);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r3'));
    expect(noted).toEqual(['rec-start:r1', 'rec-start:r2', 'rec-start:r3']);
  });

  test('remettre à zéro avant le chargement abandonne l\'attente : elle concernait l\'appel d\'avant', async () => {
    const { ctx, noted } = context();
    const extras = lazyExtras(ctx);
    extras.onRecordingNote(SERVER_EVENTS.CALL_RECORDING_STARTED, started('r1'));
    extras.reset();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(noted).toEqual([]);
  });

  test('une réaction rend false tant que le chunk manque', () => {
    const { ctx } = context();
    expect(lazyExtras(ctx).react('👍')).toBe(false);
  });
});
