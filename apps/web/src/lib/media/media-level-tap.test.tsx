import { act, useCallback, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import {
  createCorsLedger,
  createLoudnessApplier,
  createMediaLevelTaps,
  createMediaRouter,
  mediaCorsReadable,
  routedLoudnessGraph,
  useLoudnessLevel,
  type MediaRouteNodes,
} from './loudness-level';

const SRC = 'https://gate.test/api/v1/attachments/file/2026%2F10%2Fu%2Ftalkie.m4a';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

function recordingRouter() {
  const log: string[] = [];
  const router = createMediaRouter((): MediaRouteNodes => {
    log.push('source');
    return {
      setGain: (gain) => log.push(`gain ${gain.toFixed(2)}`),
      resume: () => log.push('resume'),
      tap: () => {
        log.push('tap');
        return { rms: () => 0.25, release: () => log.push('untap') };
      },
    };
  });
  return { log, router };
}

describe('le spectre et le gain partagent UNE route par élément (#21693)', () => {
  test('un élément sans preuve CORS ne reçoit jamais de source Web Audio', () => {
    const { log, router } = recordingRouter();
    const taps = createMediaLevelTaps({ router, proven: () => false, ready: () => true });
    expect(taps.tap(document.createElement('audio'))).toBeNull();
    expect(log).toEqual([]);
  });

  test('un contexte audio pas encore en marche ne détourne pas le son', () => {
    const { log, router } = recordingRouter();
    const taps = createMediaLevelTaps({ router, proven: () => true, ready: () => false });
    expect(taps.tap(document.createElement('audio'))).toBeNull();
    expect(log).toEqual([]);
  });

  test('un élément déjà routé pour le gain reçoit le tap sans seconde source', () => {
    const { log, router } = recordingRouter();
    const element = document.createElement('audio');
    const applier = createLoudnessApplier(routedLoudnessGraph(router));
    applier.apply(element, { kind: 'boost', gain: 2 });
    const taps = createMediaLevelTaps({ router, proven: () => true, ready: () => true });
    expect(taps.tap(element)?.rms()).toBe(0.25);
    expect(log.filter((entry) => entry === 'source')).toHaveLength(1);
  });

  test('un élément routé par le seul spectre garde un gain de 1 quand le plan n’amplifie pas', () => {
    const { log, router } = recordingRouter();
    const element = document.createElement('audio');
    createMediaLevelTaps({ router, proven: () => true, ready: () => true }).tap(element);
    createLoudnessApplier(routedLoudnessGraph(router)).apply(element, { kind: 'none' });
    expect(log).toEqual(['source', 'tap', 'gain 1.00']);
    expect(element.volume).toBe(1);
  });

  test('libérer le gain laisse le son passer : la source reste branchée, gain rendu à 1', () => {
    const { log, router } = recordingRouter();
    const element = document.createElement('audio');
    const applier = createLoudnessApplier(routedLoudnessGraph(router));
    applier.apply(element, { kind: 'boost', gain: 2 });
    applier.release(element);
    expect(log).toEqual(['source', 'gain 2.00', 'gain 1.00']);
  });
});

let container: HTMLDivElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root !== null) act(() => root?.unmount());
  container?.remove();
  root = null;
  container = null;
});

function Host({ readable }: { readonly readable: boolean }) {
  const [ledger] = useState(() => createCorsLedger(async () => readable));
  const [applier] = useState(() => createLoudnessApplier({ route: () => null }));
  const [element, setElement] = useState<HTMLAudioElement | null>(null);
  const bind = useCallback((next: HTMLAudioElement | null) => setElement(next), []);
  const loudness = useLoudnessLevel({ element, lufs: null, playsOriginal: true, src: SRC, applier, ledger, wantsAnalyser: true });
  return <audio key={`${SRC}${loudness.remountKey}`} ref={bind} preload="none" {...loudness.attributes} src={SRC} />;
}

async function mount(readable: boolean): Promise<HTMLAudioElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root?.render(<Host readable={readable} />));
  await act(async () => {});
  return container.querySelector('audio')!;
}

const fire = async (element: HTMLAudioElement, type: string): Promise<void> => {
  await act(async () => {
    element.dispatchEvent(new Event(type));
  });
};

describe('le spectre demande la preuve CORS même sans amplification', () => {
  test('sonde lisible : l’élément part en CORS et devient lisible après ses métadonnées', async () => {
    const audio = await mount(true);
    expect(audio.getAttribute('crossorigin')).toBe('anonymous');
    await fire(audio, 'loadstart');
    expect(mediaCorsReadable(audio)).toBe(false);
    await fire(audio, 'loadedmetadata');
    expect(mediaCorsReadable(audio)).toBe(true);
  });

  test('sonde refusée : aucun mode CORS, jamais lisible', async () => {
    const audio = await mount(false);
    await fire(audio, 'loadstart');
    await fire(audio, 'loadedmetadata');
    expect(audio.hasAttribute('crossorigin')).toBe(false);
    expect(mediaCorsReadable(audio)).toBe(false);
  });
});
