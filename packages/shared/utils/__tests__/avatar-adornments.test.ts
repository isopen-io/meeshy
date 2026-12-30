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
  it('sans décoration, les ancres se posent sur le cercle de l’EMPREINTE, à 45°', () => {
    const { presence, circle } = resolveAvatarAdornments({ nominal: 44 });
    expect(presence.center.x).toBeCloseTo(44 * 0.853553, 4);
    expect(presence.center.y).toBeCloseTo(44 * 0.853553, 4);
    expect(circle.center.x).toBeCloseTo(44 * 0.146447, 4);
    expect(circle.center.y).toBeCloseTo(presence.center.y, 6);
  });

  it('une décoration n’agrandit ni ne rapetisse aucun badge : seules les ancres et l’orbite s’écartent (#20532)', () => {
    const bare = resolveAvatarAdornments({ nominal: 100 });
    const framed = resolveAvatarAdornments({ nominal: 100, outerRadius: 70 });
    expect(framed.rim).toBe(bare.rim);
    expect(framed.presence.diameter).toBe(bare.presence.diameter);
    expect([framed.mood.side, framed.mood.glyph]).toEqual([bare.mood.side, bare.mood.glyph]);
    expect([framed.circle.diameter, framed.circle.glyph]).toEqual([bare.circle.diameter, bare.circle.glyph]);
    expect([framed.peek.diameter, framed.peek.glyph]).toEqual([bare.peek.diameter, bare.peek.glyph]);
    expect([framed.battery.iconWidth, framed.battery.iconHeight, framed.phone.glyph]).toEqual([bare.battery.iconWidth, bare.battery.iconHeight, bare.phone.glyph]);
    expect(framed.orbit.radius).toBeCloseTo(70 + 1.5 + framed.orbit.fontSize / 2, 6);
  });

  it('une décoration qui reste loin sous les badges ne déplace rien', () => {
    expect(resolveAvatarAdornments({ nominal: 100, outerRadius: 20 })).toEqual(resolveAvatarAdornments({ nominal: 100 }));
  });

  it.each(SIZES.flatMap((nominal) => [nominal / 2, nominal / 2 / 0.84, (nominal / 2 / 0.84) * 1.4].map((outerRadius) => ({ nominal, outerRadius }))))(
    'à $nominal sous une décoration de rayon $outerRadius, chaque badge est HORS d’elle, posé contre elle au liseré près (#20532)',
    ({ nominal, outerRadius }) => {
      const now = resolveAvatarAdornments({ nominal, outerRadius });
      const half = nominal / 2;
      const clearance = (x: number, y: number, radius: number): number => Math.hypot(x - half, y - half) - radius - outerRadius;
      const moodCentre = nominal + now.mood.overhang - now.mood.side / 2;
      const plate = { width: now.battery.iconWidth + 3 * now.rim, height: now.battery.iconHeight + 2 * now.rim };
      const disc = now.phone.glyph / 2 + now.rim;
      const gaps = [
        clearance(now.presence.center.x, now.presence.center.y, now.presence.diameter / 2),
        clearance(now.circle.center.x, now.circle.center.y, now.circle.diameter / 2),
        clearance(now.peek.center.x, now.peek.center.y, now.peek.diameter / 2),
        clearance(moodCentre, moodCentre, now.mood.side / 2),
        clearance(now.battery.offset.x + plate.width - plate.height / 2, now.battery.offset.y + plate.height / 2, plate.height / 2),
        clearance(now.phone.offset.x + disc, now.phone.offset.y + disc, disc),
      ];
      gaps.forEach((gap) => expect(gap).toBeCloseTo(now.rim, 6));
    },
  );

  it('« ici » s’écarte comme la présence : le point plus gros reste hors de la décoration', () => {
    const now = resolveAvatarAdornments({ nominal: 44, outerRadius: 26, here: true });
    expect(Math.hypot(now.presence.center.x - 22, now.presence.center.y - 22)).toBeCloseTo(26 + now.rim + now.presence.diameter / 2, 6);
  });

  it('un badge écarté garde son coin : la diagonale de l’empreinte pour les ronds, le coin haut côté début pour la batterie', () => {
    const { presence, circle, peek, battery, phone } = resolveAvatarAdornments({ nominal: 52, outerRadius: 31 });
    expect(presence.center.x).toBeCloseTo(presence.center.y, 6);
    expect(circle.center.x).toBeCloseTo(52 - circle.center.y, 6);
    expect(peek.center.x).toBeCloseTo(52 - peek.center.y, 6);
    const bare = resolveAvatarAdornments({ nominal: 52 });
    expect(battery.offset.x - bare.battery.offset.x).toBeCloseTo(battery.offset.y - bare.battery.offset.y, 6);
    expect(phone.offset.x - bare.phone.offset.x).toBeCloseTo(phone.offset.y - bare.phone.offset.y, 6);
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
