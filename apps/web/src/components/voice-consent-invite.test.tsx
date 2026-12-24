import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { askVoiceConsent } from './voice-consent-invite';

/** LA QUESTION DU PREMIER VOCAL (#16352) — elle se pose, répond, et ne laisse rien. */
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

const dialog = (): HTMLElement | null => document.querySelector('[data-confirm-dialog="voice-consent"]');

const ask = async (accept: () => Promise<void>): Promise<{ readonly closed: Promise<void> }> => {
  let closed!: Promise<void>;
  await act(async () => {
    closed = askVoiceConsent('fr', accept);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return { closed };
};

const touch = async (button: 'confirm' | 'cancel'): Promise<void> => {
  await act(async () => {
    dialog()!.querySelector<HTMLButtonElement>(`[data-confirm="${button}"]`)!.click();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

afterEach(() => expect(dialog()).toBeNull());

describe('askVoiceConsent', () => {
  test('elle dit ce qui est demandé, et que le clonage n’en fait pas partie', async () => {
    const { closed } = await ask(async () => undefined);
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Transcrire et traduire vos vocaux ?');
    expect(dialog()?.querySelector('p')?.textContent).toContain('Le clonage de votre voix n’est pas activé.');
    await touch('confirm');
    await closed;
  });

  test('« Activer » : elle reste devant le fil jusqu’à ce que l’accord soit enregistré', async () => {
    let saved: () => void = () => undefined;
    let accepted = 0;
    const { closed } = await ask(() => {
      accepted += 1;
      return new Promise<void>((resolve) => {
        saved = resolve;
      });
    });
    await touch('confirm');
    await touch('confirm');
    expect(accepted).toBe(1);
    expect(dialog()?.querySelector<HTMLButtonElement>('[data-confirm="confirm"]')?.disabled).toBe(true);
    await act(async () => {
      saved();
      await closed;
    });
  });

  test('« Plus tard » n’accorde rien', async () => {
    let accepted = 0;
    const { closed } = await ask(async () => void (accepted += 1));
    expect(dialog()?.querySelector('[data-confirm="cancel"]')?.textContent).toBe('Plus tard');
    await touch('cancel');
    await closed;
    expect(accepted).toBe(0);
  });
});
