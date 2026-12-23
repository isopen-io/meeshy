import { parseAppearanceDesign, type AppearanceDesign } from '@meeshy/shared/types/appearance-design';
import type { ConversationAppearance } from '@meeshy/shared/types/conversation-appearance';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';

import { backdropViewOf, type BackdropView } from '@/lib/appearance/backdrop-view';
import { stubGlobal } from '@/test-support/global-patch';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { DesignBackdrop } from './design-backdrop';

const palettes = { light: { base: '#F7F7FB', ink: '#1E1B4B', soft: '#E4E4F0' }, dark: { base: '#0F0E1A', ink: '#C7C5F0', soft: '#1B1A2E' } };
const stroke = (d: string) => ({ d, role: 'ink', opacity: 0.08, width: 1 });
const layer = (drift: number, over: Record<string, unknown> = {}) => ({ width: 40, height: 40, scale: 2, rotation: 0, paths: [stroke(`M0 0L${drift * 100} 9`)], drift, ...over });
const backdrop = { angle: 160, stops: [{ role: 'base', at: 0 }, { role: 'soft', at: 1 }], blobs: [] };
const tile = { width: 24, height: 30, scale: 1.5, rotation: 0, paths: [stroke('M1 1L7 7')] };

let made = 0;
const pattern = (depth?: unknown): AppearanceDesign => {
  made += 1;
  const design = parseAppearanceDesign({ key: `composant-${made}`, style: 'pattern', palettes, tile, fit: 'fill', ...(depth === undefined ? {} : { depth }) });
  if (design === null) throw new Error('fixture refusée par le contrat');
  return design;
};
const appearance: ConversationAppearance = { v: 1, background: { kind: 'design', pack: 'essentiels', design: 'x' }, accent: null, animate: true };
const viewOf = (design: AppearanceDesign): Extract<BackdropView, { kind: 'design' }> => {
  const view = backdropViewOf({ appearance, scheme: 'dark', accent: '#6366F1', design, photoSrc: undefined });
  if (view.kind !== 'design') throw new Error('attendu un dessin');
  return view;
};

let host: HTMLElement;
let root: Root;
let restoreAct = (): void => undefined;

beforeAll(() => {
  ensureHappyDomRegistered();
  restoreAct = stubGlobal(globalThis, 'IS_REACT_ACT_ENVIRONMENT', true);
});
afterAll(async () => {
  restoreAct();
  await releaseHappyDomIfRegistered();
});
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const mount = (design: AppearanceDesign, lottie = false): HTMLElement => {
  act(() => root.render(<DesignBackdrop view={viewOf(design)}>{lottie ? <span data-lottie-layer="l" /> : null}</DesignBackdrop>));
  return host.querySelector('.thread-backdrop') as HTMLElement;
};
const layers = (backdropElement: HTMLElement): HTMLElement[] => [...backdropElement.querySelectorAll<HTMLElement>(':scope > .thread-backdrop-layer')];

describe('la profondeur peinte sous le fil (#25916)', () => {
  test('un fond sans profondeur reste UNE couche qui dérive elle-même, à ×0,25 de sa tuile', () => {
    const element = mount(pattern());
    expect(layers(element)).toHaveLength(0);
    expect(element.hasAttribute('data-drift')).toBe(true);
    expect(element.style.getPropertyValue('--drift-period')).toBe(`${30 * 1.5}px`);
    expect(element.style.getPropertyValue('--drift-factor')).toBe('0.25');
    expect(element.style.backgroundImage).toContain('data:image/svg+xml');
  });

  test('le fond porte le dégradé et ne dérive pas ; chaque couche, puis la tuile, dérive à SA vitesse et sur SA période', () => {
    const element = mount(pattern({ backdrop, layers: [layer(0.15, { height: 30 }), layer(0.05)] }));
    expect(element.hasAttribute('data-drift')).toBe(false);
    expect(element.style.getPropertyValue('--drift-period')).toBe('');
    expect(decodeURIComponent(element.style.backgroundImage)).toContain('<linearGradient');
    const children = layers(element);
    expect(children.map((child) => child.style.getPropertyValue('--drift-factor'))).toEqual(['0.05', '0.15', '0.25']);
    expect(children.map((child) => child.style.getPropertyValue('--drift-period'))).toEqual(['80px', '60px', '45px']);
    children.forEach((child) => expect(child.hasAttribute('data-drift')).toBe(true));
  });

  test('une couche tournée reste fixe : ni marque de dérive, ni période', () => {
    const [turned] = layers(mount(pattern({ layers: [layer(0.2, { rotation: 20 })] })));
    expect(turned?.hasAttribute('data-drift')).toBe(false);
    expect(turned?.style.getPropertyValue('--drift-period')).toBe('');
  });

  test('la couche animée se joue au-dessus des couches de profondeur', () => {
    const element = mount(pattern({ layers: [layer(0.1)] }), true);
    const children = [...element.children];
    expect(children.at(-1)?.hasAttribute('data-lottie-layer')).toBe(true);
    expect(children.slice(0, -1).every((child) => child.classList.contains('thread-backdrop-layer'))).toBe(true);
  });
});
