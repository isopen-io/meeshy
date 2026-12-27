import { afterEach, beforeEach, describe, expect, jest, test } from 'bun:test';

import { FEEDBACK_PILL_ACTION_MS, FEEDBACK_PILL_MS, clearFeedbackPill, feedbackPillStore, showFeedbackPill, type FeedbackPill } from '@/lib/view/feedback-pill';
import { kitMount } from '@/test-support/kit-mount';

import { FeedbackPillHost } from './feedback-pill-host';

const { mount, act } = kitMount();

beforeEach(() => {
  jest.useFakeTimers();
  clearFeedbackPill();
});
afterEach(() => {
  clearFeedbackPill();
  jest.useRealTimers();
});

const say = (pill: FeedbackPill): void => act(() => showFeedbackPill(pill));
const advance = (ms: number): void => act(() => void jest.advanceTimersByTime(ms));
const pill = (): HTMLElement | null => document.querySelector('[data-feedback-pill]');
const showing = (): boolean => pill() !== null && !pill()!.hasAttribute('data-leaving');
const region = (role: string): string => document.querySelector(`[role="${role}"]`)?.textContent ?? 'absente';

const READY: FeedbackPill = { id: 'r1', kind: 'success', message: 'Traduction en anglais prête' };

describe('la pilule des retours', () => {
  test('ses deux régions d’annonce existent avant la première phrase', () => {
    mount(<FeedbackPillHost />);
    expect(region('status')).toBe('');
    expect(region('alert')).toBe('');
    expect(pill()).toBeNull();
  });

  test('une réussite se dit poliment, un échec sans attendre ; chacun a son fond', () => {
    mount(<FeedbackPillHost />);
    say(READY);
    expect(region('status')).toBe('Traduction en anglais prête');
    expect(pill()?.dataset['feedbackPill']).toBe('success');
    expect(pill()?.style.backgroundColor).toBe('var(--color-ok)');
    say({ id: 'r2', kind: 'error', message: 'La traduction en anglais n’a pas abouti' });
    expect(region('alert')).toBe('La traduction en anglais n’a pas abouti');
    expect(region('status')).toBe('');
    expect(pill()?.style.backgroundColor).toBe('var(--color-error)');
    expect(document.querySelectorAll('[data-feedback-pill]')).toHaveLength(1);
    say({ id: 'r3', kind: 'warning', message: 'Seule la première partie est traduite' });
    expect(pill()?.style.backgroundColor).toBe('var(--color-warn)');
  });

  test('elle part seule, plus tard quand elle mène quelque part', () => {
    mount(<FeedbackPillHost />);
    say(READY);
    advance(FEEDBACK_PILL_MS - 10);
    expect(showing()).toBe(true);
    advance(20);
    expect(showing()).toBe(false);
    say({ ...READY, id: 'r4', action: { label: 'Ouvrir', run: () => {} } });
    advance(FEEDBACK_PILL_ACTION_MS - 10);
    expect(showing()).toBe(true);
    advance(20);
    expect(showing()).toBe(false);
  });

  test('toucher la pilule accomplit son verbe une fois et la retire', () => {
    let opened = 0;
    mount(<FeedbackPillHost />);
    say({ ...READY, action: { label: 'Ouvrir', run: () => (opened += 1) } });
    const button = document.querySelector<HTMLButtonElement>('[data-feedback-pill-action]');
    expect(button?.textContent).toContain('Ouvrir');
    act(() => button?.click());
    expect(opened).toBe(1);
    expect(feedbackPillStore.getState().current).toBeNull();
  });

  test('sous le focus elle attend, puis son temps repart de zéro', () => {
    mount(<FeedbackPillHost />);
    say({ ...READY, action: { label: 'Ouvrir', run: () => {} } });
    const button = document.querySelector<HTMLButtonElement>('[data-feedback-pill-action]');
    act(() => button?.focus());
    advance(FEEDBACK_PILL_ACTION_MS * 3);
    expect(showing()).toBe(true);
    act(() => button?.blur());
    advance(FEEDBACK_PILL_ACTION_MS + 10);
    expect(showing()).toBe(false);
  });

  test('balayée vers le haut, elle rentre', () => {
    mount(<FeedbackPillHost />);
    say(READY);
    const at = (type: string, clientY: number) => act(() => void pill()?.dispatchEvent(new window.MouseEvent(type, { bubbles: true, clientY })));
    at('pointerdown', 40);
    at('pointerup', 30);
    expect(showing()).toBe(true);
    at('pointerdown', 40);
    at('pointerup', 10);
    expect(showing()).toBe(false);
  });
});
