import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AVATAR_ADORNMENT_LAW, resolveAvatarAdornments, type AvatarAdornments } from '../avatar-adornments';

type Fixture = {
  readonly name: string;
  readonly input: { readonly nominal: number; readonly face?: number; readonly here?: boolean };
  readonly expected: AvatarAdornments;
};

const FIXTURES: readonly Fixture[] = JSON.parse(
  readFileSync(join(__dirname, '../../design/appearance/avatar-adornments-fixtures.json'), 'utf8'),
).cases;

const SIZES = [20, 24, 28, 32, 36, 40, 44, 52, 56, 72, 80, 88, 90, 112] as const;

describe('ce que porte un avatar se dimensionne par une seule loi (#22621)', () => {
  it('avec ou sans contour, les TAILLES sont celles de la taille nominale', () => {
    const bare = resolveAvatarAdornments({ nominal: 44 });
    const ringed = resolveAvatarAdornments({ nominal: 44, face: 36 });
    expect(ringed.presence.diameter).toBe(bare.presence.diameter);
    expect(ringed.mood.side).toBe(bare.mood.side);
    expect(ringed.circle.diameter).toBe(bare.circle.diameter);
    expect(ringed.battery.iconWidth).toBe(bare.battery.iconWidth);
    expect(ringed.orbit.fontSize).toBe(bare.orbit.fontSize);
    expect(ringed.orbit.drawn).toBe(true);
  });

  it('les ANCRES se posent sur le disque du visage, à 45°', () => {
    const { presence, circle } = resolveAvatarAdornments({ nominal: 44, face: 36 });
    expect(presence.center.x).toBeCloseTo(36 * 0.853553, 4);
    expect(presence.center.y).toBeCloseTo(36 * 0.853553, 4);
    expect(circle.center.x).toBeCloseTo(36 * 0.146447, 4);
    expect(circle.center.y).toBeCloseTo(presence.center.y, 6);
  });

  it('le point de présence : 26 % du diamètre, 30 % pour « ici », jamais sous 6', () => {
    expect(resolveAvatarAdornments({ nominal: 100 }).presence.diameter).toBeCloseTo(26, 6);
    expect(resolveAvatarAdornments({ nominal: 100, here: true }).presence.diameter).toBeCloseTo(30, 6);
    expect(resolveAvatarAdornments({ nominal: 20 }).presence.diameter).toBe(6);
  });

  it('l’humeur : 42 % du diamètre, son glyphe à 65 % de la pastille', () => {
    const { mood } = resolveAvatarAdornments({ nominal: 52 });
    expect(mood.side).toBeCloseTo(21.84, 6);
    expect(mood.glyph).toBeCloseTo(21.84 * 0.65, 6);
  });

  it('la pastille de cercle : 32 % entre 14 et 30, absente sous 28', () => {
    expect(resolveAvatarAdornments({ nominal: 24 }).circle.drawn).toBe(false);
    expect(resolveAvatarAdornments({ nominal: 28 }).circle).toMatchObject({ drawn: true, diameter: 14 });
    expect(resolveAvatarAdornments({ nominal: 50 }).circle.diameter).toBeCloseTo(16, 6);
    expect(resolveAvatarAdornments({ nominal: 112 }).circle.diameter).toBe(30);
  });

  it('la batterie : une capsule de 36 % entre 14 et 30, un corps 2,1 fois plus large que haut, le chiffre dès 12 de haut', () => {
    expect(resolveAvatarAdornments({ nominal: 20 }).battery.drawn).toBe(false);
    const row = resolveAvatarAdornments({ nominal: 44 }).battery;
    expect(row.capsuleHeight).toBeCloseTo(15.84, 6);
    expect(row.iconHeight).toBeCloseTo(15.84 * 0.74, 6);
    expect(row.iconWidth).toBeCloseTo(15.84 * 0.74 * 2.1, 6);
    expect(row.showsLevel).toBe(false);
    expect(resolveAvatarAdornments({ nominal: 48 }).battery.showsLevel).toBe(true);
    const hero = resolveAvatarAdornments({ nominal: 112 }).battery;
    expect(hero.capsuleHeight).toBe(30);
    expect(hero.offset).toEqual({ x: -112 * 0.08, y: -112 * 0.04 });
  });

  it('le téléphone injoignable prend le coin de la batterie, à 32 % et jamais sous 12', () => {
    const { phone, battery } = resolveAvatarAdornments({ nominal: 44 });
    expect(phone.glyph).toBeCloseTo(14.08, 6);
    expect(phone.offset).toEqual(battery.offset);
    expect(resolveAvatarAdornments({ nominal: 24 }).phone.glyph).toBe(12);
  });

  it('l’orbite d’écoute : dès 40, lettres à 17 % jamais sous 8, au-delà de l’anneau de story ET du contour', () => {
    expect(resolveAvatarAdornments({ nominal: 36 }).orbit.drawn).toBe(false);
    const bare = resolveAvatarAdornments({ nominal: 44 }).orbit;
    expect(bare.fontSize).toBe(8);
    expect(bare.radius).toBeCloseTo(22 + 5.5 + 1.5 + 4, 6);
    expect(bare.side).toBeCloseTo(2 * (bare.radius + 8), 6);
    expect(bare.reach).toBeCloseTo(bare.radius + 4 - 22, 6);
    const framed = resolveAvatarAdornments({ nominal: 100, face: 60 }).orbit;
    expect(framed.radius).toBeCloseTo(50 + 1.5 + 17 / 2, 6);
  });

  it.each(SIZES)('à %i, rien ne dépasse ses bornes et tout grandit avec l’avatar', (nominal) => {
    const now = resolveAvatarAdornments({ nominal });
    const bigger = resolveAvatarAdornments({ nominal: nominal + 8 });
    expect(now.presence.diameter).toBeGreaterThanOrEqual(AVATAR_ADORNMENT_LAW.presence.minDiameter);
    expect(now.circle.diameter).toBeLessThanOrEqual(AVATAR_ADORNMENT_LAW.circle.maxDiameter);
    expect(now.battery.capsuleHeight).toBeLessThanOrEqual(AVATAR_ADORNMENT_LAW.battery.maxCapsule);
    expect(bigger.presence.diameter).toBeGreaterThanOrEqual(now.presence.diameter);
    expect(bigger.mood.side).toBeGreaterThan(now.mood.side);
    expect(bigger.circle.diameter).toBeGreaterThanOrEqual(now.circle.diameter);
    expect(bigger.battery.iconWidth).toBeGreaterThanOrEqual(now.battery.iconWidth);
  });

  it('une taille nulle, négative ou non finie ne rend rien de dessiné', () => {
    [0, -4, Number.NaN, Number.POSITIVE_INFINITY].forEach((nominal) => {
      const none = resolveAvatarAdornments({ nominal });
      expect([none.circle.drawn, none.battery.drawn, none.phone.drawn, none.orbit.drawn]).toEqual([false, false, false, false]);
      expect(none.mood.side).toBe(0);
    });
  });

  it('les fixtures partagées — rejouées par les miroirs Swift et Kotlin — disent la loi', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(20);
    FIXTURES.forEach(({ name, input, expected }) => {
      expect(roundDeep(resolveAvatarAdornments(input)), name).toEqual(expected);
    });
  });
});

const roundDeep = (value: unknown): unknown => {
  if (typeof value === 'number') return Math.round(value * 10_000) / 10_000;
  if (Array.isArray(value)) return value.map(roundDeep);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, roundDeep(inner)]));
  }
  return value;
};
