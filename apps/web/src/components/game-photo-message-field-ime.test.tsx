import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { GamePhotoMessageField } from './game-photo-message-field';

/**
 * ENTRÉE ET MÉTHODE DE SAISIE DANS LE MESSAGE DE L'AUTEUR (#21151, site unique
 * #20752) : l'Entrée qui confirme un candidat de conversion ne remet pas le
 * message au déroulé ; l'Entrée ordinaire le remet aussitôt.
 */
const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

beforeAll(async () => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  await loadInterfaceCatalog('fr');
});

afterAll(async () => {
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

const enter = (over: { readonly isComposing?: boolean; readonly keyCode?: number } = {}): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, isComposing: over.isComposing ?? false });
  Object.defineProperty(event, 'keyCode', { value: over.keyCode ?? 13 });
  return event;
};

function typing(text: string): { readonly field: HTMLInputElement; readonly commits: (string | null)[] } {
  const commits: (string | null)[] = [];
  const el = document.createElement('div');
  document.body.appendChild(el);
  const root = createRoot(el);
  mounted.push({ root, el });
  act(() => root.render(<GamePhotoMessageField message={null} onCommit={(message) => commits.push(message)} />));
  const field = el.querySelector<HTMLInputElement>('input[data-photo-message]');
  if (field === null) throw new Error('Aucun champ');
  act(() => {
    field.focus();
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  return { field, commits };
}

describe('GamePhotoMessageField — Entrée et méthode de saisie (#21151)', () => {
  test('l’Entrée qui confirme un candidat de conversion ne remet pas le message', () => {
    const { field, commits } = typing('ありがと');
    act(() => void field.dispatchEvent(enter({ isComposing: true, keyCode: 229 })));
    expect(commits).toEqual([]);
    expect(field.value).toBe('ありがと');
  });

  test('Safari : composition déjà close, touche encore à 229 — le message n’est pas remis', () => {
    const { field, commits } = typing('ありがと');
    act(() => void field.dispatchEvent(enter({ isComposing: false, keyCode: 229 })));
    expect(commits).toEqual([]);
  });

  test('l’Entrée ordinaire remet le message aussitôt', () => {
    const { field, commits } = typing('ありがとう');
    act(() => void field.dispatchEvent(enter()));
    expect(commits).toEqual(['ありがとう']);
  });
});
