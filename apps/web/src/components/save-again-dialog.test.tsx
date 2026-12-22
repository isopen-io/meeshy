import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { SaveAgainPlace } from '@/lib/media/save-again-copy';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { askSaveAgain } from './save-again-dialog';

/** LA QUESTION « ENREGISTRER UNE COPIE ? » (#25951) — elle se pose, répond, et ne laisse rien. */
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

const dialog = (): HTMLElement | null => document.querySelector('[data-confirm-dialog="save-again"]');
const text = (selector: string): string | null | undefined => dialog()?.querySelector(selector)?.textContent;

const ask = async (place: SaveAgainPlace) => {
  let answer!: ReturnType<typeof askSaveAgain>;
  await act(async () => {
    answer = askSaveAgain(place);
  });
  return { answer };
};

const touch = async (button: 'confirm' | 'cancel'): Promise<void> => {
  await act(async () => {
    dialog()!.querySelector<HTMLButtonElement>(`[data-confirm="${button}"]`)!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

afterEach(() => expect(dialog()).toBeNull());

describe('askSaveAgain', () => {
  test('dans un navigateur, elle dit ce que Meeshy a fait, jamais ce que l’appareil contient', async () => {
    const { answer } = await ask('app');
    expect(text('h2')).toBe('Déjà enregistré');
    expect(text('p')).toBe('Vous avez déjà enregistré ce média depuis Meeshy. Rien n’a été ajouté.');
    expect(text('[data-confirm="confirm"]')).toBe('Enregistrer une copie');
    await touch('confirm');
    expect(await answer).toBe('copy');
  });

  test('dans la coque, les mots d’Android et d’iOS ; « Annuler » n’ajoute rien', async () => {
    const { answer } = await ask('gallery');
    expect(text('h2')).toBe('Déjà dans votre téléphone');
    expect(text('p')).toBe('Ce média est déjà dans votre galerie. Rien n’a été ajouté.');
    await touch('cancel');
    expect(await answer).toBe('keep');
  });

  test('la page redevient ce qu’elle était : aucun conteneur ne reste', async () => {
    const before = document.body.childElementCount;
    const { answer } = await ask('app');
    await touch('confirm');
    await answer;
    expect(document.body.childElementCount).toBe(before);
  });
});
