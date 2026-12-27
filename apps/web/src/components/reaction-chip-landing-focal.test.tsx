import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { message } from '@/lib/api/fixtures-base';
import { FocalBottomLine } from './focal-bottom-line';
import { FocusStrip } from './focal-focus-overlays';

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
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mount = (node: ReactNode) => {
  if (host === null) {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  }
  act(() => root?.render(node));
  return host as HTMLDivElement;
};

const freshGlyphs = (el: HTMLElement) =>
  Array.from(el.querySelectorAll('[data-reaction-impact]')).map((chip) => chip.querySelector('[aria-hidden]')?.textContent);

const rowMessage = (id: string) => message({ id, senderId: 'u-1', content: 'Bonjour', originalLanguage: 'fr', translations: [], createdAt: new Date('2026-12-24T09:00:00.000Z') });

const bottomLine = (messageId: string, reactions: readonly (readonly [string, number])[]) => (
  <FocalBottomLine
    mode="focal"
    mounts
    isCarrier={false}
    elected={false}
    message={rowMessage(messageId)}
    translation={null}
    reactions={reactions}
    onReact={() => {}}
  />
);

const strip = (messageId: string, reactions: readonly (readonly [string, number])[]) => (
  <FocusStrip
    message={rowMessage(messageId)}
    translation={null}
    reactions={reactions}
    onToggleReaction={() => {}}
  />
);

describe('en mode Focal, la capsule nouvelle atterrit comme en mode Bulles', () => {
  test('ligne basse : rien au premier montage, la réaction qui arrive atterrit', () => {
    expect(freshGlyphs(mount(bottomLine('m1', [['👍', 2]])))).toEqual([]);
    expect(freshGlyphs(mount(bottomLine('m1', [['👍', 2], ['🔥', 1]])))).toEqual(['🔥']);
  });

  test('bande de focus : rien au premier montage, la réaction qui arrive atterrit', () => {
    expect(freshGlyphs(mount(strip('m1', [['👍', 2]])))).toEqual([]);
    expect(freshGlyphs(mount(strip('m1', [['👍', 2], ['🔥', 1]])))).toEqual(['🔥']);
  });

  test('une rangée recyclée pour un autre message ne rejoue pas l’atterrissage', () => {
    mount(bottomLine('m1', [['👍', 2]]));
    expect(freshGlyphs(mount(bottomLine('m2', [['👍', 2], ['🔥', 1]])))).toEqual([]);
  });
});
