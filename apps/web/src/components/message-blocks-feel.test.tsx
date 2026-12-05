import { act, useState, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Check, Flags, PrismPastille } from './message-blocks';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounted: { readonly root: Root; readonly el: HTMLDivElement }[] = [];

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  installHapticsDriver(null);
  mounted.splice(0).forEach(({ root, el }) => {
    act(() => root.unmount());
    el.remove();
  });
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const listen = (): HapticCue[] => {
  const cues: HapticCue[] = [];
  installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
  return cues;
};

function render(node: ReactElement): HTMLDivElement {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  act(() => root.render(node));
  return el;
}

function PickableFlags() {
  const [active, setActive] = useState('fr');
  return <Flags languages={['fr', 'en']} active={active} onPick={setActive} />;
}

describe('le pied de bulle répond au doigt, comme iOS', () => {
  test('choisir une langue vibre léger ; le drapeau actif grandit par transform, le trait par opacité', () => {
    const cues = listen();
    const el = render(<PickableFlags />);
    const english = el.querySelector<HTMLButtonElement>('[data-prism-flag="en"]');
    act(() => english?.click());
    expect(cues).toEqual(['light']);
    const glyph = (code: string) => el.querySelector<HTMLElement>(`[data-prism-flag="${code}"] [data-flag-glyph]`);
    const mark = (code: string) => el.querySelector<HTMLElement>(`[data-prism-flag="${code}"] [data-flag-mark]`);
    expect(glyph('en')?.style.fontSize).toBe('11px');
    expect(glyph('fr')?.style.fontSize).toBe('11px');
    expect(glyph('en')?.style.transform).toBe('scale(1.1)');
    expect(glyph('fr')?.style.transform).toBe('none');
    expect(mark('en')?.style.opacity).toBe('1');
    expect(mark('fr')?.style.opacity).toBe('0');
    expect(mark('fr')?.style.backgroundColor).not.toBe('transparent');
    expect(english?.className).not.toContain('transition-colors');
  });

  test('basculer la pastille 🌐 vibre léger', () => {
    const cues = listen();
    const toggles: number[] = [];
    const el = render(<PrismPastille servedLanguage="fr" originalLanguage="en" active="fr" language="fr" subject="message" onToggle={() => toggles.push(1)} />);
    act(() => el.querySelector<HTMLButtonElement>('[data-prism-toggle]')?.click());
    expect(toggles).toHaveLength(1);
    expect(cues).toEqual(['light']);
  });

  test('ouvrir le détail depuis les coches vibre léger', () => {
    const cues = listen();
    const opened: number[] = [];
    const el = render(<Check status="read" isMine onOpen={() => opened.push(1)} />);
    act(() => el.querySelector<HTMLButtonElement>('button')?.click());
    expect(opened).toHaveLength(1);
    expect(cues).toEqual(['light']);
  });
});
