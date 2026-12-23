import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';

import { MEESHY_MOTION_REBOUND } from '@/components/kit/meeshy-motion';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallButton } from './call-glass-button';

/**
 * LE BOUTON LÉGENDÉ D'UNE RANGÉE (#8735) — l'icône ET sa légende sont UNE
 * cible : la légende (« Caméra », « Retourner ») était posée À CÔTÉ du bouton,
 * et le doigt qui la touchait ne déclenchait rien. Le nom accessible reste le
 * libellé complet, la légende n'est pas lue deux fois.
 */

describe('CallButton', () => {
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

  const mount = (caption: string | undefined) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const pressed: string[] = [];
    act(() => root.render(<CallButton label="Couper la caméra" glyph={<svg data-glyph="" />} onPress={() => void pressed.push('press')} {...(caption === undefined ? {} : { caption })} data={{ 'data-call-control': 'camera' }} />));
    const done = () => {
      act(() => root.unmount());
      host.remove();
    };
    return { host, pressed, done };
  };

  test('toucher la légende déclenche le bouton : l’icône et son mot sont une seule cible', () => {
    const view = mount('Caméra');
    const caption = [...view.host.querySelectorAll('span')].find((span) => span.textContent === 'Caméra');
    expect(caption?.closest('button')).not.toBeNull();
    act(() => caption?.click());
    expect(view.pressed).toEqual(['press']);
    view.done();
  });

  test('le nom accessible reste le libellé complet, porté par le bouton qui porte aussi ses données', () => {
    const view = mount('Caméra');
    const button = view.host.querySelector('button');
    expect(button?.getAttribute('aria-label')).toBe('Couper la caméra');
    expect(button?.getAttribute('data-call-control')).toBe('camera');
    expect(view.host.querySelectorAll('button')).toHaveLength(1);
    view.done();
  });

  test('sans légende, le bouton rond garde son diamètre et son infobulle', () => {
    const view = mount(undefined);
    const button = view.host.querySelector('button');
    expect(button?.getAttribute('title')).toBe('Couper la caméra');
    expect(button?.querySelector<HTMLElement>('.kit-btn')?.style.getPropertyValue('--kit-btn-d')).toBe('48px');
    view.done();
  });

  const discOf = (tone: 'disc' | 'glass' | 'active' | 'danger', prominent = false) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallButton label="Micro" glyph={<svg />} onPress={() => undefined} tone={tone} prominent={prominent} caption="Micro" />));
    const disc = host.querySelector<HTMLElement>('button > .kit-btn');
    const done = () => {
      act(() => root.unmount());
      host.remove();
    };
    return { disc, done };
  };

  test('le rond est le bouton de verre du kit, une tenue par ton (#21990)', () => {
    const kinds = (['disc', 'glass', 'active', 'danger'] as const).map((tone) => {
      const view = discOf(tone);
      const kind = view.disc?.getAttribute('data-kit-btn-kind');
      view.done();
      return kind;
    });
    expect(kinds).toEqual(['soft', 'normal', 'active', 'destructive']);
  });

  test('dans une pilule, le disque n’a pas de flou à lui : le seul verre est celui de la pilule (#17345)', () => {
    const view = discOf('disc');
    expect(view.disc?.getAttribute('data-kit-btn-glass')).toBe('none');
    expect(view.disc?.className).not.toContain('glass-tone');
    view.done();
  });

  test('isolé, le bouton porte le verre du kit, plus dense sur un écran clair', () => {
    const regular = discOf('glass');
    expect(regular.disc?.getAttribute('data-kit-btn-glass')).toBe('neutral');
    expect(regular.disc?.getAttribute('data-glass-tone')).toBe('deep');
    regular.done();
    const prominent = discOf('glass', true);
    expect(prominent.disc?.getAttribute('data-glass-tone')).toBe('onLight');
    prominent.done();
  });

  test('Fin est le rouge destructif du kit, l’enclenché le disque blanc plein', () => {
    const danger = discOf('danger');
    expect(danger.disc?.style.getPropertyValue('--kit-btn-fill')).toBe('var(--ios-error-strong)');
    danger.done();
    const active = discOf('active');
    expect(active.disc?.style.getPropertyValue('--kit-btn-fill')).toBe('var(--color-on-media)');
    expect(active.disc?.style.getPropertyValue('--kit-btn-ink')).toBe('var(--ios-indigo-950)');
    active.done();
  });

  test('l’appui répond d’un haptique léger, comme CallPressFeedback d’iOS', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const view = mount(undefined);
    act(() => view.host.querySelector('button')?.click());
    expect(view.pressed).toEqual(['press']);
    expect(cues).toEqual(['light']);
    installHapticsDriver(null);
    view.done();
  });

  test('l’enfoncement est celui d’iOS : 0,88 à l’appui, un ressort au relâchement, jamais sous mouvement réduit', () => {
    const view = mount('Caméra');
    expect(view.host.querySelector('button')?.className).toContain('call-button-press');
    expect(view.host.querySelector('button')?.className).not.toContain('active:scale-95');
    view.done();
    const css = readFileSync(new URL('../styles/call-button-press.css', import.meta.url), 'utf8');
    expect(css).toMatch(/@media \(prefers-reduced-motion: no-preference\)\s*\{[^@]*\.call-button-press:active:not\(:disabled\)\s*\{\s*scale: 0\.88;\s*transition: none;/);
    expect(css).toContain('transition: scale var(--motion-morph-duration) var(--motion-morph)');
  });

  test('une bascule qui change d’état rebondit sur son disque (.92 → 1.06 → 1), et seulement quand elle change', () => {
    const played: Keyframe[][] = [];
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const render = (pressed: boolean) =>
      act(() => root.render(<CallButton label="Micro" glyph={<svg />} onPress={() => undefined} pressed={pressed} caption="Micro" />));
    render(false);
    const disc = host.querySelector<HTMLElement>('button > .kit-btn');
    if (disc === null) throw new Error('aucun disque');
    Object.defineProperty(disc, 'animate', { configurable: true, value: (keyframes: Keyframe[]) => (played.push(keyframes), { finished: Promise.resolve(), cancel: () => undefined }) });
    render(false);
    expect(played).toHaveLength(0);
    render(true);
    expect(played).toEqual([MEESHY_MOTION_REBOUND.scales.map((scale) => ({ scale: String(scale) }))]);
    act(() => root.unmount());
    host.remove();
  });
});
