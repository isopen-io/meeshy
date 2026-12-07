import { describe, expect, test } from 'bun:test';
import { ENTITY_BANNER_LAW, resolveEntityBanner } from '@meeshy/shared/utils/entity-banner';

import { entityImageAspect } from '@/lib/profile/entity-image-format';

import { entityBannerAvatarOverlap, entityBannerBox, entityBannerHeight } from './entity-banner';

describe('la bannière d’une entité lit la loi partagée (#22624)', () => {
  test('une bannière à la largeur de son conteneur laisse le navigateur résoudre la loi : rapport, plancher, plafond', () => {
    expect(entityBannerBox('card')).toEqual({ width: '100%', minWidth: 0, aspectRatio: '3 / 1', minHeight: 96, maxHeight: 176 });
    expect(entityBannerBox('link')).toEqual({ width: '100%', minWidth: 0, aspectRatio: '3 / 1', minHeight: 64, maxHeight: 96 });
    expect(entityBannerBox('strip')).toEqual({ width: '100%', minWidth: 0, aspectRatio: '3 / 1', minHeight: 44, maxHeight: 64 });
  });

  test('une carte de largeur connue reçoit la hauteur de la loi, au pixel', () => {
    expect(entityBannerHeight('strip', 160)).toBe(53);
    expect(entityBannerHeight('strip', 168)).toBe(56);
    expect(entityBannerHeight('card', 390)).toBe(130);
    expect(entityBannerHeight('card', 358)).toBe(119);
  });

  test('le ruban d’une ligne et le héros ont leur hauteur sans largeur', () => {
    expect(entityBannerHeight('ribbon')).toBe(ENTITY_BANNER_LAW.ribbon.min);
    expect(entityBannerHeight('hero')).toBe(ENTITY_BANNER_LAW.hero.min);
  });

  test('l’avatar mord sur la bannière de ce que la loi rend', () => {
    [52, 56, 80, 90, 96].forEach((avatar) => {
      expect(entityBannerAvatarOverlap(avatar)).toBe(resolveEntityBanner({ surface: 'card', width: 390, avatar }).avatarOverlap);
    });
    expect(entityBannerAvatarOverlap(90)).toBe(45);
  });

  test('une bannière s’affiche au rapport où elle est recadrée', () => {
    expect(entityImageAspect('banner')).toBe(ENTITY_BANNER_LAW.frame.aspect);
  });
});
