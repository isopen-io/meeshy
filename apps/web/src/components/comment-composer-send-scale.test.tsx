import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, setSystemTime, test } from 'bun:test';

import { withTextScaleStep } from '@meeshy/shared/types/message-text-scale';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { commentScaleFlagsOf } from '@/lib/view/comment-text-scale';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentComposer, type CommentSendScale } from './comment-composer';

/**
 * LE COMPOSEUR DE COMMENTAIRE OFFRE LE GLISSÉ SUR ENVOYER (#23153, #24745 ; iOS `mode: .comment`) — story, post et
 * réel partagent ce composeur. Le champ prévisualise le facteur DEMI d'un commentaire (ce que la rangée rendra), et
 * le palier part avec le texte. Un toucher envoie à la taille du lecteur, une fois.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const T0 = Date.parse('2026-12-19T10:00:00.000Z');

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});
afterAll(async () => {
  await act(async () => {});
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

const mounted: { readonly root: Root; readonly el: HTMLDivElement }[] = [];
afterEach(async () => {
  await Promise.all(
    mounted.splice(0).map(async ({ root, el }) => {
      await act(async () => root.unmount());
      el.remove();
    }),
  );
  appQueryClient.clear();
  setSystemTime();
});

type Call = { readonly content: string; readonly sent: CommentSendScale | undefined };

async function mount(): Promise<{ readonly el: HTMLDivElement; readonly calls: Call[] }> {
  const calls: Call[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () =>
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <CommentComposer
          language="fr"
          canWrite
          onSend={async (content, _pending, _report, sent) => {
            calls.push({ content, sent });
            return { ok: true };
          }}
        />
      </QueryClientProvider>,
    ),
  );
  return { el, calls };
}

const field = (el: HTMLElement) => el.querySelector<HTMLTextAreaElement>('[data-comment-field]')!;
const send = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[data-comment-send]')!;
const type = async (el: HTMLElement, text: string) =>
  act(async () => {
    field(el).value = text;
    field(el).dispatchEvent(new Event('input', { bubbles: true }));
  });
const pointer = async (target: Element, kind: string, at: number, y: number) => {
  setSystemTime(new Date(T0 + at));
  await act(async () => {
    target.dispatchEvent(new PointerEvent(kind, { bubbles: true, cancelable: true, pointerId: 3, button: 0, clientX: 20, clientY: y }));
  });
};

describe('le glissé sur Envoyer d’un commentaire', () => {
  test('le champ prévisualise le facteur demi, et le lâcher envoie le palier avec le texte', async () => {
    const { el, calls } = await mount();
    await type(el, 'Superbe');
    await pointer(send(el), 'pointerdown', 0, 500);
    await pointer(send(el), 'pointermove', 200, 488);
    await pointer(send(el), 'pointermove', 260, 444);
    expect(field(el).style.fontSize).toBe('calc(var(--text-body) * 1.25)');
    await pointer(send(el), 'pointerup', 300, 444);
    expect(calls).toEqual([{ content: 'Superbe', sent: { textScaleStep: 2, language: 'fr' } }]);
    expect(field(el).style.fontSize).toBe('');
  });

  test('un toucher envoie une fois, à la taille du lecteur — ni double envoi par la forme, ni palier', async () => {
    const { el, calls } = await mount();
    await type(el, 'Merci');
    await pointer(send(el), 'pointerdown', 0, 500);
    await pointer(send(el), 'pointerup', 80, 501);
    await act(async () => send(el).click());
    expect(calls).toEqual([{ content: 'Merci', sent: { textScaleStep: 0, language: 'fr' } }]);
  });

  test('Maj+↓ sur Envoyer envoie en plus petit, annoncé au lecteur d’écran', async () => {
    const { el, calls } = await mount();
    await type(el, 'chut');
    expect(send(el).getAttribute('aria-keyshortcuts')).toBe('Shift+ArrowUp Shift+ArrowDown');
    await act(async () => {
      send(el).dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, bubbles: true, cancelable: true }));
    });
    expect(calls).toEqual([{ content: 'chut', sent: { textScaleStep: -1, language: 'fr' } }]);
  });
});

describe('commentScaleFlagsOf — ce que le palier ajoute à l’envoi', () => {
  test('les bits du palier, rien à la taille du lecteur', () => {
    expect(commentScaleFlagsOf({ textScaleStep: 4 })).toEqual({ effectFlags: withTextScaleStep(0, 4) });
    expect(commentScaleFlagsOf({ textScaleStep: 0 })).toEqual({});
    expect(commentScaleFlagsOf(undefined)).toEqual({});
  });
});
