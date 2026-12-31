import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { composerInsertStore } from '@/lib/view/composer-insert';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { Composer } from './composer';

/**
 * D8 (#26784) — LE COMPOSEUR DÉCLARE `suggested` tant que le texte est la
 * suggestion insérée, inchangée ; une retouche le rend `typed`. Les autres
 * insertions (mentions du salut, lien d'un média) n'en font pas une suggestion.
 */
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

afterEach(() => {
  mounted.splice(0).forEach(({ root, el }) => {
    act(() => root.unmount());
    el.remove();
  });
});

type Sent = { readonly text: string; readonly origin?: string };

async function composer(): Promise<{ readonly field: HTMLTextAreaElement; readonly sent: Sent[] }> {
  const sent: Sent[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  await act(async () => {
    root.render(<Composer onSend={({ text, origin }) => sent.push({ text, ...(origin === undefined ? {} : { origin }) })} />);
  });
  const field = el.querySelector('textarea');
  if (field === null) throw new Error('Aucun champ');
  return { field, sent };
}

const type = (field: HTMLTextAreaElement, value: string): void => {
  act(() => {
    field.focus();
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

const pressEnter = (field: HTMLTextAreaElement): void => {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
  Object.defineProperty(event, 'keyCode', { value: 13 });
  act(() => {
    field.dispatchEvent(event);
  });
};

describe('Composer — l’origine d’une réponse suggérée (D8, #26784)', () => {
  test('une suggestion envoyée telle quelle part déclarée suggested', async () => {
    const { field, sent } = await composer();
    await act(async () => composerInsertStore.requestSuggestion('Avec plaisir'));
    expect(field.value).toBe('Avec plaisir');
    pressEnter(field);
    expect(sent).toEqual([{ text: 'Avec plaisir', origin: 'suggested' }]);
  });

  test('une suggestion retouchée part déclarée typed', async () => {
    const { field, sent } = await composer();
    await act(async () => composerInsertStore.requestSuggestion('Avec plaisir'));
    type(field, 'Avec plaisir, à demain');
    pressEnter(field);
    expect(sent).toEqual([{ text: 'Avec plaisir, à demain', origin: 'typed' }]);
  });

  test('les mentions du salut ne sont pas une suggestion', async () => {
    const { field, sent } = await composer();
    await act(async () => composerInsertStore.request('@lea '));
    pressEnter(field);
    expect(sent).toEqual([{ text: '@lea', origin: 'typed' }]);
  });

  test('après l’envoi d’une suggestion, le message suivant tapé repart typed', async () => {
    const { field, sent } = await composer();
    await act(async () => composerInsertStore.requestSuggestion('Avec plaisir'));
    pressEnter(field);
    type(field, 'Et toi ?');
    pressEnter(field);
    expect(sent.map(({ origin }) => origin)).toEqual(['suggested', 'typed']);
  });
});
