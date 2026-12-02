import { describe, expect, test } from 'bun:test';

import { createSkinRetouch, retouchSurfaceSize } from './skin-retouch-gl';
import { skinMaskGeometry, skinRetouchPlan } from './skin-retouch';
import type { FaceTarget } from './video-effects-pipeline';

/**
 * LA RETOUCHE DU GPU (#9212) — sans WebGL2 elle ne dessine rien et le dit
 * (le lissage retombe sur le flou), sans redemander un contexte à chaque image.
 */

const target = (): FaceTarget => ({ context: {} as FaceTarget['context'], source: {} as CanvasImageSource, width: 640, height: 480, t: 0 });

const request = () => {
  const geometry = skinMaskGeometry({ bounds: { x: 260, y: 140, width: 120, height: 170 } });
  const plan = skinRetouchPlan({ effect: 'smoothing', intensity: 0.4, naturalComplexion: true, smoothingDegraded: false, exhausted: false, balanced: true, constrained: false });
  if (plan === null) throw new Error('plan');
  return { target: target(), geometry, region: geometry.region(640, 480), plan };
};

describe('la retouche du GPU', () => {
  test('sans WebGL2, elle ne dessine pas et ne redemande pas de contexte', () => {
    const asked: number[] = [];
    const retouch = createSkinRetouch({ surface: () => null, webgl: () => (asked.push(1), null) });
    expect(retouch(request())).toBe(false);
    expect(retouch(request())).toBe(false);
    expect(asked).toHaveLength(1);
  });

  test('les surfaces de travail montent par paliers : un visage qui bouge d’un pixel ne réalloue rien', () => {
    expect(retouchSurfaceSize(201)).toBe(retouchSurfaceSize(207));
    expect(retouchSurfaceSize(201)).toBeGreaterThanOrEqual(207);
    expect(retouchSurfaceSize(1)).toBeGreaterThan(0);
  });
});
