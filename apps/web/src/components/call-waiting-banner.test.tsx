import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import { callActions } from '@/lib/calls/call-actions';
import type { WaitingCall } from '@/lib/calls/call-store';
import { installHapticsDriver, type HapticCue } from '@/lib/view/haptics';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CallWaitingBanner, SecondCallLayer } from './call-waiting-banner';

/**
 * **UN SECOND APPEL ARRIVE PENDANT LE PREMIER** (`CallWaitingBannerView.swift`) —
 * le bandeau dit qui appelle et porte ses deux réponses. Il vit dans son chunk :
 * l'écran d'appel n'en paie que l'`import()` (#17499, plafond `call_overlay`).
 */

const waiting = (overrides: Partial<WaitingCall> = {}): WaitingCall => ({
  callId: 'call-2',
  conversationId: 'c-2',
  media: 'audio',
  callerName: 'Awa Ndiaye',
  callerAvatar: null,
  callerKey: null,
  isGroup: false,
  title: 'Awa Ndiaye',
  ...overrides,
});

describe('le bandeau d’appel en attente', () => {
  test('dit qui appelle, dans une boîte d’alerte nommée', () => {
    const html = renderToStaticMarkup(<CallWaitingBanner waiting={waiting()} />);
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain('aria-label="Awa Ndiaye vous appelle"');
    expect(html).toContain('data-call-waiting=""');
  });

  test('porte Refuser puis Répondre, chacun à 44 px', () => {
    const html = renderToStaticMarkup(<CallWaitingBanner waiting={waiting({ title: 'Famille', isGroup: true })} />);
    expect(html).toContain('Famille');
    expect(html.indexOf('Refuser')).toBeLessThan(html.indexOf('Répondre'));
    expect(html.match(/min-h-11/g)?.length).toBe(2);
  });

  test('« Répondre » porte sur son vert l’encre sombre du disque Accepter, jamais le blanc à 1,9:1 (#8935)', () => {
    const html = renderToStaticMarkup(<CallWaitingBanner waiting={waiting()} />);
    expect(html).toContain('style="background:var(--ios-success);color:var(--ios-indigo-950)"');
  });
});

describe('le second appel — ce qui arrive et ce qui est refusé, dans un seul chunk', () => {
  test('le bandeau paraît pour un appel qui sonne, sans l’avis', () => {
    const html = renderToStaticMarkup(<SecondCallLayer waiting={waiting()} busy={false} />);
    expect(html).toContain('data-call-waiting=""');
    expect(html).not.toContain('role="status"');
  });

  test('composer pendant un appel dit « Vous êtes déjà en appel », sans bandeau', () => {
    const html = renderToStaticMarkup(<SecondCallLayer waiting={null} busy />);
    expect(html).toContain('role="status"');
    expect(html).not.toContain('data-call-waiting');
  });
});

describe('le second appel arrive et repart en mouvement, sur le verre du kit (#21935)', () => {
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

  const spyAnimate = () => {
    const runs: { readonly target: Element; readonly frames: Keyframe[] }[] = [];
    const saved = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'animate');
    Object.defineProperty(HTMLElement.prototype, 'animate', {
      configurable: true,
      value(this: Element, frames: Keyframe[]) {
        runs.push({ target: this, frames });
        return { finished: new Promise(() => undefined), cancel: () => undefined, effect: null };
      },
    });
    return { runs, restore: () => (saved === undefined ? Reflect.deleteProperty(HTMLElement.prototype, 'animate') : Object.defineProperty(HTMLElement.prototype, 'animate', saved)) };
  };

  test('le bandeau porte le verre du kit, jamais un fond opaque écrit à la main', () => {
    const html = renderToStaticMarkup(<CallWaitingBanner waiting={waiting()} />);
    expect(html).toMatch(/data-call-waiting=""[^>]*/);
    expect(html).toContain('data-glass-tone');
    expect(html).not.toContain('color-mix(in srgb, var(--color-media-backdrop) 92%');
  });

  test('il entre en fondu, et quand le second appel cesse de sonner il repart au lieu de disparaître', () => {
    const spy = spyAnimate();
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<SecondCallLayer waiting={waiting()} busy={false} />));
    expect(spy.runs.some((run) => run.frames[0]?.opacity === 0)).toBe(true);
    act(() => root.render(<SecondCallLayer waiting={null} busy={false} />));
    expect(host.querySelector('[data-call-waiting]')).not.toBeNull();
    expect(host.querySelector('[data-call-waiting]')?.closest('[data-leaving]')).not.toBeNull();
    spy.restore();
    act(() => root.unmount());
    host.remove();
  });

  test('Refuser et Répondre s’enfoncent sur le ressort de la pilule et vibrent franchement', () => {
    const cues: HapticCue[] = [];
    installHapticsDriver({ cue: (name) => (cues.push(name), true), pattern: () => true });
    const original = { decline: callActions.declineWaiting, answer: callActions.answerWaiting };
    const said: string[] = [];
    callActions.declineWaiting = () => void said.push('decline');
    callActions.answerWaiting = () => void said.push('answer');
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(<CallWaitingBanner waiting={waiting()} />));
    const buttons = [...host.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.every((button) => button.className.split(' ').includes('call-button-press'))).toBe(true);
    for (const button of buttons) act(() => button.click());
    expect(said).toEqual(['decline', 'answer']);
    expect(cues).toEqual(['medium', 'medium']);
    callActions.declineWaiting = original.decline;
    callActions.answerWaiting = original.answer;
    installHapticsDriver(null);
    act(() => root.unmount());
    host.remove();
  });
});
