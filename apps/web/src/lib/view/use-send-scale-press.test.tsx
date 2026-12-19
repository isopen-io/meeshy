import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { useSendScalePress } from './use-send-scale-press';

/**
 * LE GESTE D'ENVOYER, BRANCHÉ SUR LE POINTEUR (#23153) : la loi `send-scale-press` lit le doigt ; le lâcher envoie
 * UNE fois, au palier atteint ; le clic qui suit le lâcher ne renvoie pas ; le clavier et le lecteur d'écran passent
 * par le clic et par Maj+↑ / Maj+↓ (« Envoyer en plus grand / plus petit »).
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const mounted: { root: Root | null; container: HTMLDivElement | null } = { root: null, container: null };
const T0 = Date.parse('2026-12-19T10:00:00.000Z');

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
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

type Log = { readonly sent: (number | null)[]; readonly previews: number[] };

function Harness({ scales, log }: { readonly scales: boolean; readonly log: Log }) {
  const press = useSendScalePress({ scales, hint: 'indice', onPreview: (step) => log.previews.push(step), onSend: (step) => log.sent.push(step) });
  return (
    <button type="button" data-send="" {...press.handlers} {...press.aria}>
      Envoyer
    </button>
  );
}

function mount(scales = true): { readonly button: HTMLButtonElement; readonly log: Log } {
  const log: Log = { sent: [], previews: [] };
  const container = document.createElement('div');
  document.body.appendChild(container);
  mounted.container = container;
  mounted.root = createRoot(container);
  act(() => mounted.root?.render(<Harness scales={scales} log={log} />));
  return { button: container.querySelector<HTMLButtonElement>('[data-send]')!, log };
}

const pointer = (target: Element, type: string, at: number, x: number, y: number) => {
  setSystemTime(new Date(T0 + at));
  act(() => {
    target.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, button: 0, clientX: x, clientY: y }));
  });
};

const click = (target: HTMLElement, at: number) => {
  setSystemTime(new Date(T0 + at));
  act(() => target.click());
};

describe('useSendScalePress', () => {
  test('un toucher envoie UNE fois, taille inchangée — le clic qui suit le lâcher ne renvoie pas', () => {
    const { button, log } = mount();
    pointer(button, 'pointerdown', 0, 100, 100);
    pointer(button, 'pointerup', 80, 101, 101);
    click(button, 90);
    expect(log.sent).toEqual([null]);
    expect(log.previews).toEqual([]);
  });

  test('un clic sans pointeur (clavier, lecteur d’écran) envoie', () => {
    const { button, log } = mount();
    click(button, 0);
    expect(log.sent).toEqual([null]);
  });

  test('appui bref puis glissé vers le haut : l’aperçu suit palier par palier, le lâcher envoie au palier', () => {
    const { button, log } = mount();
    pointer(button, 'pointerdown', 0, 100, 300);
    pointer(button, 'pointermove', 200, 100, 288);
    pointer(button, 'pointermove', 240, 100, 270);
    pointer(button, 'pointermove', 280, 100, 244);
    pointer(button, 'pointerup', 300, 100, 244);
    click(button, 310);
    expect(log.previews).toEqual([0, 1, 2]);
    expect(log.sent).toEqual([2]);
  });

  test('revenir au départ rend la taille par défaut, et le lâcher envoie à ce palier', () => {
    const { button, log } = mount();
    pointer(button, 'pointerdown', 0, 100, 300);
    pointer(button, 'pointermove', 200, 100, 250);
    pointer(button, 'pointermove', 260, 100, 300);
    pointer(button, 'pointerup', 280, 100, 300);
    expect(log.previews).toEqual([2, 0]);
    expect(log.sent).toEqual([0]);
  });

  test('glisser loin de côté annule : rien ne part, l’aperçu revient à la taille par défaut, le clic est avalé', () => {
    const { button, log } = mount();
    pointer(button, 'pointerdown', 0, 100, 300);
    pointer(button, 'pointermove', 200, 100, 250);
    pointer(button, 'pointermove', 260, 200, 250);
    pointer(button, 'pointerup', 280, 200, 250);
    click(button, 290);
    expect(log.sent).toEqual([]);
    expect(log.previews).toEqual([2, 0]);
  });

  test('un pointeur interrompu par le navigateur n’envoie rien et rend l’aperçu', () => {
    const { button, log } = mount();
    pointer(button, 'pointerdown', 0, 100, 300);
    pointer(button, 'pointermove', 200, 100, 250);
    pointer(button, 'pointercancel', 220, 100, 250);
    expect(log.sent).toEqual([]);
    expect(log.previews).toEqual([2, 0]);
  });

  test('sans texte à agrandir, le glissé ne règle rien et le lâcher envoie', () => {
    const { button, log } = mount(false);
    pointer(button, 'pointerdown', 0, 100, 300);
    pointer(button, 'pointermove', 200, 100, 200);
    pointer(button, 'pointerup', 260, 100, 200);
    expect(log.previews).toEqual([]);
    expect(log.sent).toEqual([null]);
  });

  test('Maj+↑ envoie en plus grand, Maj+↓ en plus petit ; une flèche seule ne fait rien', () => {
    const { button, log } = mount();
    const key = (k: string, shiftKey: boolean) =>
      act(() => {
        button.dispatchEvent(new KeyboardEvent('keydown', { key: k, shiftKey, bubbles: true, cancelable: true }));
      });
    key('ArrowUp', false);
    key('ArrowUp', true);
    key('ArrowDown', true);
    expect(log.sent).toEqual([2, -1]);
  });

  test('les raccourcis sont annoncés au lecteur d’écran seulement quand le glissé règle la taille', () => {
    const armed = mount().button;
    expect(armed.getAttribute('aria-keyshortcuts')).toBe('Shift+ArrowUp Shift+ArrowDown');
    expect(armed.getAttribute('aria-description')).toBe('indice');
    act(() => mounted.root?.unmount());
    mounted.container?.remove();
    const plain = mount(false).button;
    expect(plain.hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(plain.hasAttribute('aria-description')).toBe(false);
  });
});
