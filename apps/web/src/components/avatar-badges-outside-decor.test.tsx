import { afterEach, beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';

import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { BUILTIN_RING_PACKS } from '@/lib/profile-decor/catalog';

import { Avatar } from './avatar';
import type { AvatarProps } from './avatar-face';
import { AvatarPeekBadge } from './avatar-peek-badge';
import { decoratedSpill, ringBoxSize, ringDecorSpill, useRingOuterRadius } from './avatar-ring';

/**
 * LES BADGES D'UN AVATAR SE POSENT HORS DE SA DÉCORATION, JAMAIS SUR ELLE (décision porteur du 2026-11-24, #20532).
 *
 * Tout se mesure sur ce qui est PEINT : le cercle que le cadre couvre, lu dans la boîte et les films rendus, et la boîte
 * de chaque badge, lue dans son style. Le calcul de l'écart appartient à la loi partagée ; ce témoin ne le refait pas.
 */

const SIZES = [28, 32, 44, 56, 96] as const;
const filet = BUILTIN_RING_PACKS[0]!.items[0]!;
const masque = BUILTIN_RING_PACKS.find((pack) => pack.slug === 'cadres-illustres')!.items.find((item) => item.key === 'masque-felin')!;

const worn = {
  circle: { level: 'CLOSE', icon: '🔥', spoken: 'Proche' },
  battery: { tone: 'low', level: 64, charging: false, spoken: 'Batterie faible, 64 %' },
  listening: { glyph: '🎵', text: 'Clair de lune', spoken: 'écoute Clair de lune' },
} as const;

const phoneDown = { spoken: 'Téléphone injoignable' } as const;

const host = globalThis as { window?: unknown };
const originalWindow = host.window;

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});
afterEach(() => {
  host.window = originalWindow;
});

const reduceMotion = (): void => {
  host.window = { matchMedia: (query: string) => ({ matches: query.includes('reduce'), media: query }) };
};

const render = (size: number, props: Partial<AvatarProps>): string =>
  renderToStaticMarkup(
    <Avatar initials="AD" color="#6366f1" size={size} name="Ada" presence="online" peek={(outerRadius) => <AvatarPeekBadge shown size={size} outerRadius={outerRadius} />} {...worn} {...props} />,
  );

const tagOf = (html: string, marker: string): string => html.match(new RegExp(`<[^>]*${marker}[^>]*>`))?.[0] ?? '';
const px = (tag: string, key: string): number => Number.parseFloat(tag.match(new RegExp(`(?:[";\\s])${key}:(-?[\\d.]+)px`))?.[1] ?? 'NaN');

/** Un badge ROND ou en capsule, dans le repère de l'empreinte : sa boîte, et l'arrondi de ses bouts. */
type Painted = { readonly left: number; readonly top: number; readonly width: number; readonly height: number };

const discAt = (html: string, marker: string, startKey: 'left' | 'inset-inline-start'): Painted => {
  const tag = tagOf(html, marker);
  return { left: px(tag, startKey), top: px(tag, 'top'), width: px(tag, 'width'), height: px(tag, 'height') };
};

const badgesOf = (html: string, size: number): Readonly<Record<string, Painted>> => {
  const mood = tagOf(html, 'data-mood=');
  const batteryIcon = Number(tagOf(html, 'data-battery-glyph=').match(/\swidth="([\d.]+)"/)?.[1] ?? 'NaN');
  const phoneIcon = Number(tagOf(html, 'data-phone-glyph=').match(/\swidth="([\d.]+)"/)?.[1] ?? 'NaN');
  const drawn: readonly (readonly [string, string, Painted])[] = [
    ['présence', 'data-presence=', discAt(html, 'data-presence=', 'left')],
    ['cercle', 'data-avatar-circle=', discAt(html, 'data-avatar-circle=', 'left')],
    ['👀', 'data-avatar-peek=', discAt(html, 'data-avatar-peek=', 'inset-inline-start')],
    ['humeur', 'data-mood=', { left: size - px(mood, 'right') - px(mood, 'width'), top: size - px(mood, 'bottom') - px(mood, 'height'), width: px(mood, 'width'), height: px(mood, 'height') }],
    ['batterie', 'data-avatar-battery=', { left: px(tagOf(html, 'data-avatar-battery='), 'inset-inline-start'), top: px(tagOf(html, 'data-avatar-battery='), 'top'), width: batteryIcon + 6, height: batteryIcon / 2 + 4 }],
    ['téléphone', 'data-avatar-phone-unreachable=', { left: px(tagOf(html, 'data-avatar-phone-unreachable='), 'inset-inline-start'), top: px(tagOf(html, 'data-avatar-phone-unreachable='), 'top'), width: phoneIcon + 4, height: phoneIcon + 4 }],
  ];
  return Object.fromEntries(drawn.filter(([, marker]) => html.includes(marker)).map(([name, , painted]) => [name, painted]));
};

/** De combien le badge reste HORS d'un cercle centré sur l'avatar ; négatif, il est dessus. */
const clearanceOf = ({ left, top, width, height }: Painted, size: number, radius: number): number => {
  const end = Math.min(width, height) / 2;
  const nearest = (from: number, to: number): number => Math.min(Math.max(size / 2, from), to);
  const x = nearest(left + end, left + width - end) - size / 2;
  const y = nearest(top + end, top + height - end) - size / 2;
  return Math.hypot(x, y) - end - radius;
};

/** Le rayon que le cadre couvre, lu dans ce qu'il a RENDU : sa boîte, ou son film quand un film s'affiche. */
const paintedRadiusOf = (html: string): number => {
  const box = px(tagOf(html, 'data-avatar-ring='), 'width');
  const film = tagOf(html, 'data-ring-decor=');
  return film === '' ? box / 2 : box / 2 - px(film, 'inset');
};

const everyBadge = (size: number, props: Partial<AvatarProps>): { readonly html: string; readonly badges: Readonly<Record<string, Painted>> } => {
  const html = render(size, props);
  return {
    html,
    badges: { ...badgesOf(html, size), ...badgesOf(render(size, { ...props, mood: '🌙' }), size), ...badgesOf(render(size, { ...props, unreachable: phoneDown }), size) },
  };
};

type Case = { readonly name: string; readonly props: (size: number) => Partial<AvatarProps>; readonly radius: (size: number) => number };

const DECORATED: readonly Case[] = [
  { name: 'un contour simple dans l’empreinte', props: () => ({ ring: filet }), radius: (size) => size / 2 },
  { name: 'un cadre illustré réduit dans l’empreinte', props: () => ({ ring: masque }), radius: (size) => size / 2 },
  { name: 'un cadre illustré à sa taille, l’hôte lui laissant la place', props: (size) => ({ ring: masque, ringRoom: ringDecorSpill(masque, size) }), radius: (size) => (size * masque.decor!.reach) / 2 },
  { name: 'un contour simple autour de l’empreinte', props: () => ({ ring: filet, ringOutset: true }), radius: (size) => ringBoxSize(size) / 2 },
  { name: 'un cadre illustré autour de l’empreinte', props: (size) => ({ ring: masque, ringOutset: true, ringRoom: ringDecorSpill(masque, ringBoxSize(size)) }), radius: (size) => (ringBoxSize(size) * masque.decor!.reach) / 2 },
  { name: 'un contour et une story non vue', props: () => ({ ring: filet, storyRing: { entryStoryId: 'p1', unseen: true } }), radius: (size) => size / 2 },
  { name: 'un cadre illustré dont l’hôte retire les films', props: (size) => ({ ring: masque, ringDecor: false, ringRoom: ringDecorSpill(masque, size) }), radius: (size) => size / 2 },
];

describe('sous une décoration, aucun badge n’entre dans le cercle du cadre (#20532)', () => {
  for (const { name, props, radius } of DECORATED) {
    test(name, () => {
      for (const size of SIZES) {
        const { html, badges } = everyBadge(size, props(size));
        expect(paintedRadiusOf(html)).toBeCloseTo(radius(size), 6);
        const expected = size >= 36 ? ['présence', 'cercle', '👀', 'humeur', 'batterie', 'téléphone'] : ['présence', 'cercle', '👀', 'humeur'];
        expect(Object.keys(badges).sort()).toEqual([...expected].sort());
        for (const [badge, painted] of Object.entries(badges)) {
          const clearance = clearanceOf(painted, size, radius(size));
          expect(`${size} ${badge} ${clearance >= 0 ? 'dehors' : `dessus de ${(-clearance).toFixed(2)} px`}`).toBe(`${size} ${badge} dehors`);
          /* Juste dehors, jamais au loin : le liseré, le fond de la capsule que la loi compte en liserés, l'arrondi au pixel. */
          expect(clearance).toBeLessThan(2 * resolveAvatarAdornments({ nominal: size }).rim + 1.5);
        }
      }
    });
  }

  test('sous « Réduire les animations », les films partent et les badges reviennent au bord de l’anneau fixe', () => {
    reduceMotion();
    for (const size of SIZES) {
      const { html, badges } = everyBadge(size, { ring: masque, ringRoom: ringDecorSpill(masque, size) });
      expect(html).not.toContain('data-ring-decor');
      for (const painted of Object.values(badges)) {
        expect(clearanceOf(painted, size, size / 2)).toBeGreaterThanOrEqual(0);
        expect(clearanceOf(painted, size, size / 2)).toBeLessThan(2 * resolveAvatarAdornments({ nominal: size }).rim + 1.5);
      }
    }
  });

  test('l’orbite d’écoute passe elle aussi au-delà du cadre, et son tracé ne se confond pas avec celui d’une voisine nue', () => {
    for (const size of [44, 56, 96]) {
      const room = ringDecorSpill(masque, size);
      const outerRadius = (size * masque.decor!.reach) / 2;
      const html = render(size, { ring: masque, ringRoom: room });
      const law = resolveAvatarAdornments({ nominal: size, outerRadius }).orbit;
      expect(law.radius - law.fontSize / 2).toBeGreaterThanOrEqual(outerRadius);
      expect(tagOf(html, 'data-listening-orbit')).toContain(`width="${law.side}"`);
      const pathId = (markup: string) => markup.match(/id="(listening-orbit-[^"]+)"/)?.[1];
      expect(pathId(html)).not.toBe(pathId(render(size, {})));
      expect(html).toContain(`href="#${pathId(html)}"`);
    }
  });

  test('les tailles ne changent pas : seule la place change', () => {
    for (const size of SIZES) {
      const sizesOf = (badges: Readonly<Record<string, Painted>>) => Object.fromEntries(Object.entries(badges).map(([badge, { width, height }]) => [badge, [width, height]]));
      expect(sizesOf(everyBadge(size, { ring: filet }).badges)).toEqual(sizesOf(everyBadge(size, {}).badges));
    }
  });
});

describe('sans décoration, rien ne bouge', () => {
  test('chaque badge est à la place que la loi donne à l’empreinte nue, l’anneau de story compris', () => {
    for (const size of SIZES) {
      const law = resolveAvatarAdornments({ nominal: size });
      for (const props of [{}, { ring: null }, { storyRing: { entryStoryId: 'p1', unseen: true } }] satisfies readonly Partial<AvatarProps>[]) {
        const { badges } = everyBadge(size, props);
        expect(badges['présence']?.left).toBeCloseTo(law.presence.center.x - law.presence.diameter / 2, 6);
        expect(badges['cercle']?.left).toBeCloseTo(law.circle.center.x - law.circle.diameter / 2, 6);
        expect(badges['cercle']?.top).toBeCloseTo(law.circle.center.y - law.circle.diameter / 2, 6);
        expect(badges['👀']?.left).toBeCloseTo(law.peek.center.x - law.peek.diameter / 2, 6);
        expect(badges['humeur']?.left).toBe(size + Math.round(law.mood.overhang) - Math.round(law.mood.side));
        if (law.battery.drawn) {
          expect(badges['batterie']?.left).toBe(Math.round(law.battery.offset.x));
          expect(badges['téléphone']?.top).toBe(Math.round(law.phone.offset.y));
        }
      }
    }
  });
});

describe('le rayon que le cadre peint se dit à qui pose un signe à côté de l’avatar', () => {
  const Probe = ({ ring, size, ...room }: { readonly ring: AvatarRingDesign | null; readonly size: number; readonly room?: number; readonly decor?: boolean; readonly outset?: boolean }) => (
    <i data-radius={String(useRingOuterRadius(ring, size, room))} />
  );
  const radius = (props: Parameters<typeof Probe>[0]): string | undefined => renderToStaticMarkup(<Probe {...props} />).match(/data-radius="([^"]+)"/)?.[1];

  test('sans contour, aucun rayon ; avec, celui que le cadre peint vraiment', () => {
    expect(radius({ ring: null, size: 44 })).toBe('undefined');
    expect(radius({ ring: filet, size: 44 })).toBe('22');
    expect(radius({ ring: masque, size: 44 })).toBe('22');
    expect(Number(radius({ ring: masque, size: 44, room: ringDecorSpill(masque, 44) }))).toBeCloseTo((44 * masque.decor!.reach) / 2, 6);
    expect(radius({ ring: filet, size: 90, outset: true })).toBe(String(ringBoxSize(90) / 2));
    expect(radius({ ring: masque, size: 44, room: 40, decor: false })).toBe('22');
    reduceMotion();
    expect(radius({ ring: masque, size: 44, room: 40 })).toBe('22');
  });

  test('la place à réserver couvre le film, l’humeur et son liseré, la batterie et son filet ; rien sans cadre', () => {
    expect(decoratedSpill(88, undefined)).toBe(0);
    for (const [size, outerRadius] of [[36, 18], [44, 22], [88, 44], [88, 61.6], [90, 53.5]] as const) {
      const spill = decoratedSpill(size, outerRadius);
      const law = resolveAvatarAdornments({ nominal: size, outerRadius });
      expect(spill).toBeGreaterThanOrEqual(outerRadius - size / 2);
      expect(spill).toBeGreaterThanOrEqual(law.mood.overhang + law.rim);
      expect(spill).toBeGreaterThanOrEqual(1 - law.battery.offset.x);
      expect(Number.isInteger(spill)).toBe(true);
    }
  });
});
