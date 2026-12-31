import { readFileSync } from 'node:fs';
import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, jest, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { LINK_ANNOUNCE_MS } from '@/lib/links/link-copy';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { LAYER_MOTION_MS } from '@/lib/view/layer-presence';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { ThreadHeaderNotice } from './thread-header-notice';
import { ThreadShareControl } from './thread-share-control';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click, settle } = createActMounter();

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  unmountAll();
  document.querySelectorAll('.layer-leaving-copy').forEach((copy) => copy.remove());
  installHapticsDriver(null);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const css = () => readFileSync(new URL('../styles/thread-notice.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

describe('les annonces de l’en-tête sont le verre du kit, comme la pilule d’avis du fil', () => {
  test('le bandeau du talkie et du Bring est un verre dense qui descend, et dit son texte', async () => {
    await mount(<ThreadHeaderNotice text="Réveil de Ada…" marker="talkie" />);
    const notice = document.querySelector('[data-thread-talkie-notice]');
    expect(notice?.getAttribute('role')).toBe('status');
    expect(notice?.textContent).toBe('Réveil de Ada…');
    const glass = notice?.querySelector<HTMLElement>('[data-glass-tone="theme"][data-glass-density="dense"]');
    expect(glass?.classList.contains('thread-notice-drop')).toBe(true);
    expect((notice as HTMLElement | null)?.style.backgroundColor).toBe('');
  });

  test('il entre en descendant, en fondu seul sous mouvement réduit, depuis la feuille que son module charge', () => {
    expect(css()).toMatch(/\.thread-notice-drop[^{]*\{[^}]*animation:\s*thread-notice-drop var\(--motion-rise-duration\) var\(--motion-rise\)/);
    expect(css()).toMatch(/@keyframes thread-notice-drop\s*\{[^}]*translateY\(-6px\)/);
    expect(css()).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*\.thread-notice-drop[^}]*animation-name:\s*thread-notice-fade/);
    const source = readFileSync(new URL('./thread-header-notice.tsx', import.meta.url), 'utf8');
    expect(source).toContain("import '@/styles/thread-notice.css';");
  });

  test('« Lien copié » se dit dans le même verre, sous le bouton, avec une haptique de succès', async () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const node = await mount(<ThreadShareControl link="abc" title="Salon" portail={{ copier: async () => undefined }} />);
    const status = () => node.querySelector<HTMLElement>('[data-thread-share-notice]');
    expect(status()?.classList.contains('sr-only')).toBe(true);
    await click(node.querySelector<HTMLButtonElement>('[data-thread-share]'));
    await settle();
    expect(cues).toEqual(['success']);
    expect(status()?.querySelector('.thread-notice-drop')?.textContent).not.toBe('');
    expect(status()?.style.backgroundColor).toBe('');
  });

  test('retirée, l’annonce s’efface en fondu là où elle était, muette, puis s’en va (#18324)', async () => {
    await mount(<ThreadHeaderNotice text="Réveil de Ada…" marker="talkie" />);
    act(() => unmountAll());
    const copy = document.querySelector<HTMLElement>('.layer-leaving-copy');
    expect(document.querySelector('[data-thread-talkie-notice]')).toBeNull();
    expect(copy?.textContent).toBe('Réveil de Ada…');
    expect(copy?.querySelector('[data-glass-tint="card"]')).not.toBeNull();
    expect(copy?.matches('[role], [aria-live]')).toBe(false);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, LAYER_MOTION_MS + 40));
    });
    expect(document.querySelector('.layer-leaving-copy')).toBeNull();
  });

  test('« Lien copié » reste le temps de remonter, puis laisse la zone d’annonce vide (#18324)', async () => {
    installHapticsDriver({ cue: () => true, pattern: () => true });
    const node = await mount(<ThreadShareControl link="abc" title="Salon" portail={{ copier: async () => undefined }} />);
    const status = () => node.querySelector<HTMLElement>('[data-thread-share-notice]');
    const pass = (ms: number) => act(() => void jest.advanceTimersByTime(ms));
    jest.useFakeTimers();
    try {
      act(() => node.querySelector<HTMLButtonElement>('[data-thread-share]')?.click());
      await act(async () => {
        for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
      });
      expect(status()?.querySelector('.thread-notice-drop')?.hasAttribute('data-leaving')).toBe(false);
      pass(LINK_ANNOUNCE_MS);
      expect(status()?.querySelector('.thread-notice-drop')?.hasAttribute('data-leaving')).toBe(true);
      pass(LAYER_MOTION_MS);
      expect(status()?.textContent).toBe('');
      expect(status()?.classList.contains('sr-only')).toBe(true);
    } finally {
      jest.useRealTimers();
    }
  });

  test('la sortie de l’annonce remonte d’où elle est descendue (#18324)', () => {
    expect(css()).toMatch(/\.thread-notice-drop\[data-leaving\]\s*\{[^}]*animation:\s*thread-notice-lift var\(--layer-exit-ms\)/);
    expect(css()).toMatch(/@keyframes thread-notice-lift\s*\{[^}]*opacity:\s*0;[^}]*translateY\(-6px\)/);
  });
});
