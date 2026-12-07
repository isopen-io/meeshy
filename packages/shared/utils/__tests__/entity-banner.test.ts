import { describe, expect, it } from 'vitest';

import { ENTITY_BANNER_LAW, ENTITY_BANNER_SURFACES, resolveEntityBanner } from '../entity-banner';

describe('la bannière d’une entité a une hauteur par surface, par une seule loi (#22624)', () => {
  it('entre ses bornes, une bannière garde le rapport 3:1 de son cadre', () => {
    expect(resolveEntityBanner({ surface: 'card', width: 390 }).height).toBeCloseTo(130, 6);
    expect(resolveEntityBanner({ surface: 'card', width: 358 }).height).toBeCloseTo(358 / 3, 6);
    expect(resolveEntityBanner({ surface: 'strip', width: 168 }).height).toBeCloseTo(56, 6);
    expect(resolveEntityBanner({ surface: 'link', width: 252 }).height).toBeCloseTo(84, 6);
  });

  it('une surface étroite ne descend pas sous son plancher, une large ne dépasse pas son plafond', () => {
    expect(resolveEntityBanner({ surface: 'card', width: 200 }).height).toBe(96);
    expect(resolveEntityBanner({ surface: 'card', width: 1200 }).height).toBe(176);
    expect(resolveEntityBanner({ surface: 'strip', width: 90 }).height).toBe(44);
    expect(resolveEntityBanner({ surface: 'strip', width: 400 }).height).toBe(64);
    expect(resolveEntityBanner({ surface: 'link', width: 120 }).height).toBe(64);
    expect(resolveEntityBanner({ surface: 'link', width: 600 }).height).toBe(96);
  });

  it('le héros est un fond : sa hauteur est celle du kit, quelle que soit la largeur', () => {
    expect([320, 390, 1024].map((width) => resolveEntityBanner({ surface: 'hero', width }).height)).toEqual([318, 318, 318]);
  });

  it('le ruban d’une ligne de liste garde la hauteur d’une cible tactile, quelle que soit la largeur de la ligne', () => {
    expect([160, 358, 1024].map((width) => resolveEntityBanner({ surface: 'ribbon', width }).height)).toEqual([44, 44, 44]);
  });

  it('les surfaces s’ordonnent : du ruban au héros, aucune n’est plus haute que la suivante', () => {
    const at = (width: number) => ENTITY_BANNER_SURFACES.map((surface) => resolveEntityBanner({ surface, width }).height);
    [160, 280, 390, 800].forEach((width) => {
      const heights = at(width);
      expect([...heights].sort((a, b) => a - b), `largeur ${width}`).toEqual(heights);
    });
  });

  it('une largeur inconnue rend le plancher de la surface, jamais zéro', () => {
    [0, -10, Number.NaN, Number.POSITIVE_INFINITY].forEach((width) => {
      expect(resolveEntityBanner({ surface: 'card', width }).height).toBe(ENTITY_BANNER_LAW.card.min);
    });
  });

  it('l’avatar qui chevauche la bannière y mord de la moitié de son empreinte', () => {
    expect(resolveEntityBanner({ surface: 'card', width: 390, avatar: 90 }).avatarOverlap).toBe(45);
    expect(resolveEntityBanner({ surface: 'card', width: 390 }).avatarOverlap).toBe(0);
    expect(resolveEntityBanner({ surface: 'card', width: 390, avatar: -4 }).avatarOverlap).toBe(0);
  });

  it('la hauteur ne décroît jamais quand la largeur croît', () => {
    ENTITY_BANNER_SURFACES.forEach((surface) => {
      const heights = Array.from({ length: 120 }, (_, index) => resolveEntityBanner({ surface, width: 40 + index * 10 }).height);
      heights.slice(1).forEach((height, index) => expect(height).toBeGreaterThanOrEqual(heights[index] ?? 0));
    });
  });

  it('chaque résolution rend ses bornes et son rapport, pour que l’hôte les pose en contrainte', () => {
    expect(resolveEntityBanner({ surface: 'card', width: 390 })).toMatchObject({ minHeight: 96, maxHeight: 176, aspect: 3 });
  });
});
