import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { VOICE_RECORDING_MAX_MS } from '@meeshy/shared/types/capture-limits';

import ComposerTray from '@/components/composer-tray';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import type { PendingAttachment } from '@/lib/send/attachments';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { captureCountdownSeconds } from './capture-countdown';
import { installHapticsDriver, type HapticCue } from './haptics';
import type { RecorderEngine } from './use-recorder';
import { useRecorder } from './use-recorder';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await Promise.all((['fr', 'en', 'es', 'pt', 'de', 'it', 'ar'] as const).map((language) => loadInterfaceCatalog(language)));
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  installHapticsDriver(null);
  await releaseHappyDomIfRegistered();
});

const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };

afterEach(() => {
  act(() => mounted.root?.unmount());
  mounted.container?.remove();
  installHapticsDriver(null);
  document.documentElement.lang = 'fr';
});

const engine = (): RecorderEngine => ({
  requestStream: async () => ({ ok: true, stream: {} as MediaStream }),
  start: () => {},
  stop: async () => ({ blob: new Blob([new Uint8Array([1, 2, 3])]), mimeType: 'audio/webm' }),
  release: () => {},
});

type Recorder = ReturnType<typeof useRecorder>;

function recording(limit?: { readonly maxMs: number; readonly onReached: (attachment: PendingAttachment) => void }, chosen: RecorderEngine = engine()) {
  const clock = { ms: 0 };
  const ticker: { callback: (() => void) | null } = { callback: null };
  const box: { recorder: Recorder | null } = { recorder: null };
  function Harness() {
    const recorder = useRecorder({
      engine: chosen,
      now: () => clock.ms,
      interval: (callback) => {
        ticker.callback = callback;
        return () => {
          ticker.callback = null;
        };
      },
      microphone: { hold: () => {}, release: () => {} },
      ...(limit === undefined ? {} : { limit }),
    });
    box.recorder = recorder;
    return <div data-status={recorder.state.status} />;
  }
  mounted.container = document.createElement('div');
  document.body.appendChild(mounted.container);
  mounted.root = createRoot(mounted.container);
  act(() => mounted.root?.render(<Harness />));
  const status = () => mounted.container?.querySelector('div')?.getAttribute('data-status');
  const start = async () => {
    await act(async () => {
      box.recorder?.start();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const advanceTo = async (ms: number) => {
    clock.ms = ms;
    await act(async () => {
      ticker.callback?.();
      await Promise.resolve();
      await Promise.resolve();
    });
  };
  const stop = () => box.recorder?.stop() ?? Promise.resolve(null);
  return { start, advanceTo, status, stop };
}

describe('le vocal du fil s’arrête seul à 1:15 (#21184)', () => {
  test('au plafond, l’enregistrement s’arrête et la prise est remise, prête à envoyer', async () => {
    const reached: PendingAttachment[] = [];
    const take = recording({ maxMs: VOICE_RECORDING_MAX_MS, onReached: (attachment) => reached.push(attachment) });
    await take.start();
    await take.advanceTo(74_900);
    expect(take.status()).toBe('recording');
    expect(reached).toHaveLength(0);
    await take.advanceTo(75_000);
    expect(take.status()).toBe('idle');
    expect(reached).toHaveLength(1);
    expect(reached[0]?.kind).toBe('audio');
    expect(reached[0]?.audioKind).toBe('voice');
    expect(reached[0]?.durationMs).toBe(75_000);
  });

  test('la prise n’est remise qu’une fois, même si le temps continue de courir', async () => {
    const reached: PendingAttachment[] = [];
    const take = recording({ maxMs: VOICE_RECORDING_MAX_MS, onReached: (attachment) => reached.push(attachment) });
    await take.start();
    await take.advanceTo(75_000);
    await take.advanceTo(75_100);
    expect(reached).toHaveLength(1);
  });

  test('Envoyer pendant l’arrêt du plafond : la prise revient à Envoyer, jamais aussi au tiroir (revue de #24570)', async () => {
    const reached: PendingAttachment[] = [];
    const finish: { now: () => void } = { now: () => undefined };
    const slow: RecorderEngine = {
      ...engine(),
      stop: () =>
        new Promise((resolve) => {
          finish.now = () => resolve({ blob: new Blob([new Uint8Array([1, 2, 3])]), mimeType: 'audio/webm' });
        }),
    };
    const take = recording({ maxMs: VOICE_RECORDING_MAX_MS, onReached: (attachment) => reached.push(attachment) }, slow);
    await take.start();
    await take.advanceTo(75_000);
    const sent = take.stop();
    await act(async () => {
      finish.now();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect((await sent)?.kind).toBe('audio');
    expect(reached).toHaveLength(0);
    expect(take.status()).toBe('idle');
  });

  test('sans plafond, rien ne s’arrête seul', async () => {
    const take = recording();
    await take.start();
    await take.advanceTo(120_000);
    expect(take.status()).toBe('recording');
  });

  test('l’entrée dans les dix dernières secondes vibre une fois, légèrement', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const take = recording({ maxMs: VOICE_RECORDING_MAX_MS, onReached: () => {} });
    await take.start();
    await take.advanceTo(64_900);
    expect(cues).toEqual([]);
    await take.advanceTo(65_000);
    await take.advanceTo(66_000);
    expect(cues).toEqual(['light']);
  });
});

describe('le compte à rebours des dix dernières secondes (#21184)', () => {
  test('il n’apparaît qu’à dix secondes du plafond, arrondi à la seconde supérieure', () => {
    expect(captureCountdownSeconds(64_999, 75_000)).toBeNull();
    expect(captureCountdownSeconds(65_000, 75_000)).toBe(10);
    expect(captureCountdownSeconds(67_100, 75_000)).toBe(8);
    expect(captureCountdownSeconds(80_000, 75_000)).toBe(0);
  });

  test('sans plafond, aucun compte à rebours', () => {
    expect(captureCountdownSeconds(299_000, null)).toBeNull();
  });
});

const bar = (durationMs: number, limitMs?: number) =>
  renderToStaticMarkup(
    <ComposerTray
      variant="recording-bar"
      recorderState={{ status: 'recording', durationMs, levels: [] }}
      onCancelRecording={() => {}}
      onStopToTray={() => {}}
      onSendRecording={() => {}}
      {...(limitMs === undefined ? {} : { limitMs })}
    />,
  );

describe('la barre d’enregistrement dit le temps qui reste (#21184)', () => {
  test('à 1:07 : « encore 8 s », la jauge à l’orange', () => {
    const markup = bar(67_000, VOICE_RECORDING_MAX_MS);
    expect(markup).toContain('data-recording-countdown');
    expect(markup).toContain('encore 8 s');
    expect(markup).toContain('data-recording-near-limit');
  });

  test('avant les dix dernières secondes, ni compte à rebours ni orange', () => {
    const markup = bar(30_000, VOICE_RECORDING_MAX_MS);
    expect(markup).not.toContain('data-recording-countdown');
    expect(markup).not.toContain('data-recording-near-limit');
  });

  test('sans plafond, la barre reste celle d’aujourd’hui', () => {
    expect(bar(70_000)).not.toContain('data-recording-countdown');
  });

  test('le temps restant suit la langue d’interface', () => {
    document.documentElement.lang = 'en';
    expect(bar(67_000, VOICE_RECORDING_MAX_MS)).toContain('8 s left');
  });
});
