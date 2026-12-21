import { describe, expect, test } from 'bun:test';

import { notificationSwipeCommits, notificationSwipeOffset, notificationSwipeProgress, NOTIFICATION_SWIPE_OPEN_WIDTH, notificationTwoActionOffset, notificationTwoActionRelease } from './notification-swipe';

/**
 * **GLISSER UNE NOTIFICATION VERS LA GAUCHE LA SUPPRIME** (#8960, miroir du
 * `.swipeActions(edge: .trailing, allowsFullSwipe: true)` d'iOS, #8958) — la
 * loi pure : un glissé horizontal franc, vers la FIN de la ligne seulement.
 */
describe('le glissé d’une notification', () => {
  test('vers la fin de la ligne, la rangée suit le doigt', () => {
    expect(notificationSwipeOffset(-40, 2)).toBe(-40);
  });

  test('vers le début, rien ne bouge : aucune action n’y vit', () => {
    expect(notificationSwipeOffset(40, 2)).toBe(0);
  });

  test('un geste surtout vertical appartient au défilement', () => {
    expect(notificationSwipeOffset(-40, 30)).toBeNull();
  });

  test('au-delà de la zone d’action, l’élastique freine', () => {
    expect(notificationSwipeOffset(-200, 0)).toBeGreaterThan(-100);
  });

  test('relâcher au-delà du seuil supprime, en deçà annule', () => {
    expect(notificationSwipeCommits(-70)).toBe(true);
    expect(notificationSwipeCommits(-50)).toBe(false);
    expect(notificationSwipeCommits(70)).toBe(false);
  });

  test('l’avancement va de 0 à 1 jusqu’au seuil', () => {
    expect(notificationSwipeProgress(0)).toBe(0);
    expect(notificationSwipeProgress(-33)).toBeCloseTo(0.5);
    expect(notificationSwipeProgress(-200)).toBe(1);
  });
});

describe('une notification non lue glissée découvre « Lu » à côté de la corbeille, comme la cloche iOS', () => {
  test('la piste suit le doigt jusqu’aux deux actions, puis résiste', () => {
    expect(notificationTwoActionOffset(-100, 0)).toBe(-100);
    expect(notificationTwoActionOffset(-NOTIFICATION_SWIPE_OPEN_WIDTH, 0)).toBe(-NOTIFICATION_SWIPE_OPEN_WIDTH);
    expect(notificationTwoActionOffset(-NOTIFICATION_SWIPE_OPEN_WIDTH - 100, 0)).toBeGreaterThan(-NOTIFICATION_SWIPE_OPEN_WIDTH - 100);
    expect(notificationTwoActionOffset(60, 0)).toBe(0);
    expect(notificationTwoActionOffset(-10, 0)).toBeNull();
  });

  test('relâcher : en deçà le repos, au-delà l’ouverture, tout au bout la suppression', () => {
    expect(notificationTwoActionRelease(-30)).toBe('close');
    expect(notificationTwoActionRelease(-60)).toBe('open');
    expect(notificationTwoActionRelease(notificationTwoActionOffset(-400, 0) ?? 0)).toBe('delete');
  });
});
