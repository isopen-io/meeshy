import { describe, expect, test } from 'bun:test';

import { bannerAnswerLanding, bannerControls, bannerDragOutcome, bannerPredicted, bannerShownControls, STOW_COURSE, BANNER_CORNER_RADIUS, bannerClip, bannerCornerRadius, bannerDragOffset, bannerMarginScale, bannerReleasedClip, bannerStretch, bannerStretchInsets, bannerStretchProgress, bannerStretchRoom } from './call-incoming-banner';
import { rubberBand } from './call-reduced-form';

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
  /** La forme suit la vidéo que J'ÉMETS (iOS `IncomingCallAnswer`, Android `CallInAppBannerRule.landing`), pas le type annoncé (#26271). */
  for (const { isVideo, cameraOn, cameraRefused, landing } of [
    { isVideo: false, cameraOn: false, cameraRefused: false, landing: 'pill' },
    { isVideo: false, cameraOn: true, cameraRefused: false, landing: 'pill' },
    { isVideo: true, cameraOn: true, cameraRefused: false, landing: 'bubble' },
    { isVideo: true, cameraOn: false, cameraRefused: false, landing: 'pill' },
    { isVideo: true, cameraOn: true, cameraRefused: true, landing: 'pill' },
  ] as const) {
    test(`vidéo ${isVideo}, ma caméra ${cameraOn}, refusée ${cameraRefused} ⇒ ${landing}`, () => {
      expect(bannerAnswerLanding({ isVideo, choice: { micOn: true, cameraOn }, cameraRefused, screenCovered: false })).toBe(landing);
    });
  }

  test('le micro choisi ne change pas la forme : seule la vidéo qui part la décide', () => {
    expect(bannerAnswerLanding({ isVideo: true, choice: { micOn: false, cameraOn: true }, cameraRefused: false, screenCovered: false })).toBe('bubble');
    expect(bannerAnswerLanding({ isVideo: false, choice: { micOn: false, cameraOn: false }, cameraRefused: false, screenCovered: false })).toBe('pill');
  });

  /**
   * #25914 — une modale (la recherche globale) couvre l'écran : bandeau et vignette se peindraient SOUS elle, et
   * l'appel décroché serait vivant sans rien qui le montre. iOS pose alors son point de retour au-dessus de la
   * couverture (`CallReturnPoint.showsBubble`, `isMainScreenCovered`) ; le web n'a au-dessus d'une modale que
   * l'écran d'appel lui-même.
   */
  test('écran couvert par une modale ⇒ l’appel décroché reste en plein écran, audio comme vidéo', () => {
    for (const cameraOn of [true, false])
      for (const isVideo of [true, false]) expect(bannerAnswerLanding({ isVideo, choice: { micOn: true, cameraOn }, cameraRefused: false, screenCovered: true })).toBe('full');
  });
});

/** #24324 — les vecteurs de `CallInAppBannerRuleTests` (iOS #24303) : la poignée tirée vers le bas ÉTIRE la carte. */
describe('la carte tirée vers le bas s’étire (vecteurs iOS)', () => {
  test('la résistance est celle de `CallElastic` (`rubberBand`), aux mêmes coefficients', () => {
    for (const distance of [1, 8, 40, 200, 900]) {
      expect(bannerStretch(distance, 600)).toBeCloseTo(rubberBand(distance, 600, 1), 9);
      expect(bannerDragOffset(-distance)).toBeCloseTo(-rubberBand(distance, 140, 1.2), 9);
    }
  });

  test('vers le bas elle ne se déplace jamais ; vers le haut elle suit avec une butée élastique', () => {
    expect(bannerDragOffset(40)).toBe(0);
    expect(bannerDragOffset(200)).toBe(0);
    expect(bannerDragOffset(-80)).toBeLessThan(-30);
    expect(bannerDragOffset(-80)).toBeGreaterThan(-80);
    expect(bannerDragOffset(-400)).toBeGreaterThan(-160);
  });

  test('le bas suit le doigt puis résiste, sans dépasser la place restante', () => {
    expect(bannerStretch(20, 600)).toBeGreaterThan(18);
    expect(bannerStretch(400, 600)).toBeLessThan(300);
    expect(bannerStretch(120, 600)).toBeLessThan(bannerStretch(200, 600));
    expect(bannerStretch(10_000, 600)).toBeLessThan(600);
    expect(bannerStretch(-80, 600)).toBe(0);
    expect(bannerStretch(80, 0)).toBe(0);
  });

  test('en grandissant elle prend la forme de l’écran : progression, rayon, marges', () => {
    expect(bannerStretchProgress(0, 600)).toBe(0);
    expect(bannerStretchProgress(300, 600)).toBe(0.5);
    expect(bannerStretchProgress(900, 600)).toBe(1);
    expect(bannerStretchProgress(10, 0)).toBe(0);
    expect(bannerCornerRadius(0)).toBe(BANNER_CORNER_RADIUS);
    expect(bannerCornerRadius(1)).toBe(0);
    expect(bannerMarginScale(0)).toBe(1);
    expect(bannerMarginScale(0.25)).toBe(0.75);
  });

  test('la place est ce qui sépare la carte du bas de l’écran', () => {
    expect(bannerStretchRoom(800, 260)).toBe(540);
    expect(bannerStretchRoom(200, 260)).toBe(0);
  });

  test('la découpe : au repos la carte d’avant, à mi-course les marges et le rayon de moitié', () => {
    expect(bannerStretchInsets({ stretch: 0, room: 600, side: 12, top: 8 })).toEqual({ top: 8, side: 12, bottom: 600, radius: 28 });
    expect(bannerStretchInsets({ stretch: 300, room: 600, side: 12, top: 8 })).toEqual({ top: 4, side: 6, bottom: 300, radius: 14 });
    expect(bannerClip({ top: 4, side: 6, bottom: 300, radius: 14 })).toBe('inset(4px 6px 300px 6px round 14px)');
  });

  test('au lâcher qui décroche, le cadre se dit dans les coordonnées de l’écran', () => {
    const box = { top: 0, left: 0, right: 390, bottom: 844 };
    expect(bannerReleasedClip(box, { width: 390, height: 844 }, { top: 4, side: 6, bottom: 300, radius: 14 })).toBe('inset(4px 6px 300px 6px round 14px)');
    expect(bannerReleasedClip({ top: 10, left: 20, right: 370, bottom: 800 }, { width: 390, height: 844 }, { top: 4, side: 6, bottom: 300, radius: 14 })).toBe('inset(14px 26px 344px 26px round 14px)');
  });
});
