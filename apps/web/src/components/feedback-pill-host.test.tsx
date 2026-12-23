import { act } from 'react';
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test';

import type { FeedbackPill } from '@/lib/feedback/feedback-pill';
import { createActMounter } from '@/test-support/act-mount';
import { ensureHappyDomRegistered, releaseHappyDomIfRegistered } from '@/test-support/happy-dom-environment';

import { PILL_EXIT_MS } from './feedback-pill';
import { FeedbackPillHost, presentFeedbackPill } from './feedback-pill-host';

const globals = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
const { mount, unmountAll, click } = createActMounter();

beforeAll(() => {
  ensureHappyDomRegistered();
  globals.IS_REACT_ACT_ENVIRONMENT = true;
});

afterAll(async () => {
  delete globals.IS_REACT_ACT_ENVIRONMENT;
  await releaseHappyDomIfRegistered();
});

afterEach(() => {
  unmountAll();
  document.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
});

const pause = (ms: number) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
const pill = () => document.querySelector<HTMLElement>('[data-feedback-pill]');

async function say(said: FeedbackPill): Promise<void> {
  await act(async () => presentFeedbackPill(said));
  await pause(5);
}

describe('la pastille des retours (#26117)', () => {
  test('la région d’annonce existe avant le premier texte', async () => {
    await mount(<FeedbackPillHost />);
    expect(document.querySelector('[role="status"][aria-live="polite"]')?.textContent).toBe('');
  });

  test('verte, orange ou rouge : le fond est plein, et le texte se dit', async () => {
    await mount(<FeedbackPillHost />);
    const fills = { success: '--color-success', notice: '--color-warning', failure: '--color-error' } as const;
    for (const tone of ['success', 'notice', 'failure'] as const) {
      await say({ tone, text: `retour ${tone}` });
      expect(pill()?.dataset['feedbackPill']).toBe(tone);
      expect(pill()?.style.backgroundColor).toContain(fills[tone]);
      expect(pill()?.closest('[role="status"]')?.textContent).toBe(`retour ${tone}`);
    }
  });

  test('elle entre en ressort depuis le haut et sort par le mouvement de couche', async () => {
    await mount(<FeedbackPillHost />);
    await say({ tone: 'success', text: 'fait' });
    expect(pill()?.hasAttribute('data-layer-motion')).toBe(true);
    expect(pill()?.style.getPropertyValue('--layer-shift')).toContain('-100%');
    expect(pill()?.style.getPropertyValue('--layer-pop-in')).toMatch(/linear\(.*1\.1/);
  });

  test('« > » mène où elle le dit, puis elle repart', async () => {
    const opened: string[] = [];
    await mount(<FeedbackPillHost />);
    await say({ tone: 'success', text: 'parti', open: { label: 'Ouvrir la conversation', run: () => opened.push('c1') } });
    const open = pill()?.querySelector<HTMLButtonElement>('button') ?? null;
    expect(open?.getAttribute('aria-label')).toBe('Ouvrir la conversation');
    await click(open);
    expect(opened).toEqual(['c1']);
    expect(pill()?.hasAttribute('data-leaving')).toBe(true);
    await pause(PILL_EXIT_MS + 40);
    expect(pill()).toBeNull();
  });

  test('sans destination, aucun bouton', async () => {
    await mount(<FeedbackPillHost />);
    await say({ tone: 'failure', text: 'rien n’est parti' });
    expect(pill()?.querySelector('button')).toBeNull();
  });
});
