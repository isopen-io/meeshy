import { describe, expect, test } from 'bun:test';

import {
  awayFromEdge,
  becomesPill,
  edgeCorners,
  edgeKeyMove,
  edgeOvershoot,
  edgePillFrame,
  edgePose,
  EDGE_PILL,
  leavesEdge,
  pillSignalStrength,
  pullOffProgress,
  pushProgress,
} from './call-edge-pill';

/** LA PILULE DE BORD (#24348) — mêmes vecteurs que `CallEdgePillTests.swift` (un point iOS vaut un pixel CSS). */
const WIDTH = 402;

describe('contre quel bord, et de combien', () => {
  test('la vignette dans l’écran ne dépasse rien ; au-delà, le bord et la course', () => {
    expect(edgeOvershoot({ left: 280, top: 300, width: 96, height: 160 }, WIDTH).amount).toBe(0);
    expect(edgeOvershoot({ left: 330, top: 300, width: 96, height: 160 }, WIDTH)).toEqual({ edge: 'right', amount: 24 });
    expect(edgeOvershoot({ left: -30, top: 300, width: 96, height: 160 }, WIDTH)).toEqual({ edge: 'left', amount: 30 });
  });
});

describe('vignette vers pilule', () => {
  test('le doigt porte la forme jusqu’à sa part, bornée', () => {
    expect(pushProgress(0)).toBe(0);
    expect(pushProgress(EDGE_PILL.pushCourse / 2)).toBeCloseTo(EDGE_PILL.fingerShare / 2, 3);
    expect(pushProgress(EDGE_PILL.pushCourse)).toBe(EDGE_PILL.fingerShare);
    expect(pushProgress(EDGE_PILL.pushCourse * 4)).toBe(EDGE_PILL.fingerShare);
  });

  test('forcer au-delà du bord ou jeter fait la pilule ; frôler garde la vignette', () => {
    expect(becomesPill(EDGE_PILL.pushCourse, 0)).toBe(true);
    expect(becomesPill(4, EDGE_PILL.flickCourse)).toBe(true);
    expect(becomesPill(10, 40)).toBe(false);
  });

  test('une poussée lente arrêtée au bord de l’écran atteint la pilule', () => {
    const resting = { left: 292, top: 120, width: 90, height: 160 };
    const grabbedX = resting.left + resting.width / 2 + 15;
    const pushed = { ...resting, left: resting.left + WIDTH - grabbedX };
    const { amount } = edgeOvershoot(pushed, WIDTH);
    expect(becomesPill(amount, amount)).toBe(true);
  });
});

describe('la pilule', () => {
  const container = { width: WIDTH, height: 874 };
  const safe = { safeTop: 62, safeBottom: 34 };

  test('collée à son bord, centrée sur le doigt, dans la zone sûre jusqu’en bas', () => {
    expect(edgePillFrame({ edge: 'right', centerY: 400, container, ...safe })).toEqual({ left: WIDTH - 104, top: 382, width: 104, height: 36 });
    expect(edgePillFrame({ edge: 'left', centerY: 400, container, ...safe }).left).toBe(0);
    expect(edgePillFrame({ edge: 'left', centerY: 10, container, ...safe }).top).toBe(62);
    const low = edgePillFrame({ edge: 'right', centerY: 2000, container, ...safe });
    expect(low.top + low.height).toBe(874 - 34);
  });

  test('tirée hors du bord, elle redevient la vignette ; glisser le long du bord la garde', () => {
    expect(awayFromEdge(-50, 'right')).toBe(50);
    expect(awayFromEdge(50, 'right')).toBe(0);
    expect(awayFromEdge(50, 'left')).toBe(50);
    expect(pullOffProgress(EDGE_PILL.pullOffCourse / 2)).toBeCloseTo(EDGE_PILL.fingerShare / 2, 3);
    expect(leavesEdge(EDGE_PILL.pullOffCourse, 0)).toBe(true);
    expect(leavesEdge(10, EDGE_PILL.flickCourse)).toBe(true);
    expect(leavesEdge(10, 20)).toBe(false);
  });

  test('un onglet : angles droits côté bord, ronds à l’intérieur, chaque coin voyage', () => {
    expect(edgeCorners('right', 20, 1)).toEqual({ topLeft: 18, bottomLeft: 18, topRight: 0, bottomRight: 0 });
    expect(edgeCorners('left', 20, 1)).toEqual({ topLeft: 0, bottomLeft: 0, topRight: 18, bottomRight: 18 });
    expect(edgeCorners('right', 20, 0)).toEqual({ topLeft: 20, bottomLeft: 20, topRight: 20, bottomRight: 20 });
    const half = edgeCorners('right', 20, 0.5);
    expect(half.topRight).toBeCloseTo(10, 3);
    expect(half.topLeft).toBeCloseTo(19, 3);
  });

  test('la pose est la vignette à 0, la pilule à 1, et entre les deux au milieu', () => {
    const vignette = { left: 290, top: 500, width: 96, height: 160 };
    const pill = { left: 298, top: 562, width: 104, height: 36 };
    const input = { vignette, pill, edge: 'right' as const, vignetteRadius: 20 };
    expect(edgePose({ ...input, progress: 0 }).frame).toEqual(vignette);
    expect(edgePose({ ...input, progress: 1 }).frame).toEqual(pill);
    expect(edgePose({ ...input, progress: 0.5 }).frame).toEqual({ left: 294, top: 531, width: 100, height: 98 });
  });
});

describe('le clavier', () => {
  test('vers son bord, la vignette devient la pilule ; ailleurs elle se déplace', () => {
    expect(edgeKeyMove({ onEdge: false, edge: 'right', key: 'ArrowRight' })).toBe('stow');
    expect(edgeKeyMove({ onEdge: false, edge: 'left', key: 'ArrowLeft' })).toBe('stow');
    expect(edgeKeyMove({ onEdge: false, edge: 'right', key: 'ArrowLeft' })).toBeNull();
  });

  test('vers l’intérieur, la pilule redevient la vignette ; haut et bas la font glisser', () => {
    expect(edgeKeyMove({ onEdge: true, edge: 'right', key: 'ArrowLeft' })).toBe('leave');
    expect(edgeKeyMove({ onEdge: true, edge: 'left', key: 'ArrowRight' })).toBe('leave');
    expect(edgeKeyMove({ onEdge: true, edge: 'right', key: 'ArrowUp' })).toBe('up');
    expect(edgeKeyMove({ onEdge: true, edge: 'right', key: 'ArrowDown' })).toBe('down');
    expect(edgeKeyMove({ onEdge: true, edge: 'right', key: 'ArrowRight' })).toBeNull();
  });
});

describe('le réseau dit par la pilule', () => {
  test('la mesure d’abord, la phase sinon ; une coupure ne montre jamais un lien sain', () => {
    expect(pillSignalStrength({ level: 'excellent', phase: 'connected' })).toBe('excellent');
    expect(pillSignalStrength({ level: 'fair', phase: 'connected' })).toBe('fair');
    expect(pillSignalStrength({ level: null, phase: 'connected' })).toBe('good');
    expect(pillSignalStrength({ level: null, phase: 'connecting' })).toBe('connecting');
    expect(pillSignalStrength({ level: 'good', phase: 'reconnecting' })).toBe('lost');
  });
});
