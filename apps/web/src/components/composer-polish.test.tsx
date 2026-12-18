import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { preloadComposerWandMenu } from '@/test-support/composer-tools';

import { Composer } from './composer';
import { ComposerAttachmentPanel } from './composer-attachment-panel';
import { ComposerFormatBar } from './composer-format-bar';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
  await preloadComposerWandMenu();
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

async function wandMenu(): Promise<HTMLDivElement> {
  const el = await composer();
  act(() => el.querySelector<HTMLButtonElement>('[data-composer-door="wand"]')?.click());
  return el;
}

describe('les bascules de protection confirment le geste, comme iOS', () => {
  test('armer le flou dans le menu de la baguette vibre léger, et le désarmer aussi', async () => {
    const cues = listenCues();
    const el = await wandMenu();
    const blur = () => el.querySelector<HTMLButtonElement>('[data-composer-blur]');
    await act(async () => blur()?.click());
    expect(cues).toEqual(['light']);
    expect(blur()?.getAttribute('aria-checked')).toBe('true');
    await act(async () => blur()?.click());
    expect(cues).toEqual(['light', 'light']);
  });

  test('la vue unique vibre aussi', async () => {
    const cues = listenCues();
    const el = await wandMenu();
    await act(async () => el.querySelector<HTMLButtonElement>('[data-composer-view-once]')?.click());
    expect(cues).toEqual(['light']);
  });
});

async function render(node: ReactNode): Promise<HTMLDivElement> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => {
    root.render(node);
  });
  return el;
}

const entranceSelectors = () => /([^{}]*)\{\s*animation:\s*composer-reply-in/.exec(css())?.[1] ?? '';
const reducedSelectors = () => /prefers-reduced-motion: reduce\)\s*\{([^}]*)\{\s*animation-name:\s*composer-reply-fade/.exec(css())?.[1] ?? '';

describe('les rails au-dessus de la barre entrent comme la bande de réponse', () => {
  test('durées éphémères, menu de la baguette, rail d’emojis, bande du vocal et mise en forme glissent, en fondu seul sous mouvement réduit', () => {
    for (const anchor of ['[data-composer-ephemeral-picker]', '[data-composer-wand-menu]', '[data-composer-emoji-rail]', '[data-composer-voice-band]', '[data-format-bar]']) {
      expect(entranceSelectors()).toContain(anchor);
      expect(reducedSelectors()).toContain(anchor);
    }
  });

  test('chaque bouton de mise en forme s’enfonce à l’appui', async () => {
    const el = await render(<ComposerFormatBar onFormat={() => undefined} />);
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('[data-format]')];
    expect(buttons.length).toBeGreaterThan(0);
    for (const button of buttons) expect(button.classList.contains('btn-press')).toBe(true);
  });
});

describe('le panneau « + » des sources répond au doigt', () => {
  const panel = (onOpenCamera: () => void) => (
    <ComposerAttachmentPanel
      onPickPhotos={() => undefined}
      onPickCamera={() => undefined}
      onOpenCamera={onOpenCamera}
      onPickFile={() => undefined}
      onRequestLocation={() => undefined}
      onRequestEmoji={() => undefined}
      canLocate
    />
  );

  test('une source à geste vibre léger avant de s’ouvrir, et chaque tuile s’enfonce à l’appui', async () => {
    const cues = listenCues();
    const opened: string[] = [];
    const el = await render(panel(() => opened.push('camera')));
    act(() => el.querySelector<HTMLButtonElement>('button[data-composer-source="camera"]')?.click());
    expect(cues).toEqual(['light']);
    expect(opened).toEqual(['camera']);
    for (const tile of el.querySelectorAll('[data-composer-source]')) expect(tile.classList.contains('btn-press')).toBe(true);
  });

  test('les tuiles arrivent en cascade, sans nouvelle courbe', () => {
    const rule = /\[data-composer-source\]\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    expect(rule).toMatch(/animation:\s*composer-reply-in var\(--motion-rise-duration\) var\(--motion-rise\)/);
    expect(css()).toMatch(/\[data-composer-source\]:nth-child\(2\)\s*\{\s*animation-delay:\s*40ms;/);
  });
});
