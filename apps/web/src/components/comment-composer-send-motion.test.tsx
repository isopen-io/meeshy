import { QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { appQueryClient } from '@/lib/api/query-client';
import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { CommentComposer, type CommentComposerResult } from './comment-composer';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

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
});

async function mount(result: CommentComposerResult): Promise<HTMLDivElement> {
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () =>
    root.render(
      <QueryClientProvider client={appQueryClient}>
        <CommentComposer language="fr" canWrite onSend={async () => result} />
      </QueryClientProvider>,
    ),
  );
  return el;
}

const type = async (el: HTMLElement, text: string) => {
  const field = el.querySelector('textarea');
  await act(async () => {
    if (field === null) return;
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const send = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('[data-comment-send]');
const brandLayer = (el: HTMLElement) => send(el)?.querySelector<HTMLElement>('[data-send-brand]');

describe('le bouton Envoyer d’un commentaire', () => {
  test('s’allume par un fondu de sa couche de marque, jamais d’un saut de fond', async () => {
    const el = await mount({ ok: true });
    expect(brandLayer(el)?.style.opacity).toBe('0');
    expect(send(el)?.style.background).toBe('');
    await type(el, 'Bonjour');
    expect(brandLayer(el)?.style.opacity).toBe('1');
  });

  test('rebondit à l’envoi réussi, pas au premier rendu', async () => {
    const el = await mount({ ok: true });
    await type(el, 'Bonjour');
    expect(send(el)?.querySelector('.kit-toggle-pop')).toBeNull();
    await act(async () => send(el)?.click());
    await act(async () => {});
    expect(send(el)?.querySelector('.kit-toggle-pop')).not.toBeNull();
  });

  test('un refus ne rebondit pas', async () => {
    const el = await mount({ ok: false, message: 'comment.send.error' });
    await type(el, 'Bonjour');
    await act(async () => send(el)?.click());
    await act(async () => {});
    expect(send(el)?.querySelector('.kit-toggle-pop')).toBeNull();
  });
});
