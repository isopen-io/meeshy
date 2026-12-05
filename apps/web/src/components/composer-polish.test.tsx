import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { readonly root: Root; readonly el: HTMLDivElement }[] = [];

afterEach(() => {
  installHapticsDriver(null);
  Reflect.deleteProperty(globalThis, 'MediaRecorder');
  Reflect.deleteProperty(navigator, 'mediaDevices');
  mounted.splice(0).forEach(({ root, el }) => {
    act(() => root.unmount());
    el.remove();
  });
});

const listenCues = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

async function composer(): Promise<HTMLDivElement> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => {
    root.render(<Composer onSend={() => undefined} />);
  });
  return el;
}

const css = () => readFileSync(new URL('../styles/thread-composer.css', import.meta.url), 'utf8');

describe('le focus du composeur se dessine sur sa capsule arrondie', () => {
  test('la capsule est un bloc de champ : la saisie n’y pose aucun contre-anneau rectangulaire', async () => {
    const el = await composer();
    const capsule = el.querySelector('textarea')?.parentElement;
    expect(capsule?.classList.contains('field-box')).toBe(true);
    expect(capsule?.classList.contains('composer-capsule')).toBe(true);
    expect(capsule?.style.boxShadow).toBe('');
  });

  test('au clavier, la capsule porte le couple anneau d’accent et contre-anneau', () => {
    const rule = /\.composer-capsule:has\(textarea:focus-visible\)\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    expect(rule).toContain('outline: var(--stroke-focus) solid var(--accent');
    expect(rule).toContain('var(--color-focus-contra)');
  });
});

describe('démarrer un vocal se sent, comme iOS', () => {
  test('le micro vibre moyen dès le toucher, avant même la réponse du système', async () => {
    Object.defineProperty(globalThis, 'MediaRecorder', { value: class {}, configurable: true });
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => new Promise(() => undefined) }, configurable: true });
    const cues = listenCues();
    const el = await composer();
    act(() => el.querySelector<HTMLButtonElement>(`[aria-label="${translate('fr', 'composer.attach.voice.action')}"]`)?.click());
    expect(cues).toEqual(['medium']);
  });
});
