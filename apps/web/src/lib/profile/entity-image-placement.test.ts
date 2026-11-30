import { describe, expect, test } from 'bun:test';

import { keyboardPlacement, placedCrop, wheelPlacement, ENTITY_PLACEMENT_MAX_ZOOM } from './entity-image-placement';

/**
 * ON PLACE SA PHOTO DANS LE CADRE (#17266, jumelles iOS #17251 et Android
 * #17257) — le placement est un RECADRAGE de la source aux proportions du
 * cadre : glisser le déplace, pincer l'agrandit, et le cadre reste toujours
 * couvert.
 */
const close = (actual: number, expected: number) => expect(actual).toBeCloseTo(expected, 6);

describe('le placement d’une image sous un cadre imposé', () => {
  test('sans geste, l’image remplit le cadre, centrée', () => {
    const crop = placedCrop({ imageRatio: 4 / 3, frameRatio: 1, origin: undefined, change: { dx: 0, dy: 0, zoom: 1 } });
    close(crop.x, 0.125);
    close(crop.y, 0);
    close(crop.width, 0.75);
    close(crop.height, 1);
  });

  test('glisser l’image vers la droite montre sa partie gauche', () => {
    const crop = placedCrop({ imageRatio: 4 / 3, frameRatio: 1, origin: undefined, change: { dx: 0.1, dy: 0, zoom: 1 } });
    close(crop.x, 0.05);
    close(crop.width, 0.75);
  });

  test('un glissé qui découvrirait le cadre est borné au bord de l’image', () => {
    const crop = placedCrop({ imageRatio: 4 / 3, frameRatio: 1, origin: undefined, change: { dx: 5, dy: -5, zoom: 1 } });
    close(crop.x, 0);
    close(crop.y, 0);
  });

  test('pincer agrandit autour du centre du cadre', () => {
    const crop = placedCrop({ imageRatio: 4 / 3, frameRatio: 1, origin: undefined, change: { dx: 0, dy: 0, zoom: 2 } });
    close(crop.width, 0.375);
    close(crop.height, 0.5);
    close(crop.x + crop.width / 2, 0.5);
    close(crop.y + crop.height / 2, 0.5);
  });

  test('on ne rétrécit jamais sous la couverture du cadre, ni n’agrandit sans fin', () => {
    const small = placedCrop({ imageRatio: 4 / 3, frameRatio: 1, origin: undefined, change: { dx: 0, dy: 0, zoom: 0.2 } });
    close(small.width, 0.75);
    close(small.height, 1);
    const big = placedCrop({ imageRatio: 4 / 3, frameRatio: 1, origin: undefined, change: { dx: 0, dy: 0, zoom: 1000 } });
    close(big.height, 1 / ENTITY_PLACEMENT_MAX_ZOOM);
  });

  test('la bannière 3:1 garde ses proportions et part du placement précédent', () => {
    const first = placedCrop({ imageRatio: 1, frameRatio: 3, origin: undefined, change: { dx: 0, dy: 0.2, zoom: 1 } });
    close(first.width, 1);
    close(first.height, 1 / 3);
    close(first.y, 1 / 3 - 0.2 / 3);
    const second = placedCrop({ imageRatio: 1, frameRatio: 3, origin: first, change: { dx: 0, dy: 0, zoom: 2 } });
    close(second.width, 0.5);
    close(second.height, 1 / 6);
    close(second.y + second.height / 2, first.y + first.height / 2);
  });

  test('le clavier déplace aux flèches et agrandit à + et −', () => {
    expect(keyboardPlacement('ArrowLeft', false)).toEqual({ dx: -0.02, dy: 0, zoom: 1 });
    expect(keyboardPlacement('ArrowDown', true)).toEqual({ dx: 0, dy: 0.1, zoom: 1 });
    expect(keyboardPlacement('+', false)?.zoom).toBeGreaterThan(1);
    expect(keyboardPlacement('-', false)?.zoom).toBeLessThan(1);
    expect(keyboardPlacement('a', false)).toBeNull();
  });

  test('la molette vers le haut agrandit, vers le bas réduit', () => {
    expect(wheelPlacement(-100).zoom).toBeGreaterThan(1);
    expect(wheelPlacement(100).zoom).toBeLessThan(1);
  });
});
