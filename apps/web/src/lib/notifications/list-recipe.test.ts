import { describe, expect, test } from 'bun:test';

import { NOTIFICATION_CATEGORIES } from './categories';
import { notificationChipCount, notificationEmptyExit } from './list-recipe';

/**
 * LA CLOCHE SUIT LE KIT (#25786, miroir de #25399) — miroir de
 * `NotificationListRecipe` (`packages/MeeshySDK/Sources/MeeshyUI/Notifications/
 * NotificationListRecipe.swift`).
 */
describe('le compte que porte une puce', () => {
  test('la puce « Non lues » porte le compte des non lues', () => {
    expect(notificationChipCount('unread', 3)).toBe(3);
  });

  test('aucune autre puce ne porte de compte : il ne paraît qu’une fois à l’écran', () => {
    const others = NOTIFICATION_CATEGORIES.filter((category) => category !== 'unread');
    expect(others.map((category) => notificationChipCount(category, 3))).toEqual(others.map(() => null));
  });

  test('à zéro, « Non lues » ne porte rien', () => {
    expect(notificationChipCount('unread', 0)).toBeNull();
  });
});

describe('la sortie d’une cloche vide', () => {
  test('« Toutes » vide s’actualise', () => {
    expect(notificationEmptyExit('all')).toBe('refresh');
  });

  test('un filtre vide revient à « Toutes »', () => {
    const filters = NOTIFICATION_CATEGORIES.filter((category) => category !== 'all');
    expect(filters.map(notificationEmptyExit)).toEqual(filters.map(() => 'showAll'));
  });
});
