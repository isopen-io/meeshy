import { act } from 'react';
import { readFileSync } from 'node:fs';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Bubble } from './bubble';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root | null = null;
let host: HTMLDivElement | null = null;

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  host = null;
  root = null;
  installHapticsDriver(null);
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const messageWith = (id: string, reactionSummary: Record<string, number>) =>
  ({
    id,
    conversationId: 'c-reactions',
    senderId: 'u-amina',
    content: 'Bonjour',
    originalLanguage: 'fr',
    messageType: 'text',
    messageSource: 'user',
    isEdited: false,
    isViewOnce: false,
    viewOnceCount: 0,
    isBlurred: false,
    deliveredCount: 0,
    readCount: 0,
    reactionCount: Object.values(reactionSummary).reduce((sum, n) => sum + n, 0),
    reactionSummary,
    isEncrypted: false,
    createdAt: new Date('2026-09-08T09:00:00.000Z'),
    translations: [],
    sender: { displayName: 'Amina Diallo' },
  }) as unknown as Message;

const render = (message: Message, onReact: (glyph: string) => void = () => {}) => {
  if (host === null) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() =>
    root?.render(
      <Bubble
        place={{ message, head: true, tail: true, opensDay: null }}
        languages={['fr']}
        isGrouped
        viewerId="u-viewer"
        ephemeralDeadline={{ state: 'none' }}
        onJumpToMessage={() => {}}
        onPickLanguage={() => {}}
        onReact={onReact}
      />,
    ),
  );
  return host as HTMLDivElement;
};

const freshGlyphs = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('[data-reaction-new]')).map((chip) => chip.querySelector('[aria-hidden]')?.textContent);

describe('seule la capsule nouvelle atterrit', () => {
  test('au premier rendu, aucune capsule n’atterrit', () => {
    expect(freshGlyphs(render(messageWith('m1', { '👍': 2 })))).toEqual([]);
  });

  test('une réaction qui arrive atterrit, les autres restent posées', () => {
    render(messageWith('m1', { '👍': 2 }));
    expect(freshGlyphs(render(messageWith('m1', { '👍': 2, '🔥': 1 })))).toEqual(['🔥']);
  });

  test('une rangée recyclée pour un autre message ne rejoue pas l’atterrissage', () => {
    render(messageWith('m1', { '👍': 2 }));
    expect(freshGlyphs(render(messageWith('m2', { '👍': 2, '🔥': 1 })))).toEqual([]);
  });

  test('toucher une capsule joue une haptique légère et bascule la réaction', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const toggled: string[] = [];
    const el = render(messageWith('m1', { '👍': 2 }), (glyph) => toggled.push(glyph));
    act(() => el.querySelector<HTMLButtonElement>('button[aria-label*="👍"]')?.click());
    expect(toggled).toEqual(['👍']);
    expect(cues).toContain('light');
  });

  test('l’atterrissage est une comète sur le ressort Meeshy, coupée en mouvement réduit', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(css).toMatch(/\[data-reaction-new\]\s*\{[^}]*animation:\s*reaction-land var\(--motion-morph-duration\) var\(--motion-morph\)/);
    expect(css).toMatch(/@keyframes reaction-land\s*\{[^}]*scale\(2\.6\)/);
  });
});
