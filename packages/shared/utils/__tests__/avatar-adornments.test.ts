import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { avatarBadgeScale, resolveAvatarAdornments, type AvatarAdornments } from '../avatar-adornments';

type Fixture = {
  readonly name: string;
  readonly input: { readonly nominal: number; readonly outerRadius?: number; readonly here?: boolean };
  readonly expected: AvatarAdornments;
};

const FIXTURES: readonly Fixture[] = JSON.parse(
  readFileSync(join(__dirname, '../../design/appearance/avatar-adornments-fixtures.json'), 'utf8'),
).cases;

const SIZES = [20, 24, 28, 32, 36, 40, 44, 52, 56, 72, 80, 88, 90, 112] as const;

describe('ce que porte un avatar se dimensionne par une seule loi (#22621)', () => {
  it('les ancres se posent sur le cercle de l’EMPREINTE, à 45° : la décoration ne les déplace pas', () => {
    const { presence, circle } = resolveAvatarAdornments({ nominal: 44 });
    expect(presence.center.x).toBeCloseTo(44 * 0.853553, 4);
    expect(presence.center.y).toBeCloseTo(44 * 0.853553, 4);
    expect(circle.center.x).toBeCloseTo(44 * 0.146447, 4);
    expect(circle.center.y).toBeCloseTo(presence.center.y, 6);
  });

  it('une décoration qui déborde de l’empreinte sort présence, cercle et humeur de son rayon peint, sans changer les diamètres (#20532)', () => {
    const bare = resolveAvatarAdornments({ nominal: 100 });
    const framed = resolveAvatarAdornments({ nominal: 100, outerRadius: 70 });
    // Les ancres partent du rayon peint, le long de la diagonale à 45° : le centre de chaque badge
    // est à 70 du centre de l’empreinte, pas à 50 (la moitié de l’empreinte).
    const diagonal = 70 * Math.SQRT1_2;
    expect(framed.presence.center.x).toBeCloseTo(50 + diagonal, 10);
    expect(framed.presence.center.y).toBeCloseTo(50 + diagonal, 10);
    expect(framed.circle.center.x).toBeCloseTo(50 - diagonal, 10);
    expect(framed.circle.center.y).toBeCloseTo(50 + diagonal, 10);
    expect(framed.mood.overhang).toBeGreaterThan(bare.mood.overhang);
    expect(framed.presence.diameter).toBe(bare.presence.diameter);
    expect(framed.circle.diameter).toBe(bare.circle.diameter);
    expect(framed.mood.side).toBe(bare.mood.side);
    expect(framed.mood.glyph).toBe(bare.mood.glyph);
    expect(framed.orbit.radius).toBeCloseTo(70 + 1.5 + framed.orbit.fontSize / 2, 6);
    // 👀, la batterie et le téléphone ne sont pas des ancres de décoration : ils restent sur l’empreinte.
    expect(framed.peek).toEqual(bare.peek);
    expect(framed.battery).toEqual(bare.battery);
    expect(framed.phone).toEqual(bare.phone);
  });

  it('un outerRadius absent, égal au rayon de l’empreinte, en deçà ou invalide laisse les ancres à leur place actuelle (#20532)', () => {
    const bare = resolveAvatarAdornments({ nominal: 100 });
    for (const outerRadius of [undefined, 50, 20, 0, -5, Number.NaN, Number.POSITIVE_INFINITY] as const) {
      expect(resolveAvatarAdornments({ nominal: 100, outerRadius })).toEqual(bare);
    }
  });

  it('sous le seuil de 28, une décoration ne fait pas dessiner la pastille de cercle (#20532)', () => {
    const small = resolveAvatarAdornments({ nominal: 24, outerRadius: 30 });
    expect(small.circle.drawn).toBe(false);
    expect(small.presence.center.x).toBeGreaterThan(resolveAvatarAdornments({ nominal: 24 }).presence.center.x);
  });

  it('jusqu’à 56 un badge suit l’avatar ; au-delà il ne prend que 45 % de ce que l’avatar gagne', () => {
    expect(avatarBadgeScale(44)).toBe(44);
    expect(avatarBadgeScale(56)).toBe(56);
    expect(avatarBadgeScale(88)).toBeCloseTo(70.4, 6);
    expect(avatarBadgeScale(112)).toBeCloseTo(81.2, 6);
  });

  it('le point de présence : 26 % (30 % pour « ici »), jamais sous 6, amorti sur un grand avatar', () => {
    expect(resolveAvatarAdornments({ nominal: 50 }).presence.diameter).toBeCloseTo(13, 6);
    expect(resolveAvatarAdornments({ nominal: 50, here: true }).presence.diameter).toBeCloseTo(15, 6);
    expect(resolveAvatarAdornments({ nominal: 20 }).presence.diameter).toBe(6);
    expect(resolveAvatarAdornments({ nominal: 112 }).presence.diameter).toBeCloseTo(0.26 * 81.2, 6);
  });

  it('le liseré qui détache un badge du visage : 1,5 sur un petit avatar, 2 en ligne, 3 au plus', () => {
    expect([24, 44, 52, 112].map((nominal) => resolveAvatarAdornments({ nominal }).rim)).toEqual([1.5, 2, 2.5, 3]);
  });

  it('l’humeur : 42 %, jamais sous 9 de côté, posée à toutes les tailles — la cellule de frappe la porte (#9065)', () => {
    expect(resolveAvatarAdornments({ nominal: 20 }).mood).toMatchObject({ drawn: true, side: 9 });
    expect(resolveAvatarAdornments({ nominal: 28 }).mood.side).toBeCloseTo(11.76, 6);
    const row = resolveAvatarAdornments({ nominal: 52 }).mood;
    expect(row.side).toBeCloseTo(21.84, 6);
    expect(row.glyph).toBeCloseTo(21.84 * 0.65, 6);
    expect(resolveAvatarAdornments({ nominal: 112 }).mood.side).toBeCloseTo(0.42 * 81.2, 6);
  });

  it('la pastille de cercle : 36 % entre 10 et 30, un glyphe à 60 % qui se lit, absente sous 28', () => {
    expect(resolveAvatarAdornments({ nominal: 24 }).circle.drawn).toBe(false);
    const message = resolveAvatarAdornments({ nominal: 28 }).circle;
    expect(message.drawn).toBe(true);
    expect(message.diameter).toBeCloseTo(10.08, 6);
    const row = resolveAvatarAdornments({ nominal: 44 }).circle;
    expect(row.diameter).toBeCloseTo(15.84, 6);
    expect(row.glyph).toBeGreaterThanOrEqual(9);
    expect(resolveAvatarAdornments({ nominal: 200 }).circle.diameter).toBe(30);
  });

  it('👀 : coin haut côté FIN, 40 % entre 12 et 32, un glyphe à 68 % qui se lit, absent sous 28 (#26255)', () => {
    expect(resolveAvatarAdornments({ nominal: 24 }).peek.drawn).toBe(false);
    expect(resolveAvatarAdornments({ nominal: 28 }).peek).toMatchObject({ drawn: true, diameter: 12 });
    const row = resolveAvatarAdornments({ nominal: 44 });
    expect(row.peek.diameter).toBeCloseTo(17.6, 6);
    expect(row.peek.glyph).toBeCloseTo(17.6 * 0.68, 6);
    expect(row.peek.center.x).toBeCloseTo(row.presence.center.x, 6);
    expect(row.peek.center.y).toBeCloseTo(row.circle.center.x, 6);
    expect(resolveAvatarAdornments({ nominal: 200 }).peek.diameter).toBe(32);
  });

  it('la batterie : dès 36, large de 46 % entre 18 et 34, le chiffre dès 22 de large', () => {
    expect(resolveAvatarAdornments({ nominal: 32 }).battery.drawn).toBe(false);
    expect(resolveAvatarAdornments({ nominal: 36 }).battery).toMatchObject({ drawn: true, iconWidth: 18, showsLevel: false });
    const row = resolveAvatarAdornments({ nominal: 44 }).battery;
    expect(row.iconWidth).toBeCloseTo(20.24, 6);
    expect(row.iconHeight).toBeCloseTo(20.24 / 2.1, 6);
    expect(row.showsLevel).toBe(false);
    expect(resolveAvatarAdornments({ nominal: 52 }).battery.showsLevel).toBe(true);
    const hero = resolveAvatarAdornments({ nominal: 112 }).battery;
    expect(hero.iconWidth).toBe(34);
    expect(hero.offset.x).toBeCloseTo(-81.2 * 0.08, 6);
    expect(hero.offset.y).toBeCloseTo(-81.2 * 0.04, 6);
  });

  it('le téléphone injoignable prend le coin de la batterie, à 30 % entre 12 et 22', () => {
    const { phone, battery } = resolveAvatarAdornments({ nominal: 44 });
    expect(phone.glyph).toBeCloseTo(13.2, 6);
    expect(phone.offset).toEqual(battery.offset);
    expect(phone.drawn).toBe(battery.drawn);
    expect(resolveAvatarAdornments({ nominal: 36 }).phone.glyph).toBe(12);
    expect(resolveAvatarAdornments({ nominal: 200 }).phone.glyph).toBe(22);
  });

  it('l’orbite d’écoute : dès 40, lettres de 8 à 14, au-delà de l’anneau de story ET du contour', () => {
    expect(resolveAvatarAdornments({ nominal: 36 }).orbit.drawn).toBe(false);
    const bare = resolveAvatarAdornments({ nominal: 44 }).orbit;
    expect(bare.fontSize).toBe(8);
    expect(bare.radius).toBeCloseTo(22 + 5.5 + 1.5 + 4, 6);
    expect(bare.side).toBeCloseTo(2 * (bare.radius + 8), 6);
    expect(bare.reach).toBeCloseTo(bare.radius + 4 - 22, 6);
    expect(resolveAvatarAdornments({ nominal: 112 }).orbit.fontSize).toBe(14);
  });

  it.each(SIZES)('à %i, la hiérarchie tient : le point est le plus discret, l’humeur la plus expressive', (nominal) => {
    const now = resolveAvatarAdornments({ nominal });
    if (!now.circle.drawn) return;
    expect(now.presence.diameter).toBeLessThan(now.circle.diameter);
    expect(now.circle.diameter).toBeLessThanOrEqual(now.mood.side);
  });

  it.each(SIZES)('à %i, les badges ne se chevauchent pas', (nominal) => {
    const now = resolveAvatarAdornments({ nominal });
    if (!now.circle.drawn) return;
    const circleEnd = now.circle.center.x + now.circle.diameter / 2 + now.rim;
    const moodStart = nominal + now.mood.overhang - now.mood.side - now.rim;
    const presenceStart = now.presence.center.x - now.presence.diameter / 2 - now.rim;
    expect(moodStart).toBeGreaterThan(circleEnd);
    expect(presenceStart).toBeGreaterThan(circleEnd);
    const peekBottom = now.peek.center.y + now.peek.diameter / 2 + now.rim;
    expect(nominal + now.mood.overhang - now.mood.side - now.rim).toBeGreaterThan(peekBottom);
    expect(now.presence.center.y - now.presence.diameter / 2 - now.rim).toBeGreaterThan(peekBottom);
    if (!now.battery.drawn) return;
    const batteryBottom = now.battery.offset.y + now.battery.iconHeight + 4 + 1;
    expect(now.circle.center.y - now.circle.diameter / 2 - now.rim).toBeGreaterThan(batteryBottom);
    expect(now.peek.center.x - now.peek.diameter / 2 - now.rim).toBeGreaterThan(now.battery.offset.x + now.battery.iconWidth + 4);
  });

  it.each(SIZES)('à %i, rien ne rapetisse quand l’avatar grandit, et un badge ne dépasse jamais le tiers du visage', (nominal) => {
    const now = resolveAvatarAdornments({ nominal });
    const bigger = resolveAvatarAdornments({ nominal: nominal + 8 });
    expect(bigger.presence.diameter).toBeGreaterThanOrEqual(now.presence.diameter);
    expect(bigger.mood.side).toBeGreaterThanOrEqual(now.mood.side);
    expect(bigger.circle.diameter).toBeGreaterThanOrEqual(now.circle.diameter);
    expect(bigger.battery.iconWidth).toBeGreaterThanOrEqual(now.battery.iconWidth);
    expect(now.presence.diameter / nominal).toBeLessThanOrEqual(0.31);
    if (nominal >= 64) expect(now.mood.side / nominal).toBeLessThan(0.38);
  });

  it.each(SIZES)('à %i, les pastilles gardent la proportion de l’avatar : jamais la moitié d’un petit visage (#24850)', (nominal) => {
    const now = resolveAvatarAdornments({ nominal });
    expect(now.mood.side / nominal).toBeLessThanOrEqual(0.45);
    if (now.circle.drawn) expect(now.circle.diameter / nominal).toBeLessThanOrEqual(0.37);
    if (now.peek.drawn) expect(now.peek.diameter / nominal).toBeLessThanOrEqual(0.45);
  });

  it('une taille nulle, négative ou non finie ne rend rien de dessiné', () => {
    [0, -4, Number.NaN, Number.POSITIVE_INFINITY].forEach((nominal) => {
      const none = resolveAvatarAdornments({ nominal });
      expect([none.mood.drawn, none.circle.drawn, none.peek.drawn, none.battery.drawn, none.phone.drawn, none.orbit.drawn]).toEqual([false, false, false, false, false, false]);
      expect([none.mood.side, none.peek.diameter, none.presence.diameter, none.rim]).toEqual([0, 0, 0, 0]);
    });
  });

  it('les fixtures partagées — rejouées par les miroirs Swift et Kotlin — disent la loi', () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(120);
    FIXTURES.forEach(({ name, input, expected }) => {
      expect(roundDeep(resolveAvatarAdornments(input)), name).toEqual(expected);
    });
  });
});

const roundDeep = (value: unknown): unknown => {
  if (typeof value === 'number') return Math.round(value * 10_000) / 10_000 || 0;
  if (Array.isArray(value)) return value.map(roundDeep);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, roundDeep(inner)]));
  }
  return value;
};
