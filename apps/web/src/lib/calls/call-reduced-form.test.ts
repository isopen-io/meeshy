import { describe, expect, test } from 'bun:test';

import {
  DOCK_COURSE,
  FLICK_COURSE,
  UNDOCKED_FRACTION,
  UNDOCK_COURSE,
  arrivalKeyframes,
  bandFaceOpacity,
  dockFrame,
  dockProgress,
  elasticVerticalTranslation,
  fallbackBand,
  pillDragAxis,
  pillPullOffset,
  pillRelease,
  predictedOffset,
  pullProgress,
  rubberBand,
  vignetteFaceOpacity,
  vignetteRelease,
} from './call-reduced-form';
import { leaveForm, takeForm } from './call-bubble-handoff';

/* Les vecteurs de `CallReducedFormTests.swift` (#24156, #24309, #24365). */

describe('la vignette contre le bord haut', () => {
  test('rien ne change tant qu’elle n’a pas touché le bord', () => {
    expect(dockProgress(300)).toBe(0);
    expect(dockProgress(20)).toBe(0);
    expect(dockProgress(0)).toBe(0);
  });

  test('c’est la poussée forcée au-delà du bord qui fait le morphe', () => {
    expect(DOCK_COURSE).toBe(48);
    expect(dockProgress(-DOCK_COURSE / 2)).toBeCloseTo(0.5);
    expect(dockProgress(-DOCK_COURSE)).toBe(1);
    expect(dockProgress(-200)).toBe(1);
  });

  test('une poussée forcée ou un jet franc l’accrochent', () => {
    expect(vignetteRelease({ topEdge: -DOCK_COURSE, predictedTopEdge: -DOCK_COURSE })).toBe('dock');
    expect(vignetteRelease({ topEdge: 120, predictedTopEdge: -FLICK_COURSE })).toBe('dock');
  });

  test('toucher le bord ou le pousser à peine la repose dessous', () => {
    expect(vignetteRelease({ topEdge: 200, predictedTopEdge: 180 })).toBe('stay');
    expect(vignetteRelease({ topEdge: 0, predictedTopEdge: 0 })).toBe('stay');
    expect(vignetteRelease({ topEdge: -20, predictedTopEdge: -60 })).toBe('stay');
  });

  test('au-delà du bord, elle résiste élastiquement', () => {
    expect(elasticVerticalTranslation(-50, 100)).toBe(-50);
    const past = elasticVerticalTranslation(-200, 100);
    expect(past).toBeLessThan(-100);
    expect(past).toBeGreaterThan(-160);
  });
});

describe('le bandeau tiré vers le bas', () => {
  test('il suit le doigt avec une forte résistance, et ne monte pas', () => {
    expect(pillPullOffset(-30)).toBe(0);
    expect(pillPullOffset(100)).toBeGreaterThan(20);
    expect(pillPullOffset(100)).toBeLessThan(40);
  });

  test('seul un tirage forcé ou un jet le détache', () => {
    expect(UNDOCK_COURSE).toBe(160);
    expect(pillRelease({ translation: UNDOCK_COURSE + 1, predicted: 0 })).toBe('undock');
    expect(pillRelease({ translation: 20, predicted: UNDOCK_COURSE * 2 })).toBe('undock');
    expect(pillRelease({ translation: 90, predicted: 120 })).toBe('settle');
    expect(pillRelease({ translation: 20, predicted: 40 })).toBe('settle');
    expect(pillRelease({ translation: -80, predicted: -200 })).toBe('settle');
  });

  test('au seuil du détachement, la forme est déjà la vignette', () => {
    const undocking = pillPullOffset(UNDOCK_COURSE);
    expect(pullProgress(0)).toBe(0);
    expect(pullProgress(undocking / 2)).toBeCloseTo(0.5);
    expect(pullProgress(undocking)).toBeCloseTo(1);
    expect(pullProgress(undocking * 3)).toBe(1);
    expect(UNDOCKED_FRACTION).toBe(0.12);
  });

  test('vers le bas il se tire, de côté il se replie', () => {
    expect(pillDragAxis({ x: 4, y: 20 })).toBe('pull');
    expect(pillDragAxis({ x: 40, y: 10 })).toBe('swipe');
    expect(pillDragAxis({ x: 0, y: -20 })).toBe('swipe');
  });
});

describe('la forme entre les deux', () => {
  const vignette = { left: 280, top: 300, width: 96, height: 160 };
  const band = { left: 0, top: 59, width: 402, height: 64 };

  test('la vignette à 0, le bandeau à 1, continue entre les deux, bornée', () => {
    expect(dockFrame(vignette, band, 0)).toEqual(vignette);
    expect(dockFrame(vignette, band, 1)).toEqual(band);
    expect(dockFrame(vignette, band, -1)).toEqual(vignette);
    expect(dockFrame(vignette, band, 2)).toEqual(band);
    expect(dockFrame(vignette, band, 0.5)).toEqual({ left: 140, top: 179.5, width: 249, height: 112 });
  });

  test('jamais les deux visages superposés', () => {
    expect(vignetteFaceOpacity(0.25)).toBe(1);
    expect(vignetteFaceOpacity(0.375)).toBeCloseTo(0.5);
    expect(vignetteFaceOpacity(0.5)).toBe(0);
    expect(bandFaceOpacity(0.5)).toBe(0);
    expect(bandFaceOpacity(0.75)).toBeCloseTo(0.5);
    const doubled = Array.from({ length: 101 }, (_, i) => i / 100).filter((p) => vignetteFaceOpacity(p) > 0 && bandFaceOpacity(p) > 0);
    expect(doubled).toEqual([]);
  });

  test('sans bandeau mesuré, la forme attendue : centrée en haut, dans l’écran', () => {
    expect(fallbackBand({ width: 390, height: 844 }, null)).toEqual({ left: 35, top: 8, width: 320, height: 52 });
    expect(fallbackBand({ width: 320, height: 568 }, null).width).toBe(304);
    expect(fallbackBand({ width: 390, height: 844 }, { width: 300, height: 56 })).toEqual({ left: 45, top: 8, width: 300, height: 56 });
  });

  test('l’élastique ne dépasse jamais sa dimension, et le jet se projette sur 250 ms', () => {
    expect(rubberBand(10000, 80)).toBeLessThan(80);
    expect(rubberBand(-3, 80)).toBe(0);
    expect(predictedOffset(20, 0.5)).toBe(145);
  });
});

describe('la forme qui part laisse son cadre à celle qui arrive', () => {
  const frame = { left: 10, top: 20, width: 100, height: 50 };

  test('repris une fois, par la forme visée seulement, et pas des secondes plus tard', () => {
    leaveForm('pill', frame, 1000);
    expect(takeForm('bubble', 1000)).toBeNull();
    expect(takeForm('pill', 1100)).toEqual(frame);
    expect(takeForm('pill', 1100)).toBeNull();
    leaveForm('bubble', frame, 1000);
    expect(takeForm('bubble', 9000)).toBeNull();
  });

  test('l’arrivée part du cadre quitté, et n’est qu’un fondu sous « Réduire les animations »', () => {
    const to = { left: 0, top: 0, width: 200, height: 50 };
    expect(arrivalKeyframes(frame, to, false)[0]).toEqual({ transformOrigin: 'center', transform: 'translate(-40px, 20px) scale(0.5, 1)' });
    expect(arrivalKeyframes(frame, to, true)).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });
});
