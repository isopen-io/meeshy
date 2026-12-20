import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { textScaleStepOf } from '@meeshy/shared/types/message-text-scale';

import { protectionFieldsOf } from '@/lib/send/compose-protection';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';
import { preloadComposerWandMenu } from '@/test-support/composer-tools';

import { Composer } from './composer';

/**
 * LE GLISSÉ SUR ENVOYER RÈGLE LA TAILLE DU TEXTE ENVOYÉ (#23153, iOS `ComposerSendButton`, #23152) : appui bref puis
 * glissé vertical, l'aperçu suit dans le champ, le lâcher envoie à ce palier — un palier SEUL part. Le toucher envoie
 * à la taille par défaut, et le palier ne survit pas au message qui vient de partir.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
type Sent = Parameters<Parameters<typeof Composer>[0]['onSend']>[0];
const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };
const T0 = Date.parse('2026-12-19T10:00:00.000Z');

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await preloadComposerWandMenu();
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});
afterEach(() => {
  act(() => mounted.root?.unmount());
  mounted.container?.remove();
  setSystemTime();
});

function mount(onSend: (payload: Sent) => void): HTMLDivElement {
  const container = document.createElement('div');
  document.body.appendChild(container);
  mounted.container = container;
  mounted.root = createRoot(container);
  act(() => mounted.root?.render(<Composer onSend={onSend} preferred={['fr']} />));
  return container;
}

const field = (el: ParentNode) => el.querySelector<HTMLTextAreaElement>('textarea')!;
const send = (el: ParentNode) => el.querySelector<HTMLButtonElement>('[data-composer-send]')!;
const type = (el: ParentNode, value: string) =>
  act(() => {
    field(el).value = value;
    field(el).dispatchEvent(new Event('input', { bubbles: true }));
  });
const pointer = (target: Element, kind: string, at: number, y: number) => {
  setSystemTime(new Date(T0 + at));
  act(() => {
    target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: 50, clientY: y }));
  });
};
const stepOf = (payload: Sent | undefined): number => textScaleStepOf(protectionFieldsOf(payload?.protection ?? {}).effectFlags);

describe('le glissé sur Envoyer (#23153)', () => {
  test('appui bref puis glissé vers le haut : le champ prévisualise la taille, le lâcher envoie à ce palier', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'bonjour');
    const button = send(el);
    pointer(button, 'pointerdown', 0, 400);
    pointer(button, 'pointermove', 200, 388);
    pointer(button, 'pointermove', 260, 344);
    expect(field(el).style.fontSize).toBe('calc(var(--text-input) * 1.5)');
    pointer(button, 'pointerup', 300, 344);
    expect(sent.map((payload) => payload.text)).toEqual(['bonjour']);
    expect(stepOf(sent[0])).toBe(2);
  });

  test('un palier SEUL part : aucun effet n’est armé, et les bits voyagent quand même', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'tout petit');
    const button = send(el);
    pointer(button, 'pointerdown', 0, 400);
    pointer(button, 'pointermove', 200, 460);
    pointer(button, 'pointerup', 260, 460);
    expect(sent[0]?.protection.effectFlags ?? 0).toBe(0);
    expect(stepOf(sent[0])).toBe(-2);
  });

  test('après l’envoi, le champ revient à la taille du lecteur et le message suivant part sans palier', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'un');
    pointer(send(el), 'pointerdown', 0, 400);
    pointer(send(el), 'pointermove', 200, 344);
    pointer(send(el), 'pointerup', 260, 344);
    expect(field(el).style.fontSize).toBe('');
    type(el, 'deux');
    setSystemTime(new Date(T0 + 5_000));
    act(() => send(el).click());
    expect(sent.map((payload) => payload.text)).toEqual(['un', 'deux']);
    expect(stepOf(sent[1])).toBe(0);
  });

  test('un toucher envoie à la taille par défaut, une fois', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'salut');
    const button = send(el);
    pointer(button, 'pointerdown', 0, 400);
    pointer(button, 'pointerup', 90, 402);
    act(() => button.click());
    expect(sent.length).toBe(1);
    expect(stepOf(sent[0])).toBe(0);
  });

  test('glisser loin de côté annule : rien ne part, le champ rend sa taille et garde le texte', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'garde-moi');
    const button = send(el);
    pointer(button, 'pointerdown', 0, 400);
    pointer(button, 'pointermove', 200, 344);
    setSystemTime(new Date(T0 + 260));
    act(() => {
      button.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: 7, clientX: 200, clientY: 344 }));
    });
    pointer(button, 'pointerup', 300, 344);
    expect(sent).toEqual([]);
    expect(field(el).style.fontSize).toBe('');
    expect(field(el).value).toBe('garde-moi');
  });

  test('Maj+↑ sur Envoyer envoie en plus grand, Maj+↓ en plus petit — annoncés au lecteur d’écran', () => {
    const sent: Sent[] = [];
    const el = mount((payload) => sent.push(payload));
    type(el, 'grand');
    expect(send(el).getAttribute('aria-keyshortcuts')).toBe('Shift+ArrowUp Shift+ArrowDown');
    expect(send(el).getAttribute('aria-description')).toBeTruthy();
    act(() => {
      send(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(stepOf(sent[0])).toBe(2);
  });
});
