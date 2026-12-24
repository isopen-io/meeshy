import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { VoiceInviteAnswer } from '@/lib/send/voice-consent-invite';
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

const ask = async (): Promise<{ readonly answer: Promise<VoiceInviteAnswer> }> => {
  let answer!: Promise<VoiceInviteAnswer>;
  await act(async () => {
    answer = askVoiceConsent('fr');
    await new Promise((resolve) => setTimeout(resolve, 20));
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

describe('askVoiceConsent', () => {
  test('elle dit ce qui est demandé, et que le clonage n’en fait pas partie', async () => {
    const { answer } = await ask();
    expect(dialog()?.querySelector('h2')?.textContent).toBe('Transcrire et traduire vos vocaux ?');
    expect(dialog()?.querySelector('p')?.textContent).toContain('Le clonage de votre voix n’est pas activé.');
    await touch('confirm');
    expect(await answer).toBe('grant');
  });

  test('« Plus tard » n’accorde rien', async () => {
    const { answer } = await ask();
    expect(dialog()?.querySelector('[data-confirm="cancel"]')?.textContent).toBe('Plus tard');
    await touch('cancel');
    expect(await answer).toBe('later');
  });
});
