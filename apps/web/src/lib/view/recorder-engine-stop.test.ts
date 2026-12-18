import { describe, expect, test } from 'bun:test';

import { createBrowserRecorderEngine } from './use-recorder';

/**
 * UN SEUL ARRÊT EN VOL PAR ENREGISTREUR (revue de #24570, constat `architecture-use-composer-voice-arret-concurrent`)
 * — le moteur réel réécrivait `onstop` à chaque `stop()` : un second arrêt pendant la latence orphelinait la promesse
 * du premier, et le composeur restait verrouillé. Un `MediaRecorder` simulé, au plus près du navigateur : `stop()` sur
 * un enregistreur inactif lève `InvalidStateError` (Safari ancien), et `onstop` arrive après une latence.
 */
type Globals = { MediaRecorder?: unknown; window?: unknown };

type Probe = { readonly stops: () => number };

function withStrictRecorder(run: (probe: Probe) => Promise<void>): Promise<void> {
  const globals = globalThis as unknown as Globals;
  const previousRecorder = globals.MediaRecorder;
  const previousWindow = globals.window;
  const hadWindowKey = 'window' in globalThis;
  const lacksWindow = typeof previousWindow !== 'object' || previousWindow === null;
  const calls = { stops: 0 };
  class StrictRecorder {
    static isTypeSupported = () => true;
    readonly mimeType = 'audio/webm';
    state: 'inactive' | 'recording' = 'inactive';
    ondataavailable: ((event: { readonly data: Blob }) => void) | null = null;
    onstop: (() => void) | null = null;
    start(): void {
      this.state = 'recording';
    }
    stop(): void {
      if (this.state === 'inactive') throw new DOMException('inactive', 'InvalidStateError');
      calls.stops += 1;
      this.state = 'inactive';
      setTimeout(() => {
        this.ondataavailable?.({ data: new Blob(['voix'], { type: 'audio/webm' }) });
        this.onstop?.();
      }, 20);
    }
  }
  globals.MediaRecorder = StrictRecorder;
  if (lacksWindow) globals.window = {};
  const restore = () => {
    globals.MediaRecorder = previousRecorder;
    if (lacksWindow && hadWindowKey) globals.window = previousWindow;
    if (lacksWindow && !hadWindowKey) delete globals.window;
  };
  return run({ stops: () => calls.stops }).finally(restore);
}

const fakeStream = {} as MediaStream;

describe('le moteur du vocal n’a qu’un arrêt en vol', () => {
  test('deux arrêts pendant la latence rendent la MÊME promesse, et l’enregistreur ne s’arrête qu’une fois', () =>
    withStrictRecorder(async (probe) => {
      const engine = createBrowserRecorderEngine();
      engine.start(fakeStream, () => undefined);
      const first = engine.stop();
      const second = engine.stop();
      expect(second).toBe(first);
      const [a, b] = await Promise.all([first, second]);
      expect(probe.stops()).toBe(1);
      expect(a.blob.size).toBeGreaterThan(0);
      expect(b).toBe(a);
    }));

  test('un arrêt après la fin ne lève rien et rend un enregistrement vide', () =>
    withStrictRecorder(async (probe) => {
      const engine = createBrowserRecorderEngine();
      engine.start(fakeStream, () => undefined);
      await engine.stop();
      const late = await engine.stop();
      expect(probe.stops()).toBe(1);
      expect(late.blob.size).toBe(0);
    }));
});
