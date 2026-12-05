import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';
import { ComposerTopRow } from './composer-top-row';
import { ComposerAttachmentPanel } from './composer-attachment-panel';
import { ComposerFormatBar } from './composer-format-bar';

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

function ProtectionRow() {
  const [blurred, setBlurred] = useState(false);
  const [viewOnce, setViewOnce] = useState(false);
  return (
    <ComposerTopRow
      toolsOpen
      ephemeralPickerOpen={false}
      onToggleEphemeral={() => undefined}
      blurred={blurred}
      onToggleBlur={() => setBlurred((value) => !value)}
      viewOnce={viewOnce}
      onToggleViewOnce={() => setViewOnce((value) => !value)}
      effectCount={0}
      effectsPanelOpen={false}
      onToggleEffects={() => undefined}
      languageCode="fr"
      onOpenLanguage={() => undefined}
      text=""
    />
  );
}

async function protectionRow(): Promise<HTMLDivElement> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => {
    root.render(<ProtectionRow />);
  });
  return el;
}

describe('les bascules de protection confirment le geste, comme iOS', () => {
  test('armer le flou vibre léger, fait rebondir son glyphe et fait entrer son libellé en fondu', async () => {
    const cues = listenCues();
    const el = await protectionRow();
    const blur = el.querySelector<HTMLButtonElement>('[data-composer-blur]');
    const glyph = blur?.querySelector<HTMLElement>('[data-toggle-glyph]');
    if (glyph === null || glyph === undefined) throw new Error('glyphe absent');
    const played: Keyframe[][] = [];
    const inherited = glyph.animate.bind(glyph);
    glyph.animate = (keyframes, options) => (played.push(keyframes as Keyframe[]), inherited(keyframes, options));
    await act(async () => blur?.click());
    expect(cues).toEqual(['light']);
    expect(played[0]?.map((frame) => frame.transform)).toEqual(['scale(0.92)', 'scale(1.06)', 'scale(1)']);
    expect(blur?.hasAttribute('data-armed')).toBe(true);
    expect(blur?.querySelector('.composer-armed-label')).not.toBeNull();
    await act(async () => blur?.click());
    expect(cues).toEqual(['light', 'light']);
    expect(played).toHaveLength(1);
  });

  test('la vue unique vibre aussi, et le lavis armé ne s’anime qu’en opacité sur une couche', async () => {
    const cues = listenCues();
    const el = await protectionRow();
    const viewOnce = el.querySelector<HTMLButtonElement>('[data-composer-view-once]');
    await act(async () => viewOnce?.click());
    expect(cues).toEqual(['light']);
    expect(viewOnce?.style.backgroundColor).toBe('');
    expect(viewOnce?.classList.contains('composer-toggle')).toBe(true);
    const before = /\.composer-toggle::before\s*\{([^}]*)\}/.exec(css())?.[1] ?? '';
    expect(before).toMatch(/transition:\s*opacity/);
    expect(css()).toMatch(/\.composer-toggle\[data-armed\]::before\s*\{\s*opacity:\s*1;/);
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
  test('durées éphémères, effets et mise en forme glissent, en fondu seul sous mouvement réduit', () => {
    for (const anchor of ['[data-composer-ephemeral-picker]', '[data-composer-effects-panel]', '[data-format-bar]']) {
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
      onStartVoice={() => undefined}
      canRecord={false}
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
