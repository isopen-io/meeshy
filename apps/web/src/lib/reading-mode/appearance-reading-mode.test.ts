import { describe, expect, test } from 'bun:test';

import type { ConversationReadingMode } from '@meeshy/shared/types/reading-modes';

import type { MenuRow } from './catalog';
import { appearanceReadingModeOf, offersReadingModeChoice, previewsFlatRows, type AppearanceReadingMode } from './appearance-reading-mode';
import type { ThreadReadingModeState } from './use-thread-reading-mode';

const row = (mode: ConversationReadingMode, isAvailable = true): MenuRow => ({
  mode,
  title: mode,
  subtitle: '',
  isCurrent: false,
  isAvailable,
  reason: isAvailable ? null : 'indisponible',
});

const reading = (mode: ConversationReadingMode): AppearanceReadingMode => ({
  mode,
  isAuto: true,
  rows: [],
  onSelect: () => undefined,
  onAuto: () => undefined,
});

describe('le mode d’affichage se règle avec le fond (#24154)', () => {
  test('le choix est offert dès qu’un autre mode que les bulles est disponible', () => {
    expect(offersReadingModeChoice([row('bubbles'), row('script')])).toBe(true);
  });

  test('aucun choix quand seules les bulles sont disponibles', () => {
    expect(offersReadingModeChoice([row('bubbles'), row('script', false), row('river', false)])).toBe(false);
    expect(offersReadingModeChoice([])).toBe(false);
  });

  test('l’aperçu dessine des rangées plates en Script et Focal, des bulles ailleurs', () => {
    expect(previewsFlatRows(reading('script'))).toBe(true);
    expect(previewsFlatRows(reading('focal'))).toBe(true);
    expect(previewsFlatRows(reading('bubbles'))).toBe(false);
    expect(previewsFlatRows(reading('summary'))).toBe(false);
    expect(previewsFlatRows(undefined)).toBe(false);
  });
});

describe('ce que le fil confie à la feuille', () => {
  const state = (reason: 'sticky' | 'unread'): ThreadReadingModeState =>
    ({
      readingDecision: { mode: 'script', reason },
      readingCapabilities: {},
      readingMenuRows: [row('bubbles'), row('script')],
      currentRow: undefined,
      selectReadingMode: () => undefined,
      resetReadingModeToAuto: () => undefined,
    }) as unknown as ThreadReadingModeState;

  test('le mode courant, et « Automatique » tant qu’aucun choix n’est figé', () => {
    expect(appearanceReadingModeOf(state('unread'), true)).toMatchObject({ mode: 'script', isAuto: true });
    expect(appearanceReadingModeOf(state('sticky'), true)).toMatchObject({ mode: 'script', isAuto: false });
  });

  test('sans le drapeau des modes, rien n’est confié', () => {
    expect(appearanceReadingModeOf(state('sticky'), false)).toBeUndefined();
  });
});
