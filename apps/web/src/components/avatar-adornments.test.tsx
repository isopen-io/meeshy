import { beforeAll, describe, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import { loadInterfaceCatalog } from '@/lib/i18n-catalog';
import { BUILTIN_RING_PACKS } from '@/lib/profile-decor/catalog';

import { Avatar } from './avatar';

/**
 * CE QUE PORTE UN AVATAR A LA MÊME TAILLE AVEC OU SANS CONTOUR (#22621) — un contour posé dans l'empreinte réduit le
 * visage à 84 % ; il ne réduit ni le point de présence, ni l'humeur, ni la batterie, ni le cercle, et n'éteint pas
 * l'orbite d'écoute. Deux lignes voisines d'une liste portent les mêmes badges.
 */

beforeAll(async () => {
  await loadInterfaceCatalog('fr');
});

const filet = BUILTIN_RING_PACKS[0]!.items[0]!;
const masque = BUILTIN_RING_PACKS.find((pack) => pack.slug === 'cadres-illustres')!.items.find((item) => item.key === 'masque-felin')!;
const HERE = dirname(fileURLToPath(import.meta.url));

const worn = {
  presence: 'online',
  battery: { tone: 'low', level: 64, charging: false, spoken: 'Batterie faible, 64 %' },
  circle: { level: 'CLOSE', icon: '🔥', spoken: 'Proche' },
  listening: { glyph: '🎵', text: 'Clair de lune', spoken: 'écoute Clair de lune' },
} as const;

const render = (props: Readonly<Record<string, unknown>>): string =>
  renderToStaticMarkup(<Avatar initials="AD" color="#6366f1" size={44} name="Ada" {...props} />);

/** La balise ouvrante qui porte `marker`, telle que le rendu statique l'écrit. */
const tagOf = (html: string, marker: string): string => html.match(new RegExp(`<[^>]*${marker}[^>]*>`))?.[0] ?? '';
const styleOf = (html: string, marker: string, key: string): string =>
  tagOf(html, marker).match(new RegExp(`(?:^|[";\\s])${key}:([^;"]+)`))?.[1] ?? 'absent';
const attributeOf = (tag: string, key: string): string => tag.match(new RegExp(`\\s${key}="([^"]*)"`))?.[1] ?? 'absent';

const measured = (html: string) => ({
  presence: styleOf(html, 'data-presence=', 'width'),
  circle: styleOf(html, 'data-avatar-circle=', 'width'),
  battery: attributeOf(tagOf(html, 'data-battery-glyph='), 'width'),
  orbit: attributeOf(html.slice(html.indexOf('data-listening-orbit')).match(/<text[^>]*>/)?.[0] ?? '', 'font-size'),
});

describe('ce que porte un avatar a la même taille avec ou sans contour (#22621)', () => {
  test('à 44 px, la personne décorée porte les badges de sa voisine', () => {
    const bare = measured(render(worn));
    const ringed = measured(render({ ...worn, ring: filet }));
    expect(Object.values(bare)).not.toContain('absent');
    expect(ringed).toEqual(bare);
  });

  test('l’humeur aussi : une pastille de même côté', () => {
    const bare = styleOf(render({ mood: '🌙' }), 'data-mood=', 'width');
    const ringed = styleOf(render({ mood: '🌙', ring: filet }), 'data-mood=', 'width');
    expect(bare).toBe(`${Math.round(resolveAvatarAdornments({ nominal: 44 }).mood.side)}px`);
    expect(ringed).toBe(bare);
  });

  test('l’orbite d’écoute ne s’éteint plus quand le contour réduit le visage sous 40 px', () => {
    expect(render({ ...worn, ring: filet })).toContain('data-listening-orbit');
  });

  test('les tailles sont celles de la loi partagée, pas d’un ratio local', () => {
    const law = resolveAvatarAdornments({ nominal: 44 });
    const bare = measured(render(worn));
    expect(bare.presence).toBe(`${law.presence.diameter}px`);
    expect(bare.circle).toBe(`${law.circle.diameter}px`);
    expect(bare.battery).toBe(String(Math.round(law.battery.iconWidth)));
    expect(bare.orbit).toBe(String(law.orbit.fontSize));
  });

  test('sur l’avatar d’une cellule de frappe (22), l’humeur se pose encore (#9065), jamais sous 12', () => {
    expect(styleOf(render({ size: 22, mood: '🌙', presence: 'online' }), 'data-mood=', 'width')).toBe('12px');
  });

  test('un petit avatar ne porte que l’essentiel : ni batterie ni cercle ni orbite à 24', () => {
    const html = render({ ...worn, size: 24 });
    expect(html).toContain('data-presence="online"');
    expect(['data-avatar-battery', 'data-avatar-circle', 'data-listening-orbit'].filter((mark) => html.includes(mark))).toEqual([]);
  });

  test('sous une décoration, les badges sont une couche posée par le cadre, à la place de l’empreinte', () => {
    const html = render({ ...worn, ring: filet });
    const layer = html.slice(html.indexOf('data-avatar-adornments'));
    expect(html).toContain('data-avatar-adornments');
    expect(['data-presence=', 'data-avatar-circle=', 'data-avatar-battery=', 'data-listening-orbit'].filter((mark) => !layer.includes(mark))).toEqual([]);
    const law = resolveAvatarAdornments({ nominal: 44 });
    expect(Number.parseFloat(styleOf(html, 'data-presence=', 'left'))).toBeCloseTo(law.presence.center.x - law.presence.diameter / 2, 3);
    expect(styleOf(html, 'data-presence=', 'left')).toBe(styleOf(render(worn), 'data-presence=', 'left'));
  });

  test('sous un cadre illustré animé, rien ne passe sous le film ni ne rétrécit avec le visage', () => {
    const html = render({ ...worn, ring: masque });
    const front = html.indexOf('data-ring-decor="front"');
    expect(front).toBeGreaterThan(-1);
    expect(html.indexOf('data-avatar-adornments')).toBeGreaterThan(front);
    expect(measured(html)).toEqual(measured(render(worn)));
  });
});

/**
 * AUCUN RATIO LOCAL NE REVIENT — les composants qui dessinent ce que porte l'avatar lisent `resolveAvatarAdornments`.
 * Un `size * 0.x` qui y reparaît est une seconde loi : la garde le nomme.
 */
describe('aucun composant de badge d’avatar ne redéclare un ratio de taille (#22621)', () => {
  const HOSTS = ['avatar.tsx', 'battery-glyph.tsx', 'phone-reachability-glyph.tsx', 'avatar-circle-badge.tsx', 'listening-orbit.tsx'] as const;
  const LOCAL_RATIO = /\b(?:size|nominal|avatarSize)\s*\*\s*0?\.\d+/g;
  /** Ce qui n'est pas un badge : la taille des initiales, et le contour d'humeur (épaisseur de trait). */
  const ALLOWED: Readonly<Record<string, readonly string[]>> = { 'avatar.tsx': ['size * 0.38', 'size * 0.07'] };

  HOSTS.forEach((file) => {
    test(file, () => {
      const source = readFileSync(join(HERE, file), 'utf8');
      const found = (source.match(LOCAL_RATIO) ?? []).filter((hit) => !(ALLOWED[file] ?? []).includes(hit));
      expect(found).toEqual([]);
    });
  });

  test('la géométrie de l’orbite lit la loi', () => {
    const source = readFileSync(join(HERE, '../lib/view/listening-orbit.ts'), 'utf8');
    expect(source.match(LOCAL_RATIO) ?? []).toEqual([]);
    expect(source).toContain('resolveAvatarAdornments');
  });

  test('les hôtes existent encore là où la garde les cherche', () => {
    const present = readdirSync(HERE);
    expect(HOSTS.filter((file) => !present.includes(file))).toEqual([]);
  });
});
