import { describe, expect, test } from 'bun:test';

import { bannerAnswerLanding, bannerControls, bannerDragOutcome, bannerPredicted, bannerShownControls, STOW_COURSE } from './call-incoming-banner';

/**
 * **LA GRANDE BANNIÈRE D'UN APPEL ENTRANT AU PREMIER PLAN** (#23184, jumelle de #23183 iOS —
 * `CallInAppBannerRule` — et de #23185 Android). Mêmes vecteurs que `CallInAppBannerRuleTests.swift`.
 */

describe('les contrôles de la phase entrante, de gauche à droite', () => {
  test('en vidéo : micro, caméra, filtre, message, refuser, répondre', () => {
    expect(bannerControls(true)).toEqual(['microphone', 'camera', 'filter', 'message', 'decline', 'answer']);
  });

  test('en audio : pas de caméra, le filtre reste dans la loi', () => {
    expect(bannerControls(false)).toEqual(['microphone', 'filter', 'message', 'decline', 'answer']);
  });

  test('ce que le web dessine : le filtre d’un appel audio n’a aucune puce à offrir, il ne se dessine pas', () => {
    expect(bannerShownControls(false)).toEqual(['microphone', 'message', 'decline', 'answer']);
    expect(bannerShownControls(true)).toEqual(bannerControls(true));
  });
});

describe('ce que fait le lâcher de la poignée', () => {
  test('un tirage long vers le bas décroche en plein écran', () => {
    expect(bannerDragOutcome(220, 230)).toBe('open');
  });

  test('un lancer fort vers le bas décroche en plein écran', () => {
    expect(bannerDragOutcome(60, 420)).toBe('open');
  });

  test('un tirage moyen ou un lancer doux revient en place', () => {
    expect(bannerDragOutcome(120, 160)).toBe('settle');
    expect(bannerDragOutcome(40, 180)).toBe('settle');
  });

  test('un petit jet vers le haut RANGE l’appel, sans le refuser', () => {
    expect(bannerDragOutcome(-24, -60)).toBe('stow');
    expect(bannerDragOutcome(-10, -90)).toBe('stow');
    expect(STOW_COURSE).toBe(24);
  });

  test('un mouvement minuscule revient en place', () => {
    expect(bannerDragOutcome(20, 30)).toBe('settle');
    expect(bannerDragOutcome(-8, -20)).toBe('settle');
  });

  test('la suite prévue d’un geste : sa course plus ce que la vitesse parcourrait en un quart de seconde', () => {
    expect(bannerPredicted(100, 400)).toBe(200);
    expect(bannerPredicted(-10, -320)).toBe(-90);
  });
});

describe('la forme réduite d’un appel décroché depuis la bannière', () => {
  test('audio ⇒ bandeau, vidéo ⇒ vignette', () => {
    expect(bannerAnswerLanding({ isVideo: false, screenCovered: false })).toBe('pill');
    expect(bannerAnswerLanding({ isVideo: true, screenCovered: false })).toBe('bubble');
  });

  /**
   * #25914 — une modale (la recherche globale) couvre l'écran : bandeau et vignette se peindraient SOUS elle, et
   * l'appel décroché serait vivant sans rien qui le montre. iOS pose alors son point de retour au-dessus de la
   * couverture (`CallReturnPoint.showsBubble`, `isMainScreenCovered`) ; le web n'a au-dessus d'une modale que
   * l'écran d'appel lui-même.
   */
  test('écran couvert par une modale ⇒ l’appel décroché reste en plein écran, audio comme vidéo', () => {
    expect(bannerAnswerLanding({ isVideo: false, screenCovered: true })).toBe('full');
    expect(bannerAnswerLanding({ isVideo: true, screenCovered: true })).toBe('full');
  });
});
