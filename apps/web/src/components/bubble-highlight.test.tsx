import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import type { Message } from '@/lib/api/types';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Bubble } from './bubble';

beforeAll(async () => {
  ensureHappyDomRegistered();
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
  await releaseHappyDomIfRegistered();
});

const MESSAGE = {
  id: 'm-saut',
  conversationId: 'c-saut',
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
  reactionCount: 0,
  isEncrypted: false,
  createdAt: new Date('2026-09-08T09:00:00.000Z'),
  translations: [],
  sender: { displayName: 'Amina Diallo' },
} as unknown as Message;

const surfaceOf = (highlighted: boolean) => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(
    <Bubble
      place={{ message: MESSAGE, head: true, tail: true, opensDay: null }}
      languages={['fr']}
      isGrouped
      viewerId="u-viewer"
      ephemeralDeadline={{ state: 'none' }}
      onJumpToMessage={() => {}}
      onPickLanguage={() => {}}
      highlighted={highlighted}
    />,
  );
  return host.querySelector<HTMLElement>('[data-effects-surface]');
};

describe('l’anneau qui suit un saut de citation', () => {
  test('se pose par une marque, sans ombre animée sur la surface', () => {
    const lit = surfaceOf(true);
    expect(lit?.hasAttribute('data-highlighted')).toBe(true);
    expect(lit?.className).not.toContain('transition-shadow');
    expect(lit?.getAttribute('style') ?? '').not.toContain('box-shadow');
    expect(surfaceOf(false)?.hasAttribute('data-highlighted')).toBe(false);
  });

  test('l’anneau est un calque ::after qui ne s’anime qu’en opacité', () => {
    const css = readFileSync(new URL('../styles/thread-scene.css', import.meta.url), 'utf8');
    expect(css).toMatch(/\[data-effects-surface\]::after\s*\{[^}]*transition:\s*opacity var\(--motion-reduced-duration\)/);
    expect(css).toMatch(/\[data-effects-surface\]\[data-highlighted\]::after\s*\{[^}]*opacity:\s*1/);
  });
});
